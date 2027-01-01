// tests/api.test.js — run with: node --test tests/
// Database calls are mocked; this checks routing, access control, sessions, encryption and parsing.
const test = require('node:test');
const assert = require('node:assert');
const Module = require('module');

process.env.SESSION_SECRET = 'x'.repeat(40);
process.env.APP_PASSWORD = 'correct horse';
process.env.INGEST_TOKEN = 'ingest-token-123';
process.env.CRON_SECRET = 'cron-secret-456';
process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');

// Fake Neon: records every query and returns [] (or canned rows by keyword).
const queries = [];
const fakeSql = (strings, ...values) => {
  const text = strings.join('?');
  queries.push({ text, values });
  if (/FROM app_settings/.test(text)) return Promise.resolve([]);
  return Promise.resolve([]);
};
const origLoad = Module._load;
Module._load = function (req, ...rest) {
  if (req === '@neondatabase/serverless') return { neon: () => fakeSql };
  return origLoad.call(this, req, ...rest);
};

const router = require('../api/index');
const auth = require('../api/_lib/auth');
const { encrypt, decrypt } = require('../api/_lib/crypto');

function call({ route, method = 'GET', headers = {}, body, query = {} }) {
  return new Promise(resolve => {
    const res = {
      statusCode: 200, headers: {},
      setHeader(k, v) { this.headers[k.toLowerCase()] = v; return this; },
      status(c) { this.statusCode = c; return this; },
      json(o) { resolve({ status: this.statusCode, body: o, headers: this.headers }); return this; },
      end() { resolve({ status: this.statusCode, headers: this.headers }); return this; },
    };
    router({ method, headers, body, query: { route, ...query }, url: '/api/' + route }, res);
  });
}

async function sessionCookie() {
  const r = await call({ route: 'auth/login', method: 'POST', body: { password: 'correct horse' } });
  assert.strictEqual(r.status, 200);
  return r.headers['set-cookie'].split(';')[0];
}

test('unknown route is 404', async () => {
  assert.strictEqual((await call({ route: 'nope' })).status, 404);
});

test('data routes need a session', async () => {
  for (const route of ['today', 'money/summary', 'plaid/sync', 'review/generate', 'health', 'init']) {
    assert.strictEqual((await call({ route, query: { date: '2027-01-05' } })).status, 401, route);
  }
});

test('wrong password is refused', async () => {
  const r = await call({ route: 'auth/login', method: 'POST', body: { password: 'nope' } });
  assert.strictEqual(r.status, 401);
  assert.ok(!r.headers['set-cookie']);
});

test('login sets a secure HttpOnly cookie that opens data routes', async () => {
  const r = await call({ route: 'auth/login', method: 'POST', body: { password: 'correct horse' } });
  const c = r.headers['set-cookie'];
  assert.match(c, /HttpOnly/); assert.match(c, /Secure/); assert.match(c, /SameSite=Strict/);
  const cookie = c.split(';')[0];
  const me = await call({ route: 'auth/me', headers: { cookie } });
  assert.strictEqual(me.status, 200);
  const today = await call({ route: 'today', headers: { cookie }, query: { date: '2027-01-05' } });
  assert.strictEqual(today.status, 200);
  assert.ok(!('access-control-allow-origin' in today.headers), 'wildcard CORS stripped');
});

test('tampered cookie is refused', async () => {
  const cookie = (await sessionCookie()).replace(/.$/, c => (c === 'A' ? 'B' : 'A'));
  assert.strictEqual((await call({ route: 'auth/me', headers: { cookie } })).status, 401);
});

test('browser writes need the app header', async () => {
  const cookie = await sessionCookie();
  const noHdr = await call({ route: 'screentime', method: 'POST', headers: { cookie }, body: { week_start: '2027-01-04', avg_minutes: 300 } });
  assert.strictEqual(noHdr.status, 403);
  const ok = await call({ route: 'screentime', method: 'POST', headers: { cookie, 'x-trackr': '1' }, body: { week_start: '2027-01-04', avg_minutes: 300 } });
  assert.strictEqual(ok.status, 200);
});

test('health ingest takes only the ingest token', async () => {
  const body = { date: '2027-01-05', steps: '8,412', sleep_hours: '7.25', weight_lb: 151.2 };
  assert.strictEqual((await call({ route: 'health/ingest', method: 'POST', body })).status, 401);
  assert.strictEqual((await call({ route: 'health/ingest', method: 'POST', body, headers: { authorization: 'Bearer cron-secret-456' } })).status, 401);
  queries.length = 0;
  const r = await call({ route: 'health/ingest', method: 'POST', body, headers: { authorization: 'Bearer ingest-token-123' } });
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(r.body.dates, ['2027-01-05']);
  const ins = queries.find(q => /INSERT INTO health_daily/.test(q.text));
  assert.strictEqual(ins.values[1], 8412); // "8,412" parsed and rounded
  assert.strictEqual(ins.values[2], 7.25);
  // the ingest token must not open anything else
  assert.strictEqual((await call({ route: 'money/summary', headers: { authorization: 'Bearer ingest-token-123' } })).status, 401);
});

test('cron secret opens only the cron routes', async () => {
  const h = { authorization: 'Bearer cron-secret-456' };
  assert.strictEqual((await call({ route: 'plaid/sync', headers: h })).status, 200);
  assert.strictEqual((await call({ route: 'money/summary', headers: h })).status, 401);
});

test('access tokens round-trip through AES-GCM and detect tampering', () => {
  const blob = encrypt('access-sandbox-abc');
  assert.notStrictEqual(blob, 'access-sandbox-abc');
  assert.strictEqual(decrypt(blob), 'access-sandbox-abc');
  const [iv, tag, data] = blob.split('.');
  const bad = [iv, tag, Buffer.from('zz' + data).toString('base64')].join('.');
  assert.throws(() => decrypt(bad));
});

test('week starts on Monday', () => {
  const money = require('../api/_lib/handlers/money');
  assert.strictEqual(money.weekStart('2027-01-07'), '2027-01-04'); // Thursday
  assert.strictEqual(money.weekStart('2027-01-10'), '2027-01-04'); // Sunday
  assert.strictEqual(money.weekStart('2027-01-04'), '2027-01-04'); // Monday
});

test('missing SESSION_SECRET fails closed', () => {
  const saved = process.env.SESSION_SECRET;
  delete process.env.SESSION_SECRET;
  assert.strictEqual(auth.hasSession({ headers: { cookie: 'lt_session=a.b' } }), false);
  process.env.SESSION_SECRET = saved;
});
