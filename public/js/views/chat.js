import { h, $, clear, state, GET, POST, PUT, PATCH, toast, errMsg, renderMarkdown, download, fmt, modal, menu, closeMenu, iconBtn, kbd } from '../core.js';
import { t, getLang } from '../i18n.js';
import { icon, brandMark } from '../icons.js';
import { dictate, say, listening, stopListening, voiceLabel, cycleVoiceLang } from '../voice.js';
import { openTour } from '../onboard.js';

let msgs = [], busy = false, abortCtl = null, atts = [], listEl, scrollEl, inputEl, sendBtn, tokEl, toBottom, lastPayload = null, tts = null, stickBottom = true;
let onChatsChanged = () => {}, onTitle = () => {};
export const chatHooks = { set onChanged(fn) { onChatsChanged = fn; }, set onTitle(fn) { onTitle = fn; } };
export const isBusy = () => busy;
export const stopGeneration = () => { if (abortCtl) abortCtl.abort(); };
export const focusComposer = () => inputEl && inputEl.isConnected && inputEl.focus();

/** Same estimator as the server's token engine (estimate only). */
export function estimateTokens(s) {
  s = String(s || ''); let n = 0; const re = /([A-Za-z]+)|(\d+)|([؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]+)|([ \t]{2,})|(\n+)|(\s)|(.)/gsu; let m;
  while ((m = re.exec(s))) { if (m[1]) n += m[1].length <= 6 ? 1 : 1 + Math.ceil((m[1].length - 6) / 4); else if (m[2]) n += Math.ceil(m[2].length / 3); else if (m[3]) n += Math.max(1, Math.ceil(m[3].length / 2.6)); else if (m[4]) n += Math.ceil(m[4].length / 4); else if (m[5]) n += Math.ceil(m[5].length / 2); else if (!m[6]) n += 1; }
  return n;
}

export async function openChat(id) {
  state.chatId = id; msgs = []; atts = [];
  if (listEl) clear(listEl).append(h('div', { class: 'msgs-list' }, h('div', { class: 'skeleton lg' }), h('div', { class: 'skeleton' }), h('div', { class: 'skeleton' })));
  if (id) { try { const c = await GET('/chats/' + id); msgs = c.messages; } catch (e) { toast(errMsg(e), 'err'); state.chatId = null; } }
  stickBottom = true; renderList(); renderAtts(); onTitle();
}
export function newChat() { state.chatId = null; msgs = []; atts = []; if (listEl) { renderList(); renderAtts(); } }

