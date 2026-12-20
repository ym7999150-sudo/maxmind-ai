import { h, clear, GET, POST, toast, errMsg, fmt, skeleton, guard, confirmDialog, renderMarkdown, pageHead } from '../core.js';
import { t } from '../i18n.js';
import { icon } from '../icons.js';

/** MaxCoder: MAXMIND's own AI. Chat mode (agent team) + a family of small models trained on GitHub and run locally. */
let timer = null;
export function stopTrain() { clearInterval(timer); timer = null; }

const FIELDS = ['n_layer', 'n_head', 'n_embd', 'block_size', 'dropout', 'batch_size', 'max_iters', 'learning_rate', 'min_lr', 'warmup_iters', 'eval_interval', 'eval_iters', 'threads', 'max_minutes'];
const estimate = (c) => 12 * c.n_layer * c.n_embd ** 2 + 256 * c.n_embd + 2 * c.n_layer * c.n_embd;
const AGENT_ICON = { router: 'compass', memory: 'memory', research: 'globe', verify: 'scale', writer: 'pen', calc: 'calc', coder: 'code', learner: 'learn' };
const btn = (ico, label, cls = 'btn') => h('button', { class: cls }, icon(ico, { size: 16 }), h('span', null, label));
const setBtn = (b, ico, label) => { clear(b).append(icon(ico, { size: 16 }), h('span', null, label)); };
const title = (ico, text) => h('h3', { class: 'mm-title' }, icon(ico), text);

