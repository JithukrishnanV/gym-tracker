// api/index.js — the app's only serverless function. vercel.json rewrites /api/<route> here.
// One function keeps the project under the Hobby plan's 12-function limit and puts
// authentication in one place.
const { hasSession, hasBearer } = require('./_lib/auth');

const routes = {
  // existing tracker endpoints
  today: require('./_lib/handlers/today'),
  logs: require('./_lib/handlers/logs'),
  weight: require('./_lib/handlers/weight'),
  activities: require('./_lib/handlers/activities'),
  food: require('./_lib/handlers/food'),
  sleep: require('./_lib/handlers/sleep'),
  notes: require('./_lib/handlers/notes'),
  routine: require('./_lib/handlers/routine'),
  stats: require('./_lib/handlers/stats'),
  insights: require('./_lib/handlers/insights'),
  init: require('./_lib/handlers/init'),
  // life tracker additions
  auth: require('./_lib/handlers/auth'),
  settings: require('./_lib/handlers/settings'),
  plaid: require('./_lib/handlers/plaid'),
  money: require('./_lib/handlers/money'),
  health: require('./_lib/handlers/health'),
  screentime: require('./_lib/handlers/screentime'),
  review: require('./_lib/handlers/review'),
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
