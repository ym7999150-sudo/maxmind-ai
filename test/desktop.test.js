'use strict';
process.env.MAXMIND_NO_GPU = '1'; // the size choice below must not depend on this machine's graphics card
const test = require('node:test'); const assert = require('node:assert/strict'); const http = require('http'); const crypto = require('crypto');
const { startApp, readyClient } = require('./helpers');

test('first run: the login page gets the initial password to copy; it disappears once changed', async (t) => {
  const app = await startApp(); t.after(() => app.close());
  let m = await (await fetch(app.base + '/api/meta')).json(); assert.equal(m.firstRun, true); assert.equal(m.defaultPassword, 'MaxMind AI 2026');
  await readyClient(app.base); m = await (await fetch(app.base + '/api/meta')).json(); assert.equal(m.firstRun, false); assert.equal(m.defaultPassword, undefined);
});

test('desktop: the launcher secret signs in without a password; a wrong secret does not', async (t) => {
  const tok = crypto.randomBytes(32).toString('hex'); const app = await startApp({ MAXMIND_DESKTOP_TOKEN: tok }); t.after(() => app.close());
  assert.equal((await fetch(`${app.base}/api/auth/desktop?t=${'0'.repeat(64)}`, { redirect: 'manual' })).status, 403);
  const r = await fetch(`${app.base}/api/auth/desktop?t=${tok}&folder=${encodeURIComponent('D:\\MOMO')}`, { redirect: 'manual' }); assert.equal(r.status, 302); assert.equal(r.headers.get('location'), '/#/code?folder=D%3A%5CMOMO');
  const cookie = r.headers.get('set-cookie').split(';')[0]; const me = await (await fetch(app.base + '/api/auth/me', { headers: { cookie } })).json();
  assert.equal(me.user.username, 'admin'); assert.equal(me.user.mustChangePassword, false, 'no password screen in the desktop app');
  assert.equal((await fetch(app.base + '/api/chats', { headers: { cookie } })).status, 200); assert.equal((await (await fetch(app.base + '/api/meta')).json()).desktop, true);
});

test('GitHub: link a token, push a project as one commit (repo created), token never returned', async (t) => {
  const seen = []; const repos = {};
  const gh = http.createServer((q, s) => { let b = ''; q.on('data', (c) => (b += c)); q.on('end', () => {
    const j = b ? JSON.parse(b) : {}; seen.push(`${q.method} ${q.url}`); const send = (code, o) => { s.writeHead(code, { 'Content-Type': 'application/json' }); s.end(JSON.stringify(o)); };
    if (q.headers.authorization !== 'Bearer ghp_' + 'x'.repeat(36)) return send(401, { message: 'Bad credentials' });
    if (q.url === '/user') return send(200, { login: 'momo' });
    if (q.url === '/repos/momo/site' && q.method === 'GET') return repos.site ? send(200, repos.site) : send(404, { message: 'Not Found' });
    if (q.url === '/user/repos' && q.method === 'POST') { repos.site = { private: j.private, default_branch: 'main' }; return send(201, repos.site); }
    if (q.url.endsWith('/git/ref/heads/main')) return send(200, { object: { sha: 'base1' } });
    if (q.url.endsWith('/git/blobs')) return send(201, { sha: 'b' + Buffer.from(j.content, 'base64').length });
    if (q.url.endsWith('/git/trees')) { repos.tree = j.tree; return send(201, { sha: 't1' }); }
    if (q.url.endsWith('/git/commits')) { repos.commit = j; return send(201, { sha: 'c0ffee1234' }); }
    if (q.url.endsWith('/git/refs/heads/main') && q.method === 'PATCH') { repos.ref = j.sha; return send(200, {}); }
    send(404, { message: 'nope ' + q.url });
  }); });
  await new Promise((r) => gh.listen(0, '127.0.0.1', r)); process.env.GITHUB_API_URL = `http://127.0.0.1:${gh.address().port}`;
  const app = await startApp(); delete process.env.GITHUB_API_URL; t.after(async () => { await app.close(); gh.close(); });
  const c = await readyClient(app.base);
  assert.equal((await c.post('/api/github', { token: 'ghp_wrong' + 'y'.repeat(30) })).status, 400);
  const tok = 'ghp_' + 'x'.repeat(36); const l = await c.post('/api/github', { token: tok }); assert.deepEqual(l.json, { connected: true, login: 'momo' });
  const st = await c.get('/api/github'); assert.equal(st.json.login, 'momo'); assert.doesNotMatch(st.text, /ghp_/);
  const p = (await c.post('/api/code/projects', {})).json; await c.put(`/api/code/projects/${p.id}/file`, { path: 'index.html', content: '<h1>hi</h1>' }); await c.put(`/api/code/projects/${p.id}/file`, { path: 'js/a.js', content: 'x' });
  const r = await c.post(`/api/code/projects/${p.id}/github`, { repo: 'site', message: 'first' }); assert.equal(r.status, 200, r.text);
  assert.match(r.json.text, /Pushed 2 files to https:\/\/github.com\/momo\/site\/tree\/main \(commit c0ffee1\). The repository was created as private/);
  assert.deepEqual(repos.tree.map((x) => x.path).sort(), ['index.html', 'js/a.js']); assert.deepEqual(repos.commit.parents, ['base1']); assert.equal(repos.ref, 'c0ffee1234');
  assert.equal((await c.del('/api/github')).json.connected, false); assert.equal((await c.post(`/api/code/projects/${p.id}/github`, { repo: 'site' })).status, 400);
});

