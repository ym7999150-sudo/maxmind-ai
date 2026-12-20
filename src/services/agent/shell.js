'use strict';
const { spawn } = require('child_process');
const WIN = process.platform === 'win32';
/** The agent's commands never see MAXMIND's own secrets. */
function safeEnv(extra) { const e = { ...process.env, ...extra }; for (const k of Object.keys(e)) if (/^(ENCRYPTION_KEY|AUTH_SECRET|DATABASE_URL|POSTGRES_URL|NEON_DATABASE_URL|CRON_SECRET|MAXCODER_TOKEN)$/i.test(k)) delete e[k]; return e; }
function kill(p) { if (!p.pid) return; if (WIN) spawn('taskkill', ['/PID', String(p.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => {}); else { try { process.kill(-p.pid, 'SIGKILL'); } catch { p.kill('SIGKILL'); } } }
const psArgs = (script) => ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from("$ProgressPreference='SilentlyContinue';[Console]::OutputEncoding=[Text.Encoding]::UTF8;" + script, 'utf16le').toString('base64')];
function run(command, { cwd, timeoutMs = 120000, signal, env, max = 30000 } = {}) {
  return new Promise((resolve) => {
    const p = WIN ? spawn('powershell.exe', psArgs(command + '\nif ($LASTEXITCODE) { exit $LASTEXITCODE }'), { cwd, env: safeEnv(env), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }) : spawn('sh', ['-c', command], { cwd, env: safeEnv(env), detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', cut = false, why = null; const keep = (b) => { out += b.toString('utf8'); if (out.length > max) { out = out.slice(0, max / 3) + '\n…\n' + out.slice(-max / 2); cut = true; } };
    p.stdout.on('data', keep); p.stderr.on('data', keep);
    const stop = (w) => { why = w; kill(p); }; const onAbort = () => stop('stopped by the user'); const t = setTimeout(() => stop(`timed out after ${Math.round(timeoutMs / 1000)}s`), timeoutMs);
    if (signal) { if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true }); }
    const end = (code, err) => { clearTimeout(t); if (signal) signal.removeEventListener('abort', onAbort); resolve({ code, output: (err ? String(err.message) : out).trim(), note: why, cut }); };
    p.on('error', (e) => end(-1, e)); p.on('close', (c) => end(c));
  });
}
module.exports = { run, psArgs, safeEnv, kill, WIN };
