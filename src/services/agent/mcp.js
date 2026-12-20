'use strict';
/** Plugins: a small MCP client over stdio (JSON-RPC, one message per line). Local version only. */
const { spawn } = require('child_process'); const { safeEnv, kill } = require('./shell');
async function connect({ command, env = {}, cwd }) {
  const p = spawn(command, { shell: true, cwd, env: safeEnv(env), windowsHide: true, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '', id = 0, err = '', dead = null; const wait = new Map();
  const fail = (m) => { dead = m; for (const w of wait.values()) w.rej(new Error(m)); wait.clear(); };
  p.stderr.on('data', (d) => { err = (err + d).slice(-800); }); p.on('error', (e) => fail(e.message)); p.on('close', () => fail('Plugin stopped. ' + err.trim().slice(-300))); p.stdin.on('error', () => {});
  p.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!l) continue; let j; try { j = JSON.parse(l); } catch { continue; }
    if (j.id !== undefined && j.method) { p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: j.id, ...(j.method === 'ping' ? { result: {} } : { error: { code: -32601, message: 'Not supported' } }) }) + '\n'); continue; }
    const w = wait.get(j.id); if (w) { wait.delete(j.id); if (j.error) w.rej(new Error(j.error.message)); else w.res(j.result); } } });
  const call = (method, params, ms = 60000) => new Promise((res, rej) => { if (dead) return rej(new Error(dead)); const n = ++id; const t = setTimeout(() => { wait.delete(n); rej(new Error('Plugin did not answer in time. ' + err.trim().slice(-200))); }, ms); wait.set(n, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } }); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n'); });
  try { await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'maxmind', version: '4.0.0' } }, 90000); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    const tools = ((await call('tools/list', {})).tools || []).slice(0, 60);
    return { tools, close: () => kill(p), call: async (name, args) => { const r = await call('tools/call', { name, arguments: args }, 120000); const c = r.content || []; return { text: c.map((x) => x.text || (x.type !== 'image' ? `[${x.type}]` : '')).filter(Boolean).join('\n') || (r.structuredContent ? JSON.stringify(r.structuredContent) : ''), image: (c.find((x) => x.type === 'image') || null), isError: !!r.isError }; } };
  } catch (e) { kill(p); throw e; }
}
module.exports = { connect };
