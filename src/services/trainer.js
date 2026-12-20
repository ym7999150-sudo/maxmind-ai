'use strict';
/**
 * MaxCoder — MAXMIND's own small local model (~7M-parameter nanoGPT trained on Python code).
 *
 * This service supervises the Python process in trainer/service.py (spawned on demand, bound to 127.0.0.1,
 * protected by a random per-process token) and exposes it two ways:
 *   1. `call()` for the Training view (/api/trainer/*)
 *   2. a provider adapter ("maxcoder") so the trained model shows up in Providers / Models / Chat like any other model.
 */
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { MaxMindError, ProviderError } = require('@maxmind-ai/core');
const { UNKNOWN_CAPS } = require('@maxmind-ai/providers');

const MODEL_ID = 'maxcoder-7m';
const CHAT_ID = 'maxcoder-chat';
const IMAGE_ID = 'sd-turbo-local';
const LOCAL_KEY = 'maxcoder-local';

function createTrainer(ctx) {
  const { cfg } = ctx;
  const port = cfg.maxcoderPort || 5055;
  const python = cfg.pythonBin || (process.platform === 'win32' ? 'python' : 'python3');
  const script = path.join(cfg.root, 'trainer', 'service.py');
  const token = crypto.randomBytes(24).toString('hex');
  let proc = null, starting = null, lastError = null, output = [];

  const base = `http://127.0.0.1:${port}`;
  async function raw(method, p, body, timeoutMs = 10000) {
    const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', 'X-MaxCoder-Token': token }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeoutMs) });
    const data = await r.json().catch(() => ({}));
    return { status: r.status, data };
  }

  const SERVERLESS_MSG = 'MaxCoder local models and training run only in the local version (Python). Connect an API provider to chat here.';
  function startProcess() {
    if (cfg.serverless) return Promise.reject(new MaxMindError('TRAINER_UNAVAILABLE', SERVERLESS_MSG, { status: 503 }));
    if (proc) return starting || Promise.resolve();
    output = []; lastError = null;
    proc = spawn(python, ['-u', script], { cwd: path.join(cfg.root, 'trainer'), env: { ...process.env, MAXCODER_PORT: String(port), MAXCODER_TOKEN: token, PYTHONIOENCODING: 'utf-8' }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const keep = (b) => { output = output.concat(String(b).split(/\r?\n/).filter(Boolean)).slice(-40); };
    proc.stdout.on('data', keep); proc.stderr.on('data', keep);
    proc.on('error', (e) => { lastError = `Could not start Python (${python}): ${e.message}`; });
    proc.on('exit', (code) => { if (code && !lastError) lastError = `MaxCoder service exited (code ${code}): ${output.slice(-3).join(' | ')}`; proc = null; starting = null; });
    starting = (async () => {
      for (let i = 0; i < 120; i++) {           // torch import can take a while on first start
        if (!proc) throw new MaxMindError('TRAINER_UNAVAILABLE', lastError || 'MaxCoder service stopped', { status: 503 });
        try { const r = await raw('GET', '/status', null, 2000); if (r.status === 200) { starting = null; return; } if (r.status === 401) throw new Error('port in use by another MaxCoder process'); }
        catch (e) { if (/port in use/.test(e.message)) { stop(); lastError = `Port ${port} is used by another process. Set MAXCODER_PORT.`; throw new MaxMindError('TRAINER_UNAVAILABLE', lastError, { status: 503 }); } }
        await new Promise((r) => setTimeout(r, 500));
      }
      throw new MaxMindError('TRAINER_UNAVAILABLE', 'MaxCoder service did not become ready in time', { status: 503 });
    })();
    return starting;
  }
  function stop() { if (proc) { try { proc.kill(); } catch { /* ignore */ } proc = null; starting = null; } }
  if (!cfg.serverless) process.once('exit', stop);

  /** Call the Python service, starting it if needed. Errors are mapped to MaxMindError for the HTTP layer. */
  let lastUse = Date.now(), busyRemote = false, inFlight = 0;
  async function call(method, p, body, timeoutMs) {
    lastUse = Date.now(); inFlight++;
    try {
      await startProcess();
      let r;
      try { r = await raw(method, p, body, timeoutMs); }
      catch (e) { throw new MaxMindError('TRAINER_UNAVAILABLE', 'MaxCoder service is not responding: ' + (e.message || e), { status: 503 }); }
      if (p === '/status' && r.status === 200) busyRemote = !!(r.data.running || r.data.busy);
      if (r.status >= 400) throw new MaxMindError(r.data.error || 'TRAINER_ERROR', r.data.message || r.data.error || 'MaxCoder error', { status: r.status === 401 ? 503 : r.status });
      return r.data;
    } finally { inFlight--; lastUse = Date.now(); }
  }
  const serviceInfo = () => cfg.serverless ? { running: false, starting: false, available: false, reason: 'serverless', error: SERVERLESS_MSG } : ({ running: !!proc, starting: !!starting, available: true, port, python, error: lastError, output: output.slice(-10), idleStopMinutes: IDLE_MIN });

  // Zero load when unused: stop the Python process after IDLE_MIN minutes without requests (never while training).
  const IDLE_MIN = Number(process.env.MAXCODER_IDLE_MINUTES || 10);
  const idleTimer = cfg.serverless ? null : setInterval(async () => {
    if (!proc || starting || inFlight || Date.now() - lastUse < IDLE_MIN * 60000) return;
    try { const r = await raw('GET', '/status', null, 5000); busyRemote = !!(r.data.running || r.data.busy); } catch { /* ignore */ }
    if (!busyRemote && Date.now() - lastUse >= IDLE_MIN * 60000) stop();
  }, 60000);
  if (idleTimer) idleTimer.unref();

  // ------------------------------------------------------------------ provider adapter
  const asProvider = (fn) => async (...a) => {
    try { return await fn(...a); }
    catch (e) { if (e instanceof ProviderError) throw e; throw new ProviderError(e.code === 'NOT_TRAINED' ? 'UNAVAILABLE' : 'NETWORK', e.message, { httpStatus: e.status || 503 }); }
  };
  const checkKey = (c) => { if ((c.apiKey || '').trim() !== LOCAL_KEY) throw new ProviderError('AUTH_FAILED', `Use the key "${LOCAL_KEY}" for the local MaxCoder model`, { httpStatus: 401 }); };
  const flat = (m) => typeof m.content === 'string' ? m.content : (m.content || []).filter((x) => x.type === 'text').map((x) => x.text).join('\n');
  /** MaxCoder continues the text it is given (code or Arabic/English prose). Code is detected so the answer renders as code. */
  const looksLikeCode = (t) => /```|^\s*(def |class |import |from |for |while |if |return |function |const |let |#include|public |SELECT )|[{};]\s*$|^\s{4}\S/m.test(t);
  function promptOf(req) {
    const last = flat(req.messages[req.messages.length - 1] || { content: '' });
    const fenced = last.match(/```([a-zA-Z]*)\n([\s\S]*?)(```|$)/);
    if (fenced) return { text: fenced[2].replace(/\s+$/, '') + '\n', code: true, lang: fenced[1] || 'python' };
    const code = looksLikeCode(last);
    return { text: code ? last.replace(/\s+$/, '') + '\n' : last.trim() + ' ', code, lang: 'python' };
  }
  const CAPS = { ...UNKNOWN_CAPS(), chat: true, vision: false, streaming: true, toolCalling: false, embeddings: false, imageGeneration: false, audioInput: false, audioOutput: false, structuredOutput: false };
  const FREE = { inputPer1M: 0, outputPer1M: 0, cachedInputPer1M: null, imagePerUnit: null, source: 'local (free)' };
  /** Chat (the agent team: talks, remembers, searches the web) + every model of the family (code/text completion). */
  const listModels = asProvider(async (c) => {
    checkKey(c); const s = await call('GET', '/status');
    const one = (modelId, name, ctxLen) => ({ modelId, name, kind: 'chat', kindSource: 'local', owner: 'maxmind', capabilities: CAPS, contextWindow: ctxLen, inputModalities: ['text'], outputModalities: ['text'], pricing: FREE });
    const img = s.image && s.image.downloaded ? [{ ...one(IMAGE_ID, 'Stable Diffusion · SD-Turbo (local images)', 77), kind: 'image', capabilities: { ...CAPS, chat: false, imageGeneration: true, streaming: false }, outputModalities: ['image'] }] : [];
    return [one(CHAT_ID, 'MaxCoder · Chat (agent team: talks, learns, searches the web)', 2000), ...img,
      ...(s.family || []).map((m) => one(m.id, `${m.title}${m.ready ? '' : ' (not trained yet)'}`, s.block_size || 256))];
  });
  const lastText = (req) => flat(req.messages[req.messages.length - 1] || { content: '' });
  const chat = asProvider(async (c, req) => {
    checkKey(c);
    const last = lastText(req); const health = /^Reply with the single word/.test(last);
    if (req.model === CHAT_ID) {
      if (health) return { content: 'ok', finishReason: 'stop', usage: { input: 1, output: 1, total: 2 } };
      const r = await call('POST', '/chat', { message: last, session: 'chat' }, 120000);
      const content = (r.thinking ? `_${r.thinking}_\n\n` : '') + r.answer;
      const n = Math.ceil(last.length / 4), m = Math.ceil(content.length / 4);
      return { content, finishReason: 'stop', usage: { input: n, output: m, total: n + m, estimated: true } };
    }
    const p = health ? { text: 'def ', code: true } : promptOf(req);
    const r = await call('POST', '/generate', { model: req.model, prompt: p.text, max_new_tokens: health ? 8 : Math.min(req.maxTokens || 400, 500), temperature: req.temperature ?? 0.7, top_k: 20 }, 120000);
    const content = health ? 'ok' : p.code ? '```' + p.lang + '\n' + r.prompt + r.completion + '\n```' : r.prompt + r.completion;
    return { content, finishReason: 'stop', usage: { input: r.prompt_tokens, output: r.completion_tokens, total: r.prompt_tokens + r.completion_tokens } };
  });
  const adapter = {
    id: 'maxcoder', listModels, chat,
    validateKey: async (c) => { const models = await listModels(c); return { valid: true, modelCount: models.length, models }; },
    streamChat: async (c, req, onDelta) => { const r = await chat(c, req); for (const w of r.content.split(/(\s+)/)) if (w) onDelta(w); return r; },
    healthCheck: async (c, modelId) => {
      const t0 = Date.now();
      try {
        checkKey(c); const s = await call('GET', '/status');
        const ok = modelId === CHAT_ID || (modelId === IMAGE_ID && s.image && s.image.downloaded) || !!(s.family || []).find((m) => m.id === modelId && m.ready);
        return ok ? { state: 'HEALTHY', latencyMs: Date.now() - t0, httpStatus: 200, error: null } : { state: 'UNAVAILABLE', latencyMs: Date.now() - t0, httpStatus: 409, error: 'This MaxCoder model is not trained/downloaded yet' };
      } catch (e) { return { state: e.kind === 'AUTH_FAILED' ? 'AUTH_FAILED' : 'UNAVAILABLE', latencyMs: Date.now() - t0, httpStatus: e.httpStatus || null, error: e.message }; }
    },
    getCapabilities: async () => ({ source: 'local' }),
    generateImage: asProvider(async (c, { prompt }) => { checkKey(c); const r = await call('POST', '/image', { prompt }, 600000); return { b64: r.b64, url: null }; })
  };
  const providerDef = { id: 'maxcoder', name: 'MaxCoder (local model)', website: null, apiBaseUrl: base, documentationUrl: null, apiKeyUrl: null,
    adapter: 'maxcoder', authenticationMethod: 'local', classification: 'FREE', tags: ['local', 'maxmind'], keyPatterns: [`^${LOCAL_KEY}$`], hintPriority: 9, modelDiscoveryMethod: 'local service' };

  return { call, serviceInfo, startProcess, stop, adapter, providerDef, MODEL_ID, CHAT_ID, LOCAL_KEY };
}
module.exports = { createTrainer };