test('developer mode: MaxCoder stays locked until the code is entered; settings cannot flip it', async (t) => {
  const app = await startApp(); t.after(() => app.close()); const c = await readyClient(app.base);
  assert.equal((await c.get('/api/trainer/status')).status, 403); assert.equal((await c.put('/api/settings', { dev: { unlocked: true } })).json.dev.unlocked, false);
  assert.equal((await c.post('/api/dev/unlock', { code: '0000' })).status, 403);
  const ok = await c.post('/api/dev/unlock', { code: '1374' }); assert.equal(ok.status, 200); assert.equal(ok.json.dev.unlocked, true);
  assert.notEqual((await c.get('/api/trainer/status')).status, 403); assert.equal((await c.post('/api/dev/lock', {})).json.dev.unlocked, false);
});

test('local Qwen: status, ladder, and Auto picks a small size for small talk and the big one for real code', async (t) => {
  const fs = require('fs'); const os = require('os'); const path = require('path'); const { createLocalLLM } = require('../src/services/local-llm');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-llm-')); t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const l = createLocalLLM({ cfg: { home, serverless: false, localTools: true } }); const s = l.status();
  assert.deepEqual(s.models.map((m) => m.size), ['0.5B', '1.5B', '3B', '4B', '7B']); assert.ok(s.hardware.totalGb > 0); assert.equal(s.models.some((m) => m.installed), false);
  assert.throws(() => l._choose(l.AUTO, 'hi'), /No local Qwen/);
  const md = path.join(home, 'data', 'local-llm', 'models'); fs.mkdirSync(md, { recursive: true }); for (const f of ['qwen2.5-coder-0.5b-instruct-q4_k_m.gguf', 'qwen2.5-coder-1.5b-instruct-q4_k_m.gguf']) fs.writeFileSync(path.join(md, f), 'x');
  assert.equal(l._choose(l.AUTO, 'hello, how are you?').size, '0.5B'); assert.equal(l._choose(l.AUTO, 'Please refactor this function:\n```js\nfunction a(){}\n```').size, os.freemem() + 0.5 * 1024 ** 3 >= 2 * 1024 ** 3 ? '1.5B' : '0.5B');
  const models = await l.adapter.listModels({ apiKey: 'qwen-local' }); assert.deepEqual(models.map((m) => m.modelId), ['qwen2.5-coder-auto', 'qwen2.5-coder-0.5b', 'qwen2.5-coder-1.5b']);
  await assert.rejects(l.adapter.listModels({ apiKey: 'nope' }), /qwen-local/); const app = await startApp({ LOCAL_TOOLS: '0' }); t.after(() => app.close()); const c = await readyClient(app.base);
  assert.equal((await c.get('/api/local')).json.available, false);
});

