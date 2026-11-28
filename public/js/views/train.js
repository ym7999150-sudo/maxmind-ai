import { h, clear, GET, POST, toast, errMsg, fmt, skeleton, emptyState, guard, confirmDialog, renderMarkdown } from '../core.js';
import { t } from '../i18n.js';

/** MaxCoder: train MAXMIND's own ~7M-parameter code model locally and try it. */
let timer = null;
export function stopTrain() { clearInterval(timer); timer = null; }

const FIELDS = ['n_layer', 'n_head', 'n_embd', 'block_size', 'dropout', 'batch_size', 'max_iters', 'learning_rate', 'min_lr', 'warmup_iters', 'eval_interval', 'eval_iters', 'threads', 'max_minutes'];
const estimate = (c, vocab) => 12 * c.n_layer * c.n_embd ** 2 + (vocab || 96) * c.n_embd + 2 * c.n_layer * c.n_embd + c.n_embd;

export async function renderTrain(root) {
  stopTrain();
  clear(root).append(skeleton(4));
  let d;
  try { d = await GET('/trainer/status?start=1'); } catch (e) { clear(root).append(serviceError(root, errMsg(e))); return; }

  const inputs = {}; let formCfg = null;
  const els = {
    est: h('b'), iter: h('b'), train: h('b'), val: h('b'), tps: h('b'), params: h('b'), bar: h('i'),
    badge: h('span', { class: 'badge' }), log: h('pre', { class: 'mm-log', dir: 'ltr' }),
    canvas: h('canvas', { class: 'mm-chart', 'aria-label': t('train.chart') }),
    start: h('button', { class: 'btn primary' }, '▶ ' + t('train.fromScratch')), resume: h('button', { class: 'btn' }, '⟳ ' + t('train.resume')),
    stop: h('button', { class: 'btn danger' }, '■ ' + t('train.stop'))
  };
  const cfgNow = () => Object.fromEntries(FIELDS.map((k) => [k, parseFloat(inputs[k].value)]));
  const updEst = () => { els.est.textContent = (estimate(cfgNow(), d.status.vocab) / 1e6).toFixed(2) + 'M'; };
  const form = h('div', { class: 'mm-form' }, FIELDS.map((k) => { inputs[k] = h('input', { type: 'number', step: 'any', dir: 'ltr', oninput: updEst }); return h('label', null, h('span', { class: 'muted sm' }, t('train.f.' + k)), inputs[k]); }));

  const prompt = h('textarea', { rows: 5, dir: 'ltr', class: 'mono', spellcheck: false }); prompt.value = 'def fibonacci(n):';
  const gLen = h('input', { type: 'number', value: 400, dir: 'ltr' }), gTemp = h('input', { type: 'number', step: '0.1', value: 0.7, dir: 'ltr' }), gTopk = h('input', { type: 'number', value: 20, dir: 'ltr' });
  const out = h('pre', { class: 'mm-out', dir: 'ltr' });
  const genBtn = h('button', { class: 'btn primary' }, '✨ ' + t('train.generate')); let busy = false;
  genBtn.onclick = guard(async () => {
    busy = true; genBtn.disabled = true; genBtn.textContent = '⏳ ' + t('train.generating');
    try { const r = await POST('/trainer/generate', { prompt: prompt.value, maxTokens: +gLen.value, temperature: +gTemp.value, topK: +gTopk.value }); clear(out).append(h('span', { class: 'mm-prompt' }, r.prompt), r.completion); }
    finally { busy = false; genBtn.disabled = false; genBtn.textContent = '✨ ' + t('train.generate'); }
  });
  const sample = (label, text) => h('button', { class: 'btn sm', onclick: () => { prompt.value = text; } }, label);

  els.start.onclick = guard(async () => { if (d.status.has_ckpt && !(await confirmDialog(t('train.confirmNew')))) return; await POST('/trainer/start', { cfg: cfgNow() }); toast(t('train.started'), 'ok'); refresh(); });
  els.resume.onclick = guard(async () => { await POST('/trainer/start', { cfg: cfgNow(), resume: true }); toast(t('train.started'), 'ok'); refresh(); });
  els.stop.onclick = guard(async () => { await POST('/trainer/stop', {}); toast(t('train.stopping')); refresh(); });


  // ---- two modes: Chat (talks + web search) and Coder (the trained model)
  let coderBox;
  const msgs = h('div', { class: 'mm-chat' });
  const ask = h('textarea', { rows: 2, dir: 'auto', class: 'mm-ask', placeholder: t('train.chatPh') });
  const askBtn = h('button', { class: 'btn primary' }, t('train.ask'));
  const bubble = (who, html) => { const b = h('div', { class: 'mm-msg ' + who, dir: 'auto' }); if (who === 'me') b.textContent = html; else b.innerHTML = html; msgs.append(b); msgs.scrollTop = msgs.scrollHeight; return b; };
  bubble('bot', renderMarkdown(t('train.chatHello')));
  askBtn.onclick = guard(async () => {
    const text = ask.value.trim(); if (!text) return; ask.value = ''; bubble('me', text);
    const wait = bubble('bot', '⏳ ' + t('train.thinking')); askBtn.disabled = true;
    try { const r = await POST('/trainer/chat', { message: text }); wait.innerHTML = renderMarkdown(r.answer); wait.querySelectorAll('a').forEach((a) => { a.target = '_blank'; a.rel = 'noopener noreferrer'; }); if (r.mode === 'web' || r.mode === 'url') refresh(); }
    catch (e) { wait.textContent = '⚠️ ' + errMsg(e); }
    finally { askBtn.disabled = false; msgs.scrollTop = msgs.scrollHeight; }
  });
  ask.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); askBtn.click(); } });
  const chatBox = h('div', null, msgs, h('div', { class: 'row', style: { marginTop: '8px', alignItems: 'flex-end' } }, ask, askBtn),
    h('p', { class: 'muted sm' }, t('train.chatNote')));
  const modeChat = h('button', { class: 'btn primary' }, '💬 ' + t('train.modeChat')), modeCoder = h('button', { class: 'btn' }, '🧑‍💻 ' + t('train.modeCoder'));
  const setMode = (m) => { chatBox.hidden = m !== 'chat'; coderBox.hidden = m !== 'coder'; modeChat.className = 'btn' + (m === 'chat' ? ' primary' : ''); modeCoder.className = 'btn' + (m === 'coder' ? ' primary' : ''); };
  modeChat.onclick = () => setMode('chat'); modeCoder.onclick = () => setMode('coder');

  const stat = (label, el, extra) => h('div', { class: 'card' }, h('span', { class: 'muted sm' }, label), el, extra || null);
  clear(root).append(h('div', { class: 'wrap' },
    h('div', { class: 'row' }, h('h2', { class: 'grow' }, '🧠 MaxCoder'), els.badge),
    h('p', { class: 'muted' }, t('train.intro')),
    h('div', { class: 'kv' }, stat(t('train.step'), els.iter, h('div', { class: 'mm-bar' }, els.bar)), stat('Train loss', els.train), stat('Val loss', els.val), stat(t('train.tps'), els.tps), stat(t('train.params'), els.params)),
    h('div', { class: 'mm-grid' },
      h('div', { class: 'card' }, h('h3', null, t('train.settings')), form,
        h('div', { class: 'mm-est' }, h('span', { class: 'muted sm' }, t('train.estimate')), els.est),
        h('div', { class: 'row' }, els.start, els.resume, els.stop), h('p', { class: 'muted sm' }, t('train.saveNote'))),
      h('div', { class: 'card' }, h('h3', null, t('train.chart')), els.canvas,
        h('div', { class: 'row sm muted' }, h('span', { class: 'mm-key', style: { background: 'var(--ok)' } }), 'train', h('span', { class: 'mm-key', style: { background: 'var(--accent)' } }), 'val'))),
    h('div', { class: 'mm-grid' },
      h('div', { class: 'card' }, h('div', { class: 'row', style: { marginBottom: '10px' } }, modeChat, modeCoder), chatBox,
        coderBox = h('div', { hidden: true }, h('p', { class: 'muted sm' }, t('train.playground')), prompt,
        h('div', { class: 'mm-form', style: { gridTemplateColumns: 'repeat(3,1fr)' } }, h('label', null, h('span', { class: 'muted sm' }, t('train.len')), gLen), h('label', null, h('span', { class: 'muted sm' }, 'Temperature'), gTemp), h('label', null, h('span', { class: 'muted sm' }, 'Top-k'), gTopk)),
        h('div', { class: 'row' }, genBtn, sample('def', 'import os\n\ndef '), sample('class', 'class Stack:\n    def __init__(self):'), sample('for', '    for i in range('), sample('عربي', 'اللغة العربية هي')), out,
        h('p', { class: 'muted sm' }, t('train.useInChat')))),
      h('div', { class: 'card' }, h('h3', null, t('train.log')), els.log))));

  // ---- cloud training (GitHub Actions) + web knowledge
  const cloudInfo = h('div', { class: 'muted sm' });
  const pullBtn = h('button', { class: 'btn primary' }, '⬇ ' + t('train.pull'));
  pullBtn.onclick = guard(async () => { pullBtn.disabled = true; try { const r = await POST('/trainer/pull', {}); toast(t('train.pulled', { n: fmt.num(r.iter) }), 'ok'); refresh(); } finally { pullBtn.disabled = false; } });
  const actionsLink = h('a', { target: '_blank', rel: 'noopener noreferrer', class: 'btn' }, '☁ ' + t('train.openActions'));
  const q = h('input', { type: 'text', dir: 'auto', maxlength: 200, placeholder: t('train.learnPh') });
  const lang = h('select', { style: { width: 'auto' } }, h('option', { value: 'ar' }, 'العربية'), h('option', { value: 'en' }, 'English'));
  const lim = h('input', { type: 'number', value: 3, min: 1, max: 10, dir: 'ltr', style: { width: '70px' } });
  const url = h('input', { type: 'url', dir: 'ltr', maxlength: 2000, placeholder: 'https://…' });
  const kList = h('div', { class: 'mm-klist' }), kSum = h('div', { class: 'muted sm' });
  const learning = async (body, btn) => { btn.disabled = true; const old = btn.textContent; btn.textContent = '⏳ ' + t('train.learning'); try { const r = await POST('/trainer/learn', body); toast(t('train.learned', { n: r.saved.length }), 'ok'); refresh(); } finally { btn.disabled = false; btn.textContent = old; } };
  const learnBtn = h('button', { class: 'btn primary' }, '🌐 ' + t('train.learn')); learnBtn.onclick = guard(() => q.value.trim() && learning({ query: q.value.trim(), lang: lang.value, limit: +lim.value }, learnBtn));
  q.addEventListener('keydown', (e) => e.key === 'Enter' && learnBtn.click());
  const urlBtn = h('button', { class: 'btn' }, t('train.learnUrl')); urlBtn.onclick = guard(() => url.value.trim() && learning({ url: url.value.trim() }, urlBtn));
  const srcBtn = h('button', { class: 'btn' }, '📚 ' + t('train.learnSources')); srcBtn.onclick = guard(() => learning({ sources: true, limit: 2 }, srcBtn));
  function paintCloud(s) {
    actionsLink.href = `https://github.com/${s.repo}/actions/workflows/maxcoder-train.yml`;
    cloudInfo.textContent = s.ckpt_saved ? t('train.ckptInfo', { step: fmt.num(s.iter), date: fmt.time(s.ckpt_saved * 1000) }) : t('train.noCkpt');
    pullBtn.disabled = s.running || !!s.busy;
    const k = s.knowledge; kSum.textContent = t('train.kSummary', { n: k.docs, ar: k.ar, en: k.en, kb: fmt.num(Math.round(k.bytes / 1024)) });
    clear(kList).append(...k.items.slice().reverse().map((x) => h('div', { class: 'row sm' }, h('span', { class: 'chip' }, x.lang), h('a', { class: 'grow', dir: 'auto', href: x.source, target: '_blank', rel: 'noopener noreferrer' }, x.title),
      h('button', { class: 'btn sm ghost', title: t('common.delete'), 'aria-label': t('common.delete'), onclick: guard(async () => { await POST('/trainer/forget', { file: x.file }); refresh(); }) }, '🗑️'))));
  }
  root.querySelector('.wrap').append(h('div', { class: 'mm-grid', style: { gridTemplateColumns: '1fr 1fr' } },
    h('div', { class: 'card' }, h('h3', null, '☁ ' + t('train.cloud')), h('p', { class: 'muted sm' }, t('train.cloudIntro')),
      h('div', { class: 'row' }, pullBtn, actionsLink), cloudInfo, h('p', { class: 'muted sm' }, t('train.light', { n: d.status.light_threads, cores: d.status.cores }))),
    h('div', { class: 'card' }, h('h3', null, '🌐 ' + t('train.knowledge')), h('p', { class: 'muted sm' }, t('train.knowledgeIntro')),
      h('div', { class: 'row' }, q, lang, lim, learnBtn), h('div', { class: 'row', style: { marginTop: '8px' } }, url, urlBtn), h('div', { class: 'row', style: { margin: '8px 0' } }, srcBtn, kSum), kList)));

  function paint(s) {
    if (!formCfg) { formCfg = s.cfg; FIELDS.forEach((k) => { inputs[k].value = s.cfg[k]; }); updEst(); }
    const hist = s.history || [], last = hist[hist.length - 1];
    els.iter.textContent = `${fmt.num(s.iter)} / ${fmt.num(s.cfg.max_iters)}`;
    els.bar.style.width = Math.min(100, (100 * s.iter) / s.cfg.max_iters) + '%';
    els.train.textContent = s.running && s.last_loss ? s.last_loss.toFixed(3) : last ? last.train.toFixed(3) : '—';
    els.val.textContent = last ? last.val.toFixed(3) : '—';
    els.tps.textContent = s.running ? fmt.num(s.tok_per_s) : '—';
    els.params.textContent = (s.params ? (s.params / 1e6).toFixed(2) + 'M · ' : '') + s.device.toUpperCase();
    const phase = s.running ? (s.phase === 'preparing_data' ? 'train.preparing' : 'train.running') : s.ready ? 'train.ready' : 'train.untrained';
    els.badge.className = 'badge ' + (s.running ? 'HEALTHY' : s.ready ? 'HEALTHY' : 'UNKNOWN'); els.badge.textContent = t(phase);
    els.start.disabled = s.running; els.resume.disabled = s.running || !s.has_ckpt; els.stop.disabled = !s.running; if (!busy) genBtn.disabled = !s.ready;
    const atEnd = els.log.scrollTop + els.log.clientHeight >= els.log.scrollHeight - 5; els.log.textContent = s.log.join('\n') || t('train.noLog'); if (atEnd) els.log.scrollTop = els.log.scrollHeight;
    drawChart(els.canvas, hist); paintCloud(s);
  }
  async function refresh() { try { const r = await GET('/trainer/status?start=1'); d = r; paint(r.status); } catch (e) { els.badge.className = 'badge AUTH_FAILED'; els.badge.textContent = errMsg(e); } }
  paint(d.status);
  timer = setInterval(() => { if (!root.isConnected) return stopTrain(); refresh(); }, 2500);
}

