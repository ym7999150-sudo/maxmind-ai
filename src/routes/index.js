'use strict';
const crypto = require('crypto');
const express = require('express');
const { MaxMindError } = require('@maxmind-ai/core');
const { wrap, limiter, sse } = require('../http');
const { getSettings, updateSettings } = require('../services/settings');
const { audit } = require('../services/audit');
const { previewRoute, mountCode } = require('./code');
const VERSION = require('../../package.json').version;

function buildRoutes(ctx) {
  const { auth, connections, engine, chats, files, memory, code, insights, db, cfg, registry } = ctx;
  const r = express.Router();
  const must = auth.requireAuth(); const pending = auth.requireAuth({ allowPendingPasswordChange: true });
  const big = express.json({ limit: Math.ceil(cfg.maxUploadBytes * 1.4 / 1048576) + 1 + 'mb' });
  const bad = (m, code = 'BAD_REQUEST') => { throw new MaxMindError(code, m, { status: 400 }); };
  const str = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');

  r.get('/health', wrap(async (req, res) => { let dbOk = true; try { await db.get('SELECT 1 x'); } catch { dbOk = false; } res.status(dbOk ? 200 : 503).json({ status: dbOk ? 'ok' : 'degraded', db: dbOk ? 'ok' : 'unreachable', mock: cfg.mock }); }));
  r.get('/meta', wrap(async (req, res) => res.json({ name: 'MAXMIND AI', version: VERSION, firstRun: await auth.isFirstRun(), desktop: !!cfg.desktopToken, openAccess: !!cfg.openAccess, defaultPassword: !cfg.openAccess && (await auth.isFirstRun()) ? cfg.defaultPassword : undefined, mockMode: cfg.mock, serverless: !!cfg.serverless, storage: { dialect: db.dialect, ephemeral: !!db.ephemeral },
    maxUploadBytes: cfg.maxUploadBytes, features: { maxcoderLocal: !cfg.serverless, localTools: code.local, computer: code.canControl } })));
  // Vercel Cron (Authorization: Bearer CRON_SECRET): background health refresh for serverless deployments
  r.get('/cron/refresh', wrap(async (req, res) => {
    if (!cfg.cronSecret) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Unknown API route.' } });
    const sent = Buffer.from(String(req.headers.authorization || '')); const want = Buffer.from('Bearer ' + cfg.cronSecret);
    if (sent.length !== want.length || !crypto.timingSafeEqual(sent, want)) return res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Bad cron secret.' } });
    res.json({ refreshed: await connections.refreshStale() });
  }));

  r.get('/preview/:token/*', previewRoute(code));

  // ---- auth
  r.get('/auth/remote', wrap(async (req, res) => {
    const out = await auth.remoteLogin(req.query.t, req.ip); if (!out) return res.status(403).send('This link has expired. Type /remote in MAXMIND Code for a new one.');
    res.setHeader('Set-Cookie', out.cookie); const f = typeof req.query.folder === 'string' && req.query.folder.length < 500 ? req.query.folder : ''; res.redirect(302, f ? '/#/code?folder=' + encodeURIComponent(f) : '/#/code');
  }));
  r.get('/auth/desktop', wrap(async (req, res) => {
    const a = (req.socket.remoteAddress || '').replace('::ffff:', ''); const out = (a === '127.0.0.1' || a === '::1') && await auth.desktopLogin(req.query.t, req.ip);
    if (!out) return res.status(403).send('Open MAXMIND from its app icon.'); res.setHeader('Set-Cookie', out.cookie);
    const f = typeof req.query.folder === 'string' && req.query.folder.length < 500 ? req.query.folder : ''; res.redirect(302, f ? '/#/code?folder=' + encodeURIComponent(f) : '/#/chat');
  }));
  r.post('/auth/login', limiter({ windowMs: 60000, max: 20, message: 'Too many login attempts.' }), wrap(async (req, res) => {
    if (cfg.remoteOnly) return res.status(403).json({ error: { code: 'REMOTE_LINK_ONLY', message: 'Use the link from MAXMIND Code.' } });
    const out = await auth.login(str(req.body.username), str(req.body.password, 200), req.ip, req.headers['user-agent']);
    if (out.error === 'RATE_LIMITED') return res.status(429).json({ error: { code: 'RATE_LIMITED', message: `Too many failed attempts. Try again in ${out.retryAfterSec}s.` } });
    if (out.error) return res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid username or password.' } });
    res.setHeader('Set-Cookie', out.cookie); res.json({ user: out.user, csrf: out.csrf });
  }));
  r.post('/auth/logout', pending, wrap(async (req, res) => { res.setHeader('Set-Cookie', await auth.logout(req)); res.json({ ok: true }); }));
  r.get('/auth/me', pending, wrap(async (req, res) => { const s = await getSettings(db, req.userId); res.json({ user: { id: req.userId, username: req.session.username, mustChangePassword: req.session.mustChangePassword }, csrf: req.session.csrf, settings: s, mockMode: cfg.mock, openAccess: !!cfg.openAccess }); }));
  r.post('/auth/change-password', pending, wrap(async (req, res) => {
    const out = await auth.changePassword(req.userId, str(req.body.currentPassword, 200), str(req.body.newPassword, 200), req.ip, req.session.hash);
    if (out.error === 'INVALID_CURRENT_PASSWORD') return res.status(400).json({ error: { code: out.error, message: 'Current password is incorrect.' } });
    if (out.error) return res.status(400).json({ error: { code: out.error, message: out.message } });
    res.json({ ok: true });
  }));

  // ---- everything below needs a fully active session
  const api = express.Router(); api.use(must);
  api.get('/settings', wrap(async (req, res) => res.json(await getSettings(db, req.userId))));
  api.put('/settings', wrap(async (req, res) => { const out = await updateSettings(db, req.userId, req.body || {}); if (out.applied.length) await audit(db, req.userId, 'settings_changed', { paths: out.applied }, req.ip); res.json(out.settings); }));

  // ---- providers & connections
  api.get('/providers', wrap(async (req, res) => {
    const conns = await connections.list(req.userId);
    const defs = registry.list().map((d) => connections.publicDef(d));
    const custom = await Promise.all((await db.all('SELECT * FROM providers WHERE user_id=?', req.userId)).map(async (p) => connections.publicDef(await connections.defFor(req.userId, p.id))));
    const all = [...defs, ...custom].map((d) => { const mine = conns.filter((c) => c.providerId === d.id); return { ...d, connected: mine.some((c) => c.status === 'VALID'), connections: mine.length, discovered: mine.reduce((a, c) => a + c.stats.discovered, 0), healthy: mine.reduce((a, c) => a + c.stats.healthy, 0), enabled: mine.reduce((a, c) => a + c.stats.enabled, 0), lastChecked: Math.max(0, ...mine.map((c) => c.lastHealthAt || 0)) || null, pricing: 'Unknown unless the provider API reports it (see model rows)' }; });
    res.json({ providers: all });
  }));
  api.get('/connections', wrap(async (req, res) => res.json({ connections: await connections.list(req.userId) })));
  api.post('/connections/preview', limiter({ windowMs: 60000, max: 12, key: (q) => q.userId }), wrap(async (req, res) => {
    const b = req.body || {}; res.json(await connections.preview(req.userId, { apiKey: b.apiKey, providerId: str(b.providerId), baseUrl: str(b.baseUrl, 300), protocol: str(b.protocol, 30), providerName: str(b.providerName, 60) }));
  }));
  api.post('/connections/preview/:id/health', wrap(async (req, res) => res.json(await connections.previewHealth(req.userId, req.params.id))));
  api.post('/connections', wrap(async (req, res) => { const b = req.body || {}; if (!b.pendingId) bad('pendingId required'); res.status(201).json(await connections.save(req.userId, { pendingId: str(b.pendingId), name: str(b.name, 60), enableModelIds: Array.isArray(b.enableModelIds) ? b.enableModelIds.slice(0, 500).map(String) : [], ip: req.ip })); }));
  api.patch('/connections/:id', wrap(async (req, res) => res.json(await connections.rename(req.userId, req.params.id, str(req.body.name, 60)))));
  api.put('/connections/:id/key', wrap(async (req, res) => res.json(await connections.replaceKey(req.userId, req.params.id, req.body.apiKey, req.ip))));
  api.post('/connections/:id/test', limiter({ windowMs: 60000, max: 6, key: (q) => q.userId }), wrap(async (req, res) => res.json(await connections.testConnection(req.userId, req.params.id, { onlyEnabled: req.body && req.body.onlyEnabled === true, ip: req.ip }))));
  api.delete('/connections/:id', wrap(async (req, res) => res.json(await connections.remove(req.userId, req.params.id, req.ip))));

  // ---- MaxCoder local model: training + playground (proxied to trainer/service.py on 127.0.0.1; local version only)
  const { trainer } = ctx;
  // MaxCoder and its training are for developers: locked until the developer code is entered in Settings
  api.use('/trainer', wrap(async (req, res, next) => { if ((await getSettings(db, req.userId)).dev.unlocked) return next(); res.status(403).json({ error: { code: 'DEV_LOCKED', message: 'MaxCoder is in developer mode. Enter the developer code in Settings.' } }); }));
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  const TRAIN_KEYS = ['n_layer', 'n_head', 'n_embd', 'block_size', 'dropout', 'batch_size', 'max_iters', 'learning_rate', 'min_lr', 'warmup_iters', 'eval_interval', 'eval_iters', 'weight_decay', 'threads', 'max_minutes'];
  api.get('/trainer/status', wrap(async (req, res) => {
    const service = trainer.serviceInfo();
    if (cfg.serverless || (!service.running && req.query.start !== '1')) return res.json({ service, status: null });
    res.json({ service: trainer.serviceInfo(), status: await trainer.call('GET', '/status', null, 30000) });
  }));
  api.post('/trainer/start', wrap(async (req, res) => {
    const b = req.body || {}; const c = {}; for (const k of TRAIN_KEYS) if (num((b.cfg || {})[k]) !== undefined) c[k] = b.cfg[k];
    if (b.cfg && typeof b.cfg.model === 'string') c.model = str(b.cfg.model, 40);
    const out = await trainer.call('POST', '/train/start', { cfg: c, resume: b.resume === true });
    await audit(db, req.userId, 'maxcoder_training_started', { resume: b.resume === true, cfg: c }, req.ip); res.json(out);
  }));
  api.post('/trainer/stop', wrap(async (req, res) => res.json(await trainer.call('POST', '/train/stop', {}))));
  api.post('/trainer/generate', limiter({ windowMs: 60000, max: 30, key: (q) => q.userId }), wrap(async (req, res) => {
    const b = req.body || {};
    res.json(await trainer.call('POST', '/generate', { model: str(b.model, 40) || undefined, prompt: str(b.prompt, 4000), max_new_tokens: num(b.maxTokens) ?? 400, temperature: num(b.temperature) ?? 0.7, top_k: num(b.topK) ?? 20 }, 120000));
  }));
  api.post('/trainer/learn', limiter({ windowMs: 60000, max: 20, key: (q) => q.userId }), wrap(async (req, res) => {
    const b = req.body || {}; const lang = b.lang === 'en' ? 'en' : 'ar';
    const out = await trainer.call('POST', '/learn', { query: str(b.query, 200) || undefined, url: str(b.url, 2000) || undefined, sources: b.sources === true || undefined, lang, limit: Math.max(1, Math.min(num(b.limit) ?? 3, 10)) }, 600000);
    await audit(db, req.userId, 'maxcoder_learned', { query: str(b.query, 200), url: str(b.url, 300), sources: b.sources === true, saved: out.saved.length }, req.ip); res.json(out);
  }));
  api.post('/trainer/chat', limiter({ windowMs: 60000, max: 30, key: (q) => q.userId }), wrap(async (req, res) => res.json(await trainer.call('POST', '/chat', { message: str((req.body || {}).message, 2000), session: 'page-' + req.userId }, 120000))));
  api.post('/trainer/forget', wrap(async (req, res) => res.json(await trainer.call('POST', '/knowledge/forget', { file: str((req.body || {}).file, 40) }))));
  api.post('/trainer/pull', limiter({ windowMs: 60000, max: 4, key: (q) => q.userId }), wrap(async (req, res) => {
    const model = str((req.body || {}).model, 40) || 'all';
    const out = await trainer.call('POST', '/pull', { model }, 1800000); await audit(db, req.userId, 'maxcoder_pulled', { models: (out.models || []).map((m) => m.model) }, req.ip); res.json(out);
  }));
  // One click: add MaxCoder (chat agent team + every trained model) to this user's providers, enabled.
  api.post('/trainer/connect', wrap(async (req, res) => {
    const existing = (await connections.list(req.userId)).find((c) => c.providerId === 'maxcoder');
    if (existing) { await connections.testConnection(req.userId, existing.id, { ip: req.ip }); return res.json({ ok: true, connectionId: existing.id, existed: true }); }
    const p = await connections.preview(req.userId, { apiKey: trainer.LOCAL_KEY, providerId: 'maxcoder' });
    if (!p.ok) throw new MaxMindError('CONNECT_FAILED', p.error || 'Could not connect MaxCoder', { status: 502 });
    const saved = await connections.save(req.userId, { pendingId: p.pendingId, name: 'MaxCoder', enableModelIds: p.models.map((m) => m.modelId), ip: req.ip });
    res.json({ ok: true, connectionId: saved.id });
  }));

  // ---- models / profiles / agents
  api.get('/models', wrap(async (req, res) => res.json({ models: await connections.listModels(req.userId, req.query.connectionId ? String(req.query.connectionId) : null) })));
  api.patch('/models/:key', wrap(async (req, res) => res.json(await connections.updateProfile(req.userId, req.params.key, req.body || {}, req.ip))));
  api.get('/agents', wrap(async (req, res) => res.json({ agents: await insights.agents(req.userId) })));

  // ---- chats
  api.get('/chats', wrap(async (req, res) => res.json({ chats: await chats.list(req.userId, { q: str(req.query.q, 100), archived: req.query.archived === '1' }) })));
  api.post('/chats', wrap(async (req, res) => res.status(201).json(await chats.create(req.userId, str(req.body.title, 120) || 'New chat'))));
  api.get('/chats/:id', wrap(async (req, res) => res.json(await chats.get(req.userId, req.params.id))));
  api.patch('/chats/:id', wrap(async (req, res) => res.json(await chats.update(req.userId, req.params.id, req.body || {}))));
  api.delete('/chats/:id', wrap(async (req, res) => res.json(await chats.remove(req.userId, req.params.id))));
  api.get('/chats/:id/export', wrap(async (req, res) => { const f = await chats.export(req.userId, req.params.id, req.query.format === 'json' ? 'json' : 'markdown'); res.setHeader('Content-Type', f.type); res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`); res.send(f.body); }));

  api.post('/chat/send', limiter({ windowMs: 60000, max: 40, key: (q) => q.userId, message: 'Too many messages. Slow down.' }), wrap(async (req, res) => {
    const b = req.body || {}; const text = str(b.text, 60000);
    const ac = new AbortController(); let finished = false; res.on('close', () => { if (!finished) ac.abort(); });
    const emit = sse(res);
    try {
      let t = text, regenerateOf = null, hidden = false, chatId = b.chatId ? str(b.chatId) : null;
      if (b.action === 'regenerate' || b.action === 'edit') {
        if (!chatId) bad('chatId required'); await chats.own(req.userId, chatId);
        let userMsg;
        if (b.action === 'edit') { userMsg = await db.get('SELECT seq FROM messages WHERE chat_id=? AND id=? AND role=?', chatId, str(b.messageId), 'user'); if (!userMsg) bad('Message not found', 'NOT_FOUND'); await db.run('DELETE FROM messages WHERE chat_id=? AND seq>=?', chatId, userMsg.seq); await db.run('UPDATE chats SET summary=?, summary_upto=0 WHERE id=?', '', chatId); }
        else { userMsg = await db.get(`SELECT id,seq,content,meta FROM messages WHERE chat_id=? AND role='user' ORDER BY seq DESC LIMIT 1`, chatId); if (!userMsg) bad('Nothing to regenerate'); await db.run('DELETE FROM messages WHERE chat_id=? AND seq>?', chatId, userMsg.seq); t = userMsg.content; regenerateOf = { userMsgId: userMsg.id }; try { b.attachmentIds = (JSON.parse(userMsg.meta || '{}').attachments || []).map((a) => a.id); } catch { /* none */ } }
      } else if (b.action === 'continue') { if (!chatId) bad('chatId required'); t = 'Continue exactly where your previous answer stopped. Do not repeat what you already wrote.'; hidden = true; }
      if (!t.trim()) bad('Message is empty');
      await engine.send({ userId: req.userId, chatId, text: t, attachmentIds: Array.isArray(b.attachmentIds) ? b.attachmentIds.slice(0, 8) : [], critical: b.critical === true, modeOverride: ['auto', 'manual', 'team', 'smart'].includes(b.mode) ? b.mode : undefined, signal: ac.signal, emit, regenerateOf, hidden });
    } catch (e) { emit('error', { code: e.code || 'INTERNAL', message: e instanceof MaxMindError ? e.message : 'Internal server error.', details: e.details }); if (!(e instanceof MaxMindError)) console.error('[chat]', e && e.message); }
    finished = true; res.end();
  }));

  // ---- files / images / voice
  api.post('/files', big, wrap(async (req, res) => res.status(201).json(await files.save(req.userId, { name: str(req.body.name, 200), dataBase64: req.body.dataBase64, chatId: req.body.chatId ? str(req.body.chatId) : null }))));
  api.get('/files/:id', wrap(async (req, res) => { const f = await files.content(req.userId, req.params.id); res.setHeader('Content-Type', f.mime); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Content-Disposition', 'inline'); res.setHeader('Cache-Control', 'private, max-age=3600'); res.send(f.buf); }));
  api.post('/images/generate', wrap(async (req, res) => {
    const chatId = req.body.chatId ? str(req.body.chatId) : null; if (chatId) await chats.own(req.userId, chatId);
    const out = await engine.generateImage(req.userId, { prompt: str(req.body.prompt, 4000), modelKey: req.body.modelKey ? str(req.body.modelKey) : null, chatId });
    if (chatId) { await engine.addMessage(chatId, 'user', '[image] ' + str(req.body.prompt, 4000), null); await engine.addMessage(chatId, 'assistant', out.attachmentId ? `![generated image](/api/files/${out.attachmentId})` : `[generated image](${out.url})`, { generatedBy: out.model }); }
    res.json(out);
  }));
  /** Speech to text: a connected cloud speech model when there is one, otherwise free offline whisper.cpp on this computer. */
  api.post('/voice/transcribe', big, wrap(async (req, res) => {
    const audio = Buffer.from(String(req.body.audioBase64 || ''), 'base64'); if (!audio.length || audio.length > 20 * 1048576) bad('Invalid audio');
    const mime = str(req.body.mime, 60) || 'audio/wav'; const lang = str(req.body.lang, 5) || 'auto';
    try { return res.json(await engine.transcribe(req.userId, { audio, mime, lang })); }
    catch (e) { if (e.code !== 'TRANSCRIBE_UNSUPPORTED' && e.code !== 'NO_COMPATIBLE_MODEL') throw e; if (!ctx.whisper.status().available) throw new MaxMindError('TRANSCRIBE_UNSUPPORTED', 'No speech model is connected. Add a free Google AI Studio (Gemini) or Groq key, or use the Windows or Linux app, which recognizes speech offline.', { status: 501 }); }
    res.json(await ctx.whisper.transcribe(audio, lang));
  }));
  api.get('/voice/local', wrap(async (req, res) => res.json(ctx.whisper.status())));
  api.post('/voice/local/install', wrap(async (req, res) => res.json(ctx.whisper.install())));

  mountCode(api, ctx); // API Code, skills, plugins

  // ---- memory
  api.get('/memory', wrap(async (req, res) => res.json({ items: await memory.list(req.userId), enabled: (await getSettings(db, req.userId)).memory.enabled })));
  api.post('/memory', wrap(async (req, res) => res.status(201).json(await memory.add(req.userId, req.body.content))));
  api.patch('/memory/:id', wrap(async (req, res) => res.json(await memory.update(req.userId, req.params.id, req.body.content))));
  api.delete('/memory/:id', wrap(async (req, res) => res.json(await memory.remove(req.userId, req.params.id))));
  api.delete('/memory', wrap(async (req, res) => res.json(await memory.clear(req.userId))));

  // ---- observability
  const days = (q, d) => Math.min(90, Math.max(1, Number(q) || d));
  api.get('/monitor', wrap(async (req, res) => res.json(await insights.monitor(req.userId, days(req.query.days, 7)))));
  api.get('/savings', wrap(async (req, res) => res.json(await insights.savings(req.userId, days(req.query.days, 30)))));
  api.get('/map', wrap(async (req, res) => res.json(await insights.map(req.userId))));
  api.get('/audit', wrap(async (req, res) => res.json({ events: await insights.audit(req.userId, Number(req.query.limit) || 100) })));
  r.use(api);
  r.use((req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Unknown API route.' } }));
  return r;
}
module.exports = { buildRoutes };
