// api/_lib/db.js — shared Neon client and helpers
const { neon } = require('@neondatabase/serverless');

let _sql = null;
function db() {
  if (!_sql) _sql = neon(process.env.DATABASE_URL);
  return _sql;
}

// Local calendar date (YYYY-MM-DD) in the app's time zone, not UTC.
function localDate(d = new Date(), tz = process.env.APP_TZ || 'America/Los_Angeles') {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = parseFloat(String(v).replace(/[^0-9.\-]/g, ''));
  return Number.isFinite(n) ? n : null;
}

async function getSettings(sql) {
  const rows = await sql`SELECT key, value FROM app_settings`;
  const out = {};
  rows.forEach(r => { out[r.key] = r.value; });
  return out;
}

module.exports = { db, localDate, num, getSettings };
