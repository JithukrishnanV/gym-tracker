// api/_lib/plaid.js — minimal Plaid REST client (no SDK needed)
const HOSTS = {
  sandbox: 'https://sandbox.plaid.com',
  production: 'https://production.plaid.com',
};

async function plaid(path, body) {
  const env = process.env.PLAID_ENV || 'sandbox';
  const host = HOSTS[env];
  if (!host) throw new Error('PLAID_ENV must be sandbox or production');
  if (!process.env.PLAID_CLIENT_ID || !process.env.PLAID_SECRET) throw new Error('PLAID_CLIENT_ID and PLAID_SECRET must be set');

  const r = await fetch(host + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_id: process.env.PLAID_CLIENT_ID, secret: process.env.PLAID_SECRET, ...body }),
  });
  const data = await r.json();
  if (!r.ok) {
    const err = new Error(data.error_message || 'Plaid error');
    err.plaidCode = data.error_code;
    err.status = r.status;
    throw err;
  }
  return data;
}

module.exports = { plaid };