/* ------------------------------------------------------------------ layout */
export async function renderChat(root) {
  clear(root); root.style.padding = '0';
  listEl = h('div', { class: 'chat-col' });
  scrollEl = h('div', { class: 'chat-scroll', id: 'msgScroll', onscroll: () => { const atEnd = scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight < 80; stickBottom = atEnd; toBottom.hidden = atEnd; } }, listEl);
  const fileInput = h('input', { type: 'file', multiple: true, hidden: true, onchange: (e) => { upload([...e.target.files]); e.target.value = ''; } });
  inputEl = h('textarea', { rows: 1, placeholder: t('chat.placeholder'), 'aria-label': t('chat.placeholder'), dir: 'auto',
    onkeydown: (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } },
    oninput: () => { grow(); paintTokens(); }, onpaste: (e) => { const f = [...(e.clipboardData && e.clipboardData.files || [])]; if (f.length) { e.preventDefault(); upload(f); } } });
  sendBtn = h('button', { class: 'send-btn', 'aria-label': t('chat.send'), 'data-tip': t('chat.send'), onclick: () => (busy ? stopGeneration() : send()) }, icon('arrowUp', { size: 18, stroke: 2.2 }));
  tokEl = h('span', { class: 'tok-est', 'aria-live': 'off' });
  const modeBtn = h('button', { class: 'btn ghost sm mode-btn', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'data-tip': t('chat.mode'), onclick: (e) => { e.stopPropagation(); modeMenu(modeBtn); } });
  const paintMode = () => modeBtn.replaceChildren(icon(MODE_ICON[state.settings.chat.mode] || 'route', { size: 16 }), h('span', { class: 'lbl' }, t('mode.' + state.settings.chat.mode)), icon('chevronDown', { size: 14 }));
  paintMode(); renderChat.paintMode = paintMode;
  const crit = h('button', { class: 'chip crit-chip', 'aria-pressed': 'false', 'data-tip': t('chat.criticalHint'), onclick: () => crit.setAttribute('aria-pressed', String(crit.getAttribute('aria-pressed') !== 'true')) }, icon('flame', { size: 15 }), h('span', { class: 'lbl' }, t('chat.criticalChip')));
  renderChat.critical = () => crit.getAttribute('aria-pressed') === 'true';
  toBottom = h('button', { class: 'to-bottom', hidden: true, 'aria-label': t('chat.toBottom'), 'data-tip': t('chat.toBottom'), onclick: () => scrollDown(true) }, icon('arrowDown', { size: 18 }));
  const composer = h('div', { class: 'composer' }, h('div', { class: 'atts', id: 'atts' }), inputEl,
    h('div', { class: 'composer-bar' },
      iconBtn('clip', t('chat.attachHint'), () => fileInput.click(), 'btn ghost icon'), h('span', { class: 'mic-grp' }, h('button', { class: 'btn ghost icon', id: 'micBtn', 'aria-label': t('chat.voice'), 'data-tip': t('chat.voice'), onclick: toggleVoice }, icon('mic', { size: 17 })), h('button', { class: 'vlang', type: 'button', 'data-tip': t('voice.langTip'), 'aria-label': t('voice.langTip'), onclick: async (e) => { const b = e.currentTarget; await cycleVoiceLang(); b.textContent = voiceLabel(); b.classList.remove('flip'); void b.offsetWidth; b.classList.add('flip'); } }, voiceLabel())), h('button', { class: 'chip talk-chip', id: 'talkChip', 'aria-pressed': String(talk), 'data-tip': t('voice.talkTip'), onclick: () => setTalk(!talk) }, h('span', { class: 'eq', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'), h('i')), h('span', { class: 'lbl' }, t('voice.talk'))),
      iconBtn('palette', t('chat.generateImage'), genImage, 'btn ghost icon'), fileInput, modeBtn, outputBtn(), crit, !state.settings.dev.unlocked ? null : h('button', { class: 'chip mc-chip', 'data-tip': t('mc.enterTip'), onclick: () => { location.hash = '#/train'; } }, icon('cpu', { size: 15 }), h('span', { class: 'lbl' }, 'MaxCoder')), h('span', { class: 'spacer' }), tokEl, sendBtn));
  const dock = h('div', { class: 'composer-dock' }, toBottom, composer, h('p', { class: 'composer-hint' }, t('chat.disclaimer')));
  const wrap = h('div', { class: 'chat' }, scrollEl, dock, h('div', { class: 'drop-zone', 'aria-hidden': 'true' }, icon('upload', { size: 30 }), t('chat.dropHere'), h('span', null, t('chat.dropSub'))));
  root.append(wrap);
  let dragDepth = 0;
  wrap.addEventListener('dragenter', (e) => { if ([...(e.dataTransfer && e.dataTransfer.types || [])].includes('Files')) { e.preventDefault(); dragDepth++; wrap.classList.add('dragging'); } });
  wrap.addEventListener('dragover', (e) => { if (wrap.classList.contains('dragging')) e.preventDefault(); });
  wrap.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; wrap.classList.remove('dragging'); } });
  wrap.addEventListener('drop', (e) => { e.preventDefault(); dragDepth = 0; wrap.classList.remove('dragging'); upload([...e.dataTransfer.files]); });
  listEl.addEventListener('click', onListClick);
  renderList(); renderAtts(); paintTokens(); setBusy(busy);
  if (!matchMedia('(hover: none)').matches) inputEl.focus();
}
/* Output limit: a slider from 1K to 1M tokens (log scale). */
const outLabel = (n) => n >= 1e6 ? '1M' : n >= 1000 ? Math.round(n / 1000) + 'K' : String(n);
function outputBtn() {
  const lbl = h('span', { class: 'lbl' }); const paint = () => { lbl.textContent = outLabel(state.settings.chat.maxOutputTokens); }; paint();
  const b = h('button', { class: 'btn ghost sm', 'data-tip': t('out.label'), 'aria-label': t('out.label'), 'aria-expanded': 'false', onclick: (e) => {
    e.stopPropagation(); const old = document.querySelector('.out-pop'); if (old) return old.remove(); closeMenu();
    const val = h('b', { class: 'num' }, outLabel(state.settings.chat.maxOutputTokens)); const toN = (x) => { const n = Math.pow(10, 3 + x / 100 * 3); return x >= 100 ? 1e6 : Math.round(n / 1000) * 1000; };
    const r = h('input', { type: 'range', dir: 'ltr', min: 0, max: 100, step: 1, value: Math.round((Math.log10(Math.max(1000, state.settings.chat.maxOutputTokens)) - 3) / 3 * 100), 'aria-label': t('out.label'), oninput: () => { state.settings.chat.maxOutputTokens = toN(+r.value); val.textContent = outLabel(toN(+r.value)); paint(); }, onchange: async () => { try { state.settings = await PUT('/settings', { chat: { maxOutputTokens: toN(+r.value) } }); paint(); } catch (er) { toast(errMsg(er), 'err'); } } });
    const pop = h('div', { class: 'menu out-pop', role: 'dialog', 'aria-label': t('out.label') }, h('div', { class: 'row nowrap' }, h('b', { class: 'grow' }, t('out.label')), val), r, h('div', { class: 'row nowrap xs muted', dir: 'ltr' }, h('span', null, '1K'), h('span', { class: 'spacer' }), h('span', null, '1M')), h('p', { class: 'muted xs' }, t('out.sub'), ' ', t('out.cost')));
    document.body.append(pop); const q = b.getBoundingClientRect(); pop.style.left = Math.max(8, Math.min(q.left, innerWidth - pop.offsetWidth - 8)) + 'px'; pop.style.top = Math.max(8, q.top - pop.offsetHeight - 8) + 'px'; r.focus();
    const off = (ev) => { if (ev.type === 'keydown' ? ev.key === 'Escape' : !pop.contains(ev.target) && !b.contains(ev.target)) { pop.remove(); document.removeEventListener('mousedown', off, true); document.removeEventListener('keydown', off, true); } }; document.addEventListener('mousedown', off, true); document.addEventListener('keydown', off, true);
  } }, icon('sliders', { size: 16 }), lbl); return b;
}
const MODE_ICON = { auto: 'sparkles', smart: 'team', manual: 'target', team: 'users' };
function modeMenu(anchor) {
  if (anchor.getAttribute('aria-expanded') === 'true') return closeMenu();
  menu(anchor, ['auto', 'smart', 'manual', 'team'].map((m) => ({ label: t('mode.' + m), desc: t('modeHint.' + m), icon: MODE_ICON[m], checked: state.settings.chat.mode === m,
    onClick: async () => { state.settings.chat.mode = m; renderChat.paintMode(); try { state.settings = await PUT('/settings', { chat: { mode: m } }); } catch { /* keep local */ } } })), { align: 'start' });
}
const grow = () => { inputEl.style.height = 'auto'; inputEl.style.height = Math.min(240, inputEl.scrollHeight) + 'px'; };
function paintTokens() {
  if (!tokEl) return; const n = estimateTokens(inputEl.value) + atts.reduce((a, x) => a + (x.textTokens || 0), 0);
  const max = state.settings.tokens.maxInputTokens; tokEl.classList.toggle('warn', n > max * 0.8); tokEl.hidden = !n;
  tokEl.setAttribute('data-tip', n > max * 0.8 ? t('chat.tokensOver', { n: fmt.num(n) }) : t('chat.tokens', { n: fmt.num(n) }));
  tokEl.replaceChildren(icon('hash', { size: 13 }), h('span', null, fmt.compact(n)), h('span', { class: 'lbl' }, ' tok'));
  sendBtn.disabled = !busy && !inputEl.value.trim();
}

