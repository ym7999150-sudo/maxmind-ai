'use strict';
const { request, ProviderError, UNSUPPORTED } = require('@maxmind-ai/core');
const { sseData } = require('../sse');
const { UNKNOWN_CAPS, timedHealth } = require('./common');

const base = (c) => c.baseUrl.replace(/\/+$/, '');
const hdr = (c) => ({ 'Content-Type': 'application/json', 'x-api-key': c.apiKey, 'anthropic-version': '2023-06-01' });
const opts = (c, o = {}) => ({ allowInsecureLocal: c.allowInsecureLocal, secrets: [c.apiKey], ...o });

function extractModel(m) {
  const caps = UNKNOWN_CAPS();
  const c = m.capabilities;
  if (c && typeof c === 'object') {
    if (c.image_input && 'supported' in c.image_input) caps.vision = !!c.image_input.supported;
    if (c.structured_outputs && 'supported' in c.structured_outputs) caps.structuredOutput = !!c.structured_outputs.supported;
  }
  caps.chat = true; // /v1/models on Anthropic lists Messages-API models only
  return { modelId: m.id, name: m.display_name || m.id, kind: 'chat', kindSource: 'provider-api', capabilities: caps,
    contextWindow: m.max_input_tokens || null, inputModalities: null, outputModalities: null, pricing: null, owner: 'anthropic' };
}
async function listModels(c) {
  const out = []; let after = null;
  for (let i = 0; i < 10; i++) {
    const q = `limit=1000${after ? `&after_id=${encodeURIComponent(after)}` : ''}`;
    const { data } = await request(`${base(c)}/models?${q}`, { headers: hdr(c), ...opts(c, { timeoutMs: 20000 }) });
    if (!Array.isArray(data.data)) throw new ProviderError('INVALID_REQUEST', 'Unexpected /models response shape');
    out.push(...data.data.map(extractModel));
    if (!data.has_more || !data.last_id) break; after = data.last_id;
  }
  return out;
}
const validateKey = async (c) => { const models = await listModels(c); return { valid: true, modelCount: models.length, models }; };

const EPH = { type: 'ephemeral' };
/**
 * Prompt caching: breakpoints on the system prompt and on the last message of the stable conversation prefix
 * (the turn before the new user message). Cache reads cost ~10% of input; prefixes under the model minimum simply don't cache.
 */
function body(req, extra = {}) {
  const cache = !req.cache || req.cache.enabled !== false;
  const messages = req.messages.map((m) => ({ role: m.role, content: typeof m.content === 'string' ? m.content
    : m.content.map((p) => p.type === 'image' ? { type: 'image', source: { type: 'base64', media_type: p.mime, data: p.data } } : { type: 'text', text: p.text }) }));
  if (cache && messages.length >= 2) {
    const prefixChars = messages.slice(0, -1).reduce((a, m) => a + (typeof m.content === 'string' ? m.content.length : 0), 0) + String(req.system || '').length;
    const at = messages[messages.length - 2];
    if (prefixChars / 3.5 >= 1024 && at) { // below ~1024 tokens Anthropic cannot cache; don't waste a breakpoint
      if (typeof at.content === 'string') at.content = [{ type: 'text', text: at.content, cache_control: EPH }];
      else if (at.content.length) at.content[at.content.length - 1] = { ...at.content[at.content.length - 1], cache_control: EPH };
    }
  }
  const b = { model: req.model, messages, max_tokens: req.maxTokens || 1024, ...extra };
  if (req.system) b.system = cache ? [{ type: 'text', text: req.system, cache_control: EPH }] : req.system;
  if (req.temperature != null) b.temperature = req.temperature;
  return JSON.stringify(b);
}
/** input counts ALL prompt tokens (uncached + cache reads + cache writes); cachedInput/cacheWrite split them out. */
function usageOf(u) {
  if (!u || (u.input_tokens == null && u.output_tokens == null)) return null;
  const read = u.cache_read_input_tokens || 0, write = u.cache_creation_input_tokens || 0; const input = (u.input_tokens || 0) + read + write;
  const out = { input, output: u.output_tokens || 0, total: input + (u.output_tokens || 0) };
  if (read) out.cachedInput = read; if (write) out.cacheWrite = write; return out;
}

async function chat(c, req) {
  const { data } = await request(`${base(c)}/messages`, { method: 'POST', headers: hdr(c), body: body(req), signal: req.signal,
    ...opts(c, { retries: req.retries ?? 2, timeoutMs: req.timeoutMs || 90000 }) });
  return { content: (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join(''), finishReason: data.stop_reason || null, usage: usageOf(data.usage) };
}
async function streamChat(c, req, onDelta) {
  const resp = await request(`${base(c)}/messages`, { method: 'POST', headers: hdr(c), body: body(req, { stream: true }), signal: req.signal,
    ...opts(c, { retries: req.retries ?? 1, timeoutMs: req.timeoutMs || 90000, stream: true }) });
  let content = '', inT = 0, outT = 0, finish = null, seen = false, cRead = 0, cWrite = 0;
  for await (const d of sseData(resp)) {
    let j; try { j = JSON.parse(d); } catch { continue; }
    if (j.type === 'message_start' && j.message && j.message.usage) { const u0 = j.message.usage; cRead = u0.cache_read_input_tokens || 0; cWrite = u0.cache_creation_input_tokens || 0; inT = (u0.input_tokens || 0) + cRead + cWrite; outT = u0.output_tokens || 0; seen = true; }
    if (j.type === 'content_block_delta' && j.delta && j.delta.type === 'text_delta') { content += j.delta.text; onDelta(j.delta.text); }
    if (j.type === 'message_delta') { if (j.usage && j.usage.output_tokens != null) { outT = j.usage.output_tokens; seen = true; } if (j.delta && j.delta.stop_reason) finish = j.delta.stop_reason; }
    if (j.type === 'error') throw new ProviderError('SERVER', (j.error && j.error.message) || 'stream error');
  }
  const usage = seen ? { input: inT, output: outT, total: inT + outT } : null; if (usage && cRead) usage.cachedInput = cRead; if (usage && cWrite) usage.cacheWrite = cWrite;
  return { content, finishReason: finish, usage };
}
const healthCheck = (c, modelId) => timedHealth(() => chat(c, { model: modelId, messages: [{ role: 'user', content: 'Reply with the single word: ok' }], maxTokens: 16, retries: 1, timeoutMs: 25000 }));

module.exports = { id: 'anthropic', validateKey, listModels, healthCheck, chat, streamChat, extractModel,
  getCapabilities: async () => ({ source: 'GET /v1/models metadata only' }),
  generateImage: async () => UNSUPPORTED, transcribe: async () => UNSUPPORTED, embed: async () => UNSUPPORTED, countTokens: async () => UNSUPPORTED, getUsage: async () => UNSUPPORTED };
