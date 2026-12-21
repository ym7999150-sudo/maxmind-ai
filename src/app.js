'use strict';
const path = require('path');
const express = require('express');
const { Registry, registerAdapter } = require('@maxmind-ai/providers');
const { openDb } = require('./db');
const { createVault } = require('./crypto');
const { createAuth } = require('./services/auth');
const { createConnections } = require('./services/connections');
const { createChats } = require('./services/chats');
const { createMemory } = require('./services/memory');
const { createFiles } = require('./services/files');
const { createEngine } = require('./services/engine');
const { createInsights } = require('./services/insights');
const { createTrainer } = require('./services/trainer');
const { createSkills } = require('./services/skills');
const { createCode } = require('./services/code'); const { createLocalLLM } = require('./services/local-llm'); const { createGithub } = require('./services/github');
const { buildRoutes } = require('./routes');
const { errorHandler, limiter } = require('./http');

const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

/** Composition root. Everything receives its dependencies from here (testable with an in-memory DB). */
function createApp(cfg) {
  const db = openDb(cfg.db || { url: cfg.dbPath });
  const vault = createVault(cfg.encKey);
  const registry = new Registry({ mock: cfg.mock, configDir: path.join(cfg.root, 'config', 'providers') });
  const ctx = { cfg, db, vault, registry };
  // MaxCoder: MAXMIND's own local model. Registered as a provider so it can be used like any other model.
  ctx.trainer = createTrainer(ctx); registerAdapter('maxcoder', ctx.trainer.adapter); registry.register(ctx.trainer.providerDef);
  ctx.localLLM = createLocalLLM(ctx); registerAdapter('qwen-local', ctx.localLLM.adapter); registry.register(ctx.localLLM.providerDef);
  ctx.auth = createAuth(ctx);
  ctx.connections = createConnections(ctx); ctx.chats = createChats(ctx); ctx.memory = createMemory(ctx); ctx.files = createFiles(ctx);
  ctx.skills = createSkills(ctx); ctx.engine = createEngine(ctx); ctx.github = createGithub(ctx); ctx.engines = require('./services/engines').createEngines(ctx); ctx.whisper = require('./services/whisper').createWhisper(ctx); ctx.code = createCode(ctx); ctx.insights = createInsights(ctx);
  const ready = db.ready.then(() => ctx.auth.seedDefaultUser()).then(async () => { // a model installed on this computer is always connected (also when the install finished on another page)
    try { const u = await db.get('SELECT id FROM users ORDER BY created_at LIMIT 1'); if (u) await ctx.localLLM.connectFor(ctx.connections, u.id, 'startup'); } catch { /* not installed / cloud */ } });
  ready.catch((e) => console.error('[db] startup failed:', e && e.message));

  const app = express();
  app.disable('x-powered-by'); app.set('trust proxy', cfg.serverless ? true : cfg.isProd ? 1 : false);
  app.use((req, res, next) => {
    res.setHeader('Content-Security-Policy', CSP);
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('X-Frame-Options', 'DENY'); res.setHeader('Referrer-Policy', 'no-referrer'); res.setHeader('Permissions-Policy', 'microphone=(self), camera=()');
    if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
    next();
  });
  // desktop builds on Linux: the server quits by itself a while after its last page closed
  if (cfg.idleExitMs) { let last = Date.now(); app.use((q, s, n) => { last = Date.now(); n(); }); setInterval(() => { if (Date.now() - last > cfg.idleExitMs) process.exit(0); }, 30000).unref(); }
  app.use('/api', (req, res, next) => ready.then(() => next(), next)); // cold start: migrations + seed before any API work
  app.use('/api', limiter({ windowMs: 60000, max: 600 }));
  app.use('/api', express.json({ limit: '1mb' }));
  app.use('/api', buildRoutes(ctx));
  app.use(express.static(path.join(cfg.root, 'public'), { index: 'index.html', maxAge: cfg.isProd ? '1h' : 0, setHeaders: (res, p) => { if (/(sw\.js|index\.html|manifest\.webmanifest)$/.test(p)) res.setHeader('Cache-Control', 'no-cache'); } }));
  app.get('*', (req, res) => res.sendFile(path.join(cfg.root, 'public', 'index.html')));
  app.use(errorHandler(cfg.isProd));
  let timer = null;
  const startBackground = () => { timer = setInterval(() => ctx.connections.refreshStale().catch(() => {}), 5 * 60000); timer.unref(); };
  return { app, ctx, ready, startBackground, close: async () => { if (timer) clearInterval(timer); ctx.trainer.stop(); ctx.localLLM.stop(); ctx.code.closePlugins(); await db.close(); } };
}
module.exports = { createApp };
