// lib/handlers/home.js — everything the Today screen needs, in one request
// GET /api/home?date=YYYY-MM-DD  (the phone's local date)
const { db, localDate, num, getSettings } = require('../db');

const isDate = d => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));

function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function daysBetween(a, b) {
  return Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5);
}
function weekStart(dateStr) {
  const d = new Date(dateStr + 'T12:00:00Z');
  return addDays(dateStr, -((d.getUTCDay() + 6) % 7));
}

// Next payday on or after `today`, stepping from a known payday.
function nextPayday(anchor, interval, today) {
  if (!isDate(anchor) || !(interval > 0)) return null;
  const diff = daysBetween(anchor, today);
  const steps = diff <= 0 ? 0 : Math.ceil(diff / interval);
  const date = addDays(anchor, steps * interval);
  return { date, inDays: daysBetween(today, date) };
}

module.exports = async (req, res) => {
  const sql = db();
  const today = isDate(req.query.date) ? req.query.date : localDate();
  const wk = weekStart(today);
  const settings = await getSettings(sql);

  const [workouts, weights, note, loan, lists, review, screen, food] = await Promise.all([
    sql`SELECT date, activity_type FROM activity_logs WHERE date >= ${addDays(today, -13)} AND date <= ${today}`,
    sql`SELECT date, weight_lb FROM body_weight_logs WHERE date >= ${addDays(today, -60)} ORDER BY date`,
    sql`SELECT saturday_plan, best_moment FROM weekly_notes WHERE week_start = ${wk}`,
    sql`SELECT date, paid_inr, remaining_inr FROM loan_payments ORDER BY date DESC, id DESC LIMIT 1`,
    sql`SELECT l.id, l.name, l.goal, l.target_date,
               COUNT(i.id) AS total, COUNT(i.id) FILTER (WHERE i.done) AS done
        FROM lists l LEFT JOIN list_items i ON i.list_id = l.id
        GROUP BY l.id ORDER BY l.position, l.id`,
    sql`SELECT created_at, content FROM ai_reviews ORDER BY created_at DESC LIMIT 1`,
    sql`SELECT avg_minutes FROM screen_time_weekly WHERE week_start = ${wk}`,
    sql`SELECT COALESCE(SUM(calories), 0) AS kcal, COALESCE(SUM(protein), 0) AS protein FROM food_logs WHERE date = ${today}`,
  ]);

  const norm = t => (t === 'soccer' ? 'football' : t);
  const byDate = {};
  workouts.forEach(w => {
    const d = String(w.date instanceof Date ? w.date.toISOString() : w.date).slice(0, 10);
    (byDate[d] = byDate[d] || []).push(norm(w.activity_type));
  });
  const last7 = Array.from({ length: 7 }, (_, i) => {
    const d = addDays(today, i - 6);
    const types = byDate[d] || [];
    return { date: d, types, worked: types.some(t => t !== 'rest') };
  });

  const w = weights.map(r => ({ date: String(r.date instanceof Date ? r.date.toISOString() : r.date).slice(0, 10), lb: num(r.weight_lb) }));
  const weightToday = w.find(x => x.date === today) || null;
  const taxDeadline = isDate(settings.taxDeadline) ? settings.taxDeadline : '2027-04-15';

  res.json({
    today, weekStart: wk,
    workout: { today: byDate[today] || [], last7, thisWeek: last7.filter(d => d.date >= wk && d.worked).length, target: num(settings.workoutsTarget) },
    weight: { today: weightToday ? weightToday.lb : null, latest: w.length ? w.at(-1) : null, history: w.slice(-30), target: num(settings.weightTargetLb) },
    paycheck: nextPayday(settings.paycheckAnchor || '2026-11-20', num(settings.paycheckIntervalDays) || 14, today),
    tax: { deadline: taxDeadline, inDays: daysBetween(today, taxDeadline) },
    loan: loan.length ? {
      remainingInr: num(loan[0].remaining_inr), lastPaidInr: num(loan[0].paid_inr), lastDate: loan[0].date,
      originalInr: num(settings.loanOriginalInr),
    } : { remainingInr: null, originalInr: num(settings.loanOriginalInr) },
    week: { saturdayPlan: note[0]?.saturday_plan || '', bestMoment: note[0]?.best_moment || '' },
    lists: lists.map(l => ({ ...l, total: Number(l.total), done: Number(l.done) })),
    review: review[0] || null,
    screenTimeMinutes: screen.length ? Number(screen[0].avg_minutes) : null,
    food: { kcal: Number(food[0].kcal), protein: Number(food[0].protein), calorieTarget: num(settings.calorieTarget), proteinTarget: num(settings.proteinTarget) },
    focus: settings.focus || '',
  });
};

module.exports.nextPayday = nextPayday;
