'use strict';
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