function serviceError(root, msg) {
  return h('div', { class: 'wrap' }, h('h2', null, '🧠 MaxCoder'), h('div', { class: 'card' }, h('p', null, t('train.serviceDown')), h('pre', { class: 'mm-log', dir: 'ltr' }, msg), h('p', { class: 'muted sm', dir: 'ltr' }, 'pip install torch numpy'),
    h('button', { class: 'btn primary', onclick: () => renderTrain(root) }, t('train.retry'))));
}

function drawChart(cv, hist) {
  const css = getComputedStyle(document.documentElement), col = (v) => css.getPropertyValue(v).trim();
  const dpr = devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight; if (!W) return;
  cv.width = W * dpr; cv.height = H * dpr; const g = cv.getContext('2d'); g.scale(dpr, dpr);
  const L = 44, R = 12, T = 10, B = 22; g.font = '11px system-ui'; g.fillStyle = col('--muted'); g.strokeStyle = col('--border');
  if (!hist.length) { g.textAlign = 'center'; g.fillText(t('train.noData'), W / 2, H / 2); return; }
  const xs = hist.map((p) => p.iter), ys = hist.flatMap((p) => [p.train, p.val]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs, x0 + 1), y0 = Math.floor(Math.min(...ys) * 10) / 10, y1 = Math.ceil(Math.max(...ys) * 10) / 10;
  const X = (v) => L + ((v - x0) / (x1 - x0)) * (W - L - R), Y = (v) => T + (1 - (v - y0) / (y1 - y0 || 1)) * (H - T - B);
  g.lineWidth = 1; for (let i = 0; i <= 4; i++) { const v = y0 + ((y1 - y0) * i) / 4; g.beginPath(); g.moveTo(L, Y(v)); g.lineTo(W - R, Y(v)); g.stroke(); g.fillText(v.toFixed(2), 4, Y(v) + 4); }
  g.fillText(x0, L, H - 5); g.textAlign = 'right'; g.fillText(x1, W - R, H - 5); g.textAlign = 'left';
  [['train', col('--ok')], ['val', col('--accent')]].forEach(([k, c]) => {
    g.strokeStyle = c; g.fillStyle = c; g.lineWidth = 2; g.beginPath(); hist.forEach((p, i) => (i ? g.lineTo(X(p.iter), Y(p[k])) : g.moveTo(X(p.iter), Y(p[k])))); g.stroke();
    hist.forEach((p) => { g.beginPath(); g.arc(X(p.iter), Y(p[k]), 2.5, 0, 7); g.fill(); });
  });
}
