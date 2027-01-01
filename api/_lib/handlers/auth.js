// api/_lib/handlers/auth.js — login / logout / session check
const { safeEqual, setSessionCookie, clearSessionCookie, hasSession } = require('../auth');

module.exports = async (req, res, sub) => {
  if (sub === 'me' && req.method === 'GET') {
    return hasSession(req) ? res.json({ ok: true }) : res.status(401).json({ error: 'Not signed in' });
  }

  if (sub === 'login' && req.method === 'POST') {
    const expected = process.env.APP_PASSWORD;
    if (!expected) return res.status(500).json({ error: 'APP_PASSWORD is not set on the server' });
    const { password } = req.body || {};
    if (!password || !safeEqual(password, expected)) {
      await new Promise(r => setTimeout(r, 1000)); // slow down guessing
      return res.status(401).json({ error: 'Wrong password' });
    }
    setSessionCookie(res);
    return res.json({ ok: true });
  }

  if (sub === 'logout' && req.method === 'POST') {
    clearSessionCookie(res);
    return res.json({ ok: true });
  }

  return res.status(404).json({ error: 'Not found' });
};