/* ------------------------------------------------------------------ welcome */
const SUGGEST = [['explain', 'lightbulb'], ['code', 'code'], ['summary', 'file'], ['translate', 'languages'], ['brainstorm', 'sparkles'], ['compare', 'scale']];
function welcome() {
  const name = state.user && state.user.username;
  const wrapEl = h('div', { class: 'welcome' }, h('img', { class: 'welcome-logo', src: '/brand/logo.svg', alt: '' }),
    h('h1', { class: 'welcome-title' }, name && name !== 'admin' ? t('chat.helloName', { name }) : h('span', null, t('chat.hello'), ' ', h('span', { class: 'grad' }, 'MAXMIND AI'))),
    h('p', { class: 'welcome-sub' }, t('chat.welcomeSub2')),
    h('div', { class: 'suggest-grid' }, SUGGEST.map(([k, ico]) => h('button', { class: 'suggest', onclick: () => { inputEl.value = t('sg.' + k + 'P'); grow(); paintTokens(); inputEl.focus(); inputEl.setSelectionRange(inputEl.value.length, inputEl.value.length); } },
      h('span', { class: 'sg-ico' }, icon(ico, { size: 17 })), h('span', { class: 'sg-title' }, t('sg.' + k)), h('span', { class: 'sg-desc' }, t('sg.' + k + 'D'))))));
  setupChecklist().then((el) => { if (el && wrapEl.isConnected) wrapEl.append(el); }).catch(() => {});
  return wrapEl;
}
async function setupChecklist() {
  if (localStorage.getItem('mm_setup_done') === '1') return null;
  const [c, m] = await Promise.all([GET('/connections'), GET('/models')]);
  const steps = [['pw', true, null], ['key', c.connections.length > 0, () => { location.hash = '#/providers'; }], ['model', m.models.some((x) => x.profile.enabled), () => { location.hash = '#/models'; }], ['chat', (state.chats || []).length > 0, () => inputEl.focus()]];
  const done = steps.filter((s) => s[1]).length; if (done === steps.length) { localStorage.setItem('mm_setup_done', '1'); return null; }
  const next = steps.findIndex((s) => !s[1]);
  return h('div', { class: 'setup' }, h('div', { class: 'setup-head' }, h('strong', null, t('setup.title')), h('span', { class: 'muted sm' }, t('setup.progress', { n: done, total: steps.length })), h('span', { class: 'progress' }, h('i', { style: { width: (done / steps.length) * 100 + '%' } }))),
    h('div', { class: 'setup-steps' }, steps.map(([k, ok, fn], i) => h('button', { class: 'setup-step' + (ok ? ' done' : i === next ? ' next' : ''), disabled: ok, onclick: fn || null }, h('span', { class: 'n' }, ok ? icon('check', { size: 13, stroke: 2.6 }) : String(i + 1)), h('span', { class: 's-title' }, t('setup.' + k))))));
}