export async function renderTrain(root) {
  stopTrain();
  clear(root).append(skeleton(4));
  let d;
  try { d = await GET('/trainer/status?start=1'); } catch (e) { clear(root).append(serviceError(root, errMsg(e))); return; }
  if (d.service && d.service.available === false) { clear(root).append(h('div', { class: 'page' }, pageHead('MaxCoder', t('train.intro'), null, 'cpu'), h('div', { class: 'callout' }, icon('info', { size: 18 }), h('div', { class: 'c-body' }, h('div', { class: 'c-title' }, t('mc.localOnly')), h('p', null, t('mc.localOnlyD')))), h('div', { class: 'row', style: { marginTop: '16px' } }, h('a', { class: 'btn primary', href: '#/providers' }, icon('plug', { size: 16 }), t('prov.addKey')), h('a', { class: 'btn', href: '#/chat' }, icon('chat', { size: 16 }), t('nav.chat'))))); return; }

  // ---------------------------------------------------------------- training settings + model family
  const inputs = {}; let formCfg = null;
  const modelSel = h('select', { class: 'mm-select' });
  const els = {
    est: h('b'), iter: h('b'), train: h('b'), val: h('b'), tps: h('b'), params: h('b'), bar: h('i'),
    badge: h('span', { class: 'badge' }), log: h('pre', { class: 'mm-log', dir: 'ltr' }),
    canvas: h('canvas', { class: 'mm-chart', 'aria-label': t('train.chart') }),
    start: btn('play', t('train.fromScratch'), 'btn primary'), resume: btn('refresh', t('train.resume')), stop: btn('stop', t('train.stop'), 'btn danger')
  };
  const cfgNow = () => ({ ...Object.fromEntries(FIELDS.map((k) => [k, parseFloat(inputs[k].value)])), model: modelSel.value });
  const updEst = () => { els.est.textContent = (estimate(cfgNow()) / 1e6).toFixed(2) + 'M'; };
  const form = h('div', { class: 'mm-form' }, FIELDS.map((k) => { inputs[k] = h('input', { type: 'number', step: 'any', dir: 'ltr', oninput: updEst }); return h('label', null, h('span', { class: 'muted sm' }, t('train.f.' + k)), inputs[k]); }));
  modelSel.onchange = () => { const m = (d.status.family || []).find((x) => x.id === modelSel.value); if (m) { Object.entries(m.arch).forEach(([k, v]) => { inputs[k].value = v; }); updEst(); } };

  els.start.onclick = guard(async () => { const m = (d.status.family || []).find((x) => x.id === modelSel.value); if (m && m.ready && !(await confirmDialog(t('train.confirmNew')))) return; await POST('/trainer/start', { cfg: cfgNow() }); toast(t('train.started'), 'ok'); refresh(); });
  els.resume.onclick = guard(async () => { await POST('/trainer/start', { cfg: cfgNow(), resume: true }); toast(t('train.started'), 'ok'); refresh(); });
  els.stop.onclick = guard(async () => { await POST('/trainer/stop', {}); toast(t('train.stopping')); refresh(); });

  const famBody = h('tbody');
  const famTable = h('div', { class: 'tablewrap' }, h('table', null, h('thead', null, h('tr', null, [t('train.model'), t('train.size'), t('train.kind'), t('train.state'), 'Val loss'].map((x) => h('th', null, x)))), famBody));

  // ---------------------------------------------------------------- coder mode
  const genModel = h('select', { class: 'mm-select' });
  const prompt = h('textarea', { rows: 5, dir: 'ltr', class: 'mono', spellcheck: false }); prompt.value = 'def fibonacci(n):';
  const gLen = h('input', { type: 'number', value: 400, dir: 'ltr' }), gTemp = h('input', { type: 'number', step: '0.1', value: 0.7, dir: 'ltr' }), gTopk = h('input', { type: 'number', value: 20, dir: 'ltr' });
  const out = h('pre', { class: 'mm-out', dir: 'ltr' });
  const genBtn = btn('spark', t('train.generate'), 'btn primary'); let busy = false;
  genBtn.onclick = guard(async () => {
    busy = true; genBtn.disabled = true; setBtn(genBtn, 'refresh', t('train.generating'));
    try { const r = await POST('/trainer/generate', { model: genModel.value, prompt: prompt.value, maxTokens: +gLen.value, temperature: +gTemp.value, topK: +gTopk.value }); clear(out).append(h('span', { class: 'mm-prompt' }, r.prompt), r.completion, h('div', { class: 'muted sm', style: { marginTop: '8px' } }, '— ' + r.model)); }
    finally { busy = false; genBtn.disabled = false; setBtn(genBtn, 'spark', t('train.generate')); }
  });
  const sample = (label, text) => h('button', { class: 'btn sm', onclick: () => { prompt.value = text; } }, label);

  // ---------------------------------------------------------------- chat mode (agent team)
  let coderBox;
  const msgs = h('div', { class: 'mm-chat' });
  const ask = h('textarea', { rows: 2, dir: 'auto', class: 'mm-ask', placeholder: t('train.chatPh') });
  const askBtn = btn('send', t('train.ask'), 'btn primary');
  const bubble = (who, html) => { const b = h('div', { class: 'mm-msg ' + who, dir: 'auto' }); if (who === 'me') b.textContent = html; else b.innerHTML = html; msgs.append(b); msgs.scrollTop = msgs.scrollHeight; return b; };
  const thinkingBox = (steps) => {
    if (!steps || !steps.length) return null;
    const list = h('ol', { class: 'mm-steps' }, steps.map((s) => h('li', null, icon(AGENT_ICON[s.key] || 'dot', { size: 14 }), h('b', null, s.agent), ' ', s.text)));
    return h('details', { class: 'mm-think' }, h('summary', null, icon('team', { size: 14 }), t('train.thinkingSteps', { n: new Set(steps.map((s) => s.key)).size })), list);
  };
  bubble('bot', renderMarkdown(t('train.chatHello')));
  askBtn.onclick = guard(async () => {
    const text = ask.value.trim(); if (!text) return; ask.value = ''; bubble('me', text);
    const wait = bubble('bot', ''); wait.append(h('span', { class: 'mm-dots' }, t('train.thinking'))); askBtn.disabled = true;
    try {
      const r = await POST('/trainer/chat', { message: text });
      wait.innerHTML = renderMarkdown(r.answer);
      wait.querySelectorAll('a').forEach((a) => { a.target = '_blank'; a.rel = 'noopener noreferrer'; });
      const tb = thinkingBox(r.steps); if (tb) wait.prepend(tb);
      if (r.mode === 'web' || r.mode === 'url') refresh();
    } catch (e) { clear(wait).append(icon('alert', { size: 14 }), ' ' + errMsg(e)); }
    finally { askBtn.disabled = false; msgs.scrollTop = msgs.scrollHeight; }
  });
  ask.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); askBtn.click(); } });
  const chatBox = h('div', null, msgs, h('div', { class: 'row', style: { marginTop: '8px', alignItems: 'flex-end' } }, ask, askBtn), h('p', { class: 'muted sm' }, t('train.chatNote')));
  const modeChat = btn('chat', t('train.modeChat'), 'btn primary'), modeCoder = btn('code', t('train.modeCoder'));
  const setMode = (m) => { chatBox.hidden = m !== 'chat'; coderBox.hidden = m !== 'coder'; modeChat.className = 'btn' + (m === 'chat' ? ' primary' : ''); modeCoder.className = 'btn' + (m === 'coder' ? ' primary' : ''); };
  modeChat.onclick = () => setMode('chat'); modeCoder.onclick = () => setMode('coder');

  // ---------------------------------------------------------------- connect to Max Chat
  const connectBtn = btn('plug', t('train.connect'), 'btn primary');
  connectBtn.onclick = guard(async () => { connectBtn.disabled = true; try { await POST('/trainer/connect', {}); toast(t('train.connected'), 'ok'); } finally { connectBtn.disabled = false; } });

  const stat = (label, el, extra) => h('div', { class: 'card' }, h('span', { class: 'muted sm' }, label), el, extra || null);
  clear(root).append(h('div', { class: 'wrap' },
    pageHead('MaxCoder', t('train.intro'), [els.badge, h('button', { class: 'btn primary', onclick: () => { location.hash = '#/chat'; } }, icon('chat', { size: 16 }), h('span', null, t('mc.back')))], 'cpu'),
    h('div', { class: 'mm-grid', style: { gridTemplateColumns: '1fr' } },
      h('div', { class: 'card' }, h('div', { class: 'row', style: { marginBottom: '10px' } }, modeChat, modeCoder), chatBox,
        coderBox = h('div', { hidden: true }, h('div', { class: 'row', style: { marginBottom: '8px' } }, h('span', { class: 'muted sm' }, t('train.model')), genModel), prompt,
          h('div', { class: 'mm-form', style: { gridTemplateColumns: 'repeat(3,1fr)' } }, h('label', null, h('span', { class: 'muted sm' }, t('train.len')), gLen), h('label', null, h('span', { class: 'muted sm' }, 'Temperature'), gTemp), h('label', null, h('span', { class: 'muted sm' }, 'Top-k'), gTopk)),
          h('div', { class: 'row' }, genBtn, sample('def', 'import os\n\ndef '), sample('class', 'class Stack:\n    def __init__(self):'), sample('for', '    for i in range('), sample('عربي', 'اللغة العربية هي')), out,
          h('p', { class: 'muted sm' }, t('train.useInChat'))))),
    h('div', { class: 'card', style: { marginTop: '16px' } }, title('blocks', t('train.family')), h('p', { class: 'muted sm' }, t('train.familyIntro')), famTable),
    h('div', { class: 'kv', style: { marginTop: '16px' } }, stat(t('train.step'), els.iter, h('div', { class: 'mm-bar' }, els.bar)), stat('Train loss', els.train), stat('Val loss', els.val), stat(t('train.tps'), els.tps), stat(t('train.params'), els.params)),
    h('div', { class: 'mm-grid' },
      h('div', { class: 'card' }, title('gear', t('train.settings')), h('label', null, h('span', { class: 'muted sm' }, t('train.model')), modelSel), form,
        h('div', { class: 'mm-est' }, h('span', { class: 'muted sm' }, t('train.estimate')), els.est),
        h('div', { class: 'row' }, els.start, els.resume, els.stop), h('p', { class: 'muted sm' }, t('train.saveNote'))),
      h('div', { class: 'card' }, title('chart', t('train.chart')), els.canvas,
        h('div', { class: 'row sm muted' }, h('span', { class: 'mm-key', style: { background: 'var(--ok)' } }), 'train', h('span', { class: 'mm-key', style: { background: 'var(--accent)' } }), 'val'))),
    h('div', { class: 'card', style: { marginTop: '16px' } }, title('note', t('train.log')), els.log)));

  // ---------------------------------------------------------------- cloud training (GitHub Actions) + web knowledge
  const cloudInfo = h('div', { class: 'muted sm' });
  const pullBtn = btn('download', t('train.pull'), 'btn primary');
  pullBtn.onclick = guard(async () => {
    pullBtn.disabled = true; setBtn(pullBtn, 'refresh', t('train.pulling'));
    try { const r = await POST('/trainer/pull', { model: 'all' }); toast(t('train.pulledN', { n: r.models.length, list: r.models.map((m) => m.model).join(', ') }), 'ok'); refresh(); }
    finally { pullBtn.disabled = false; setBtn(pullBtn, 'download', t('train.pull')); }
  });
  const actionsLink = h('a', { target: '_blank', rel: 'noopener noreferrer', class: 'btn' }, icon('cloud', { size: 16 }), h('span', null, t('train.openActions')));
  const q = h('input', { type: 'text', dir: 'auto', maxlength: 200, placeholder: t('train.learnPh') });
  const lang = h('select', { style: { width: 'auto' } }, h('option', { value: 'ar' }, 'العربية'), h('option', { value: 'en' }, 'English'));
  const lim = h('input', { type: 'number', value: 3, min: 1, max: 10, dir: 'ltr', style: { width: '70px' } });
  const url = h('input', { type: 'url', dir: 'ltr', maxlength: 2000, placeholder: 'https://…' });
  const kList = h('div', { class: 'mm-klist' }), kSum = h('div', { class: 'muted sm' });
  const learning = async (body, b, ico, label) => { b.disabled = true; setBtn(b, 'refresh', t('train.learning')); try { const r = await POST('/trainer/learn', body); toast(t('train.learned', { n: r.saved.length }), 'ok'); refresh(); } finally { b.disabled = false; setBtn(b, ico, label); } };
  const learnBtn = btn('globe', t('train.learn'), 'btn primary'); learnBtn.onclick = guard(() => q.value.trim() && learning({ query: q.value.trim(), lang: lang.value, limit: +lim.value }, learnBtn, 'globe', t('train.learn')));
  q.addEventListener('keydown', (e) => e.key === 'Enter' && learnBtn.click());
  const urlBtn = btn('link', t('train.learnUrl')); urlBtn.onclick = guard(() => url.value.trim() && learning({ url: url.value.trim() }, urlBtn, 'link', t('train.learnUrl')));
  const srcBtn = btn('book', t('train.learnSources')); srcBtn.onclick = guard(() => learning({ sources: true, limit: 2 }, srcBtn, 'book', t('train.learnSources')));
  function paintCloud(s) {
    actionsLink.href = `https://github.com/${s.repo}/actions/workflows/maxcoder-train.yml`;
    const ready = (s.family || []).filter((m) => m.ready);
    cloudInfo.textContent = ready.length ? t('train.readyCount', { n: ready.length, total: (s.family || []).length }) : t('train.noCkpt');
    pullBtn.disabled = !!s.busy;
    const k = s.knowledge; kSum.textContent = t('train.kSummary', { n: k.docs, ar: k.ar, en: k.en, kb: fmt.num(Math.round(k.bytes / 1024)) });
    clear(kList).append(...k.items.slice().reverse().map((x) => h('div', { class: 'row sm' }, h('span', { class: 'chip' }, x.lang), h('a', { class: 'grow', dir: 'auto', href: x.source, target: '_blank', rel: 'noopener noreferrer' }, x.title),
      h('button', { class: 'btn sm ghost', title: t('common.delete'), 'aria-label': t('common.delete'), onclick: guard(async () => { await POST('/trainer/forget', { file: x.file }); refresh(); }) }, icon('trash', { size: 15 })))));
  }
  root.querySelector('.wrap').append(h('div', { class: 'mm-grid', style: { gridTemplateColumns: '1fr 1fr' } },
    h('div', { class: 'card' }, title('cloud', t('train.cloud')), h('p', { class: 'muted sm' }, t('train.cloudIntro')),
      h('div', { class: 'row' }, pullBtn, actionsLink), cloudInfo, h('p', { class: 'muted sm' }, t('train.light', { n: d.status.light_threads, cores: d.status.cores }))),
    h('div', { class: 'card' }, title('globe', t('train.knowledge')), h('p', { class: 'muted sm' }, t('train.knowledgeIntro')),
      h('div', { class: 'row' }, q, lang, lim, learnBtn), h('div', { class: 'row', style: { marginTop: '8px' } }, url, urlBtn), h('div', { class: 'row', style: { margin: '8px 0' } }, srcBtn, kSum), kList)));

  // ---------------------------------------------------------------- live state
  const kindLabel = (k) => t('train.kind.' + k);
  function paintFamily(s) {
    const fam = s.family || [];
    if (!modelSel.options.length) {
      fam.forEach((m) => modelSel.append(h('option', { value: m.id, selected: m.id === s.model_id }, `${m.title} — ${(m.params / 1e6).toFixed(1)}M`)));
    }
    const keep = genModel.value;
    clear(genModel).append(...fam.map((m) => h('option', { value: m.id, disabled: !m.ready, selected: m.id === keep || (!keep && m.ready) }, `${m.title}${m.ready ? '' : ' — ' + t('train.notReady')}`)));
    clear(famBody).append(...fam.map((m) => h('tr', null, h('td', null, h('b', null, m.title), h('div', { class: 'muted sm mono' }, m.id)), h('td', null, (m.params / 1e6).toFixed(1) + 'M'), h('td', null, kindLabel(m.kind)),
      h('td', null, h('span', { class: 'badge ' + (m.training ? 'DEGRADED' : m.ready ? 'HEALTHY' : 'UNKNOWN') }, h('span', { class: 'dot' }), m.training ? t('train.running') : m.ready ? t('train.readyAt', { n: fmt.num(m.iter) }) : t('train.notReady'))),
      h('td', null, m.val != null ? m.val.toFixed(3) : '—'))));
  }
  function paint(s) {
    if (!formCfg) { formCfg = s.cfg; FIELDS.forEach((k) => { inputs[k].value = s.cfg[k]; }); updEst(); }
    paintFamily(s);
    const hist = s.history || [], last = hist[hist.length - 1];
    els.iter.textContent = `${fmt.num(s.iter)} / ${fmt.num(s.cfg.max_iters)}`;
    els.bar.style.width = Math.min(100, (100 * s.iter) / s.cfg.max_iters) + '%';
    els.train.textContent = s.running && s.last_loss ? s.last_loss.toFixed(3) : last ? last.train.toFixed(3) : '—';
    els.val.textContent = last ? last.val.toFixed(3) : '—';
    els.tps.textContent = s.running ? fmt.num(s.tok_per_s) : '—';
    els.params.textContent = (s.params ? (s.params / 1e6).toFixed(2) + 'M · ' : '') + s.device.toUpperCase();
    const phase = s.running ? (s.phase === 'preparing_data' ? 'train.preparing' : 'train.running') : s.ready ? 'train.ready' : 'train.untrained';
    els.badge.className = 'badge ' + (s.running ? 'DEGRADED' : s.ready ? 'HEALTHY' : 'UNKNOWN'); clear(els.badge).append(h('span', { class: 'dot' }), t(phase));
    els.start.disabled = s.running; els.resume.disabled = s.running; els.stop.disabled = !s.running; if (!busy) genBtn.disabled = !s.ready;
    const atEnd = els.log.scrollTop + els.log.clientHeight >= els.log.scrollHeight - 5; els.log.textContent = s.log.join('\n') || t('train.noLog'); if (atEnd) els.log.scrollTop = els.log.scrollHeight;
    drawChart(els.canvas, hist); paintCloud(s);
  }
  async function refresh() { try { const r = await GET('/trainer/status?start=1'); d = r; paint(r.status); } catch (e) { els.badge.className = 'badge AUTH_FAILED'; els.badge.textContent = errMsg(e); } }
  paint(d.status);
  timer = setInterval(() => { if (!root.isConnected) return stopTrain(); refresh(); }, 2500);
}

function serviceError(root, msg) {
  return h('div', { class: 'wrap' }, pageHead('MaxCoder', t('train.intro'), null, 'cpu'), h('div', { class: 'card' }, h('p', null, t('train.serviceDown')), h('pre', { class: 'mm-log', dir: 'ltr' }, msg), h('p', { class: 'muted sm', dir: 'ltr' }, 'pip install -r trainer/requirements.txt'),
    h('button', { class: 'btn primary', onclick: () => renderTrain(root) }, icon('refresh', { size: 16 }), h('span', null, t('train.retry')))));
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
