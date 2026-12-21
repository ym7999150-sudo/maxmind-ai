'use strict';
/**
 * Other AI engines already running on this computer (Ollama, LM Studio, llama.cpp server, Jan).
 * They speak the OpenAI API on a local port, so finding one is a quick request to /v1/models,
 * and connecting one is an ordinary custom connection with every model it serves turned on.
 */
const ENGINES = [
  { id: 'ollama', name: 'Ollama', url: 'http://127.0.0.1:11434/v1' },
  { id: 'lmstudio', name: 'LM Studio', url: 'http://127.0.0.1:1234/v1' },
  { id: 'jan', name: 'Jan', url: 'http://127.0.0.1:1337/v1' },
  { id: 'llamacpp', name: 'llama.cpp server', url: 'http://127.0.0.1:8080/v1' }
];
const KEY = 'local-engine-no-key';
const { MaxMindError } = require('@maxmind-ai/core');

function createEngines({ cfg, connections }) {
  async function probe(e) {
    try {
      const r = await fetch(e.url + '/models', { signal: AbortSignal.timeout(900) }); if (!r.ok) return null;
      const j = await r.json(); const models = (Array.isArray(j.data) ? j.data : Array.isArray(j.models) ? j.models : []).map((m) => String(m.id || m.name || '')).filter(Boolean);
      return { id: e.id, name: e.name, url: e.url, models: models.slice(0, 200) };
    } catch { return null; }
  }
  /** Engines answering on this computer, and whether each one is connected already. */
  async function list(userId) {
    if (cfg.serverless || !cfg.localTools) return [];
    const found = (await Promise.all(ENGINES.map(probe))).filter(Boolean); if (!found.length) return [];
    const mine = await connections.list(userId);
    return found.map((f) => ({ ...f, connected: mine.some((c) => c.name === f.name + ' (this computer)') }));
  }
  async function connect(userId, id, ip) {
    const e = ENGINES.find((x) => x.id === id); if (!e) throw new MaxMindError('UNKNOWN_ENGINE', 'Unknown engine.', { status: 404 });
    const f = await probe(e); if (!f) throw new MaxMindError('ENGINE_OFF', `${e.name} is not running on this computer.`, { status: 409 });
    const name = e.name + ' (this computer)';
    for (const c of await connections.list(userId)) if (c.name === name) await connections.remove(userId, c.id, ip);
    const pv = await connections.preview(userId, { apiKey: KEY, baseUrl: e.url, protocol: 'openai-compatible', providerName: e.name });
    if (!pv.ok) throw new MaxMindError('ENGINE_FAILED', pv.error || `${e.name} did not answer.`, { status: 409 });
    await connections.previewHealth(userId, pv.pendingId);
    await connections.save(userId, { pendingId: pv.pendingId, name, enableModelIds: pv.models.map((m) => m.modelId), ip });
    return { ok: true, name, models: pv.models.length };
  }
  return { list, connect, ENGINES };
}
module.exports = { createEngines };
