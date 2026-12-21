'use strict';
/**
 * Local Qwen2.5-Coder: runs fully offline after a one-time download (llama.cpp + Qwen's official GGUF files).
 *
 * "Adaptive runtime" — how it stays light on weak devices instead of loading everything at full size:
 *  1. Size ladder 0.5B / 1.5B / 3B / 7B: the install picks the largest that fits this computer's RAM.
 *  2. 4-bit weights (Q4_K_M): about 1/7 of the memory of the original 32-bit model.
 *  3. Memory-mapped weights: the OS pages in only the parts in use; nothing is copied up front.
 *  4. Per-request choice: "Qwen Coder · Auto" uses a smaller installed size for short, simple prompts and when free RAM is low,
 *     so the big model only runs when the task needs it.
 *  5. Speculative decoding: with 3B/7B, the 0.5B model (when installed) drafts tokens that the big model checks
 *     several at a time — fewer full passes of the big model per answer.
 *  6. KV cache in 8-bit, context sized to free RAM, threads = CPU cores, one request at a time.
 *  7. Prompt-prefix reuse between turns, and the model is unloaded after 10 idle minutes to give the RAM back.
 *  8. Graphics card: when there is one (NVIDIA, AMD Radeon, Intel Arc), the Vulkan build of llama.cpp is used with --fit,
 *     which puts as many layers as fit into the card's own memory. Same model, same answers, far less RAM, faster.
 *  9. Conversation memory (KV cache) in 4-bit with Flash Attention: about half the memory of 8-bit.
 * 10. Qwen3-4B: a newer model that beats the older 7B on most tasks at about half its size; it "thinks" only for hard prompts.
 */
const fs = require('fs'); const os = require('os'); const path = require('path'); const zlib = require('zlib'); const net = require('net');
const { spawn, execFileSync } = require('child_process');
const { ProviderError } = require('@maxmind-ai/core'); const { UNKNOWN_CAPS } = require('@maxmind-ai/providers');

const KEY = 'qwen-local'; const AUTO = 'qwen2.5-coder-auto';
const LADDER = [
  { id: 'qwen2.5-coder-0.5b', size: '0.5B', files: ['qwen2.5-coder-0.5b-instruct-q4_k_m.gguf'], gb: 0.49, needGb: 1.0 },
  { id: 'qwen2.5-coder-1.5b', size: '1.5B', files: ['qwen2.5-coder-1.5b-instruct-q4_k_m.gguf'], gb: 1.12, needGb: 2.0 },
  { id: 'qwen2.5-coder-3b', size: '3B', files: ['qwen2.5-coder-3b-instruct-q4_k_m.gguf'], gb: 2.10, needGb: 3.4 },
  { id: 'qwen2.5-coder-7b', size: '7B', files: ['qwen2.5-coder-7b-instruct-q4_k_m-00001-of-00002.gguf', 'qwen2.5-coder-7b-instruct-q4_k_m-00002-of-00002.gguf'], gb: 4.68, needGb: 6.4 }
].map((m) => ({ ...m, family: 'coder', name: `Qwen2.5-Coder ${m.size}`, repo: `Qwen/Qwen2.5-Coder-${m.size}-Instruct-GGUF` }));
// Qwen3-4B (Apache 2.0, official GGUF): placed by size between 3B and 7B.
LADDER.splice(3, 0, { id: 'qwen3-4b', size: '4B', files: ['Qwen3-4B-Q4_K_M.gguf'], gb: 2.50, needGb: 3.2, family: 'qwen3', name: 'Qwen3 4B', repo: 'Qwen/Qwen3-4B-GGUF', newest: true });
const GPU_ASSET = { 'win32-x64': 'win-vulkan-x64.zip', 'linux-x64': 'ubuntu-vulkan-x64.tar.gz', 'linux-arm64': 'ubuntu-vulkan-arm64.tar.gz' }[`${process.platform}-${process.arch}`];
/** A graphics card worth offloading to, found once: { name, vramMb } or null. Apple Silicon uses Metal through the normal build. */
let gpuInfo;
function detectGpu() {
  if (gpuInfo !== undefined) return gpuInfo; gpuInfo = null;
  if (process.env.MAXMIND_NO_GPU === '1') return gpuInfo;
  if (process.platform === 'darwin' && process.arch === 'arm64') return (gpuInfo = { name: 'Apple GPU (Metal)', vramMb: 0, metal: true });
  try { const o = execFileSync('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'], { timeout: 4000, windowsHide: true }).toString().split('\n')[0].split(','); if (o[0] && o[0].trim()) return (gpuInfo = { name: o[0].trim(), vramMb: parseInt(o[1], 10) || 0 }); } catch { /* no NVIDIA tools */ }
  try {
    const out = process.platform === 'win32' ? execFileSync('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name'], { timeout: 6000, windowsHide: true }).toString() : execFileSync('sh', ['-c', 'lspci 2>/dev/null | grep -iE "vga|3d"'], { timeout: 4000 }).toString();
    const card = out.split(/\r?\n/).find((l) => /NVIDIA|GeForce|Radeon RX|Radeon Pro|Arc\b/i.test(l)); if (card) gpuInfo = { name: card.replace(/^.*?: /, '').trim(), vramMb: 0 };
  } catch { /* no GPU info */ }
  return gpuInfo;
}
const LLAMA_TAG = process.env.LLAMA_CPP_TAG || 'b13555';
const ASSET = { 'win32-x64': 'win-cpu-x64.zip', 'win32-arm64': 'win-cpu-arm64.zip', 'linux-x64': 'ubuntu-x64.tar.gz', 'linux-arm64': 'ubuntu-arm64.tar.gz', 'darwin-arm64': 'macos-arm64.tar.gz' }[`${process.platform}-${process.arch}`];
const GB = 1024 ** 3;

