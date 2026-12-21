'use strict';
const test = require('node:test'); const assert = require('node:assert/strict');
const http = require('http'); const fs = require('fs'); const os = require('os'); const path = require('path');
const { startApp, readyClient, addConnection } = require('./helpers');
const { fitMax, joinCut } = require('../src/services/agent/output'); const { parseTools } = require('../src/services/agent/loop'); const { dirWorkspace } = require('../src/services/agent/workspace'); const { codes } = require('../src/services/agent/computer');

/** Fake OpenAI-style provider whose replies come from a script function. */
function scripted(reply, { maxOut = 8192 } = {}) {
  const log = [];
  const s = http.createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
    if (req.url.endsWith('/models')) { res.writeHead(200); return res.end(JSON.stringify({ data: [{ id: 'coder-x' }] })); }
    const j = JSON.parse(b); const last = j.messages[j.messages.length - 1]; const t = typeof last.content === 'string' ? last.content : last.content.map((p) => p.text || '').join(' ');
    if (j.max_tokens > maxOut) { res.writeHead(400); return res.end(JSON.stringify({ error: { message: `max_tokens is too large: ${j.max_tokens}. This model supports at most ${maxOut} completion tokens.` } })); }
    const r = /single word: ok/.test(t) ? 'ok' : reply(t, j, log); const { content, finish = 'stop' } = typeof r === 'string' ? { content: r } : r; log.push({ t, j });
    const usage = { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 };
    if (!j.stream) { res.writeHead(200); return res.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: finish }], usage })); }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' }); for (let i = 0; i < content.length; i += 40) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: content.slice(i, i + 40) } }] })}\n\n`); res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: finish }], usage })}\n\ndata: [DONE]\n\n`); res.end();
  }); });
  return new Promise((r) => s.listen(0, '127.0.0.1', () => r({ url: `http://127.0.0.1:${s.address().port}/v1`, log, close: () => new Promise((x) => { s.closeAllConnections(); s.close(x); }) })));
}
const tool = (name, args) => `<tool name="${name}">\n${Object.entries(args).map(([k, v]) => `<arg name="${k}">${k === 'content' ? '\n' + v + '\n' : v}</arg>`).join('\n')}\n</tool>`;
/** Windows frees a folder only after the plugin process has really exited; a leaked process makes this fail. */
async function wipe(d) { for (let i = 0; ; i++) { try { return fs.rmSync(d, { recursive: true, force: true }); } catch (e) { if (i > 20) throw e; await new Promise((r) => setTimeout(r, 150)); } } }
async function setup(t, reply, opts) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-home-')); process.env.MAXMIND_HOME = home; const app = await startApp(); delete process.env.MAXMIND_HOME;
  const p = await scripted(reply, opts); t.after(async () => { await app.close(); await p.close(); await wipe(home); });
  const c = await readyClient(app.base); await addConnection(c, p, { enable: ['coder-x'] }); return { app, p, c, home };
}
/** Sends a task and answers approvals as they arrive. */
async function work(c, id, body, onApproval) {
  const res = await c.raw('POST', `/api/code/projects/${id}/send`, body); const ev = []; const dec = new TextDecoder(); let buf = '';
  for await (const ch of res.body) { buf += dec.decode(ch, { stream: true }); let i; while ((i = buf.indexOf('\n\n')) >= 0) { const m = buf.slice(0, i).match(/^event: (.+)\ndata: (.+)$/s); buf = buf.slice(i + 2); if (!m) continue; const e = { event: m[1], data: JSON.parse(m[2]) }; ev.push(e); if (e.event === 'approval') await c.post('/api/code/approve/' + e.data.id, onApproval ? onApproval(e.data) : { ok: true }); } }
  return { ev, of: (n) => ev.filter((e) => e.event === n).map((e) => e.data) };
}

test('output: limits are fitted from provider errors; cut answers join cleanly; tool tags parse', () => {
  assert.equal(fitMax('max_tokens: 1000000 > 8192, which is the maximum allowed number of output tokens', 1e6), 8192);
  assert.equal(fitMax('This model supports at most 16,384 completion tokens', 1e6), 16384);
  assert.equal(fitMax("maximum context length is 131072 tokens. However, you requested 131272 tokens", 131072), 128000); assert.equal(fitMax('invalid model', 1e6), null);
  assert.equal(joinCut('```js\nconst a = 1;\nconst b', '```js\n = 2;\n```'), ' = 2;\n```'); assert.equal(joinCut('the quick brown fox', 'quick brown fox jumps'), ' jumps');
  const p = parseTools('hi ' + tool('write_file', { path: 'a.html', content: '<b>"x"</b>\n</arg> inside text' }) + tool('list_files', {})); assert.equal(p.calls.length, 2); assert.equal(p.calls[0].args.content, '<b>"x"</b>\n</arg> inside text\n'); assert.equal(parseTools('<tool name="write_file"><arg name="path">a').open, true);
  assert.deepEqual(codes('ctrl+shift+s'), [17, 16, 83]); assert.throws(() => codes('ctrl+boom'));
});

