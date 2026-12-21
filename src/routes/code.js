'use strict';
const express = require('express');
const { MaxMindError } = require('@maxmind-ai/core');
const { wrap, limiter, sse } = require('../http');
const str = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');
const MIME = { html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', ico: 'image/x-icon', woff2: 'font/woff2', mp3: 'audio/mpeg', mp4: 'video/mp4', wasm: 'application/wasm' };

/** Project preview: signed link, sandboxed page (opaque origin: no cookies, no access to this app). Mounted before auth. */
function previewRoute(code) {
  return wrap(async (req, res) => {
    const p = req.params[0] || 'index.html'; const b = await code.previewFile(req.params.token, p); const m = MIME[p.split('.').pop().toLowerCase()] || 'text/plain';
    res.setHeader('Content-Security-Policy', "sandbox allow-scripts allow-forms allow-modals allow-popups; frame-ancestors 'self'"); res.setHeader('X-Frame-Options', 'SAMEORIGIN'); res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', m + (/text|json|svg/.test(m) ? '; charset=utf-8' : '')); res.send(b);
  });
}
function mountCode(api, { code, skills, github, localLLM, engines, connections, cfg, db }) {
  const { getSettings, setDevUnlocked } = require('../services/settings'); const { audit } = require('../services/audit');
  api.post('/dev/unlock', limiter({ windowMs: 10 * 60000, max: 8, message: 'Too many tries. Wait 10 minutes.' }), wrap(async (req, res) => {
    const ok = typeof req.body.code === 'string' && req.body.code.length === cfg.devCode.length && require('crypto').timingSafeEqual(Buffer.from(req.body.code), Buffer.from(cfg.devCode));
    await audit(db, req.userId, ok ? 'dev_unlocked' : 'dev_unlock_failed', null, req.ip); if (!ok) return res.status(403).json({ error: { code: 'BAD_CODE', message: 'Wrong code.' } });
    res.json(await setDevUnlocked(db, req.userId, true));
  }));
  api.post('/dev/lock', wrap(async (req, res) => res.json(await setDevUnlocked(db, req.userId, false))));
  // ---- local Qwen2.5-Coder (offline)
  const loopback = (req, res, next) => { const a = (req.socket.remoteAddress || '').replace('::ffff:', ''); if (a !== '127.0.0.1' && a !== '::1') return res.status(403).json({ error: { code: 'LOCAL_ONLY', message: 'Local models are managed only on this computer.' } }); next(); };
  api.post('/office/pdf', wrap(async (req, res) => { const md = String(req.body.markdown || '').slice(0, 400000); try { const b = await require('../services/agent/office').makeFile('pdf', md, { title: String(req.body.title || '').slice(0, 200) }); res.setHeader('Content-Type', 'application/pdf'); res.send(b); } catch (e) { res.status(501).json({ error: { code: 'NO_PDF', message: e.message } }); } }));
  api.get('/local', wrap(async (req, res) => { const s = localLLM.status(); if (s.models.some((m) => m.installed) && !(s.installing && s.installing.phase !== 'ready' && !s.installing.error)) await localLLM.connectFor(connections, req.userId, req.ip).catch(() => {}); res.json(s); }));
  api.post('/local/install', loopback, wrap(async (req, res) => res.json(localLLM.install(str(req.body.size, 8)))));
  api.delete('/local/:size', loopback, wrap(async (req, res) => res.json(localLLM.remove(req.params.size))));
  /** Ollama, LM Studio and others already running here: list them, connect one with all its models. */
  api.get('/local/engines', loopback, wrap(async (req, res) => res.json({ engines: await engines.list(req.userId) })));
  api.post('/local/engines/:id/connect', loopback, wrap(async (req, res) => res.json(await engines.connect(req.userId, req.params.id, req.ip))));
  /** After an install: (re)create the "Qwen2.5-Coder (offline)" connection with every installed size enabled. */
  api.post('/local/connect', loopback, wrap(async (req, res) => { const r = await localLLM.connectFor(connections, req.userId, req.ip, { force: true }); if (!r.ok) return res.status(409).json({ error: { code: 'NOT_INSTALLED', message: r.error || 'Install a model first.' } }); res.json({ ok: true, models: r.models, saved: true }); }));
  api.get('/github', wrap(async (req, res) => res.json(await github.status(req.userId))));
  api.post('/github', limiter({ windowMs: 60000, max: 10 }), wrap(async (req, res) => res.json(await github.connect(req.userId, str(req.body.token, 300)))));
  api.delete('/github', wrap(async (req, res) => res.json(await github.disconnect(req.userId))));
  api.post('/code/projects/:id/github', wrap(async (req, res) => res.json({ text: await github.push(req.userId, await code.ws(req.userId, req.params.id), { repo: str(req.body.repo, 140), message: str(req.body.message, 500), private: req.body.private !== false }) })));
  api.get('/skills', wrap(async (req, res) => res.json({ skills: await skills.list(req.userId) })));
  api.post('/skills', wrap(async (req, res) => { const b = req.body || {}; res.status(201).json(await skills.save(req.userId, { id: b.id ? str(b.id) : undefined, name: str(b.name, 80), description: str(b.description, 500), content: str(b.content, 45000), enabled: b.enabled !== false })); }));
  api.delete('/skills/:id', wrap(async (req, res) => res.json(await skills.remove(req.userId, req.params.id))));

  // Anything that touches this computer is accepted only from this computer.
  const here = (req, res, next) => { const a = (req.socket.remoteAddress || '').replace('::ffff:', ''); if (code.local && a !== '127.0.0.1' && a !== '::1') return res.status(403).json({ error: { code: 'LOCAL_ONLY', message: 'API Code can be used only on the computer it runs on.' } }); next(); };
  const c = express.Router(); c.use(here); const ws = (req) => code.ws(req.userId, req.params.id);
  c.get('/projects', wrap(async (req, res) => res.json({ projects: await code.list(req.userId) })));
  c.post('/projects', wrap(async (req, res) => res.status(201).json(await code.create(req.userId, { title: str(req.body.title, 80), folder: str(req.body.folder, 500) }))));
  c.get('/projects/:id', wrap(async (req, res) => res.json(await code.get(req.userId, req.params.id))));
  c.patch('/projects/:id', wrap(async (req, res) => res.json(await code.update(req.userId, req.params.id, { title: str(req.body.title, 80) }))));
  c.delete('/projects/:id', wrap(async (req, res) => res.json(await code.remove(req.userId, req.params.id))));
  c.get('/projects/:id/files', wrap(async (req, res) => res.json({ files: await (await ws(req)).list() })));
  c.delete('/projects/:id/file', wrap(async (req, res) => { await (await ws(req)).remove(str(req.query.path, 400)); res.json({ ok: true }); }));
  /** Console: a command typed by the user, run in the project folder on this computer (like a terminal). */
  c.post('/projects/:id/console', loopback, wrap(async (req, res) => { const w = await ws(req); if (!w.root) return res.status(400).json({ error: { code: 'NO_FOLDER', message: 'The console works in a folder project on this computer.' } }); const cmd = str(req.body.command, 4000).trim(); if (!cmd) return res.json({ output: '', code: 0 }); const r = await require('../services/agent/shell').run(cmd, { cwd: w.root, timeoutMs: 120000 }); res.json(r); }));
  c.get('/projects/:id/raw', wrap(async (req, res) => { const p = str(req.query.path, 400); const b = await (await ws(req)).raw(p); res.setHeader('Content-Type', 'application/octet-stream'); res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(p.split('/').pop())}`); res.send(b); }));
  c.get('/projects/:id/file', wrap(async (req, res) => res.json({ content: await (await ws(req)).read(str(req.query.path, 400)) })));
  c.put('/projects/:id/file', wrap(async (req, res) => { if (typeof req.body.content !== 'string') throw new MaxMindError('BAD_REQUEST', 'content required', { status: 400 }); await (await ws(req)).write(str(req.body.path, 400), req.body.content); res.json({ ok: true }); }));
  c.get('/projects/:id/zip', wrap(async (req, res) => { const z = await code.archive(req.userId, req.params.id); res.setHeader('Content-Type', 'application/zip'); res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(z.name)}`); res.send(z.buf); }));
  c.post('/projects/:id/preview', wrap(async (req, res) => res.json({ url: `/api/preview/${await code.previewToken(req.userId, req.params.id)}/` })));
  c.get('/models', wrap(async (req, res) => res.json({ models: (await code.models(req.userId)).map((m) => ({ key: m.key, modelId: m.modelId, provider: m.providerName, local: m.providerId === 'qwen-local' })) })));
  c.post('/browse', wrap(async (req, res) => res.json(await code.browse())));
  c.post('/approve/:id', wrap(async (req, res) => res.json(code.answer(req.userId, req.params.id, { ok: req.body.ok === true, always: req.body.always === true, reason: str(req.body.reason, 500) }))));
  c.get('/plugins', wrap(async (req, res) => res.json({ plugins: await code.listPlugins(req.userId) })));
  c.post('/plugins', wrap(async (req, res) => { const env = {}; for (const [k, v] of Object.entries(req.body.env || {})) if (/^\w+$/.test(k)) env[k] = String(v); res.status(201).json(await code.addPlugin(req.userId, { name: str(req.body.name, 40), command: str(req.body.command, 500), env }, req.ip)); }));
  c.patch('/plugins/:id', wrap(async (req, res) => res.json(await code.setPlugin(req.userId, req.params.id, req.body.enabled === true))));
  c.delete('/plugins/:id', wrap(async (req, res) => res.json(await code.removePlugin(req.userId, req.params.id))));
  c.post('/projects/:id/send', limiter({ windowMs: 60000, max: 30, key: (q) => q.userId }), wrap(async (req, res) => {
    const b = req.body || {}; const ac = new AbortController(); let fin = false; res.on('close', () => { if (!fin) ac.abort(); }); const emit = sse(res); const beat = setInterval(() => res.write(': \n\n'), 20000);
    try { await code.send({ userId: req.userId, projectId: req.params.id, text: str(b.text, 200000), modelKey: str(b.modelKey) || null, mode: str(b.mode, 10), computer: b.computer === true, signal: ac.signal, emit }); }
    catch (e) { emit('error', { code: e.code || 'INTERNAL', message: e instanceof MaxMindError ? e.message : 'Internal server error.' }); if (!(e instanceof MaxMindError)) console.error('[code]', e && e.message); }
    clearInterval(beat); fin = true; res.end();
  }));
  api.use('/code', c);
}
module.exports = { previewRoute, mountCode };
