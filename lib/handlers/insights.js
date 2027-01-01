// lib/handlers/insights.js — chart series for every page, plus plain-rule insights.
// Free by design: everything here is computed from your own data, no AI call.
// GET /api/insights?date=YYYY-MM-DD   (the phone's local date)
const { db, localDate, num, getSettings } = require('../db');

const isDate = d => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
const iso = v => String(v instanceof Date ? v.toISOString() : v).slice(0, 10);

function addDays(s, n) { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function daysBetween(a, b) { return Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 864e5); }
function weekStart(s) { const d = new Date(s + 'T12:00:00Z'); return addDays(s, -((d.getUTCDay() + 6) % 7)); }
function monthStart(s) { return s.slice(0, 8) + '01'; }
function fmtUsd(n) { return '$' + Math.round(n).toLocaleString('en-US'); }
function fmtInr(n) { return '₹' + Math.round(n).toLocaleString('en-IN'); }
function niceDate(s) { return new Date(s + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }); }
function catLabel(c) { const s = String(c || 'OTHER').replace(/_/g, ' ').toLowerCase(); return s.charAt(0).toUpperCase() + s.slice(1); }

// Least-squares slope of y over x (x in days). Returns lb per day.
function slope(points) {
  const n = points.length;
  if (n < 2) return null;
  const mx = points.reduce((s, p) => s + p.x, 0) / n;
  const my = points.reduce((s, p) => s + p.y, 0) / n;
  let num_ = 0, den = 0;
  for (const p of points) { num_ += (p.x - mx) * (p.y - my); den += (p.x - mx) ** 2; }
  return den ? num_ / den : null;
}