test('open access: no password screen; the first visit signs in and can write right away', async (t) => {
  const app = await startApp({ MAXMIND_LOGIN: 'off' }); t.after(() => app.close());
  const m = await (await fetch(app.base + '/api/meta')).json(); assert.equal(m.openAccess, true); assert.equal(m.defaultPassword, undefined);
  const r = await fetch(app.base + '/api/auth/me'); assert.equal(r.status, 200); const me = await r.json();
  assert.equal(me.openAccess, true); assert.equal(me.user.mustChangePassword, false);
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const w = await fetch(app.base + '/api/settings', { method: 'PUT', headers: { cookie, 'content-type': 'application/json', 'x-csrf-token': me.csrf }, body: JSON.stringify({ theme: 'dark' }) });
  assert.equal(w.status, 200);
  const bad = await fetch(app.base + '/api/settings', { method: 'PUT', headers: { cookie, 'content-type': 'application/json' }, body: '{}' }); assert.equal(bad.status, 403);
});

test('engines: a running Ollama is found and connected with its models; the phone link signs in only with its secret', async (t) => {
  const fake = http.createServer((q, s) => { s.setHeader('content-type', 'application/json'); if (q.url.endsWith('/models')) return s.end('{"data":[{"id":"llama3.2:1b"},{"id":"qwen2.5:0.5b"}]}'); let b = ''; q.on('data', (c) => (b += c)); q.on('end', () => s.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 } }))); });
  const busy = await new Promise((r) => { fake.once('error', () => r(true)); fake.listen(11434, '127.0.0.1', () => r(false)); }); if (busy) return t.skip('port 11434 is in use');
  const app = await startApp(); t.after(async () => { await app.close(); fake.close(); }); const c = await readyClient(app.base);
  const list = (await c.get('/api/local/engines')).json.engines; const o = list.find((e) => e.id === 'ollama'); assert.ok(o); assert.deepEqual(o.models, ['llama3.2:1b', 'qwen2.5:0.5b']); assert.equal(o.connected, false);
  const r = await c.post('/api/local/engines/ollama/connect', {}); assert.equal(r.status, 200); assert.equal(r.json.models, 2);
  assert.equal((await c.get('/api/local/engines')).json.engines.find((e) => e.id === 'ollama').connected, true);
  const conns = (await c.get('/api/connections')).json.connections; assert.ok(conns.some((x) => x.name === 'Ollama (this computer)' && x.stats.enabled === 2));
  // phone link: no secret set → refused; with the secret → a session
  assert.equal((await fetch(app.base + '/api/auth/remote?t=x'.padEnd(60, 'x'), { redirect: 'manual' })).status, 403);
  app.cfg.remoteToken = 'r'.repeat(48); const ok = await fetch(app.base + '/api/auth/remote?t=' + 'r'.repeat(48), { redirect: 'manual' }); assert.equal(ok.status, 302); assert.match(ok.headers.get('set-cookie'), /mm_sid=/);
  assert.equal((await fetch(app.base + '/api/auth/remote?t=' + 'q'.repeat(48), { redirect: 'manual' })).status, 403);
});

test('voice: with no speech model, the server asks for the free offline engine (desktop) and explains on Vercel', async (t) => {
  const fs = require('fs'); const os = require('os'); const path = require('path');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-stt-')); process.env.MAXMIND_HOME = home; const app = await startApp(); delete process.env.MAXMIND_HOME; t.after(async () => { await app.close(); fs.rmSync(home, { recursive: true, force: true }); });
  const c = await readyClient(app.base); const wav = Buffer.alloc(44 + 3200).toString('base64');
  const st = (await c.get('/api/voice/local')).json; assert.equal(typeof st.available, 'boolean'); assert.equal(st.ready, false);
  const r = await c.post('/api/voice/transcribe', { audioBase64: wav, mime: 'audio/wav', lang: 'ar' });
  if (st.available) { assert.equal(r.status, 409); assert.equal(r.json.error.code, 'STT_INSTALL'); } else assert.equal(r.status, 501);
});

