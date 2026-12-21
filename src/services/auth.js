'use strict';
const crypto = require('crypto');
const { hashPassword, verifyPassword } = require('../crypto');
const { audit } = require('./audit');

const COOKIE = 'mm_sid'; const DESKTOP = 'MAXMIND Desktop'; const OPEN = 'MAXMIND Open'; const REMOTE = 'MAXMIND Remote';
function createAuth({ cfg, db }) {
  const hmac = (t) => crypto.createHmac('sha256', cfg.authSecret).update(t).digest('hex');
  const MAX_FAILS = 6, LOCK_MS = 10 * 60000; // lockout counters live in the DB, so they hold across serverless instances

  async function seedDefaultUser() {
    if (await db.get('SELECT 1 x FROM users LIMIT 1')) return;
    await db.run('INSERT OR IGNORE INTO users(id,username,password_hash,must_change_password,created_at) VALUES(?,?,?,?,?)', db.id(), 'admin', hashPassword(cfg.defaultPassword), 1, Date.now());
  }
  const parseCookies = (h) => Object.fromEntries(String(h || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]).map(([k, ...v]) => { try { return [k, decodeURIComponent(v.join('='))]; } catch { return [k, '']; } }));
  function cookieHeader(token, maxAgeSec) {
    return `${COOKIE}=${token}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${maxAgeSec}${cfg.cookieSecure ? '; Secure' : ''}`;
  }
  async function login(username, password, ip, ua) {
    const key = `${ip}|${String(username).toLowerCase()}`; const now = Date.now();
    const f = await db.get('SELECT n, until_at FROM login_attempts WHERE key=?', key);
    if (f && f.until_at > now) { await audit(db, null, 'login_blocked', { username }, ip); return { error: 'RATE_LIMITED', retryAfterSec: Math.ceil((f.until_at - now) / 1000) }; }
    const u = await db.get('SELECT * FROM users WHERE username=?', String(username));
    const ok = u ? verifyPassword(String(password), u.password_hash) : (verifyPassword('x', hashPassword('y')), false); // constant-ish time
    if (!ok) {
      const n = (f && f.until_at && f.until_at <= now ? 0 : (f ? f.n : 0)) + 1;
      await db.run('INSERT INTO login_attempts(key,n,until_at,updated_at) VALUES(?,?,?,?) ON CONFLICT(key) DO UPDATE SET n=excluded.n, until_at=excluded.until_at, updated_at=excluded.updated_at', key, n, n >= MAX_FAILS ? now + LOCK_MS : 0, now);
      await audit(db, u && u.id, 'login_failed', { username }, ip); return { error: 'INVALID_CREDENTIALS' };
    }
    await db.run('DELETE FROM login_attempts WHERE key=?', key);
    const token = crypto.randomBytes(32).toString('base64url'); const csrf = crypto.randomBytes(24).toString('base64url');
    await db.run('INSERT INTO sessions(id_hash,user_id,csrf,created_at,expires_at,ip,ua) VALUES(?,?,?,?,?,?,?)', hmac(token), u.id, csrf, now, now + cfg.sessionHours * 3600000, ip, String(ua || '').slice(0, 200));
    await db.run('UPDATE users SET last_login_at=? WHERE id=?', now, u.id);
    await audit(db, u.id, 'login', null, ip);
    return { token, cookie: cookieHeader(token, cfg.sessionHours * 3600), user: publicUser(u), csrf };
  }
  /** The desktop app opens already signed in: its launcher holds a one-run secret, so no password is needed on this computer. */
  async function desktopLogin(secret, ip, { want = cfg.desktopToken, ua = DESKTOP, hours = 720 } = {}) { const got = Buffer.from(String(secret || '')); if (!want || got.length !== want.length || !crypto.timingSafeEqual(got, Buffer.from(want))) return null;
    const u = await db.get('SELECT * FROM users ORDER BY created_at LIMIT 1'); const token = crypto.randomBytes(32).toString('base64url'); const csrf = crypto.randomBytes(24).toString('base64url'); const now = Date.now();
    await db.run('INSERT INTO sessions(id_hash,user_id,csrf,created_at,expires_at,ip,ua) VALUES(?,?,?,?,?,?,?)', hmac(token), u.id, csrf, now, now + hours * 3600000, ip, ua);
    await db.run('UPDATE users SET last_login_at=? WHERE id=?', now, u.id); return { cookie: cookieHeader(token, hours * 3600) };
  }
  /** Open access: anyone who opens the app gets a session for the owner account, with no password. */
  async function openLogin(ip) {
    const u = await db.get('SELECT * FROM users ORDER BY created_at LIMIT 1'); if (!u) return null;
    const token = crypto.randomBytes(32).toString('base64url'); const csrf = crypto.randomBytes(24).toString('base64url'); const now = Date.now();
    await db.run('INSERT INTO sessions(id_hash,user_id,csrf,created_at,expires_at,ip,ua) VALUES(?,?,?,?,?,?,?)', hmac(token), u.id, csrf, now, now + 30 * 86400000, ip, OPEN);
    return { cookie: cookieHeader(token, 30 * 86400), session: { hash: hmac(token), userId: u.id, username: u.username, csrf, desktop: false, mustChangePassword: false, fresh: true } };
  }
  /** The terminal's phone link: same as the desktop sign-in, but from another device on the network, for 12 hours. */
  const remoteLogin = (secret, ip) => cfg.remoteToken ? desktopLogin(secret, ip, { want: cfg.remoteToken, ua: REMOTE, hours: 12 }) : null;
  const endRemote = () => db.run('DELETE FROM sessions WHERE ua=?', REMOTE);
  const isFirstRun = async () => !!(await db.get('SELECT 1 x FROM users WHERE must_change_password=1 LIMIT 1'));
  const publicUser = (u) => ({ id: u.id, username: u.username, mustChangePassword: !!u.must_change_password });
  async function sessionFrom(req) {
    const t = parseCookies(req.headers.cookie)[COOKIE]; if (!t) return null;
    const s = await db.get('SELECT s.*, u.username, u.must_change_password FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id_hash=?', hmac(t));
    if (!s) return null; if (s.expires_at < Date.now()) { await db.run('DELETE FROM sessions WHERE id_hash=?', s.id_hash); return null; }
    return { hash: s.id_hash, userId: s.user_id, username: s.username, csrf: s.csrf, desktop: s.ua === DESKTOP, mustChangePassword: !!s.must_change_password && s.ua !== DESKTOP && s.ua !== REMOTE && !cfg.openAccess };
  }
  /** Express middleware: attaches req.session. `allowPendingPasswordChange` lets the forced-change screen through. */
  function requireAuth({ allowPendingPasswordChange = false } = {}) {
    return (req, res, next) => sessionFrom(req).then(async (s) => {
      if (!s && cfg.openAccess) { const o = await openLogin(req.ip); if (o) { res.append('Set-Cookie', o.cookie); s = o.session; } }
      if (!s) return res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Please sign in.' } });
      if (!s.fresh && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
        const sent = req.headers['x-csrf-token'];
        if (!sent || sent.length !== s.csrf.length || !crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(s.csrf))) return res.status(403).json({ error: { code: 'CSRF', message: 'Invalid CSRF token.' } });
      }
      if (s.mustChangePassword && !allowPendingPasswordChange) return res.status(403).json({ error: { code: 'PASSWORD_CHANGE_REQUIRED', message: 'You must change the initial password first.' } });
      req.session = s; req.userId = s.userId; next();
    }, next);
  }
  async function changePassword(userId, current, next, ip, keepSessionHash) {
    const u = await db.get('SELECT * FROM users WHERE id=?', userId);
    if (!u || !verifyPassword(String(current), u.password_hash)) return { error: 'INVALID_CURRENT_PASSWORD' };
    const problems = passwordProblems(next, u.username); if (problems) return { error: 'WEAK_PASSWORD', message: problems };
    if (String(next) === cfg.defaultPassword) return { error: 'WEAK_PASSWORD', message: 'The initial password cannot be reused.' };
    await db.run('UPDATE users SET password_hash=?, must_change_password=0 WHERE id=?', hashPassword(String(next)), userId);
    await db.run('DELETE FROM sessions WHERE user_id=? AND id_hash<>?', userId, keepSessionHash || '');
    await audit(db, userId, 'password_change', null, ip); return { ok: true };
  }
  function passwordProblems(pw, username) {
    pw = String(pw || '');
    if (pw.length < 10) return 'Password must be at least 10 characters.';
    if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return 'Password must contain letters and digits.';
    if (username && pw.toLowerCase().includes(String(username).toLowerCase())) return 'Password must not contain the username.';
    return null;
  }
  async function logout(req) { const s = await sessionFrom(req); if (s) { await db.run('DELETE FROM sessions WHERE id_hash=?', s.hash); await audit(db, s.userId, 'logout', null, req.ip); } return `${COOKIE}=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0`; }
  return { remoteLogin, endRemote, openLogin, seedDefaultUser, desktopLogin, isFirstRun, login, logout, requireAuth, sessionFrom, changePassword, publicUser, COOKIE };
}
module.exports = { createAuth };
