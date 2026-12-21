'use strict';
const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const { MaxMindError, ProviderError } = require('@maxmind-ai/core');
const { analyzeTask, scoreCandidates } = require('@maxmind-ai/router');
const { dbWorkspace, dirWorkspace } = require('./agent/workspace'); const { runAgent } = require('./agent/loop'); const { zip } = require('./agent/zip');
const mcp = require('./agent/mcp'); const { run, WIN } = require('./agent/shell'); const computer = require('./agent/computer');
const { getSettings } = require('./settings'); const { audit } = require('./audit');
const MODES = ['plan', 'ask', 'edits', 'auto'];

/** API Code: coding projects driven by the user's own API models. Device tools exist only in the local version. */
function createCode(ctx) {
  const { db, cfg, vault, connections, memory, skills, engine, github } = ctx; const local = cfg.localTools; const base = path.join(cfg.home, 'data', 'projects');
  const err = (c, m, s = 400) => { throw new MaxMindError(c, m, { status: s }); };
  const needLocal = () => { if (!local) err('LOCAL_ONLY', 'This works only in the version running on your own computer.', 403); };
  const pub = (p) => ({ id: p.id, title: p.title, kind: p.kind, root: p.root, updatedAt: p.updated_at });
  const own = async (u, id) => (await db.get('SELECT * FROM code_projects WHERE id=? AND user_id=?', String(id), u)) || err('NOT_FOUND', 'Project not found.', 404);
  const list = async (u) => (await db.all('SELECT * FROM code_projects WHERE user_id=? ORDER BY updated_at DESC LIMIT 200', u)).map(pub);
  async function create(u, { title, folder } = {}) {
    const id = db.id(); title = String(title || '').trim().slice(0, 80) || 'New project'; let kind = 'cloud', root = null;
    if (folder) { needLocal(); root = path.resolve(String(folder)); const st = fs.statSync(root, { throwIfNoEntry: false }); if (!st || !st.isDirectory()) err('BAD_FOLDER', 'That folder does not exist.'); kind = 'folder'; if (title === 'New project') title = path.basename(root) || root; }
    else if (local) { kind = 'private'; root = path.join(base, id); fs.mkdirSync(root, { recursive: true }); }
    await db.run('INSERT INTO code_projects(id,user_id,title,kind,root,notes,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)', id, u, title, kind, root, '', Date.now(), Date.now()); return pub(await own(u, id));
  }
  function wsOf(p) { if (p.kind === 'cloud') return dbWorkspace(db, p.id); needLocal(); if (!fs.existsSync(p.root)) err('BAD_FOLDER', 'The project folder no longer exists: ' + p.root); return dirWorkspace(p.root, p.kind); }
  const ws = async (u, id) => wsOf(await own(u, id));
  async function get(u, id) { const p = await own(u, id); const m = await db.all('SELECT id,role,content FROM code_messages WHERE project_id=? ORDER BY seq', p.id); return { ...pub(p), notes: p.notes, messages: m, files: await wsOf(p).list() }; }
  async function update(u, id, { title }) { await own(u, id); if (title) await db.run('UPDATE code_projects SET title=? WHERE id=?', String(title).trim().slice(0, 80), id); return pub(await own(u, id)); }
  /** Removes the project from the app. Only the app's own private folder is deleted; a user folder is never touched. */
  async function remove(u, id) { const p = await own(u, id); if (p.kind === 'private' && p.root && path.dirname(p.root) === base) fs.rmSync(p.root, { recursive: true, force: true }); await db.run('DELETE FROM code_projects WHERE id=?', p.id); return { ok: true }; }
  async function archive(u, id) {
    const p = await own(u, id); const w = wsOf(p); const out = []; let size = 0;
    for (const f of await w.list()) { size += f.size; if (size > 100 * 1048576) err('TOO_LARGE', 'The project is larger than 100 MB.', 413); out.push({ name: f.path, data: await w.raw(f.path) }); }
    return { name: (p.title.replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 50) || 'project') + '.zip', buf: zip(out) };
  }

  // ---- preview links: signed, short-lived, read-only, and served sandboxed
  const sign = (s) => crypto.createHmac('sha256', cfg.authSecret).update('preview|' + s).digest('base64url').slice(0, 32);
  async function previewToken(u, id) { await own(u, id); const s = `${id}.${Date.now() + 2 * 3600000}`; return s + '.' + sign(s); }
  async function previewFile(token, p) {
    const [id, exp, sig] = String(token).split('.'); const want = Buffer.from(sign(`${id}.${exp}`)), got = Buffer.from(String(sig || ''));
    if (want.length !== got.length || !crypto.timingSafeEqual(want, got) || +exp < Date.now()) err('EXPIRED', 'This preview link expired.', 403);
    const pr = await db.get('SELECT * FROM code_projects WHERE id=?', id); if (!pr) err('NOT_FOUND', 'Not found', 404); return wsOf(pr).raw(p);
  }

  // ---- plugins (MCP servers)
  const plugs = new Map();
  const closePlugins = () => { for (const c of plugs.values()) c.then((x) => x.close(), () => {}); plugs.clear(); };
  const drop = (id) => { const c = plugs.get(id); if (c) { plugs.delete(id); c.then((x) => x.close(), () => {}); } };
  const plugRows = (u) => db.all('SELECT * FROM plugins WHERE user_id=? ORDER BY name', u);
  const listPlugins = async (u) => (await plugRows(u)).map((r) => ({ id: r.id, name: r.name, command: r.command, enabled: !!r.enabled }));
  function connectPlugin(r) {
    if (!plugs.has(r.id)) { const env = r.env_ct ? JSON.parse(vault.decrypt({ ciphertext: r.env_ct, iv: r.env_iv, tag: r.env_tag }, 'plugin:' + r.id)) : {}; const c = mcp.connect({ command: r.command, env, cwd: cfg.home }); plugs.set(r.id, c); c.catch(() => plugs.delete(r.id)); }
    return plugs.get(r.id);
  }
  async function addPlugin(u, { name, command, env }, ip) {
    needLocal(); name = String(name || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24); command = String(command || '').trim().slice(0, 500); if (!name || !command) err('BAD_PLUGIN', 'A plugin needs a name (English letters) and a command.');
    const id = db.id(); const e = env && Object.keys(env).length ? vault.encrypt(JSON.stringify(env), 'plugin:' + id) : {}; const r = { id, command, env_ct: e.ciphertext || null, env_iv: e.iv || null, env_tag: e.tag || null };
    const c = await connectPlugin(r).catch((x) => err('PLUGIN_FAILED', x.message, 502));
    await db.run('INSERT INTO plugins(id,user_id,name,command,env_ct,env_iv,env_tag,enabled) VALUES(?,?,?,?,?,?,?,1)', id, u, name, command, r.env_ct, r.env_iv, r.env_tag); await audit(db, u, 'plugin_added', { name }, ip);
    return { id, name, command, enabled: true, tools: c.tools.map((t) => t.name) };
  }
  async function setPlugin(u, id, enabled) { needLocal(); if (!(await db.run('UPDATE plugins SET enabled=? WHERE id=? AND user_id=?', enabled ? 1 : 0, id, u)).changes) err('NOT_FOUND', 'Plugin not found.', 404); if (!enabled) drop(id); return { ok: true }; }
  async function removePlugin(u, id) { if (!(await db.run('DELETE FROM plugins WHERE id=? AND user_id=?', id, u)).changes) err('NOT_FOUND', 'Plugin not found.', 404); drop(id); return { ok: true }; }

  // ---- models + approvals
  async function models(u, vision) {
    const c = (await connections.loadCandidates(u)).filter((m) => m.providerId !== 'maxcoder');
    return scoreCandidates(analyzeTask({ text: 'implement code function', hasImage: !!vision }), c, { weights: (await getSettings(db, u)).router.weights }).scored.map((s) => s.candidate);
  }
  const waiting = new Map(), allowed = new Map(), active = new Set();
  const allow = (project, name) => { const k = allowed.get(project) || new Set(); k.add(name); allowed.set(project, k); return true; };
  function answer(u, id, { ok, always, reason }) { const w = waiting.get(id); if (!w || w.u !== u) err('NOT_FOUND', 'That request is no longer waiting.', 404); if (ok && always) allow(w.project, w.name); w.done(ok ? true : String(reason || '').slice(0, 500)); return { ok: true }; }

  /** `ask` (terminal) answers approvals in-process: true | 'always' | reason text. Without it the browser answers through answer(). */
  async function send({ userId: u, projectId, text, modelKey, mode = 'ask', computer: pc = false, signal, emit, ask }) {
    const p = await own(u, projectId); text = String(text || '').trim(); if (!text) err('EMPTY', 'Message is empty.'); if (active.has(p.id)) err('BUSY', 'This project is already working.', 409);
    if (!MODES.includes(mode)) mode = 'ask'; pc = !!pc && local && computer.available; const s = await getSettings(db, u); const w = wsOf(p);
    const c = await models(u, pc); const cand = modelKey ? c.find((m) => m.key === modelKey) : c[0];
    if (!cand) err(pc ? 'NO_VISION_MODEL' : 'NO_COMPATIBLE_MODEL', pc ? 'Computer control needs an enabled model that can see images.' : 'No enabled, working API model.');
    active.add(p.id);
    try {
      let seq = (await db.get('SELECT COALESCE(MAX(seq),0) n FROM code_messages WHERE project_id=?', p.id)).n;
      const save = async (role, content) => { await db.run('INSERT INTO code_messages(id,project_id,seq,role,content,created_at) VALUES(?,?,?,?,?,?)', db.id(), p.id, ++seq, role, content, Date.now()); await db.run('UPDATE code_projects SET updated_at=? WHERE id=?', Date.now(), p.id); };
      await save('user', text); if (seq === 1 && p.title === 'New project') await db.run('UPDATE code_projects SET title=? WHERE id=?', text.replace(/\s+/g, ' ').slice(0, 60), p.id);
      const history = await db.all('SELECT role,content FROM code_messages WHERE project_id=? ORDER BY seq', p.id);
      const tools = github ? await github.tools(u, w) : [];
      if (local) for (const r of (await plugRows(u)).filter((x) => x.enabled)) { try { const x = await connectPlugin(r); for (const tl of x.tools) tools.push({ ...tl, full: `${r.name}__${tl.name}`, call: (a) => x.call(tl.name, a) }); } catch (e) { emit('notice', { text: `${r.name}: ${e.message}` }); } }
      const store = {
        context: async () => ({ skills: (await skills.list(u)).filter((x) => x.enabled && x.source !== 'auto').slice(0, 60), memories: s.memory.enabled ? (await memory.recent(u)).sort() : [], notes: (await own(u, p.id)).notes, custom: s.chat.systemPrompt, lang: s.language }),
        useSkill: async (n) => { const k = (await skills.list(u)).find((x) => x.enabled && x.name.toLowerCase() === n.toLowerCase().replace(/^\//, '')); if (!k) throw new Error('No such skill: ' + n); return k.content; },
        saveSkill: async (name, description, content) => { const k = await skills.save(u, { name, description, content }); return `Saved skill "${k.name}".`; },
        remember: async (f) => { if (!s.memory.enabled) throw new Error('Memory is turned off.'); await memory.add(u, f, 'agent'); return 'Remembered.'; },
        notes: async (t) => { await db.run('UPDATE code_projects SET notes=? WHERE id=?', t.slice(0, 12000), p.id); return 'Notes saved.'; }
      };
      const approve = (q) => {
        if ((allowed.get(p.id) || new Set()).has(q.name)) return Promise.resolve(true);
        if (ask) return ask(q).then((v) => v === 'always' ? allow(p.id, q.name) : v);
        return new Promise((res) => {
          const done = (v) => { waiting.delete(q.id); signal.removeEventListener('abort', stop); res(v); }; const stop = () => done(false);
          signal.addEventListener('abort', stop, { once: true }); waiting.set(q.id, { u, project: p.id, name: q.name, done });
          const a = {}; for (const k of Object.keys(q.args)) a[k] = String(q.args[k]).slice(0, 6000); emit('approval', { id: q.id, name: q.name, args: a, brief: q.brief });
        });
      };
      emit('start', { model: cand.modelId }); const t0 = Date.now(); let r, stopped = false;
      try {
        r = await runAgent({ ws: w, owned: p.kind !== 'folder', history, save, emit, approve, signal, store, plugins: tools, mode, computer: pc, maxOutput: s.chat.maxOutputTokens, contextWindow: cand.contextWindow, cacheKey: p.id.replace(/-/g, ''), newId: db.id, deadline: cfg.serverless ? t0 + 230000 : Infinity,
          call: (req, onDelta) => engine.callModel(u, null, cand, 'code', req, { stream: true, onDelta, signal }) });
      } catch (e) { if (e instanceof ProviderError && e.kind === 'ABORTED') { stopped = true; r = { usage: { input: 0, output: 0 } }; } else throw e; }
      const d = { stopped, paused: !!r.paused, model: cand.modelId, tokens: r.usage, latencyMs: Date.now() - t0 }; emit('done', d); return d;
    } finally { active.delete(p.id); }
  }
  async function browse() {
    needLocal(); if (!WIN) err('UNSUPPORTED', 'Type the folder path.');
    const r = await run("Add-Type -AssemblyName System.Windows.Forms; $f=New-Object System.Windows.Forms.Form -Property @{TopMost=$true}; $d=New-Object System.Windows.Forms.FolderBrowserDialog; if($d.ShowDialog($f) -eq 'OK'){'PATH|'+$d.SelectedPath}", { timeoutMs: 180000 });
    return { path: (r.output.match(/PATH\|(.+)/) || [])[1] || null };
  }
  return { list, create, get, update, remove, ws, archive, previewToken, previewFile, listPlugins, addPlugin, setPlugin, removePlugin, closePlugins, models, answer, send, browse, local, canControl: local && computer.available };
}
module.exports = { createCode };
