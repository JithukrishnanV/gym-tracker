// api/_lib/handlers/health.js — daily Apple Health numbers sent by an iPhone Shortcut
// POST /api/health/ingest  (Authorization: Bearer INGEST_TOKEN)
// Body: {"date":"2027-01-05","steps":8400,"sleep_hours":7.2,"resting_hr":58,"hrv_ms":62,"active_kcal":540,"weight_lb":151.2}
// Any field may be missing. An array of such objects is also accepted.
const { db, localDate, num } = require('../db');

async function ingestOne(sql, row) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(row.date || '')) ? row.date : localDate();
  const v = {
    steps: num(row.steps) === null ? null : Math.round(num(row.steps)), sleep_hours: num(row.sleep_hours), resting_hr: num(row.resting_hr),
    hrv_ms: num(row.hrv_ms), active_kcal: num(row.active_kcal) === null ? null : Math.round(num(row.active_kcal)), weight_lb: num(row.weight_lb),
  };
  await sql`
    INSERT INTO health_daily (date, steps, sleep_hours, resting_hr, hrv_ms, active_kcal, weight_lb, updated_at)
    VALUES (${date}, ${v.steps}, ${v.sleep_hours}, ${v.resting_hr}, ${v.hrv_ms}, ${v.active_kcal}, ${v.weight_lb}, NOW())
    ON CONFLICT (date) DO UPDATE SET
      steps = COALESCE(EXCLUDED.steps, health_daily.steps),
      sleep_hours = COALESCE(EXCLUDED.sleep_hours, health_daily.sleep_hours),
      resting_hr = COALESCE(EXCLUDED.resting_hr, health_daily.resting_hr),
      hrv_ms = COALESCE(EXCLUDED.hrv_ms, health_daily.hrv_ms),
      active_kcal = COALESCE(EXCLUDED.active_kcal, health_daily.active_kcal),
      weight_lb = COALESCE(EXCLUDED.weight_lb, health_daily.weight_lb),
      updated_at = NOW()`;

  // Fill the existing sleep and weight logs when nothing was entered by hand that day.
  if (v.sleep_hours !== null) {
    await sql`INSERT INTO sleep_logs (date, hours_slept) VALUES (${date}, ${v.sleep_hours}) ON CONFLICT (date) DO NOTHING`;
  }
  if (v.weight_lb !== null) {
    const has = await sql`SELECT 1 FROM body_weight_logs WHERE date = ${date} LIMIT 1`;
    if (!has.length) await sql`INSERT INTO body_weight_logs (date, weight_lb, notes) VALUES (${date}, ${v.weight_lb}, 'Apple Health')`;
  }
  return date;
}

module.exports = async (req, res, sub) => {
  const sql = db();

  if (sub === 'ingest' && req.method === 'POST') {
    const body = req.body;
    const rows = Array.isArray(body) ? body : [body || {}];
    if (rows.length > 60) return res.status(400).json({ error: 'Send at most 60 days at once' });
    const dates = [];
    for (const r of rows) dates.push(await ingestOne(sql, r));
    return res.json({ ok: true, dates });
  }

  if (!sub && req.method === 'GET') {
    const days = Math.min(parseInt(req.query.days) || 30, 365);
    const rows = await sql`SELECT * FROM health_daily WHERE date >= CURRENT_DATE - ${days}::int ORDER BY date DESC`;
    return res.json(rows);
  }

  return res.status(404).json({ error: 'Not found' });
};
