// lib/handlers/week.js — per-week notes: Saturday's plan and the best moment of the week
// GET  /api/week?week_start=YYYY-MM-DD  → {note, moments:[{week_start, best_moment}]}
// POST /api/week {week_start, saturday_plan?, best_moment?}
const { db } = require('../db');

const isDate = d => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));

module.exports = async (req, res) => {
  const sql = db();

  if (req.method === 'GET') {
    const wk = req.query.week_start;
    if (!isDate(wk)) return res.status(400).json({ error: 'week_start required' });
    const [note, moments] = await Promise.all([
      sql`SELECT week_start, saturday_plan, best_moment FROM weekly_notes WHERE week_start = ${wk}`,
      sql`SELECT week_start, best_moment FROM weekly_notes WHERE best_moment IS NOT NULL AND best_moment <> '' ORDER BY week_start DESC LIMIT 26`,
    ]);
    return res.json({ note: note[0] || null, moments });
  }

  if (req.method === 'POST') {
    const b = req.body || {};
    if (!isDate(b.week_start)) return res.status(400).json({ error: 'week_start required' });
    const plan = b.saturday_plan !== undefined ? String(b.saturday_plan).slice(0, 300) : null;
    const moment = b.best_moment !== undefined ? String(b.best_moment).slice(0, 300) : null;
    await sql`
      INSERT INTO weekly_notes (week_start, saturday_plan, best_moment, updated_at)
      VALUES (${b.week_start}, ${plan}, ${moment}, NOW())
      ON CONFLICT (week_start) DO UPDATE SET
        saturday_plan = COALESCE(${plan}, weekly_notes.saturday_plan),
        best_moment = COALESCE(${moment}, weekly_notes.best_moment),
        updated_at = NOW()`;
    return res.json({ ok: true });
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
