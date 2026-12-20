'use strict';
/** Creates .env with fresh random secrets on first run. Never overwrites an existing .env. Skipped on serverless hosts (use their env vars). */
const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const file = path.join(process.env.MAXMIND_HOME || path.join(__dirname, '..'), '.env'); fs.mkdirSync(path.dirname(file), { recursive: true });
if (process.env.VERCEL) { /* Vercel: secrets come from Project → Settings → Environment Variables */ }
else if (fs.existsSync(file)) console.log('.env already exists — left untouched.');
else {
  const ex = fs.readFileSync(path.join(__dirname, '..', '.env.example'), 'utf8')
    .replace(/^ENCRYPTION_KEY=.*$/m, 'ENCRYPTION_KEY=' + crypto.randomBytes(32).toString('base64'))
    .replace(/^AUTH_SECRET=.*$/m, 'AUTH_SECRET=' + crypto.randomBytes(48).toString('base64url'));
  fs.writeFileSync(file, ex, { mode: 0o600 });
  console.log('Created .env with newly generated ENCRYPTION_KEY and AUTH_SECRET. Back them up: losing ENCRYPTION_KEY makes saved API keys unrecoverable.');
}