/** Small ZIP reader (stored + deflate), enough for the llama.cpp Windows archive. */
function unzip(buf, dest) {
  let e = buf.length - 22; while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--; if (e < 0) throw new Error('Bad zip');
  let p = buf.readUInt32LE(e + 16); const n = buf.readUInt16LE(e + 10);
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nl).toString('utf8'); p += 46 + nl + xl + cl;
    const out = path.resolve(dest, name); if (!out.startsWith(path.resolve(dest) + path.sep)) continue; if (name.endsWith('/')) { fs.mkdirSync(out, { recursive: true }); continue; }
    const lo = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28); const data = buf.slice(lo, lo + csize);
    fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, method === 8 ? zlib.inflateRawSync(data) : data);
  }
}
const find = (dir, name) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) { const r = find(p, name); if (r) return r; } else if (e.name === name) return p; } return null; };
const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); s.on('error', rej); });

function createLocalLLM({ cfg, fetchImpl = fetch }) {
  const dir = path.join(cfg.home, 'data', 'local-llm'); const cpuDir = path.join(dir, 'llama.cpp'), gpuDir = path.join(dir, 'llama.cpp-vulkan'); const modelDir = path.join(dir, 'models');
  const useGpu = () => { const g = detectGpu(); return !!(g && !g.metal && GPU_ASSET && !gpuBroken); }; let gpuBroken = false, gpuJob = null;
  const binDir = () => (useGpu() ? gpuDir : cpuDir); const assetName = () => (useGpu() ? GPU_ASSET : ASSET);
  const available = !cfg.serverless && cfg.localTools && !!ASSET;
  let job = null; // current install: { size, phase, done, total, error }
  let srv = null; let idle = null; let starting = null;

  const exeIn = (d) => fs.existsSync(d) ? find(d, process.platform === 'win32' ? 'llama-server.exe' : 'llama-server') : null;
  const exe = () => exeIn(binDir());
  /** Gets the engine build for this computer (GPU or CPU) into its folder. */
  async function getEngine(onBytes) {
    const d = binDir(), asset = assetName(); const a = path.join(dir, 'llama-' + path.basename(d) + '.' + (asset.endsWith('.zip') ? 'zip' : 'tar.gz'));
    await download(`https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA_TAG}/llama-${LLAMA_TAG}-bin-${asset}`, a, onBytes);
    fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true });
    if (a.endsWith('.zip')) unzip(fs.readFileSync(a), d); else execFileSync('tar', ['-xzf', a, '-C', d]);
    fs.rmSync(a, { force: true }); const x = exeIn(d); if (!x) throw new Error('llama-server was not found in the download'); if (process.platform !== 'win32') fs.chmodSync(x, 0o755); return x;
  }
  const fileOf = (m) => path.join(modelDir, m.files[0]);
  const installed = () => LADDER.filter((m) => m.files.every((f) => fs.existsSync(path.join(modelDir, f))));
  const hardware = () => { const total = os.totalmem(), free = os.freemem(); const cores = os.availableParallelism ? os.availableParallelism() : os.cpus().length; const g = detectGpu(); const vram = g && !g.metal ? (g.vramMb || 0) * 1048576 * 0.85 : 0; const fit = [...LADDER].reverse().find((m) => m.needGb * GB <= total * 0.6 + vram && (m.family === 'qwen3' || !LADDER.some((q) => q.family === 'qwen3' && q.needGb * GB <= total * 0.6 + vram && q.gb >= m.gb * 0.5))) || LADDER[0]; return { totalGb: +(total / GB).toFixed(1), freeGb: +(free / GB).toFixed(1), cores, platform: `${process.platform}-${process.arch}`, recommended: fit.size, gpu: g ? { name: g.name, vramGb: g.vramMb ? +(g.vramMb / 1024).toFixed(1) : null, metal: !!g.metal, engine: useGpu() ? 'vulkan' : g.metal ? 'metal' : 'cpu' } : null }; };
  function status() {
    const have = installed(); return { available, reason: available ? null : cfg.serverless ? 'SERVERLESS' : !ASSET ? 'PLATFORM' : 'LOCAL_TOOLS_OFF', hardware: hardware(), engine: !!exe(), installing: job,
      models: LADDER.map((m) => ({ id: m.id, size: m.size, name: m.name, newest: !!m.newest, gb: m.gb, needGb: m.needGb, installed: have.includes(m) })), running: srv ? { model: srv.model.id, draft: srv.draft ? srv.draft.id : null, ctx: srv.ctx, gpu: srv.gpu } : null, gettingGpuEngine: !!(gpuJob && !gpuJob.done) };
  }

  async function download(url, file, onBytes) {
    const tmp = file + '.part'; const have = fs.existsSync(tmp) ? fs.statSync(tmp).size : 0;
    const r = await fetchImpl(url, { headers: have ? { Range: `bytes=${have}-` } : {}, redirect: 'follow' });
    if (!r.ok && r.status !== 206) throw new Error(`Download failed (${r.status}) ${url}`);
    const append = r.status === 206; if (!append && have) fs.rmSync(tmp); let got = append ? have : 0; onBytes(got);
    const w = fs.createWriteStream(tmp, { flags: append ? 'a' : 'w' });
    for await (const chunk of r.body) { got += chunk.length; onBytes(got); if (!w.write(chunk)) await new Promise((x) => w.once('drain', x)); }
    await new Promise((x, y) => w.end((e) => (e ? y(e) : x()))); fs.renameSync(tmp, file);
  }
  /** Downloads the engine (once) and one model size. Runs in the background; progress is in status().installing. */
  function install(size) {
    if (!available) throw new ProviderError('UNAVAILABLE', 'Local models run only in the desktop / local version.', { httpStatus: 400 });
    const m = LADDER.find((x) => x.size === size); if (!m) throw new ProviderError('BAD_REQUEST', 'Unknown size', { httpStatus: 400 }); if (job && !job.error && job.phase !== 'ready') return job;
    job = { size, phase: 'engine', done: 0, total: 0, error: null };
    (async () => {
      fs.mkdirSync(modelDir, { recursive: true });
      if (!exe()) await getEngine((n) => { job.done = n; });
      job.phase = 'model'; job.total = Math.round(m.gb * 1e9); let base = 0;
      for (const f of m.files) { const out = path.join(modelDir, f); if (!fs.existsSync(out)) await download(`https://huggingface.co/${m.repo}/resolve/main/${f}`, out, (n) => { job.done = base + n; }); base += fs.statSync(out).size; }
      job.phase = 'ready'; job.done = job.total;
    })().catch((e) => { job.error = e.message; });
    return job;
  }
  function remove(size) { const m = LADDER.find((x) => x.size === size); if (!m) return status(); if (srv && (srv.model === m || srv.draft === m)) stop(); for (const f of m.files) fs.rmSync(path.join(modelDir, f), { force: true }); return status(); }

  /** Which size answers this request: Auto picks by prompt difficulty and by the RAM that is free right now. */
  function choose(modelId, text) {
    const have = installed(); if (!have.length) throw new ProviderError('UNAVAILABLE', 'No local Qwen model is installed yet.', { httpStatus: 409 });
    if (modelId !== AUTO) { const m = have.find((x) => x.id === modelId); if (!m) throw new ProviderError('UNAVAILABLE', 'This size is not installed.', { httpStatus: 409 }); return m; }
    const g = useGpu() && detectGpu(); const free = os.freemem() + (srv ? srv.model.gb * GB : 0) + (g && g.vramMb ? g.vramMb * 1048576 * 0.85 : 0); const fits = have.filter((x) => x.needGb * GB <= free + 0.5 * GB); const pool = fits.length ? fits : [have[0]];
    const hard = isHard(text);
    if (!hard && srv && pool.includes(srv.model)) return srv.model; // already loaded: no reload for small talk
    return hard ? pool[pool.length - 1] : pool[0];
  }
  function isHard(text) { return text.length > 600 || /```|\b(refactor|debug|architecture|implement|optimi[sz]e|algorithm|bug|class|function|prove|why|python|javascript|html|css|sql|script)\b|اصلح|برمج|كود|ليه|اشرح|دال[ةه]|فانكشن|فنكشن|بايثون|جافا|سكريبت|برنامج|موقع|ابني|اعمل/i.test(text); }
  function stop() { if (srv) { try { srv.proc.kill(); } catch { /* gone */ } srv = null; } clearTimeout(idle); }
  /** minCtx: the context this request needs; a running model with less is restarted bigger (up to 32K). */
  async function ensure(m, minCtx = 0) {
    clearTimeout(idle); idle = setTimeout(stop, 10 * 60000); idle.unref && idle.unref();
    if (srv && srv.model === m && srv.ctx >= minCtx) return srv; if (starting) { await starting.catch(() => {}); if (srv && srv.model === m && srv.ctx >= minCtx) return srv; }
    stop();
    // A GPU is here but only the CPU engine was downloaded (older install): use the CPU now, fetch the GPU engine (~30 MB) for next time.
    if (useGpu() && !exe() && exeIn(cpuDir) && !gpuJob) { gpuJob = { done: false }; getEngine(() => {}).then(() => { gpuJob.done = true; }, () => { gpuJob = null; gpuBroken = true; }); }
    const gpuX = useGpu() ? exe() : null; const x = gpuX || exeIn(cpuDir) || exe(); if (!x) throw new ProviderError('UNAVAILABLE', 'The local engine is not installed.', { httpStatus: 409 });
    starting = (async () => {
      const port = await freePort(); const cores = os.availableParallelism ? os.availableParallelism() : os.cpus().length;
      const g = detectGpu(); const spare = os.freemem() + (gpuX && g && g.vramMb ? g.vramMb * 1048576 * 0.85 : 0) - m.gb * GB; const byRam = spare > 4 * GB ? 16384 : spare > 2 * GB ? 8192 : 4096; // the agent's instructions alone are ~2K tokens, so never under 4K
      const ctx = Math.min(32768, Math.max(byRam, Math.ceil(minCtx / 1024) * 1024));
      const draft = m.gb >= 2 && m.family === 'coder' && installed().find((d) => d.size === '0.5B'); // drafts must share the model family's vocabulary
      const args = ['-m', fileOf(m), '--host', '127.0.0.1', '--port', String(port), '-c', String(ctx), '-t', String(Math.max(1, Math.min(cores - 1, 8))), '-np', '1', '-b', '512', '-ub', '256', '-fa', 'on', '-ctk', process.env.MAXMIND_KV_K || 'q8_0', '-ctv', process.env.MAXMIND_KV_V || 'q4_0', '--cache-reuse', '256', '--jinja', '-a', m.id];
      if (draft) args.push('-md', fileOf(draft), '--draft-max', '8', '--draft-min', '1');
      const onGpu = !!gpuX || !!(detectGpu() && detectGpu().metal); if (gpuX) args.push('-fit', 'on', '-lm', 'none'); // on the card: read the file once into card memory instead of keeping it mapped in RAM else if (!onGpu) args.push('-ngl', '0');
      const proc = spawn(x, args, { cwd: path.dirname(x), stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true }); let tail = '';
      proc.stderr.on('data', (d) => { tail = (tail + d).slice(-2000); }); proc.on('exit', () => { if (srv && srv.proc === proc) srv = null; });
      for (let i = 0; i < 600; i++) { if (proc.exitCode !== null) throw new ProviderError('UNAVAILABLE', 'The local engine stopped: ' + tail.split('\n').filter(Boolean).slice(-2).join(' '), { httpStatus: 503 });
        try { const r = await fetchImpl(`http://127.0.0.1:${port}/health`); if (r.ok) { srv = { proc, port, model: m, draft: draft || null, ctx, gpu: onGpu ? (detectGpu() || {}).name || 'GPU' : null }; return srv; } } catch { /* loading */ } await new Promise((r) => setTimeout(r, 200)); }
      proc.kill(); throw new ProviderError('TIMEOUT', 'The local model took too long to load.', { httpStatus: 504 });
    })();
    try { return await starting; }
    catch (e) { if (!useGpu() || gpuBroken) throw e; gpuBroken = true; starting = null; return ensure(m); } // the graphics card would not start it: run on the CPU from now on
    finally { starting = null; }
  }

  // ---- provider adapter (OpenAI-style API of llama-server)
  const checkKey = (c) => { if ((c.apiKey || '').trim() !== KEY) throw new ProviderError('AUTH_FAILED', `Use the key "${KEY}" for the local Qwen model`, { httpStatus: 401 }); };
  const flat = (m) => typeof m.content === 'string' ? m.content : (m.content || []).filter((x) => x.type === 'text').map((x) => x.text).join('\n');
  const CAPS = { ...UNKNOWN_CAPS(), chat: true, vision: false, streaming: true, toolCalling: false, embeddings: false, imageGeneration: false, audioInput: false, audioOutput: false, structuredOutput: false };
  const FREE = { inputPer1M: 0, outputPer1M: 0, cachedInputPer1M: null, imagePerUnit: null, source: 'local (free, offline)' };
  async function listModels(c) {
    checkKey(c); const have = installed(); const one = (id, name) => ({ modelId: id, name, kind: 'chat', kindSource: 'local', owner: 'qwen', capabilities: CAPS, contextWindow: 32768, inputModalities: ['text'], outputModalities: ['text'], pricing: FREE });
    return [...(have.length ? [one(AUTO, 'Qwen · Auto (adaptive, offline)')] : []), ...have.map((m) => one(m.id, `${m.name} · offline`))];
  }
  async function streamChat(c, req, onDelta) {
    checkKey(c); const msgs = [...(req.system ? [{ role: 'system', content: req.system }] : []), ...req.messages.map((m) => ({ role: m.role === 'assistant' ? 'assistant' : m.role === 'system' ? 'system' : 'user', content: flat(m) }))];
    const last = flat(req.messages[req.messages.length - 1] || { content: '' });
    if (/^Reply with the single word/.test(last)) { if (!installed().length) throw new ProviderError('UNAVAILABLE', 'Not installed', { httpStatus: 409 }); onDelta && onDelta('ok'); return { content: 'ok', finishReason: 'stop', usage: { input: 1, output: 1, total: 2 } }; }
    const m = choose(req.model, last); const want = Math.min(32768, Math.ceil(JSON.stringify(msgs).length / 3) + Math.min(req.maxTokens || 1024, 2048)); let s = await ensure(m, want); if (process.env.MAXMIND_DEBUG_LOCAL) console.error('LOCAL REQUEST', m.id, JSON.stringify(msgs).slice(0, 3000));
    const ask = () => fetchImpl(`http://127.0.0.1:${s.port}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: req.signal,
      body: JSON.stringify({ messages: msgs, stream: true, max_tokens: Math.max(256, Math.min(req.maxTokens || 4096, s.ctx - Math.ceil(JSON.stringify(msgs).length / 3.2))), temperature: req.temperature ?? (m.family === 'qwen3' ? 0.6 : 0.4), cache_prompt: true, stream_options: { include_usage: true }, ...(m.family === 'qwen3' ? { chat_template_kwargs: { enable_thinking: isHard(last) } } : {}) }) });
    let r = await ask();
    if (r.status === 400) { const body = await r.text(); const n = (body.match(/n_prompt_tokens\"?:\s*(\d+)/) || [])[1]; // too long for the running context: restart bigger once
      if (!/exceed_context_size|exceeds the available context/.test(body) || !n) throw new ProviderError('BAD_REQUEST', body.slice(0, 300), { httpStatus: 400 });
      s = await ensure(m, Math.min(32768, Number(n) + 1536)); r = await ask(); }
    if (!r.ok) throw new ProviderError(r.status === 400 ? 'BAD_REQUEST' : 'UNAVAILABLE', (await r.text()).slice(0, 300), { httpStatus: r.status });
    let content = '', finish = 'stop', usage = null, buf = ''; const dec = new TextDecoder();
    for await (const ch of r.body) { buf += dec.decode(ch, { stream: true }); let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (!line.startsWith('data:')) continue; const d = line.slice(5).trim(); if (d === '[DONE]') continue;
      let j; try { j = JSON.parse(d); } catch { continue; } const ch0 = j.choices && j.choices[0]; if (ch0 && ch0.delta && ch0.delta.content) { content += ch0.delta.content; onDelta && onDelta(ch0.delta.content); } if (ch0 && ch0.finish_reason) finish = ch0.finish_reason; if (j.usage) usage = j.usage; } }
    const u = usage ? { input: usage.prompt_tokens, output: usage.completion_tokens, total: usage.total_tokens } : { input: Math.ceil(JSON.stringify(msgs).length / 4), output: Math.ceil(content.length / 4), estimated: true }; if (!u.total) u.total = u.input + u.output;
    return { content, finishReason: finish, usage: u, servedBy: m.id };
  }
  const adapter = {
    id: 'qwen-local', listModels, streamChat, chat: (c, req) => streamChat(c, req, null),
    validateKey: async (c) => { const models = await listModels(c); return { valid: true, modelCount: models.length, models }; },
    healthCheck: async (c, modelId) => { const t0 = Date.now(); try { checkKey(c); const ok = modelId === AUTO ? installed().length > 0 : installed().some((m) => m.id === modelId); return ok ? { state: 'HEALTHY', latencyMs: Date.now() - t0, httpStatus: 200, error: null } : { state: 'UNAVAILABLE', latencyMs: 0, httpStatus: 409, error: 'Not installed' }; } catch (e) { return { state: 'AUTH_FAILED', latencyMs: 0, httpStatus: 401, error: e.message }; } },
    getCapabilities: async () => ({ source: 'local' })
  };
  const providerDef = { id: 'qwen-local', name: 'Qwen (offline on this computer)', website: 'https://github.com/QwenLM/Qwen2.5-Coder', apiBaseUrl: 'http://127.0.0.1', documentationUrl: null, apiKeyUrl: null,
    adapter: 'qwen-local', authenticationMethod: 'local', classification: 'FREE', tags: ['local', 'offline'], keyPatterns: [`^${KEY}$`], hintPriority: 9, modelDiscoveryMethod: 'local files' };
  /** Makes sure this user's "Qwen (offline)" connection exists and lists every installed size. Called at startup, on the Local AI page and after installs. */
  async function connectFor(connections, userId, ip, { force = false } = {}) {
    if (!available || !installed().length) return { ok: false, models: 0 };
    const mine = (await connections.list(userId)).filter((c) => c.providerId === KEY);
    if (!force && mine.length && mine[0].stats && mine[0].stats.enabled >= installed().length + 1) { if (connections.healConnection) await connections.healConnection(mine[0].id).catch(() => {}); return { ok: true, models: mine[0].stats.enabled, already: true }; }
    for (const c of mine) await connections.remove(userId, c.id, ip);
    const pv = await connections.preview(userId, { apiKey: KEY, providerId: KEY }); if (!pv.ok) return { ok: false, models: 0, error: pv.error };
    await connections.previewHealth(userId, pv.pendingId); await connections.save(userId, { pendingId: pv.pendingId, name: 'Qwen (offline)', enableModelIds: pv.models.map((m) => m.modelId), ip });
    return { ok: true, models: pv.models.length };
  }
  return { status, install, remove, stop, adapter, providerDef, KEY, AUTO, LADDER, available, connectFor, _choose: choose };
}
module.exports = { createLocalLLM, unzip };