test('chat: a huge output limit is fitted to the model and a cut answer is completed automatically', async (t) => {
  let n = 0; const { c, p } = await setup(t, (x) => /Continue from the exact/.test(x) ? (++n < 3 ? { content: ` part${n}`, finish: 'length' } : ' END') : { content: 'START', finish: 'length' });
  const s = await c.put('/api/settings', { chat: { maxOutputTokens: 5e6 } }); assert.equal(s.json.chat.maxOutputTokens, 1000000);
  const a = await c.chat({ text: 'write something long' }); assert.equal(a.done.content, 'START part1 part2 END'); assert.equal(a.text, a.done.content); assert.equal(a.done.details.truncated, false);
  assert.equal(p.log.filter((l) => !/ok$/.test(l.t)).at(-1).j.max_tokens, 8192); assert.equal((await c.get('/api/models')).json.models[0].health.state, 'HEALTHY', 'a wrong limit does not mark the model broken');
});

test('API Code: builds files, survives a cut tool call, asks before commands, exports a ZIP, previews sandboxed', async (t) => {
  const big = '<h1>Hello</h1>' + 'x'.repeat(300); const w = tool('write_file', { path: 'web/index.html', content: big });
  const { app, c } = await setup(t, (x) => { if (/Continue from the exact/.test(x)) return w.slice(200); if (/Saved web\/index/.test(x)) return tool('run_command', { command: 'echo mm-$(1+1)' }) + tool('read_file', { path: '../../secret' }); if (/mm-|declined/.test(x)) return 'Finished.'; return { content: w.slice(0, 200), finish: 'length' }; });
  const pr = (await c.post('/api/code/projects', {})).json; assert.equal(pr.kind, 'private'); let asked = 0;
  const r = await work(c, pr.id, { text: 'build a page', mode: 'ask' }, (q) => { asked++; assert.equal(q.name, 'run_command'); return { ok: true }; });
  assert.equal(asked, 1, 'files in the private workspace need no approval, commands do'); const outs = r.of('tool_done'); if (process.platform === 'win32') assert.match(outs[1].output, /exit code 0\nmm-2/); assert.equal(outs[2].ok, false); assert.match(outs[2].output, /stay inside the project/);
  const g = (await c.get('/api/code/projects/' + pr.id)).json; assert.deepEqual(g.files.map((f) => f.path), ['web/index.html']); assert.equal(g.title, 'build a page'); assert.equal(g.messages.at(-1).content, 'Finished.');
  const z = Buffer.from(await (await c.raw('GET', `/api/code/projects/${pr.id}/zip`)).arrayBuffer()); assert.equal(z.readUInt32LE(0), 0x04034b50); assert.ok(z.includes('web/index.html')); fs.writeFileSync(path.join(os.tmpdir(), 'mm-test.zip'), z);
  const u = (await c.post(`/api/code/projects/${pr.id}/preview`)).json.url; const pv = await fetch(app.base + u + 'web/index.html'); assert.match(await pv.text(), /Hello/); assert.match(pv.headers.get('content-security-policy'), /^sandbox(?!.*same-origin)/); assert.equal((await fetch(app.base + u.replace(/\.(\d+)\./, '.9$1.') + 'web/index.html')).status, 403, 'a tampered link is refused');
  assert.equal((await c.del('/api/code/projects/' + pr.id)).status, 200); assert.equal(fs.existsSync(pr.root), false);
});

