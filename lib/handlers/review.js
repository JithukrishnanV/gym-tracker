// lib/handlers/review.js — weekly AI check-in built from a summary of the week's numbers.
// Only aggregates are sent to the model (totals, averages, counts), never raw transactions.
const { db, localDate, num, getSettings } = require('../db');
const money = require('./money');

const SYSTEM = `You write a short weekly check-in for one person who is living 2027 deliberately.
You get a JSON summary of their last 7 days. Write plain text, at most 170 words, in this shape:
1. One sentence on how the week went overall.
2. Three short lines: money (spending, loan in rupees), body (workout days, weight), time (screen time, list progress such as piano or Spanish, the weekend plan).
3. One concrete suggestion for next week, tied to their current focus.
Be direct and specific with numbers. No praise padding, no guilt, no emoji.
Never turn hobbies or social plans into targets; only note whether they happened.
If a number is missing, skip it rather than guessing.`;

function daysAgo(n) {
  const d = new Date(localDate() + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

async function buildSummary(sql) {
  const since = daysAgo(6);
  const since30 = daysAgo(30);
  const settings = await getSettings(sql);

  const [acts, workoutDays, weights, weightDays, health, lists, screen, notes] = await Promise.all([
    sql`SELECT activity_type, COUNT(*) AS n FROM activity_logs WHERE date >= ${since} AND activity_type <> 'rest' GROUP BY 1`,
    sql`SELECT COUNT(DISTINCT date) AS n FROM activity_logs WHERE date >= ${since} AND activity_type <> 'rest'`,
    sql`SELECT date, weight_lb FROM body_weight_logs WHERE date >= ${since30} ORDER BY date`,
    sql`SELECT COUNT(DISTINCT date) AS n FROM body_weight_logs WHERE date >= ${since}`,
    sql`SELECT AVG(steps) AS steps, AVG(sleep_hours) AS sleep FROM health_daily WHERE date >= ${since}`,
    sql`SELECT l.name, l.goal, l.target_date,
               COUNT(i.id) FILTER (WHERE i.done) AS done, COUNT(i.id) AS total,
               COUNT(i.id) FILTER (WHERE i.done AND i.done_at >= ${since}) AS done_this_week
        FROM lists l LEFT JOIN list_items i ON i.list_id = l.id GROUP BY l.id ORDER BY l.position`,
    sql`SELECT week_start, avg_minutes FROM screen_time_weekly ORDER BY week_start DESC LIMIT 2`,
    sql`SELECT saturday_plan, best_moment FROM weekly_notes WHERE week_start = ${money.weekStart(localDate())}`,
  ]);

  let m = null;
  try { m = await money.summary(sql); } catch (_) { /* money tables may be empty */ }

  const sessions = {};
  acts.forEach(a => { const t = a.activity_type === 'soccer' ? 'football' : a.activity_type; sessions[t] = (sessions[t] || 0) + Number(a.n); });
  const w = weights.map(r => num(r.weight_lb));

  return {
    week: `${since} to ${localDate()}`,
    focus: settings.focus || null,
    workoutDays: Number(workoutDays[0].n),
    workoutsTarget: num(settings.workoutsTarget),
    workoutTypes: sessions, // e.g. {gym: 3, football: 2}
    weight: w.length ? { latest: w.at(-1), change30d: +(w.at(-1) - w[0]).toFixed(1), daysLoggedThisWeek: Number(weightDays[0].n), targetLb: num(settings.weightTargetLb) } : null,
    appleHealth: {
      stepsAvg: num(health[0].steps) ? Math.round(num(health[0].steps)) : null,
      sleepAvgHours: num(health[0].sleep) ? +num(health[0].sleep).toFixed(1) : null,
    },
    lists: lists.map(l => ({ name: l.name, goal: l.goal, targetDate: l.target_date, done: Number(l.done), total: Number(l.total), doneThisWeek: Number(l.done_this_week) })),
    saturdayPlanSet: !!(notes[0] && notes[0].saturday_plan),
    screenTime: screen.map(s => ({ week: s.week_start, avgHoursPerDay: +(s.avg_minutes / 60).toFixed(1) })),
    money: m ? {
      weekSpent: Math.round(m.weekSpent), weeklyBudget: m.weeklyBudget,
      monthTopCategories: m.byCategory.slice(0, 4).map(c => ({ category: c.category, total: Math.round(c.total) })),
      loanRemainingInr: m.loan.remainingInr, loanOriginalInr: m.loan.originalInr,
      recentLoanPayments: m.loan.payments.slice(0, 3),
    } : null,
  };
}

async function generate(sql) {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set');
  const summary = await buildSummary(sql);
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': process.env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: process.env.AI_MODEL || 'claude-sonnet-5-5',
      max_tokens: 700,
      system: SYSTEM,
      messages: [{ role: 'user', content: 'This week, as JSON:\n' + JSON.stringify(summary) }],
    }),
  });
  const data = await r.json();
  if (!r.ok) throw new Error((data.error && data.error.message) || 'AI request failed');
  const text = (data.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n').trim();
  const row = await sql`
    INSERT INTO ai_reviews (week_start, summary, content) VALUES (${money.weekStart(localDate())}, ${JSON.stringify(summary)}::jsonb, ${text})
    RETURNING id, created_at, content`;
  return row[0];
}

const handler = async (req, res, sub) => {
  const sql = db();
  if (sub === 'latest' && req.method === 'GET') {
    const rows = await sql`SELECT id, created_at, content FROM ai_reviews ORDER BY created_at DESC LIMIT 1`;
    return res.json(rows[0] || null);
  }
  if (sub === 'generate' && (req.method === 'POST' || req.method === 'GET')) {
    return res.json(await generate(sql));
  }
  if (sub === 'preview' && req.method === 'GET') {
    return res.json(await buildSummary(sql)); // what would be sent to the model
  }
  return res.status(404).json({ error: 'Not found' });
};

module.exports = handler;
