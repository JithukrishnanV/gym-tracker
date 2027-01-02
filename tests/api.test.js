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
const auth = require('../lib/auth');
const { encrypt, decrypt } = require('../lib/crypto');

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
  for (const route of ['home', 'lists', 'week', 'workout', 'money/summary', 'plaid/sync', 'review/generate', 'health', 'init']) {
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
  const w = await call({ route: 'weight', headers: { cookie } });
  assert.strictEqual(w.status, 200);
  assert.ok(!('access-control-allow-origin' in w.headers), 'wildcard CORS stripped');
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
  const money = require('../lib/handlers/money');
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

test('payday countdown steps every 14 days from a known payday', () => {
  const { nextPayday } = require('../lib/handlers/home');
  assert.deepStrictEqual(nextPayday('2026-11-20', 14, '2027-01-01'), { date: '2027-01-01', inDays: 0 });
  assert.deepStrictEqual(nextPayday('2026-11-20', 14, '2027-01-02'), { date: '2027-01-15', inDays: 13 });
  assert.deepStrictEqual(nextPayday('2026-11-20', 14, '2027-01-12'), { date: '2027-01-15', inDays: 3 });
  assert.deepStrictEqual(nextPayday('2027-02-01', 14, '2027-01-12'), { date: '2027-02-01', inDays: 20 });
  assert.strictEqual(nextPayday('bad', 14, '2027-01-12'), null);
});

test('workout toggle rejects unknown types and maps soccer to football', async () => {
  const cookie = await sessionCookie();
  const h = { cookie, 'x-trackr': '1' };
  assert.strictEqual((await call({ route: 'workout', method: 'POST', headers: h, body: { date: '2027-01-05', type: 'yoga-dance', on: true } })).status, 400);
  queries.length = 0;
  const r = await call({ route: 'workout', method: 'POST', headers: h, body: { date: '2027-01-05', type: 'soccer', on: true } });
  assert.strictEqual(r.status, 200);
  assert.ok(queries.some(q => /INSERT INTO activity_logs/.test(q.text) && q.values.includes('football')));
});

test('lists reject unknown actions and empty items', async () => {
  const cookie = await sessionCookie();
  const h = { cookie, 'x-trackr': '1' };
  assert.strictEqual((await call({ route: 'lists', method: 'POST', headers: h, body: { action: 'dropTables' } })).status, 400);
  assert.strictEqual((await call({ route: 'lists', method: 'POST', headers: h, body: { action: 'addItem', list_id: 1, text: '   ' } })).status, 400);
  assert.strictEqual((await call({ route: 'lists', method: 'POST', headers: h, body: { action: 'addItem', list_id: 1, text: 'Learn Clair de Lune intro' } })).status, 200);
});

test('loan payment needs the remaining balance in rupees', async () => {
  const cookie = await sessionCookie();
  const h = { cookie, 'x-trackr': '1' };
  assert.strictEqual((await call({ route: 'money/loan', method: 'POST', headers: h, body: { paid_inr: 100000 } })).status, 400);
  queries.length = 0;
  const r = await call({ route: 'money/loan', method: 'POST', headers: h, body: { date: '2027-01-15', paid_inr: '3,75,000', remaining_inr: 1450000 } });
  assert.strictEqual(r.status, 200);
  const ins = queries.find(q => /INSERT INTO loan_payments/.test(q.text));
  assert.deepStrictEqual(ins.values, ['2027-01-15', 375000, 1450000]);
});

test('insights: weight trend projects the target date', () => {
  const { buildInsights } = require('../lib/handlers/insights');
  const weights = [];
  for (let i = 0; i <= 28; i += 2) { // +0.5 lb a week
    const d = new Date(Date.parse('2027-02-01T12:00:00Z') - (28 - i) * 864e5).toISOString().slice(0, 10);
    weights.push({ date: d, lb: 150 + i * (0.5 / 7) });
  }
  const out = buildInsights({
    today: '2027-02-01', settings: { weightTargetLb: 160, workoutsTarget: 4 },
    weights, workouts: [], food: [], loan: [], lists: [], week: {}, screen: [],
    money: { hasBanks: false },
  });
  const w = out.find(x => x.area === 'Weight' && /Gaining/.test(x.title));
  assert.ok(w, JSON.stringify(out));
  assert.match(w.title, /0\.5 lb a week/);
  assert.ok(out.some(x => x.area === 'Workouts' && /days since the last workout/.test(x.title)));
  assert.strictEqual(out[0].tone, 'warn'); // warnings first
});

test('insights: flags a list due soon and an unset Saturday plan on Thursday', () => {
  const { buildInsights } = require('../lib/handlers/insights');
  const out = buildInsights({
    today: '2027-02-18', settings: {}, weights: [], workouts: [], food: [], loan: [], screen: [],
    lists: [{ name: 'Piano', goal: 'One piece', target_date: '2027-02-28', undone: 2 }],
    week: { saturdayPlan: '' }, money: { hasBanks: false },
  });
  assert.ok(out.some(x => x.title === 'Piano: 10 days left, 2 items open'));
  assert.ok(out.some(x => x.area === 'Weekend'));
});

test('insights: loan payoff pace from rupee payments', () => {
  const { buildInsights } = require('../lib/handlers/insights');
  const out = buildInsights({
    today: '2027-03-01', settings: {}, weights: [], workouts: [], food: [], lists: [], week: {}, screen: [],
    loan: [{ date: '2027-01-01', paidInr: 375000, remainingInr: 1450000 }, { date: '2027-02-01', paidInr: 375000, remainingInr: 1075000 }],
    money: { hasBanks: false },
  });
  assert.ok(out.some(x => x.area === 'Loan' && /a month/.test(x.title)), JSON.stringify(out));
});
