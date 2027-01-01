// api/_lib/handlers/screentime.js — weekly Screen Time average, entered by hand (Apple offers no API)
const { db, num } = require('../db');

module.exports = async (req, res) => {
  const sql = db();

  if (req.method === 'GET') {
    const rows = await sql`SELECT week_start, avg_minutes FROM screen_time_weekly ORDER BY week_start DESC LIMIT 12`;
    return res.json(rows);
  }

  if (req.method === 'POST') {
    const { week_start, avg_minutes } = req.body || {};
    const mins = num(avg_minutes);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(week_start || '')) || mins === null) {
      return res.status(400).json({ error: 'week_start (YYYY-MM-DD) and avg_minutes required' });
    }
    await sql`
      INSERT INTO screen_time_weekly (week_start, avg_minutes) VALUES (${week_start}, ${Math.round(mins)})
      ON CONFLICT (week_start) DO UPDATE SET avg_minutes = EXCLUDED.avg_minutes`;
    return res.json({ ok: true });
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
