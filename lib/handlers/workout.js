// lib/handlers/workout.js — "did I work out today?" (detailed tracking lives in a separate gym app)
// GET  /api/workout?days=30              → [{date, activity_type}]
// POST /api/workout {date, type, on}     → toggles that activity for the day
const { db, localDate } = require('../db');

const TYPES = ['gym', 'football', 'run', 'ride', 'hike', 'other', 'rest'];

module.exports = async (req, res) => {
  const sql = db();

  if (req.method === 'GET') {
    const days = Math.min(parseInt(req.query.days) || 30, 365);
    const rows = await sql`
      SELECT date, activity_type FROM activity_logs
      WHERE date >= CURRENT_DATE - ${days}::int ORDER BY date DESC, created_at`;
    return res.json(rows);
  }

  if (req.method === 'POST') {
    const { date, type, on } = req.body || {};
    const d = /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? date : localDate();
    const t = type === 'soccer' ? 'football' : type;
    if (!TYPES.includes(t)) return res.status(400).json({ error: 'Unknown type' });
    await sql`DELETE FROM activity_logs WHERE date = ${d} AND activity_type IN (${t}, ${t === 'football' ? 'soccer' : t})`;
    if (on) {
      // "Rest" and a workout are exclusive for the day.
      if (t === 'rest') await sql`DELETE FROM activity_logs WHERE date = ${d}`;
      else await sql`DELETE FROM activity_logs WHERE date = ${d} AND activity_type = 'rest'`;
      await sql`INSERT INTO activity_logs (date, activity_type) VALUES (${d}, ${t})`;
    }
    const rows = await sql`SELECT activity_type FROM activity_logs WHERE date = ${d}`;
    return res.json({ date: d, types: rows.map(r => (r.activity_type === 'soccer' ? 'football' : r.activity_type)) });
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
