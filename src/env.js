'use strict';
const fs = require('fs');
const path = require('path');

/** Loads .env (no dependency) and validates required variables with actionable errors. */
function loadDotenv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/); if (!m || line.trim().startsWith('#')) continue;
    if (process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
function loadEnv({ root = path.join(__dirname, '..'), overrides = {} } = {}) {
  const home = path.resolve(process.env.MAXMIND_HOME || root); // user data (.env, database, projects); the desktop build keeps it outside the app folder
  loadDotenv(path.join(home, '.env'));
  const e = { ...process.env, ...overrides };
  const errors = [];
  const isProd = e.NODE_ENV === 'production';
  let encKey = null;
  if (!e.ENCRYPTION_KEY) errors.push('ENCRYPTION_KEY is missing. Generate one: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'base64\'))"  (or run: npm run setup)');
  else { encKey = Buffer.from(e.ENCRYPTION_KEY, 'base64'); if (encKey.length !== 32) errors.push('ENCRYPTION_KEY must be 32 random bytes, base64-encoded (got ' + encKey.length + ' bytes).'); }
  if (!e.AUTH_SECRET || e.AUTH_SECRET.length < 32) errors.push('AUTH_SECRET is missing or shorter than 32 characters. Run: npm run setup');
  const mock = e.DEV_MOCK === '1';
  if (mock && isProd) errors.push('DEV_MOCK=1 is not allowed when NODE_ENV=production (mock responses must never mix with real ones).');
  if (e.ALLOW_INSECURE_LOCAL === '1' && isProd) errors.push('ALLOW_INSECURE_LOCAL=1 is not allowed in production.');
  const serverless = !!(e.VERCEL || e.AWS_LAMBDA_FUNCTION_NAME || e.SERVERLESS === '1');
  const rawUrl = [e.DATABASE_URL, e.POSTGRES_URL, e.NEON_DATABASE_URL].find((v) => v && String(v).trim()) || '';
  const isPg = /^postgres(ql)?:\/\//i.test(rawUrl);
  let dbUrl, ephemeral = false;
  if (isPg) dbUrl = rawUrl.trim();
  else if (rawUrl) { const p = rawUrl.replace(/^file:/, ''); dbUrl = p === ':memory:' ? ':memory:' : path.resolve(home, p); }
  else if (serverless) { dbUrl = path.join(require('os').tmpdir(), 'maxmind.db'); ephemeral = true; }  // no database attached: works, but resets on cold starts
  else dbUrl = path.resolve(home, 'data/maxmind.db');
  const num = (k, d) => { const v = e[k] === undefined || e[k] === '' ? d : Number(e[k]); if (!Number.isFinite(v)) errors.push(`${k} must be a number`); return v; };
  const uploadMb = serverless ? Math.min(num('MAX_UPLOAD_MB', 3), 3) : num('MAX_UPLOAD_MB', 10); // Vercel caps request bodies at 4.5 MB (base64 adds 33%)
  const cfg = {
    root, home, localTools: !serverless && e.LOCAL_TOOLS !== '0', isProd, mock, serverless, port: num('PORT', 3000), devCode: String(e.MAXMIND_DEV_CODE || '1374'), host: e.HOST || undefined, desktopToken: e.MAXMIND_DESKTOP_TOKEN && e.MAXMIND_DESKTOP_TOKEN.length >= 32 ? e.MAXMIND_DESKTOP_TOKEN : null, idleExitMs: num('MAXMIND_IDLE_EXIT_MINUTES', 0) * 60000, encKey, authSecret: e.AUTH_SECRET,
    dbPath: dbUrl, db: { url: dbUrl, dialect: isPg ? 'postgres' : 'sqlite', ephemeral },
    allowInsecureLocal: e.ALLOW_INSECURE_LOCAL === '1', cookieSecure: e.COOKIE_SECURE ? e.COOKIE_SECURE === '1' : (isProd || serverless),
    cronSecret: e.CRON_SECRET || null,
    healthTtlMs: num('HEALTH_TTL_MINUTES', 30) * 60000, healthMaxModels: num('HEALTHCHECK_MAX_MODELS', 40), maxUploadBytes: uploadMb * 1048576,
    uploadDir: path.resolve(home, e.UPLOAD_DIR || 'data/uploads'), sessionHours: num('SESSION_HOURS', 24 * 7), defaultPassword: 'MaxMind AI 2026',
    // Open access (no password screen) is on until MAXMIND_LOGIN=on brings sign-in back.
    openAccess: e.MAXMIND_LOGIN !== 'on',
    maxcoderPort: num('MAXCODER_PORT', 5055), pythonBin: e.PYTHON_BIN || null,
    localFallback: e.MAXCODER_FALLBACK !== '0'
  };
  if (errors.length) { const err = new Error('Invalid configuration:\n  - ' + errors.join('\n  - ')); err.config = true; throw err; }
  return cfg;
}
module.exports = { loadEnv };