// Pure function: data in, insights out. Each insight: {area, tone: good|warn|info, title, detail}
function buildInsights(d) {
  const out = [];
  const { today, settings } = d;
  const wk = weekStart(today);
  const dow = (new Date(today + 'T12:00:00Z').getUTCDay() + 6) % 7; // Mon=0 … Sun=6

  // ── Weight ──
  const w28 = d.weights.filter(x => x.date >= addDays(today, -28));
  const target = num(settings.weightTargetLb);
  if (w28.length >= 4) {
    const s = slope(w28.map(x => ({ x: daysBetween(today, x.date), y: x.lb })));
    const perWeek = s * 7;
    const latest = d.weights.at(-1).lb;
    if (target && target > latest) {
      if (perWeek > 0.05) {
        const daysToGo = (target - latest) / s;
        out.push({ area: 'Weight', tone: 'good', title: `Gaining ${perWeek.toFixed(1)} lb a week`, detail: `At this pace you reach ${target} lb around ${niceDate(addDays(today, Math.round(daysToGo)))}.` });
      } else {
        out.push({ area: 'Weight', tone: 'warn', title: 'Weight has been flat for 4 weeks', detail: `You're at ${latest} lb with a ${target} lb target. Worth raising with your coach, since the current routine isn't moving it.` });
      }
    } else if (target && target < latest && perWeek < -0.05) {
      out.push({ area: 'Weight', tone: 'good', title: `Down ${Math.abs(perWeek).toFixed(1)} lb a week`, detail: `Heading toward ${target} lb.` });
    } else {
      out.push({ area: 'Weight', tone: 'info', title: `${perWeek >= 0 ? '+' : ''}${perWeek.toFixed(1)} lb a week over 4 weeks`, detail: `Latest ${latest} lb.` });
    }
  } else {
    out.push({ area: 'Weight', tone: 'info', title: 'Not enough weigh-ins for a trend yet', detail: 'Log weight on at least 4 days in a month to see which way it is heading.' });
  }
  const loggedDays = new Set(d.weights.filter(x => x.date > addDays(today, -7)).map(x => x.date));
  const missedW = 7 - loggedDays.size;
  if (missedW >= 3) out.push({ area: 'Weight', tone: 'warn', title: `Weight missing on ${missedW} of the last 7 days`, detail: 'Weigh in at the same time each morning; a daily reminder helps.' });

  // ── Workouts ──
  const wt = num(settings.workoutsTarget);
  const workedDays = new Set(d.workouts.filter(x => x.types.some(t => t !== 'rest')).map(x => x.date));
  const weeks = Array.from({ length: 8 }, (_, i) => {
    const start = addDays(wk, -7 * (7 - i));
    let n = 0; for (let k = 0; k < 7; k++) if (workedDays.has(addDays(start, k))) n++;
    return { start, n };
  });
  const thisWeek = weeks.at(-1).n;
  const past = weeks.slice(0, 7);
  if (wt) {
    const hit = past.filter(x => x.n >= wt).length;
    out.push({ area: 'Workouts', tone: hit >= 5 ? 'good' : hit >= 3 ? 'info' : 'warn', title: `Hit ${wt} workout days in ${hit} of the last 7 weeks`, detail: `This week so far: ${thisWeek} of ${wt}.` });
    const left = wt - thisWeek, daysLeft = 7 - dow;
    if (left > 0 && left >= daysLeft) out.push({ area: 'Workouts', tone: 'warn', title: `${left} workout day${left > 1 ? 's' : ''} needed in the ${daysLeft} day${daysLeft > 1 ? 's' : ''} left`, detail: 'Every remaining day this week has to count to hit the target.' });
  }
  let gap = 0; for (let k = 0; k < 30 && !workedDays.has(addDays(today, -k)); k++) gap++;
  if (gap >= 3) out.push({ area: 'Workouts', tone: 'warn', title: `${gap} days since the last workout`, detail: 'Football or a short gym session today breaks the gap.' });

  // ── Food ──
  const f7 = d.food.filter(x => x.date > addDays(today, -7) && x.date < today);
  const kt = num(settings.calorieTarget), pt = num(settings.proteinTarget);
  if (f7.length) {
    const avgK = f7.reduce((s, x) => s + x.kcal, 0) / f7.length;
    if (kt) out.push({ area: 'Food', tone: avgK >= kt * 0.9 ? 'good' : 'warn', title: `Averaging ${Math.round(avgK).toLocaleString()} kcal on logged days`, detail: `Target is ${kt.toLocaleString()}. Logged ${f7.length} of the last 6 days.` });
    if (pt) { const hitP = f7.filter(x => x.protein >= pt).length; out.push({ area: 'Food', tone: hitP >= f7.length / 2 ? 'good' : 'info', title: `Protein target hit on ${hitP} of ${f7.length} logged days`, detail: `Target ${pt} g a day.` }); }
  } else {
    out.push({ area: 'Food', tone: 'info', title: 'No food logged in the last week', detail: 'Log a few typical days to see whether you eat enough to gain.' });
  }

  // ── Spending ──
  const m = d.money;
  if (m.hasBanks) {
    const dayOfMonth = Number(today.slice(8, 10));
    if (m.lastMonthSameDay > 0) {
      const diff = m.monthToDate - m.lastMonthSameDay;
      out.push({ area: 'Spending', tone: diff > 0 ? 'warn' : 'good', title: `${fmtUsd(m.monthToDate)} spent this month`, detail: `${diff > 0 ? fmtUsd(diff) + ' more' : fmtUsd(-diff) + ' less'} than by day ${dayOfMonth} last month.` });
    }
    const top = m.monthByCat[0];
    if (top) {
      const last = (m.lastMonthByCat.find(c => c.category === top.category) || {}).total || 0;
      out.push({ area: 'Spending', tone: 'info', title: `${catLabel(top.category)} is the top category`, detail: `${fmtUsd(top.total)} so far this month${last ? ` (${fmtUsd(last)} all of last month)` : ''}.` });
    }
    const merch = m.topMerchants[0];
    if (merch && merch.n >= 4) out.push({ area: 'Spending', tone: 'info', title: `${merch.name}: ${merch.n} charges this month`, detail: `${fmtUsd(merch.total)} in total.` });
    const budget = num(settings.weeklyBudget);
    if (budget) {
      const pace = budget * (dow + 1) / 7;
      out.push({ area: 'Spending', tone: m.weekSpent <= pace ? 'good' : 'warn', title: `${fmtUsd(m.weekSpent)} of the ${fmtUsd(budget)} week`, detail: m.weekSpent <= pace ? 'On pace for the weekly budget.' : `${fmtUsd(m.weekSpent - pace)} ahead of an even pace.` });
    }
  } else {
    out.push({ area: 'Spending', tone: 'info', title: 'Connect a bank to see spending insights', detail: 'Money tab → Connect a bank or card, from a laptop browser.' });
  }

  // ── Loan ──
  const pays = d.loan;
  if (pays.length) {
    const left = pays.at(-1).remainingInr;
    if (left <= 0) out.push({ area: 'Loan', tone: 'good', title: 'Loan paid off', detail: 'That money can now go to the emergency fund.' });
    else if (pays.length >= 2) {
      const first = pays[0], last = pays.at(-1);
      const months = Math.max(daysBetween(first.date, last.date) / 30.4, 0.5);
      const perMonth = (first.remainingInr - last.remainingInr) / months;
      if (perMonth > 0) out.push({ area: 'Loan', tone: 'good', title: `Paying about ${fmtInr(perMonth)} a month`, detail: `At this pace the loan is done around ${niceDate(addDays(today, Math.round(left / perMonth * 30.4)))}.` });
    } else out.push({ area: 'Loan', tone: 'info', title: `${fmtInr(left)} left on the loan`, detail: 'Log each payment to see a payoff date.' });
  }

  // ── Lists and the week ──
  for (const l of d.lists) {
    if (!l.target_date || l.undone === 0) continue;
    const left = daysBetween(today, l.target_date);
    if (left >= 0 && left <= 21) out.push({ area: 'Goals', tone: 'warn', title: `${l.name}: ${left} days left, ${l.undone} item${l.undone > 1 ? 's' : ''} open`, detail: l.goal || '' });
    if (left < 0) out.push({ area: 'Goals', tone: 'warn', title: `${l.name} is past its target date`, detail: `${l.undone} item${l.undone > 1 ? 's' : ''} still open. Move the date or close them out.` });
  }
  if (dow >= 3 && dow <= 5 && !d.week.saturdayPlan) out.push({ area: 'Weekend', tone: 'warn', title: "Saturday's plan isn't set", detail: 'Pick one thing for Saturday; solo plans count.' });
  if (dow === 6 && !d.week.bestMoment) out.push({ area: 'Weekend', tone: 'info', title: 'Best moment of the week is empty', detail: 'One line before tonight.' });
  if (d.screen.length === 2) {
    const [cur, prev] = d.screen;
    const diff = (cur.avg_minutes - prev.avg_minutes) / 60;
    out.push({ area: 'Screen time', tone: diff <= 0 ? 'good' : 'warn', title: `${(cur.avg_minutes / 60).toFixed(1)} h a day`, detail: `${diff <= 0 ? 'Down' : 'Up'} ${Math.abs(diff).toFixed(1)} h from the week before.` });
  }

  const order = { warn: 0, good: 1, info: 2 };
  return out.sort((a, b) => order[a.tone] - order[b.tone]);
}