test('voice: a Gemini Flash model turns audio into text (sent as inline audio), and Whisper files are named by their type', async (t) => {
  let seen = null; const srv = http.createServer((q, s) => { let b = ''; q.on('data', (c) => (b += c)); q.on('end', () => { seen = { url: q.url, body: b }; s.setHeader('content-type', 'application/json'); s.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: ' مرحبا يا ماكسي ' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 5, totalTokenCount: 9 } })); }); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r)); t.after(() => srv.close());
  const gemini = require('../packages/providers/src/adapters/gemini');
  const r = await gemini.transcribe({ baseUrl: `http://127.0.0.1:${srv.address().port}/v1beta`, apiKey: 'k'.repeat(20), allowInsecureLocal: true }, { model: 'gemini-2.5-flash', audio: Buffer.from('RIFFxxxxWAVE'), mime: 'audio/wav', lang: 'ar' });
  assert.equal(r.text, 'مرحبا يا ماكسي'); assert.match(seen.url, /gemini-2\.5-flash:generateContent/);
  const part = JSON.parse(seen.body).contents[0].parts[0]; assert.equal(part.inlineData.mimeType, 'audio/wav'); assert.equal(Buffer.from(part.inlineData.data, 'base64').toString(), 'RIFFxxxxWAVE');
  let name = null; const w = http.createServer((q, s) => { let b = ''; q.setEncoding('latin1'); q.on('data', (c) => (b += c)); q.on('end', () => { name = (b.match(/filename="([^"]+)"/) || [])[1]; s.setHeader('content-type', 'application/json'); s.end('{"text":"hi"}'); }); });
  await new Promise((r2) => w.listen(0, '127.0.0.1', r2)); t.after(() => w.close());
  const oa = require('../packages/providers/src/adapters/openai-compatible');
  assert.equal((await oa.transcribe({ baseUrl: `http://127.0.0.1:${w.address().port}/v1`, apiKey: 'k'.repeat(20), allowInsecureLocal: true }, { model: 'whisper-large-v3', audio: Buffer.from('RIFF'), mime: 'audio/wav' })).text, 'hi'); assert.equal(name, 'audio.wav');
});

test('health: a stopped request does not mark a model as broken, and an answer heals it', async (t) => {
  const app = await startApp(); t.after(() => app.close()); const { connections, db } = app.ctx;
  const u = (await db.get('SELECT id FROM users LIMIT 1')).id; const c = await readyClient(app.base);
  const fake = http.createServer((q, s) => { s.setHeader('content-type', 'application/json'); if (q.url.endsWith('/models')) return s.end('{"data":[{"id":"m1"}]}'); s.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }] })); });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r)); t.after(() => fake.close());
  const pv = await connections.preview(u, { apiKey: 'k'.repeat(20), baseUrl: `http://127.0.0.1:${fake.address().port}/v1`, protocol: 'openai-compatible', providerName: 'Fake' }); await connections.previewHealth(u, pv.pendingId);
  await connections.save(u, { pendingId: pv.pendingId, name: 'Fake', enableModelIds: ['m1'] });
  const key = (await db.get('SELECT id FROM ai_models LIMIT 1')).id; await connections.recordLive(key, 'DEGRADED', 'This operation was aborted');
  assert.equal((await db.get('SELECT state FROM model_health WHERE model_pk=?', key)).state, 'DEGRADED');
  await connections.markHealthy(key); assert.equal((await db.get('SELECT state FROM model_health WHERE model_pk=?', key)).state, 'HEALTHY');
  assert.ok(c);
});
