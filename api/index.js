// api/index.js — the app's only serverless function. vercel.json rewrites /api/<route> here.
// One function keeps the project under the Hobby plan's 12-function limit and puts
// authentication in one place.
const { hasSession, hasBearer } = require('../lib/auth');

const routes = {
  // existing tracker endpoints
  today: require('../lib/handlers/today'),
  logs: require('../lib/handlers/logs'),
  weight: require('../lib/handlers/weight'),
  activities: require('../lib/handlers/activities'),
  food: require('../lib/handlers/food'),
  sleep: require('../lib/handlers/sleep'),
  notes: require('../lib/handlers/notes'),
  routine: require('../lib/handlers/routine'),
  stats: require('../lib/handlers/stats'),
  insights: require('../lib/handlers/insights'),
  init: require('../lib/handlers/init'),
  // life tracker additions
  auth: require('../lib/handlers/auth'),
  settings: require('../lib/handlers/settings'),
  plaid: require('../lib/handlers/plaid'),
  money: require('../lib/handlers/money'),
  health: require('../lib/handlers/health'),
  screentime: require('../lib/handlers/screentime'),
  review: require('../lib/handlers/review'),
};

// Requests that may arrive without the browser session:
const PUBLIC = new Set(['auth/login', 'auth/me', 'auth/logout']);
const INGEST = new Set(['health/ingest']);             // iPhone Shortcut, Bearer INGEST_TOKEN
const CRON = new Set(['plaid/sync', 'review/generate']); // Vercel Cron, Bearer CRON_SECRET

module.exports = async (req, res) => {
  // Same-origin app: drop the wildcard CORS headers the older handlers set.
  const setHeader = res.setHeader.bind(res);
  res.setHeader = (name, value) => (/^access-control-/i.test(name) ? res : setHeader(name, value));
  setHeader('Cache-Control', 'no-store');

  const path = String(req.query.route || '').replace(/^\/+|\/+$/g, '');
  const [name, ...rest] = path.split('/');
  const sub = rest.join('/');
  const handler = routes[name];
  if (!handler) return res.status(404).json({ error: 'Not found' });

  const key = sub ? `${name}/${sub}` : name;
  const allowed =
    PUBLIC.has(key) ||
    (INGEST.has(key) && hasBearer(req, 'INGEST_TOKEN')) ||
    (CRON.has(key) && hasBearer(req, 'CRON_SECRET')) ||
    hasSession(req);
  if (!allowed) return res.status(401).json({ error: 'Not signed in' });

  // Browser writes must carry the app's header, which other sites cannot send cross-origin.
  const fromMachine = hasBearer(req, 'INGEST_TOKEN') || hasBearer(req, 'CRON_SECRET');
  if (req.method !== 'GET' && !fromMachine && !PUBLIC.has(key) && req.headers['x-trackr'] !== '1') {
    return res.status(403).json({ error: 'Missing app header' });
  }

  delete req.query.route;
  try {
    return await handler(req, res, sub);
  } catch (err) {
    console.error(`[${key}]`, err);
    return res.status(err.status && err.status < 500 ? err.status : 500).json({ error: err.message || 'Server error' });
  }
};
