'use strict';
/**
 * Free, offline speech to text: whisper.cpp with the small multilingual "base" model (Arabic + English, ~57 MB).
 * Used when no cloud speech model is connected and the browser has no speech recognition of its own
 * (the desktop window, Firefox). Downloaded once (~70 MB in all), then works with no internet and no key.
 * The browser sends 16 kHz mono WAV, which is what whisper.cpp reads.
 */
const fs = require('fs'); const os = require('os'); const path = require('path'); const { execFile, execFileSync } = require('child_process');
const { MaxMindError } = require('@maxmind-ai/core'); const { unzip } = require('./local-llm');

const TAG = process.env.WHISPER_CPP_TAG || 'b5907';
const ASSET = { 'win32-x64': 'whisper-bin-x64.zip', 'linux-x64': 'whisper-bin-ubuntu-x64.tar.gz', 'linux-arm64': 'whisper-bin-ubuntu-arm64.tar.gz' }[`${process.platform}-${process.arch}`];
const MODEL = { file: 'ggml-base-q5_1.bin', url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base-q5_1.bin' };
const find = (dir, names) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) { const r = find(p, names); if (r) return r; } else if (names.includes(e.name)) return p; } return null; };

function createWhisper({ cfg, fetchImpl = fetch }) {
  const dir = path.join(cfg.home, 'data', 'whisper'); const binDir = path.join(dir, 'bin'); const model = path.join(dir, MODEL.file);
  const available = !cfg.serverless && cfg.localTools && !!ASSET;
  let job = null;
  const exe = () => fs.existsSync(binDir) ? find(binDir, process.platform === 'win32' ? ['whisper-cli.exe', 'main.exe'] : ['whisper-cli', 'main']) : null;
  const ready = () => available && !!exe() && fs.existsSync(model);
  const status = () => ({ available, ready: ready(), reason: available ? null : cfg.serverless ? 'SERVERLESS' : !ASSET ? 'PLATFORM' : 'LOCAL_TOOLS_OFF', installing: job });

  async function download(url, file, onBytes) {
    const tmp = file + '.part'; const r = await fetchImpl(url, { redirect: 'follow' }); if (!r.ok) throw new Error(`Download failed (${r.status}) ${url}`);
    const total = Number(r.headers.get('content-length')) || 0; let got = 0; const w = fs.createWriteStream(tmp);
    for await (const chunk of r.body) { got += chunk.length; onBytes(got, total); if (!w.write(chunk)) await new Promise((x) => w.once('drain', x)); }
    await new Promise((x, y) => w.end((e) => (e ? y(e) : x()))); fs.renameSync(tmp, file);
  }
  /** Gets the engine and the model in the background; status().installing shows progress. */
  function install() {
    if (!available) throw new MaxMindError('STT_UNAVAILABLE', 'Offline speech recognition runs in the Windows and Linux apps.', { status: 409 });
    if (ready()) return status(); if (job && !job.error) return status();
    job = { phase: 'engine', done: 0, total: 0, error: null };
    (async () => {
      fs.mkdirSync(binDir, { recursive: true });
      if (!exe()) { const a = path.join(dir, ASSET); await download(`https://github.com/ggml-org/whisper.cpp/releases/download/${TAG}/${ASSET}`, a, (n, t) => { job.done = n; job.total = t; });
        if (a.endsWith('.zip')) unzip(fs.readFileSync(a), binDir); else execFileSync('tar', ['-xzf', a, '-C', binDir]); fs.rmSync(a, { force: true });
        const x = exe(); if (!x) throw new Error('The speech engine archive had no whisper-cli.'); if (process.platform !== 'win32') fs.chmodSync(x, 0o755); }
      job.phase = 'model'; job.done = 0; job.total = 0;
      if (!fs.existsSync(model)) await download(MODEL.url, model, (n, t) => { job.done = n; job.total = t; });
      job.phase = 'ready';
    })().catch((e) => { job.error = e.message; });
    return status();
  }
  /** wav: 16 kHz mono PCM WAV. lang: 'ar', 'en' or 'auto'. */
  function transcribe(wav, lang = 'auto') {
    if (!ready()) throw new MaxMindError('STT_INSTALL', 'The free offline speech engine is not downloaded yet.', { status: 409 });
    const f = path.join(os.tmpdir(), `mm-voice-${process.pid}-${Date.now()}.wav`); fs.writeFileSync(f, wav); const x = exe();
    const env = { ...process.env, LD_LIBRARY_PATH: [path.dirname(x), process.env.LD_LIBRARY_PATH].filter(Boolean).join(':') };
    const args = ['-m', model, '-f', f, '-l', /^(ar|en)$/.test(lang) ? lang : 'auto', '-nt', '-np', '-t', String(Math.max(1, Math.min(8, os.cpus().length)))];
    return new Promise((res, rej) => execFile(x, args, { env, timeout: 120000, maxBuffer: 4 << 20, windowsHide: true, encoding: 'buffer' }, (err, out, errOut) => {
      fs.rmSync(f, { force: true });
      if (err) return rej(new MaxMindError('STT_FAILED', 'Speech recognition failed: ' + String(errOut || err.message).slice(-300), { status: 500 }));
      res({ text: out.toString('utf8').replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim(), model: 'whisper.cpp base (offline)' });
    }));
  }
  return { status, install, transcribe, ready };
}
module.exports = { createWhisper };
