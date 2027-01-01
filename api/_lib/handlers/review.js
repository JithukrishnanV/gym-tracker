// api/_lib/handlers/review.js — weekly AI check-in built from a summary of the week's numbers.
// Only aggregates are sent to the model (totals, averages, counts), never raw transactions.
const { db, localDate, num, getSettings } = require('../db');
const money = require('./money');

const SYSTEM = `You write a short weekly check-in for one person who is living 2027 deliberately.
You get a JSON summary of their last 7 days. Write plain text, at most 170 words, in this shape:
1. One sentence on how the week went overall.
2. Three short lines: money, body (gym, football, sleep, weight), time (screen time, piano, weekends).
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

  const [acts, weights, sleep, health, routine, screen] = await Promise.all([
    sql`SELECT activity_type, COUNT(*) AS n FROM activity_logs WHERE date >= ${since} GROUP BY 1`,
    sql`SELECT date, weight_lb FROM body_weight_logs WHERE date >= ${since30} ORDER BY date`,
    sql`SELECT AVG(hours_slept) AS avg FROM sleep_logs WHERE date >= ${since}`,
    sql`SELECT AVG(steps) AS steps, AVG(resting_hr) AS rhr, AVG(hrv_ms) AS hrv FROM health_daily WHERE date >= ${since}`,
    sql`SELECT COALESCE(SUM(piano_mins), 0) AS piano, COUNT(*) FILTER (WHERE piano_mins > 0) AS piano_days FROM routine_logs WHERE date >= ${since}`,
    sql`SELECT week_start, avg_minutes FROM screen_time_weekly ORDER BY week_start DESC LIMIT 2`,
  ]);

  let m = null;
  try { m = await money.summary(sql); } catch (_) { /* money tables may be empty */ }

  const sessions = {};
  acts.forEach(a => { sessions[a.activity_type] = Number(a.n); });
  const w = weights.map(r => num(r.weight_lb));

  return {
    week: `${since} to ${localDate()}`,
    focus: settings.focus || null,
    sessions, // e.g. {gym: 3, soccer: 2}
    gymTarget: settings.gymDaysTarget || null,
    weight: w.length ? { latest: w.at(-1), change30d: +(w.at(-1) - w[0]).toFixed(1) } : null,
    sleepAvgHours: num(sleep[0].avg) ? +num(sleep[0].avg).toFixed(1) : null,
    appleHealth: {
      stepsAvg: num(health[0].steps) ? Math.round(num(health[0].steps)) : null,
      restingHrAvg: num(health[0].rhr) ? Math.round(num(health[0].rhr)) : null,
      hrvAvg: num(health[0].hrv) ? Math.round(num(health[0].hrv)) : null,
    },
    piano: { minutes: Number(routine[0].piano), days: Number(routine[0].piano_days) },
    screenTime: screen.map(s => ({ week: s.week_start, avgHoursPerDay: +(s.avg_minutes / 60).toFixed(1) })),
    money: m ? {
      weekSpent: Math.round(m.weekSpent), weeklyBudget: m.weeklyBudget,
      monthTopCategories: m.byCategory.slice(0, 4).map(c => ({ category: c.category, total: Math.round(c.total) })),
      loanBalance: m.loanBalance, loanHistory: m.loanHistory.slice(0, 3),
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