/* ------------------------------------------------------------------ messages */
function renderList() {
  if (!listEl) return; clear(listEl);
  if (!msgs.length) { listEl.append(welcome()); return; }
  const box = h('div', { class: 'msgs-list', 'aria-live': 'polite' }); msgs.forEach((m, i) => box.append(renderMsg(m, i))); listEl.append(box);
  scrollDown(true);
}
function scrollDown(force) { if (!scrollEl) return; if (force || stickBottom) scrollEl.scrollTop = scrollEl.scrollHeight; }
const act = (ico, label, a, i, extra = {}) => h('button', { class: 'btn ghost icon sm', 'aria-label': label, 'data-tip': label, dataset: { act: a, i }, ...extra }, icon(ico, { size: 16 }));
function renderMsg(m, i) {
  const last = i === msgs.length - 1; const isUser = m.role === 'user';
  if (isUser) {
    const attsEl = m.meta && m.meta.attachments && m.meta.attachments.length ? h('div', { class: 'att-list' }, m.meta.attachments.map((a) => h('span', { class: 'pill' }, icon(a.kind === 'image' ? 'image' : 'file', { size: 13 }), h('span', null, a.name)))) : null;
    return h('div', { class: 'msg user', dir: 'auto' }, attsEl, h('div', { class: 'bubble' }, m.content), h('div', { class: 'msg-actions' }, act('copy', t('chat.copy'), 'copy', i), act('edit', t('chat.edit'), 'edit', i)));
  }
  const md = h('div', { class: 'md' }); md.innerHTML = renderMarkdown(m.content);
  const d = m.meta && m.meta.requestDetails;
  const actions = h('div', { class: 'msg-actions' }, act('copy', t('chat.copy'), 'copy', i), act('speaker', t('chat.speak'), 'speak', i, { 'aria-pressed': String(tts === m.content) }),
    last ? act('refresh', t('chat.regenerate'), 'regen', i) : null, last ? act('arrowRight', t('chat.continue'), 'continue', i, { class: 'btn ghost icon sm flip-rtl' }) : null);
  const main = h('div', { class: 'msg-main' }, md, d && d.truncated && last ? h('div', { class: 'callout warn', style: { marginTop: '10px' } }, icon('alert', { size: 16 }), h('div', { class: 'c-body' }, t('chat.truncated'))) : null,
    d && state.settings.chat.showRequestDetails && !d.local ? reqDetails(d) : null, actions);
  return h('div', { class: 'msg assistant' + (last ? ' last' : '') }, h('img', { class: 'msg-av', src: '/brand/logo.svg', alt: '' }), main);
}
const short = (label) => String(label || '').split(' · ').pop();
/** Compact chip row under an answer; expands into the full request panel. */
export function reqDetails(d) {
  const tk = d.tokens || {}; const chips = [];
  if (d.strategy === 'cache') chips.push(h('span', { class: 'req-chip hit' }, icon('history', { size: 13 }), t('req.cacheHit')));
  else if (d.primary || d.synthesizer) chips.push(h('span', { class: 'req-chip', title: d.synthesizer || d.primary }, icon(d.modelsUsed > 1 ? 'team' : 'cpu', { size: 13 }), h('span', { class: 'ellipsis' }, d.modelsUsed > 1 ? `${t('strat.' + d.strategy)} · ${d.modelsUsed}` : short(d.synthesizer || d.primary))));
  if (d.latencyMs != null) chips.push(h('span', { class: 'req-chip' }, icon('clock', { size: 13 }), fmt.ms(d.latencyMs)));
  if (tk.total != null && d.strategy !== 'cache') chips.push(h('span', { class: 'req-chip', title: tk.measured ? t('det.measured') : t('det.estimated') }, icon('hash', { size: 13 }), `${fmt.compact(tk.total)}${tk.measured ? '' : '~'}`));
  const sv = d.savings; if (sv && sv.savedPct > 0) chips.push(h('span', { class: 'req-chip save', title: `${fmt.num(sv.savedTokens)} ${t('det.tokens')}` }, icon('leaf', { size: 13 }), t('req.saved', { pct: sv.savedPct + '%' })));
  if (tk.cachedInput) chips.push(h('span', { class: 'req-chip hit' }, icon('database', { size: 13 }), t('req.cached', { n: fmt.compact(tk.cachedInput) })));
  if (d.skippedRounds) chips.push(h('span', { class: 'req-chip save' }, icon('bolt', { size: 13 }), t('req.skipped', { n: d.skippedRounds })));
  if (d.failures && d.failures.length) chips.push(h('span', { class: 'req-chip warn' }, icon('alert', { size: 13 }), `${t('mon.failures')}: ${d.failures.length}`));
  const box = h('div', { class: 'req' }); let panel = null;
  const toggle = h('button', { class: 'req-toggle', 'aria-expanded': 'false', onclick: () => { const open = !box.classList.contains('open'); box.classList.toggle('open', open); toggle.setAttribute('aria-expanded', String(open)); toggle.firstChild.textContent = open ? t('chat.hideDetails') : t('chat.details'); if (open && !panel) { panel = reqPanel(d); box.append(panel); } if (panel) panel.hidden = !open; } }, h('span', null, t('chat.details')), icon('chevronDown', { size: 13 }));
  box.append(h('div', { class: 'req-chips' }, chips, toggle)); return box;
}
function reqPanel(d) {
  const tk = d.tokens || {}; const kv = (k, v) => h('div', { class: 'kvi' }, h('div', { class: 'k' }, k), h('div', { class: 'v' }, v));
  const ctx = d.context || {};
  const grid = h('div', { class: 'req-grid' }, kv(t('det.strategy'), t('strat.' + d.strategy) !== 'strat.' + d.strategy ? t('strat.' + d.strategy) : d.strategy), kv(t('det.primary'), short(d.primary) || '—'), d.reviewer ? kv(t('det.reviewer'), short(d.reviewer)) : null, kv(t('det.synth'), short(d.synthesizer) || '—'),
    kv(t('det.tokens'), `${fmt.num(tk.input)} in / ${fmt.num(tk.output)} out (${tk.measured ? t('det.measured') : t('det.estimated')})`), tk.cachedInput ? kv(t('sav.cachedS'), fmt.num(tk.cachedInput)) : null,
    kv(t('det.cost'), d.costKnown ? fmt.cost(d.estimatedCost) : t('common.unknown')), kv(t('det.calls'), String(d.teamCalls ?? 0)), kv(t('det.cache'), (d.cache || '—') + (d.cacheSimilarity ? ` (${d.cacheSimilarity})` : '')),
    ctx.originalTokens != null ? kv(t('req.context'), `${fmt.num(ctx.sentTokens)} / ${fmt.num(ctx.originalTokens)} (${t('det.estimated')})`) : null, d.outputBudget ? kv(t('req.budget'), fmt.num(d.outputBudget)) : null,
    kv(t('det.latency'), fmt.ms(d.latencyMs)), kv(t('det.task'), d.routing && d.routing.task ? `${d.routing.task.type} / ${d.routing.task.complexity}` : '—'));
  const top = (d.routing && d.routing.top) || [];
  const why = top.length ? h('div', { class: 'req-sec' }, h('h4', null, icon('route', { size: 14 }), t('det.why')), top.map((c) => h('div', { class: 'why-row' }, h('span', { class: 'ellipsis', title: c.label }, short(c.label)), h('span', { class: 'progress' }, h('i', { style: { width: Math.min(100, c.score) + '%' } })), h('b', { class: 'num' }, String(Math.round(c.score)))))) : null;
  const steps = d.models && d.models.length ? h('div', { class: 'req-sec' }, h('h4', null, icon('team', { size: 14 }), t('det.teamSummary')), h('ul', { class: 'req-steps' }, d.models.map((c) => h('li', null, h('span', { class: 'badge ' + (c.status === 'OK' ? 'ok' : 'bad') + ' rs-role' }, c.role), h('span', { class: 'rs-label' }, `${short(c.label)}${c.latencyMs ? ' · ' + fmt.ms(c.latencyMs) : ''}`), c.conclusion ? h('span', { class: 'rs-note' }, '→ ' + c.conclusion) : c.error ? h('span', { class: 'rs-err' }, c.error) : h('span')))) ) : null;
  return h('div', { class: 'req-panel' }, grid, why, steps);
}