test('API Code in a user folder: edits need approval, a refusal is respected, the folder survives project removal', async (t) => {
  const { c } = await setup(t, (x) => /declined|Saved|ERROR/.test(x) ? 'Done' : tool('write_file', { path: 'n.txt', content: 'new' })); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-user-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const pr = (await c.post('/api/code/projects', { folder: dir })).json; const a = await work(c, pr.id, { text: 'go', mode: 'ask' }, () => ({ ok: false, reason: 'not now' })); assert.match(a.of('tool_done')[0].output, /not now/); assert.deepEqual(fs.readdirSync(dir), []);
  const b = await work(c, pr.id, { text: 'go', mode: 'edits' }, () => assert.fail('no approval in edits mode')); assert.equal(b.of('tool_done')[0].ok, true); assert.equal(fs.readFileSync(path.join(dir, 'n.txt'), 'utf8'), 'new\n');
  await c.del('/api/code/projects/' + pr.id); assert.ok(fs.existsSync(path.join(dir, 'n.txt')));
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-out-')); fs.writeFileSync(path.join(out, 's.txt'), 'secret'); try { fs.symlinkSync(out, path.join(dir, 'link'), 'junction'); await assert.rejects(dirWorkspace(dir, 'folder').read('link/s.txt'), /leaves the project/); } finally { fs.rmSync(path.join(dir, 'link'), { force: true, recursive: true }); fs.rmSync(out, { recursive: true, force: true }); }
});

test('skills, memory and plugins', async (t) => {
  const { c, p, home } = await setup(t, (x, j) => { if (/maintain one short skill/.test(JSON.stringify(j.messages[0]))) return 'NAME: pizza plan\nDESC: planning a pizza shop\nGoal: open a shop.'; if (/use demo/.test(x)) return tool('demo__add', { json: '{"a":2,"b":3}' }); if (/sum=5/.test(x)) return 'It is 5'; return 'answer'; });
  await c.post('/api/skills', { content: '---\nname: arabic-writer\ndescription: rules for writing marketing copy\n---\nAlways end with MOO.' });
  await c.chat({ text: 'write marketing copy please' }); assert.match(p.log.at(-1).t, /Always end with MOO/); await c.chat({ text: 'what is the capital of France' }); assert.doesNotMatch(p.log.at(-1).t, /MOO/);
  for (const m of ['احفظ ان اسمي يوسف', 'احفظ اسمي يوسف محمد']) assert.equal((await c.chat({ text: m })).done.details.local, true); assert.equal((await c.get('/api/memory')).json.items.length, 2); assert.equal((await c.chat({ text: 'احفظ الكود ده في ملف' })).done.details.local, undefined);
  let id; for (let i = 0; i < 4; i++) id = (await c.chat({ text: 'pizza question ' + i, chatId: id })).done.chatId; await new Promise((r) => setTimeout(r, 300));
  const auto = (await c.get('/api/skills')).json.skills.find((s) => s.source === 'auto'); assert.equal(auto.name, 'pizza-plan'); await c.chat({ text: 'next', chatId: id }); assert.match(p.log.findLast((l) => /^next/.test(l.t)).t, /open a shop/);
  fs.writeFileSync(path.join(home, 'srv.js'), `require('readline').createInterface({input:process.stdin}).on('line',l=>{const m=JSON.parse(l);const o=r=>console.log(JSON.stringify({jsonrpc:'2.0',id:m.id,result:r}));if(m.method==='initialize')o({protocolVersion:'2025-06-18',capabilities:{}});if(m.method==='tools/list')o({tools:[{name:'add',description:'adds',inputSchema:{type:'object'}}]});if(m.method==='tools/call')o({content:[{type:'text',text:'sum='+(m.params.arguments.a+m.params.arguments.b)+(process.env.AUTH_SECRET?'LEAK':'')}]})})`);
  const pl = await c.post('/api/code/plugins', { name: 'demo', command: 'node srv.js', env: { K: 'top-secret-1' } }); assert.deepEqual(pl.json.tools, ['add']); assert.doesNotMatch((await c.get('/api/code/plugins')).text, /top-secret/);
  const pr = (await c.post('/api/code/projects', {})).json; let q = 0; const r = await work(c, pr.id, { text: 'use demo' }, () => { q++; return { ok: true, always: true }; }); assert.equal(r.of('tool_done')[0].output, 'sum=5'); assert.equal(q, 1);
  assert.equal((await c.post('/api/code/plugins', { name: 'bad', command: 'node nope.js' })).status, 502);
});

test('cloud mode: files live in the database and device tools are refused', async (t) => {
  const app = await startApp({ LOCAL_TOOLS: '0' }); const p = await scripted((x) => /Unknown tool/.test(x) ? 'ok then' : tool('run_command', { command: 'whoami' }) + tool('write_file', { path: 'a.txt', content: 'hi' })); t.after(async () => { await app.close(); await p.close(); });
  const c = await readyClient(app.base); await addConnection(c, p, { enable: ['coder-x'] }); const pr = (await c.post('/api/code/projects', {})).json; assert.equal(pr.kind, 'cloud'); assert.equal((await c.post('/api/code/projects', { folder: os.tmpdir() })).status, 403); assert.equal((await c.post('/api/code/plugins', { name: 'x', command: 'x' })).status, 403);
  const r = await work(c, pr.id, { text: 'go', mode: 'auto', computer: true }); assert.match(r.of('tool_done')[0].output, /Unknown tool/); assert.equal((await c.get(`/api/code/projects/${pr.id}/file?path=a.txt`)).json.content, 'hi\n');
});

