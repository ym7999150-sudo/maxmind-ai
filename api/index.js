'use strict';
/**
 * Vercel entry: every /api/* request is rewritten here (see vercel.json); static files in public/ are served by the CDN.
 * The Express app is created once per instance and reused across invocations. If required secrets are missing, a friendly
 * bilingual setup page is served instead of crashing, with freshly generated values the owner can paste into Vercel.
 */
const crypto = require('crypto');
const { loadEnv } = require('../src/env');

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function setupPage(problems) {
  const enc = crypto.randomBytes(32).toString('base64'), auth = crypto.randomBytes(48).toString('base64url');
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>MAXMIND AI — Setup</title><style>body{margin:0;font:15px/1.7 system-ui,"Segoe UI",Tahoma,sans-serif;background:#0b0c15;color:#ecedf5}main{max-width:760px;margin:0 auto;padding:40px 22px}
h1{font-size:26px;margin:0 0 6px}h2{font-size:17px;margin:28px 0 8px}.card{background:#141621;border:1px solid rgba(255,255,255,.1);border-radius:14px;padding:18px 20px;margin:14px 0}
code,pre{font-family:ui-monospace,Consolas,monospace;direction:ltr;text-align:left}pre{background:#0c0d17;border:1px solid rgba(255,255,255,.08);border-radius:10px;padding:12px;overflow:auto;white-space:pre-wrap;word-break:break-all}
.en{direction:ltr;text-align:left;color:#b8bbcd}.muted{color:#9296ad}.bad{color:#f87171}li{margin:4px 0}</style></head><body><main>
<h1>⚙️ إعداد MAXMIND AI</h1><p class="muted">التطبيق اتنشر على Vercel بنجاح، فاضل خطوة واحدة: إضافة متغيرين سريين.</p>
<div class="card"><b class="bad">الناقص:</b><ul>${problems.map((p) => `<li class="en">${esc(p)}</li>`).join('')}</ul></div>
<h2>1) افتح Vercel ← مشروعك ← Settings ← Environment Variables وأضف:</h2>
<pre>ENCRYPTION_KEY=${enc}\nAUTH_SECRET=${auth}</pre>
<p class="muted">القيم دي اتولّدت عشوائياً دلوقتي ومش محفوظة في أي مكان. احتفظ بنسخة من ENCRYPTION_KEY: لو ضاع، مفاتيح الـ API المحفوظة مش هتتفك.</p>
<h2>2) اربط قاعدة بيانات Postgres (عشان بياناتك تفضل محفوظة)</h2>
<p>من Vercel ← Storage (أو Marketplace) اختار <b>Neon</b> واربطه بالمشروع؛ هيضيف <code>DATABASE_URL</code> تلقائياً.</p>
<h2>3) اعمل Redeploy</h2><p>Deployments ← آخر نسخة ← Redeploy. بعدها ادخل بـ <code>admin</code> / <code>MaxMind AI 2026</code> وهيطلب منك تغيّر كلمة المرور.</p>
<hr style="border:0;border-top:1px solid rgba(255,255,255,.1);margin:30px 0"><div class="en"><h2>Setup (English)</h2><ol>
<li>Vercel → Project → Settings → Environment Variables: add <code>ENCRYPTION_KEY</code> and <code>AUTH_SECRET</code> (values above, generated just now, not stored anywhere). Back up ENCRYPTION_KEY.</li>
<li>Connect a Postgres database (Vercel Storage / Marketplace → Neon). It sets <code>DATABASE_URL</code>.</li><li>Redeploy, then sign in as <code>admin</code> / <code>MaxMind AI 2026</code> (you will be asked to change it).</li></ol></div>
</main></body></html>`;
}

function createHandler(env = process.env) {
  let cfg;
  try { cfg = loadEnv({ overrides: env === process.env ? {} : env }); }
  catch (e) {
    const problems = String(e.message).split('\n').slice(1).map((l) => l.replace(/^\s*-\s*/, '')).filter(Boolean);
    return (req, res) => {
      const url = req.url || '/';
      if (url.startsWith('/api/')) { res.statusCode = 503; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); return res.end(JSON.stringify({ error: { code: 'SETUP_REQUIRED', message: 'Server setup required: ' + problems.join(' '), missing: problems.map((p) => p.split(' ')[0]) } })); }
      res.statusCode = 503; res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.end(setupPage(problems));
    };
  }
  const { createApp } = require('../src/app');
  return createApp(cfg).app;
}
let handler;
module.exports = (req, res) => { if (!handler) handler = createHandler(); return handler(req, res); };
module.exports.createHandler = createHandler;