async function onListClick(e) {
  const b = e.target.closest('button[data-act]'); if (!b) return; const a = b.dataset.act;
  if (a === 'make-file') return makeFile(b);
  if (a === 'copy-code') return navigator.clipboard.writeText(b.closest('.codeblock').querySelector('code').textContent).then(() => toast(t('chat.copied'), 'ok'));
  if (a === 'dl-code') { const lang = b.dataset.lang || 'txt'; const ext = { javascript: 'js', js: 'js', python: 'py', py: 'py', typescript: 'ts', ts: 'ts', html: 'html', css: 'css', json: 'json', bash: 'sh', sh: 'sh', sql: 'sql', java: 'java' }[lang] || lang || 'txt'; return download('code.' + ext, b.closest('.codeblock').querySelector('code').textContent); }
  const m = msgs[+b.dataset.i]; if (!m) return;
  if (a === 'copy') return navigator.clipboard.writeText(m.content).then(() => toast(t('chat.copied'), 'ok'));
  if (a === 'speak') { speak(m.content); listEl.querySelectorAll('[data-act=speak]').forEach((x) => x.setAttribute('aria-pressed', String(tts && x === b))); return; }
  if (busy) return;
  if (a === 'regen') return run({ action: 'regenerate', chatId: state.chatId });
  if (a === 'continue') return run({ action: 'continue', chatId: state.chatId });
  if (a === 'edit') {
    const host = b.closest('.msg'); const ta = h('textarea', { dir: 'auto' }); ta.value = m.content;
    const box = h('div', { class: 'msg-edit' }, ta, h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => renderList() }, t('common.cancel')), h('button', { class: 'btn primary sm', onclick: () => { const text = ta.value.trim(); if (!text) return; msgs = msgs.slice(0, +b.dataset.i); msgs.push({ role: 'user', content: text, meta: {} }); renderList(); run({ action: 'edit', chatId: state.chatId, messageId: m.id, text }); } }, t('chat.send'))));
    host.replaceChildren(box); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
  }
}
function speak(text) {
  if (!('speechSynthesis' in window)) return toast(t('voice.noTts'), 'err'); speechSynthesis.cancel(); if (tts === text) { tts = null; return; }
  const u = new SpeechSynthesisUtterance(text.replace(/```[\s\S]*?```/g, ' ')); u.lang = getLang() === 'ar' ? 'ar-SA' : 'en-US'; u.onend = () => { tts = null; listEl && listEl.querySelectorAll('[data-act=speak]').forEach((x) => x.setAttribute('aria-pressed', 'false')); }; tts = text; speechSynthesis.speak(u);
}