const handler = async (req, res) => {
  const sql = db();
  const today = isDate(req.query.date) ? req.query.date : localDate();
  const wk = weekStart(today), ms = monthStart(today);
  const lastMs = monthStart(addDays(ms, -1));
  const lastSameDay = addDays(lastMs, Number(today.slice(8, 10)) - 1);
  const settings = await getSettings(sql);

  const [weights, workouts, food, spendDaily, weekCat, monthCat, lastMonthCat, merchants, lastSame, loan, lists, done, note, screen, banks] = await Promise.all([
    sql`SELECT date, weight_lb FROM body_weight_logs WHERE date >= ${addDays(today, -120)} ORDER BY date`,
    sql`SELECT date, activity_type FROM activity_logs WHERE date >= ${addDays(wk, -49)} ORDER BY date`,
    sql`SELECT date, SUM(calories)::int AS kcal, SUM(protein)::int AS protein FROM food_logs WHERE date >= ${addDays(today, -29)} GROUP BY date ORDER BY date`,
    sql`SELECT date, SUM(amount) AS total FROM transactions WHERE NOT removed AND date >= ${lastMs} AND COALESCE(category, '') NOT IN ('TRANSFER_IN', 'TRANSFER_OUT', 'LOAN_PAYMENTS', 'INCOME') GROUP BY date ORDER BY date`,
    sql`SELECT COALESCE(category, 'OTHER') AS category, SUM(amount) AS total FROM transactions WHERE NOT removed AND date >= ${wk} AND COALESCE(category, '') NOT IN ('TRANSFER_IN', 'TRANSFER_OUT', 'LOAN_PAYMENTS', 'INCOME') GROUP BY 1 ORDER BY 2 DESC`,
    sql`SELECT COALESCE(category, 'OTHER') AS category, SUM(amount) AS total FROM transactions WHERE NOT removed AND date >= ${ms} AND COALESCE(category, '') NOT IN ('TRANSFER_IN', 'TRANSFER_OUT', 'LOAN_PAYMENTS', 'INCOME') GROUP BY 1 ORDER BY 2 DESC`,
    sql`SELECT COALESCE(category, 'OTHER') AS category, SUM(amount) AS total FROM transactions WHERE NOT removed AND date >= ${lastMs} AND date < ${ms} AND COALESCE(category, '') NOT IN ('TRANSFER_IN', 'TRANSFER_OUT', 'LOAN_PAYMENTS', 'INCOME') GROUP BY 1 ORDER BY 2 DESC`,
    sql`SELECT COALESCE(merchant, name) AS name, COUNT(*)::int AS n, SUM(amount) AS total FROM transactions WHERE NOT removed AND amount > 0 AND date >= ${ms} AND COALESCE(category, '') NOT IN ('TRANSFER_IN', 'TRANSFER_OUT', 'LOAN_PAYMENTS', 'INCOME') GROUP BY 1 ORDER BY 3 DESC LIMIT 5`,
    sql`SELECT COALESCE(SUM(amount), 0) AS total FROM transactions WHERE NOT removed AND date >= ${lastMs} AND date <= ${lastSameDay} AND COALESCE(category, '') NOT IN ('TRANSFER_IN', 'TRANSFER_OUT', 'LOAN_PAYMENTS', 'INCOME')`,
    sql`SELECT date, paid_inr, remaining_inr FROM loan_payments ORDER BY date, id`,
    sql`SELECT l.id, l.name, l.goal, l.target_date, COUNT(i.id) FILTER (WHERE NOT i.done)::int AS undone
        FROM lists l LEFT JOIN list_items i ON i.list_id = l.id GROUP BY l.id ORDER BY l.position`,
    sql`SELECT done_at FROM list_items WHERE done AND done_at >= ${addDays(wk, -49)}`,
    sql`SELECT saturday_plan, best_moment FROM weekly_notes WHERE week_start = ${wk}`,
    sql`SELECT week_start, avg_minutes FROM screen_time_weekly ORDER BY week_start DESC LIMIT 2`,
    sql`SELECT COUNT(*)::int AS n FROM accounts`,
  ]);

  const wByDate = {};
  workouts.forEach(r => { const k = iso(r.date); (wByDate[k] = wByDate[k] || []).push(r.activity_type === 'soccer' ? 'football' : r.activity_type); });
  const cats = rows => rows.map(r => ({ category: r.category, total: num(r.total) })).filter(r => r.total > 0);
  const spend = spendDaily.map(r => ({ date: iso(r.date), total: num(r.total) }));
  const monthToDate = spend.filter(r => r.date >= ms).reduce((s, r) => s + r.total, 0);

  const data = {
    today, settings,
    weights: weights.map(r => ({ date: iso(r.date), lb: num(r.weight_lb) })),
    workouts: Object.entries(wByDate).map(([date, types]) => ({ date, types })),
    food: food.map(r => ({ date: iso(r.date), kcal: Number(r.kcal), protein: Number(r.protein) })),
    money: {
      hasBanks: banks[0].n > 0,
      spendDaily: spend, monthToDate,
      lastMonthSameDay: num(lastSame[0].total) || 0,
      weekSpent: spend.filter(r => r.date >= wk).reduce((s, r) => s + r.total, 0),
      weekByCat: cats(weekCat), monthByCat: cats(monthCat), lastMonthByCat: cats(lastMonthCat),
      topMerchants: merchants.map(r => ({ name: r.name, n: r.n, total: num(r.total) })),
    },
    loan: loan.map(r => ({ date: iso(r.date), paidInr: num(r.paid_inr), remainingInr: num(r.remaining_inr) })),
    lists: lists.map(l => ({ ...l, target_date: l.target_date ? iso(l.target_date) : null })),
    itemsDone: done.map(r => iso(r.done_at)),
    week: { saturdayPlan: note[0]?.saturday_plan || '', bestMoment: note[0]?.best_moment || '' },
    screen,
  };

  res.json({
    today, weekStart: wk, monthStart: ms, lastMonthStart: lastMs,
    targets: {
      weightLb: num(settings.weightTargetLb), workouts: num(settings.workoutsTarget),
      kcal: num(settings.calorieTarget), protein: num(settings.proteinTarget), weeklyBudget: num(settings.weeklyBudget),
    },
    weights: data.weights, workouts: data.workouts, food: data.food, money: data.money,
    loan: data.loan, itemsDone: data.itemsDone,
    insights: buildInsights(data),
  });
};

handler.buildInsights = buildInsights;
handler.slope = slope;
module.exports = handler;