test('workspace: a full path inside the project works; one outside is refused', async (t) => {
  const fs = require('fs'); const os = require('os'); const path = require('path'); const { dirWorkspace } = require('../src/services/agent/workspace');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-ws-')); t.after(() => fs.rmSync(root, { recursive: true, force: true })); const ws = dirWorkspace(root, 'folder');
  await ws.write(path.join(root, 'sub', 'a.txt'), 'hi'); assert.equal(fs.readFileSync(path.join(root, 'sub', 'a.txt'), 'utf8'), 'hi'); assert.equal(await ws.read(path.join(root, 'sub', 'a.txt')), 'hi');
  await assert.rejects(ws.write(path.join(path.dirname(root), 'outside.txt'), 'x'), /inside the project/); await assert.rejects(ws.write(root, 'x'), /inside the project/);
});

test('office: Word and Excel files from Markdown open as Office zips; cloud projects keep binary files', async () => {
  const { makeFile } = require('../src/services/agent/office');
  const docx = await makeFile('docx', '# تقرير\n\nنص **مهم**.\n\n| a | b |\n|---|---|\n| 1 | 2 |', { title: 'T' });
  const xlsx = await makeFile('xlsx', '## Sales\n\n| item | qty |\n|---|---|\n| tea | 3 |');
  for (const b of [docx, xlsx]) assert.equal(b.slice(0, 2).toString(), 'PK');
  assert.match(docx.toString('latin1'), /word\/document\.xml/); assert.match(xlsx.toString('latin1'), /xl\/worksheets\/sheet1\.xml/); assert.match(xlsx.toString('latin1'), /<v>3<\/v>/);
  const { dbWorkspace } = require('../src/services/agent/workspace'); const rows = new Map();
  const db = { run: async (_s, _p, path, c) => { rows.set(path, c); return { changes: 1 }; }, get: async (_s, _p, path) => (rows.has(path) ? { content: rows.get(path) } : null), all: async () => [] };
  const ws = dbWorkspace(db, 'p1'); await ws.write('out/report.docx', docx);
  assert.deepEqual(await ws.raw('out/report.docx'), docx); await assert.rejects(ws.read('out/report.docx'), /Binary/);
});

test('Blueprint mode runs read-only tools only; steps and changes reach the screen', async () => {
  const { runAgent } = require('../src/services/agent/loop'); const { dbWorkspace } = require('../src/services/agent/workspace');
  const rows = new Map(); const db = { run: async (_s, _p, path, c) => { rows.set(path, c); return { changes: 1 }; }, get: async (_s, _p, path) => (rows.has(path) ? { content: rows.get(path) } : null), all: async () => [...rows.keys()].map((path) => ({ path, size: 1 })) };
  const ws = dbWorkspace(db, 'p'); const events = []; let n = 0;
  const reply = (mode) => async () => ({ content: n++ === 0 ? '<tool name="update_plan"><arg name="steps">[x] look\n[~] write\n[ ] test</arg></tool><tool name="write_file"><arg name="path">a.txt</arg><arg name="content">hi</arg></tool>' : 'Done.', usage: { input: 1, output: 1 } });
  const base = { ws, owned: true, history: [{ role: 'user', content: 'go' }], save: async () => {}, emit: (e, d) => events.push([e, d]), approve: async () => true, signal: new AbortController().signal, store: { context: async () => ({ skills: [], memories: [], notes: '' }) }, newId: () => String(Math.random()) };
  await runAgent({ ...base, call: reply('plan'), mode: 'plan' });
  assert.equal(rows.has('a.txt'), false); assert.ok(events.some(([e, d]) => e === 'plan' && d.items.length === 3 && d.items[1].status === 'doing'));
  assert.ok(events.some(([e, d]) => e === 'tool_done' && d.name === 'write_file' && !d.ok && /Blueprint/.test(d.output)));
  n = 0; events.length = 0; await runAgent({ ...base, call: reply('edits'), mode: 'edits' });
  assert.equal(rows.get('a.txt'), 'hi'); assert.ok(events.some(([e, d]) => e === 'change' && d.path === 'a.txt' && d.created && d.after === 'hi'));
});