/* ------------------------------------------------------------------ attachments (images are downscaled client-side: fewer vision tokens, smaller uploads) */
const MAX_EDGE = 1568;
async function optimizeImage(f) {
  if (!/^image\/(png|jpeg|webp)$/.test(f.type) || !window.createImageBitmap) return { file: f };
  const bmp = await createImageBitmap(f); const { width: w, height: hgt } = bmp; const s = Math.min(1, MAX_EDGE / Math.max(w, hgt), Math.sqrt(1150000 / (w * hgt)));
  if (s >= 1 && f.size < 1.5 * 1048576) { bmp.close && bmp.close(); return { file: f }; }
  const W = Math.max(1, Math.round(w * s)), H = Math.max(1, Math.round(hgt * s)); const cv = document.createElement('canvas'); cv.width = W; cv.height = H; cv.getContext('2d').drawImage(bmp, 0, 0, W, H); bmp.close && bmp.close();
  const keepPng = f.type === 'image/png' && f.size < 600000; const type = keepPng ? 'image/png' : 'image/jpeg';
  const blob = await new Promise((r) => cv.toBlob(r, type, 0.86)); if (!blob || blob.size >= f.size) return { file: f };
  return { file: new File([blob], f.name.replace(/\.\w+$/, keepPng ? '.png' : '.jpg'), { type }), optimized: { w: W, h: H } };
}
async function upload(files) {
  const max = (state.meta && state.meta.maxUploadBytes) || 10 * 1048576;
  for (const f0 of files) {
    const ph = { id: 'tmp' + Math.random(), name: f0.name, kind: f0.type.startsWith('image/') ? 'image' : 'text', busy: true }; atts.push(ph); renderAtts();
    try {
      const { file: f, optimized } = await optimizeImage(f0).catch(() => ({ file: f0 }));
      if (f.size > max) { toast(t('chat.tooBig', { name: f.name, mb: Math.round(max / 1048576) }), 'err'); atts.splice(atts.indexOf(ph), 1); renderAtts(); continue; }
      const b64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(f); });
      const a = await POST('/files', { name: f.name, dataBase64: b64, chatId: state.chatId }); if (optimized) a.optimized = optimized;
      atts.splice(atts.indexOf(ph), 1, a); renderAtts(); paintTokens();
    } catch (e) { atts.splice(atts.indexOf(ph), 1); renderAtts(); toast(`${f0.name}: ${errMsg(e)}`, 'err'); }
  }
}
function renderAtts() {
  const box = $('#atts'); if (!box) return; clear(box);
  atts.forEach((a) => box.append(h('div', { class: 'att' + (a.busy ? ' busy' : '') }, a.kind === 'image' && !a.busy ? h('img', { class: 'att-thumb', src: '/api/files/' + a.id, alt: '' }) : h('span', { class: 'att-file' }, icon(a.kind === 'image' ? 'image' : 'file', { size: 18 })), a.busy ? h('span', { class: 'spin' }) : null,
    h('div', { class: 'att-text' }, h('span', { class: 'att-name' }, a.name), h('span', { class: 'att-meta' }, a.busy ? t('chat.uploading') : a.optimized ? h('span', { class: 'opt' }, t('chat.optimized', { w: a.optimized.w, h: a.optimized.h })) : a.textTokens ? `≈ ${fmt.num(a.textTokens)} ${t('det.tokens')}` : fmt.compact(a.size || 0) + 'B')),
    a.busy ? null : h('button', { class: 'att-x', 'aria-label': t('common.remove'), onclick: () => { atts.splice(atts.indexOf(a), 1); renderAtts(); paintTokens(); } }, icon('x', { size: 12 })))));
}

