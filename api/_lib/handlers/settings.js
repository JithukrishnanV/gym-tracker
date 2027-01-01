// api/_lib/handlers/settings.js — server-side settings the AI review and cron jobs need
const { db, getSettings } = require('../db');

const ALLOWED = ['weeklyBudget', 'focus', 'footballDays', 'gymDaysTarget'];

module.exports = async (req, res) => {
  const sql = db();
  if (req.method === 'GET') return res.json(await getSettings(sql));

  if (req.method === 'POST') {
    const body = req.body || {};
    for (const key of ALLOWED) {
      if (body[key] === undefined) continue;
      const value = JSON.stringify(body[key]);
      await sql`
        INSERT INTO app_settings (key, value, updated_at) VALUES (${key}, ${value}::jsonb, NOW())
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`;
    }
    return res.json(await getSettings(sql));
  }

  return res.status(405).json({ error: 'Method not allowed' });
};