/* ------------------------------------------------------------------ sending / streaming */
function send() {
  const text = inputEl.value.trim(); if (!text || busy || atts.some((a) => a.busy)) return;
  inputEl.value = ''; grow(); paintTokens();
  const attachmentIds = atts.map((a) => a.id); msgs.push({ role: 'user', content: text, meta: attachmentIds.length ? { attachments: atts.map((a) => ({ id: a.id, name: a.name, kind: a.kind })) } : {} });
  atts = []; renderAtts(); stickBottom = true; renderList();
  run({ text, chatId: state.chatId, attachmentIds, critical: renderChat.critical && renderChat.critical() });
}
function setBusy(b) { busy = b; window.dispatchEvent(new CustomEvent('mm:busy', { detail: b })); if (!sendBtn) return; sendBtn.classList.toggle('stop', b); sendBtn.replaceChildren(icon(b ? 'stop' : 'arrowUp', { size: 18, stroke: 2.2 })); sendBtn.setAttribute('aria-label', b ? t('chat.stop') : t('chat.send')); sendBtn.setAttribute('data-tip', b ? t('chat.stop') : t('chat.send')); sendBtn.disabled = !b && !(inputEl && inputEl.value.trim()); }
const stageText = (d) => d.key === 'analyzing' ? t('stage.analyzing') : d.key === 'drafting' ? t('stage.drafting') : d.key === 'reviewing' ? `${t('stage.reviewing')} · ${short(d.model)}` : d.key === 'synthesizing' ? `${t('stage.synthesizing')} · ${short(d.model)}` : d.key === 'fallback' ? `${t('stage.fallback')} · ${short(d.model)}` : `${t('stage.answering')} · ${short(d.model)}`;

async function run(payload) {
  lastPayload = payload; setBusy(true); abortCtl = new AbortController(); state.activeRoute = null;
  let box = listEl.querySelector('.msgs-list'); if (!box) { clear(listEl); box = h('div', { class: 'msgs-list' }); listEl.append(box); }
  const stage = h('div', { class: 'stage' }, h('span', { class: 'pulse' }), h('span', { class: 'st-text' }, t('stage.analyzing'))); const route = h('div', { class: 'route-sum', hidden: true });
  const md = h('div', { class: 'md streaming' }); const live = h('div', { class: 'msg assistant last' }, h('img', { class: 'msg-av', src: '/brand/logo.svg', alt: '' }), h('div', { class: 'msg-main live-pad' }, stage, route, md));
  box.append(live); scrollDown(true); let acc = '', err = null, done = null, raf = 0;
  const paint = () => { raf = 0; md.innerHTML = renderMarkdown(acc); scrollDown(); };
  try {
    const res = await fetch('/api/chat/send', { method: 'POST', credentials: 'same-origin', signal: abortCtl.signal, headers: { 'Content-Type': 'application/json', 'x-csrf-token': state.csrf }, body: JSON.stringify(payload) });
    if (!res.ok || !res.body) { const j = await res.json().catch(() => null); throw new Error((j && j.error && j.error.message) || 'Request failed'); }
    const rd = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
    for (;;) {
      const { value, done: fin } = await rd.read(); if (fin) break; buf += dec.decode(value, { stream: true });
      let i; while ((i = buf.indexOf('\n\n')) !== -1) {
        const block = buf.slice(0, i); buf = buf.slice(i + 2); const m = block.match(/^event: (.+)\ndata: (.+)$/s); if (!m) continue; const ev = m[1], data = JSON.parse(m[2]);
        if (ev === 'start') { if (!state.chatId) { state.chatId = data.chatId; onChatsChanged(); } }
        else if (ev === 'stage') stage.lastChild.textContent = stageText(data);
        else if (ev === 'route') { state.activeRoute = data.steps.map((s) => 'model:' + s.key); route.hidden = false; route.replaceChildren(h('span', { class: 'pill' }, icon(data.steps.length > 1 ? 'team' : 'route', { size: 13 }), t('strat.' + data.strategy)), ...data.steps.map((s) => h('span', { class: 'pill mono', title: s.label }, `${s.role} · ${short(s.label)}`))); }
        else if (ev === 'delta') { acc += data.text; if (stage.isConnected) stage.remove(); if (!raf) raf = requestAnimationFrame(paint); }
        else if (ev === 'done') done = data; else if (ev === 'error') err = data;
      }
    }
  } catch (e) { if (e.name !== 'AbortError') err = { message: errMsg(e) }; else done = done || { content: acc, stoppedLocal: true }; }
  if (raf) cancelAnimationFrame(raf); state.activeRoute = null; setBusy(false); abortCtl = null; live.remove();
  if (err) {
    const card = h('div', { class: 'msg assistant last' }, h('img', { class: 'msg-av', src: '/brand/logo.svg', alt: '' }), h('div', { class: 'msg-error' },
      h('div', { class: 'e-title' }, icon('alertCircle', { size: 17 }), err.code && t('err.' + err.code) !== 'err.' + err.code ? t('err.' + err.code) : (err.code || t('common.error'))), h('p', null, err.message),
      err.code === 'NO_COMPATIBLE_MODEL' ? h('p', { class: 'sm' }, t('err.hintModels')) : null, err.details && err.details.reasons ? h('p', { class: 'sm muted' }, err.details.reasons.join(', ')) : null,
      h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => { card.remove(); run(lastPayload); } }, icon('refresh', { size: 15 }), t('chat.retry')), err.code === 'NO_COMPATIBLE_MODEL' ? h('button', { class: 'btn sm primary', onclick: (ev) => enableHealthy(ev.currentTarget, card) }, icon('bolt', { size: 15 }), t('chat.enableHealthy')) : null, err.code === 'NO_COMPATIBLE_MODEL' ? h('button', { class: 'btn sm', onclick: () => openTour() }, icon('plug', { size: 15 }), t('ob.connectModel')) : null)));
    box.append(card); scrollDown(true); if (state.chatId) onChatsChanged(); return;
  }
  if (state.chatId) { try { const c = await GET('/chats/' + state.chatId); msgs = c.messages; } catch { /* keep local */ } }
  renderList(); onChatsChanged(); onTitle();
  if (talk) { const last = msgs[msgs.length - 1]; if (last && last.role === 'assistant') say(last.content).then(() => { if (talk && document.contains(inputEl) && !busy) toggleVoice(); }); }
}

/** One click: enable every healthy API model, then resend the question. */
async function enableHealthy(btn, card) {
  btn.classList.add('loading');
  try {
    const list = (await GET('/models')).models.filter((m) => m.providerId !== 'maxcoder' && m.health.state === 'HEALTHY' && m.connectionStatus === 'VALID');
    if (!list.length) { location.hash = '#/providers'; toast(t('chat.noHealthy'), 'warn'); return; }
    for (const m of list) if (!m.profile.enabled) await PATCH('/models/' + m.key, { enabled: true });
    card.remove(); run(state.chatId ? { action: 'regenerate', chatId: state.chatId } : lastPayload);
  } catch (e) { toast(errMsg(e), 'err'); btn.classList.remove('loading'); }
}

/* ------------------------------------------------------------------ image generation */
function genImage() {
  const ta = h('textarea', { rows: 4, dir: 'auto', placeholder: t('chat.imagePrompt') });
  const go = h('button', { class: 'btn primary', onclick: async () => { const p = ta.value.trim(); if (!p) return; go.classList.add('loading'); try { await POST('/images/generate', { prompt: p, chatId: state.chatId }); md.close(); if (state.chatId) { const c = await GET('/chats/' + state.chatId); msgs = c.messages; renderList(); } else toast(t('chat.imageDone'), 'ok'); } catch (er) { toast(errMsg(er), 'err'); go.classList.remove('loading'); } } }, icon('sparkles', { size: 16 }), t('chat.generate'));
  const md = modal({ title: t('chat.generateImage'), ico: 'palette', body: ta, footer: [h('button', { class: 'btn', onclick: () => md.close() }, t('common.cancel')), go] });
}

/* ------------------------------------------------------------------ voice: dictation (Arabic / English) and hands-free voice chat */
let talk = false;
function toggleVoice() {
  const btn = $('#micBtn'); if (!btn) return;
  dictate((txt) => { if (!document.contains(inputEl)) return; if (txt) { inputEl.value += (inputEl.value ? ' ' : '') + txt; grow(); paintTokens(); inputEl.focus(); if (talk && !busy) send(); } else if (talk) setTalk(false); },
    (v) => { btn.classList.toggle('recording', v); btn.replaceChildren(icon(v ? 'stop' : 'mic', { size: 17 })); });
}
function setTalk(v) { talk = v; const c = $('#talkChip'); if (c) c.setAttribute('aria-pressed', String(v)); if (v && !listening()) toggleVoice(); if (!v) { stopListening(); speechSynthesis && speechSynthesis.cancel(); } }
export { kbd };

/** A file the model wrote as ```file:name.docx|xlsx|pdf: built here in the page (Word, Excel) or printed to PDF
 *  by this computer's Edge/Chrome (desktop) or the browser's own "Save as PDF" (web). */
async function makeFile(btn) {
  const name = btn.dataset.name, md = decodeURIComponent(btn.dataset.src), kind = name.split('.').pop().toLowerCase(), title = name.replace(/\.[^.]+$/, '');
  btn.disabled = true;
  try {
    const o = await import('../office.mjs'); let blob;
    if (kind === 'docx') blob = new Blob([o.docx(md, { title })], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    else if (kind === 'xlsx') blob = new Blob([o.xlsx(md)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    else {
      const r = state.meta && !state.meta.serverless ? await fetch('/api/office/pdf', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': state.csrf }, body: JSON.stringify({ markdown: md, title }) }) : null;
      if (r && r.ok) blob = await r.blob();
      else { const f = h('iframe', { style: { position: 'fixed', width: '0', height: '0', border: '0', right: '0', bottom: '0' } }); document.body.append(f); f.contentDocument.open(); f.contentDocument.write(o.printHtml(md, { title })); f.contentDocument.close(); setTimeout(() => { f.contentWindow.focus(); f.contentWindow.print(); setTimeout(() => f.remove(), 60000); }, 300); toast(t('file.printPdf'), 'info'); return; }
    }
    const a = h('a', { href: URL.createObjectURL(blob), download: name }); document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); toast(t('file.ready', { n: name }), 'ok');
  } catch (e) { toast(errMsg(e), 'err'); } finally { btn.disabled = false; }
}
