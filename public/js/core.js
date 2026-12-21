import { t, getLang } from './i18n.js';
import { icon, iconSvg } from './icons.js';

export const state = { user: null, csrf: null, settings: null, mockMode: false, meta: null, activeRoute: null, chatId: null, view: 'chat', chats: [] };

/** DOM builder. Strings become text nodes (XSS-safe). on* props are event handlers. */
export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v; else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'dataset') Object.assign(el.dataset, v); else if (k === 'style' && typeof v === 'object') for (const [p, x] of Object.entries(v)) { if (p.startsWith('--')) el.style.setProperty(p, x); else el.style[p] = x; }
    else if (k in el && k !== 'list' && typeof v !== 'string' || k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected') el[k] = v; else el.setAttribute(k, v === true ? '' : v);
  }
  const add = (c) => { if (c == null || c === false) return; if (Array.isArray(c)) c.forEach(add); else el.append(c instanceof Node ? c : document.createTextNode(String(c))); };
  kids.forEach(add); return el;
}
export const $ = (s, r = document) => r.querySelector(s);
export const clear = (el) => { while (el.firstChild) el.removeChild(el.firstChild); return el; };

export class ApiError extends Error { constructor(status, body) { super((body && body.error && body.error.message) || 'Request failed'); this.status = status; this.code = body && body.error && body.error.code; this.body = body; } }
export async function api(method, path, body) {
  const res = await fetch('/api' + path, { method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', ...(state.csrf && method !== 'GET' ? { 'x-csrf-token': state.csrf } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text(); let json = null; try { json = text ? JSON.parse(text) : null; } catch { /* non-json */ }
  if (!res.ok) { if (res.status === 401 && path !== '/auth/login') window.dispatchEvent(new Event('mm:unauth')); if (json && json.error && json.error.code === 'PASSWORD_CHANGE_REQUIRED') window.dispatchEvent(new Event('mm:pwchange')); throw new ApiError(res.status, json); }
  return json;
}
export const GET = (p) => api('GET', p), POST = (p, b) => api('POST', p, b ?? {}), PUT = (p, b) => api('PUT', p, b), PATCH = (p, b) => api('PATCH', p, b), DEL = (p) => api('DELETE', p);

/* ---------------- toasts ---------------- */
const TOAST_ICO = { ok: 'checkCircle', err: 'xCircle', warn: 'alert', info: 'info' };
export function toast(msg, kind = 'info') {
  if (state.settings && state.settings.notifications && state.settings.notifications.toasts === false && kind !== 'err') return;
  const box = $('#toasts'); if (!box) return;
  const el = h('div', { class: 'toast ' + kind, role: kind === 'err' ? 'alert' : 'status' }, h('span', { class: 't-ico' }, icon(TOAST_ICO[kind] || 'info', { size: 17 })), h('span', { class: 't-msg' }, msg),
    h('button', { class: 'btn ghost icon xs', 'aria-label': t('common.close'), onclick: () => dismiss() }, icon('x', { size: 14 })));
  const dismiss = () => { if (!el.isConnected) return; el.classList.add('out'); setTimeout(() => el.remove(), 200); };
  box.append(el); while (box.children.length > 4) box.firstChild.remove();
  setTimeout(dismiss, kind === 'err' ? 7000 : 3800);
}
export const errMsg = (e) => (e && e.message) || String(e);
export const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(errMsg(e), 'err'); } };

/* ---------------- modal (focus trap, Esc, exit animation; bottom sheet on phones via CSS) ---------------- */
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
export function modal({ title, sub, body, footer, wide = false, size, ico, onClose }) {
  const prev = document.activeElement; let closed = false;
  const close = () => { if (closed) return; closed = true; document.removeEventListener('keydown', key, true); ov.classList.add('closing'); setTimeout(() => ov.remove(), 160); if (prev && prev.focus) prev.focus(); if (onClose) onClose(); };
  const key = (e) => {
    if (e.key === 'Escape' && document.querySelector('.overlay:last-of-type') === ov) { e.stopPropagation(); close(); }
    if (e.key === 'Tab') { const f = [...ov.querySelectorAll(FOCUSABLE)].filter((x) => x.offsetParent !== null); if (!f.length) return; const a = f[0], z = f[f.length - 1]; if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); } }
  };
  const ov = h('div', { class: 'overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, onmousedown: (e) => { if (e.target === ov) close(); } },
    h('div', { class: 'modal ' + (size || (wide ? 'wide' : '')) },
      h('header', null, ico ? h('span', { class: 'm-ico' }, icon(ico)) : null, h('div', { class: 'm-titles' }, h('h2', null, title), sub ? h('p', { class: 'm-sub' }, sub) : null),
        h('button', { class: 'btn ghost icon sm', 'aria-label': t('common.close'), onclick: close }, icon('x'))),
      h('div', { class: 'body' }, body), footer ? h('footer', null, footer) : null));
  document.addEventListener('keydown', key, true); document.body.append(ov);
  const f = ov.querySelector('.body input:not([type=checkbox]),.body textarea,.body select') || ov.querySelector('footer .btn.primary') || ov.querySelector('button'); if (f) f.focus();
  return { close, el: ov };
}
export function confirmDialog(message, { danger = true, okText, title } = {}) {
  return new Promise((resolve) => {
    let m; let done = false; const fin = (v) => { if (done) return; done = true; m.close(); resolve(v); };
    m = modal({ title: title || t('common.confirm'), ico: danger ? 'alert' : 'help', size: 'sm', body: h('p', null, message), footer: [h('button', { class: 'btn', onclick: () => fin(false) }, t('common.cancel')), h('button', { class: 'btn primary' + (danger ? ' danger' : ''), onclick: () => fin(true) }, okText || t('common.yes'))], onClose: () => { if (!done) { done = true; resolve(false); } } });
    if (danger) m.el.querySelector('.m-ico').classList.add('bad');
  });
}

/* ---------------- dropdown menu (keyboard: arrows, Home/End, Esc; focus returns to the trigger) ---------------- */
let openMenu = null;
export function closeMenu() { if (openMenu) openMenu(); }
/** items: [{ label, icon, onClick, danger, desc, hint, checked, disabled } | { sep:true } | { label, header:true }] */
export function menu(anchor, items, { align = 'start' } = {}) {
  closeMenu();
  const el = h('div', { class: 'menu', role: 'menu', tabindex: '-1' });
  for (const it of items) {
    if (!it) continue;
    if (it.sep) { el.append(h('div', { class: 'menu-sep', role: 'separator' })); continue; }
    if (it.header) { el.append(h('div', { class: 'menu-label' }, it.label)); continue; }
    el.append(h('button', { class: 'menu-item' + (it.danger ? ' danger' : ''), role: it.checked !== undefined ? 'menuitemradio' : 'menuitem', 'aria-checked': it.checked !== undefined ? String(!!it.checked) : null, disabled: !!it.disabled,
      onclick: async () => { close(); try { await it.onClick(); } catch (e) { toast(errMsg(e), 'err'); } } },
      it.icon ? icon(it.icon, { size: 16 }) : null, it.desc ? h('span', { class: 'mi-text' }, h('span', { class: 'mi-label' }, it.label), h('span', { class: 'mi-desc' }, it.desc)) : h('span', { class: 'mi-label' }, it.label),
      it.hint ? h('span', { class: 'mi-hint' }, it.hint) : null, it.checked ? h('span', { class: 'mi-check' }, icon('check', { size: 15 })) : null));
  }
  document.body.append(el);
  const r = anchor.getBoundingClientRect(); const w = el.offsetWidth, ht = el.offsetHeight; const rtl = document.documentElement.dir === 'rtl';
  let left = (align === 'end') !== rtl ? r.right - w : r.left; left = Math.max(8, Math.min(left, innerWidth - w - 8));
  let top = r.bottom + 6; if (top + ht > innerHeight - 8) top = Math.max(8, r.top - ht - 6);
  el.style.left = left + 'px'; el.style.top = top + 'px';
  anchor.setAttribute('aria-expanded', 'true');
  const btns = () => [...el.querySelectorAll('.menu-item:not(:disabled)')];
  const onKey = (e) => {
    const b = btns(); const i = b.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); anchor.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); (b[i + 1] || b[0]).focus(); } else if (e.key === 'ArrowUp') { e.preventDefault(); (b[i - 1] || b[b.length - 1]).focus(); }
    else if (e.key === 'Home') { e.preventDefault(); b[0].focus(); } else if (e.key === 'End') { e.preventDefault(); b[b.length - 1].focus(); } else if (e.key === 'Tab') close();
  };
  const onDown = (e) => { if (!el.contains(e.target) && !anchor.contains(e.target)) close(); };
  const close = () => { if (!el.isConnected) return; el.remove(); anchor.setAttribute('aria-expanded', 'false'); document.removeEventListener('keydown', onKey, true); document.removeEventListener('mousedown', onDown, true); removeEventListener('resize', close); openMenu = null; };
  document.addEventListener('keydown', onKey, true); document.addEventListener('mousedown', onDown, true); addEventListener('resize', close);
  openMenu = close; (btns().find((x) => x.getAttribute('aria-checked') === 'true') || btns()[0] || el).focus();
  return close;
}
/** A button that opens a dropdown; `items` may be a function (built lazily). */
export function menuButton(content, items, { cls = 'btn ghost icon sm', label, align = 'end' } = {}) {
  const b = h('button', { class: cls, 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': label || null, 'data-tip': label || null, onclick: (e) => { e.stopPropagation(); if (b.getAttribute('aria-expanded') === 'true') return closeMenu(); menu(b, typeof items === 'function' ? items() : items, { align }); } }, content);
  return b;
}

/* ---------------- tooltip: any element with data-tip ---------------- */
let tipEl = null, tipFor = null;
export function initTooltips() {
  if (tipEl) return; tipEl = h('div', { class: 'tooltip', role: 'tooltip' }); document.body.append(tipEl);
  const show = (el) => { const txt = el.getAttribute('data-tip'); if (!txt || matchMedia('(hover: none)').matches) return; tipFor = el; tipEl.textContent = txt; const r = el.getBoundingClientRect(); tipEl.classList.add('show');
    const w = tipEl.offsetWidth, ht = tipEl.offsetHeight; let x = r.left + r.width / 2 - w / 2; x = Math.max(6, Math.min(x, innerWidth - w - 6)); let y = r.top - ht - 8; if (y < 6) y = r.bottom + 8; tipEl.style.left = x + 'px'; tipEl.style.top = y + 'px'; };
  const hide = () => { tipFor = null; tipEl.classList.remove('show'); };
  document.addEventListener('mouseover', (e) => { const el = e.target.closest && e.target.closest('[data-tip]'); if (el && el !== tipFor) show(el); else if (!el && tipFor) hide(); });
  document.addEventListener('focusin', (e) => { const el = e.target.closest && e.target.closest('[data-tip]'); if (el && e.target.matches(':focus-visible')) show(el); });
  document.addEventListener('focusout', hide); document.addEventListener('mousedown', hide); addEventListener('scroll', hide, true);
}

/* ---------------- formatting ---------------- */
const loc = () => (getLang() === 'ar' ? 'ar-EG-u-nu-latn' : 'en'); // Latin digits: clearer next to code, tokens and %
export const fmt = {
  time: (ms) => ms ? new Date(ms).toLocaleString(loc(), { dateStyle: 'medium', timeStyle: 'short' }) : '—',
  ago: (ms) => { if (!ms) return '—'; const s = (Date.now() - ms) / 1000; const r = new Intl.RelativeTimeFormat(loc(), { numeric: 'auto' }); if (s < 60) return r.format(-Math.round(s), 'second'); if (s < 3600) return r.format(-Math.round(s / 60), 'minute'); if (s < 86400) return r.format(-Math.round(s / 3600), 'hour'); return r.format(-Math.round(s / 86400), 'day'); },
  num: (n) => n == null ? '—' : Number(n).toLocaleString(loc()),
  compact: (n) => n == null ? '—' : Intl.NumberFormat(loc(), { notation: 'compact', maximumFractionDigits: 1 }).format(n),
  ms: (n) => n == null ? '—' : n >= 1000 ? (n / 1000).toFixed(1) + 's' : Math.round(n) + 'ms',
  cost: (c) => c == null ? t('common.unknown') : '$' + (c < 0.01 ? c.toFixed(5) : c.toFixed(4)),
  price: (p) => p == null ? t('common.pricingUnknown') : `${p.inputPer1M == null ? '?' : '$' + p.inputPer1M} / ${p.outputPer1M == null ? '?' : '$' + p.outputPer1M} per 1M`,
  pct: (n) => n == null ? '—' : Math.round(n) + '%'
};
export const badge = (cls, text) => h('span', { class: 'badge ' + cls }, h('span', { class: 'dot' }), text);
export const stateBadge = (s) => badge(s, t('state.' + s));

/* ---------------- theme ---------------- */
export function applyTheme(s) {
  const mode = s.theme === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : s.theme;
  const r = document.documentElement; r.dataset.theme = mode; r.style.setProperty('--accent', s.accent);
  const c = s.accent.replace('#', ''); const [R, G, B] = [0, 2, 4].map((i) => parseInt(c.substr(i, 2), 16) / 255).map((v) => v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  const L = 0.2126 * R + 0.7152 * G + 0.0722 * B;
  r.style.setProperty('--accent-fg', L > 0.35 ? '#0b0c15' : '#ffffff'); // keep text on accent readable
  // accent used as TEXT must contrast with the page: lighten on dark, darken on light
  r.style.setProperty('--accent-text', mode === 'dark' ? `color-mix(in srgb, ${s.accent} ${L < 0.25 ? 62 : 82}%, white)` : `color-mix(in srgb, ${s.accent} ${L > 0.3 ? 55 : 85}%, black)`);
  const meta = document.querySelector('meta[name=theme-color]:not([media])') || document.head.appendChild(h('meta', { name: 'theme-color' })); meta.setAttribute('content', mode === 'dark' ? '#0b0c15' : '#f6f7fb');
}

/* ---------------- markdown (escape-first, no innerHTML of raw input) ---------------- */
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const KW = /\b(?:function|const|let|var|return|if|else|for|while|class|import|from|export|default|new|async|await|try|catch|finally|throw|def|self|None|True|False|elif|in|is|not|and|or|lambda|with|as|pass|yield|public|private|static|void|int|string|bool|true|false|null|undefined|typeof|struct|fn|impl|use|mod|match|SELECT|FROM|WHERE|INSERT|UPDATE|DELETE|JOIN|CREATE|TABLE|package|interface|extends|implements|this|super)\b/;
const TOK = new RegExp(`(\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*|#[^\\n]*)|("(?:\\\\.|[^"\\\\\\n])*"|'(?:\\\\.|[^'\\\\\\n])*'|\`(?:\\\\.|[^\`\\\\])*\`)|(\\b\\d[\\d_.]*\\b)|(${KW.source})`, 'g');
export function highlight(code) {
  let out = '', last = 0, m; TOK.lastIndex = 0;
  while ((m = TOK.exec(code))) { out += esc(code.slice(last, m.index)); const cls = m[1] ? 'c' : m[2] ? 's' : m[3] ? 'n' : 'k'; out += `<span class="tk-${cls}">${esc(m[0])}</span>`; last = TOK.lastIndex; if (m[0].length === 0) TOK.lastIndex++; }
  return out + esc(code.slice(last));
}
function inline(s) {
  s = esc(s);
  s = s.replace(/`([^`\n]+)`/g, '<code class="i">$1</code>').replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>').replace(/(^|[^\w])_([^_\n]+)_(?=[^\w]|$)/g, '$1<em>$2</em>');
  s = s.replace(/!\[([^\]\n]*)\]\((\/api\/files\/[a-f0-9-]{36})\)/g, '<img class="md-img" src="$2" alt="$1" loading="lazy">');
  return s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>').replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>');
}
export function renderMarkdown(src) {
  const blocks = []; src = String(src).replace(/```([^\n`]*)\n([\s\S]*?)(```|$)/g, (_, info, code) => { const lang = /^file:/i.test(info.trim()) ? info.trim() : (info.trim().match(/^[\w+#-]*/) || [''])[0]; blocks.push({ lang, code: code.replace(/\n$/, '') }); return `\u0000B${blocks.length - 1}\u0000`; });
  const lines = src.split('\n'); let html = '', i = 0;
  const flushPara = (buf) => { if (buf.length) html += `<p>${inline(buf.join('\n')).replace(/\n/g, '<br>')}</p>`; };
  let para = [];
  while (i < lines.length) {
    const ln = lines[i]; let m;
    if ((m = ln.match(/^\u0000B(\d+)\u0000$/))) { flushPara(para); para = []; const b = blocks[m[1]];
      const fm = /^file:\s*(.+\.(docx|xlsx|pdf))$/i.exec(b.lang || ''); if (fm) { html += `<div class="filecard" data-kind="${fm[2].toLowerCase()}"><span class="fc-ico">${fm[2].toUpperCase().replace('DOCX', 'W').replace('XLSX', 'X').replace('PDF', 'PDF')}</span><div class="fc-txt"><b dir="auto">${esc(fm[1])}</b><small>${esc(t('file.' + fm[2].toLowerCase()))}</small></div><button class="btn primary sm" data-act="make-file" data-name="${esc(fm[1])}" data-src="${esc(encodeURIComponent(b.code))}">${iconSvg('download', 15)} ${esc(t('file.get'))}</button></div>`; i++; continue; }
      html += `<div class="codeblock"><div class="ch"><span>${esc(b.lang || 'code')}</span><button class="btn ghost icon sm" data-act="copy-code" data-tip="${esc(t('chat.copy'))}" aria-label="${esc(t('chat.copy'))}">${iconSvg('copy', 15)}</button><button class="btn ghost icon sm" data-act="dl-code" data-lang="${esc(b.lang)}" data-tip="${esc(t('chat.download'))}" aria-label="${esc(t('chat.download'))}">${iconSvg('download', 15)}</button></div><pre><code>${highlight(b.code)}</code></pre></div>`; i++; continue; }
    if ((m = ln.match(/^(#{1,4})\s+(.*)$/))) { flushPara(para); para = []; html += `<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`; i++; continue; }
    if (/^\s*([-*])\s+/.test(ln) || /^\s*\d+[.)]\s+/.test(ln)) { flushPara(para); para = []; const ord = /^\s*\d+[.)]/.test(ln); let items = ''; while (i < lines.length && (ord ? /^\s*\d+[.)]\s+/ : /^\s*[-*]\s+/).test(lines[i])) { items += `<li>${inline(lines[i].replace(/^\s*(?:[-*]|\d+[.)])\s+/, '').replace(/^\[( |x)\]\s+/i, (x, c) => (c.trim() ? '☑ ' : '☐ ')))}</li>`; i++; } html += ord ? `<ol>${items}</ol>` : `<ul>${items}</ul>`; continue; }
    if (/^>\s?/.test(ln)) { flushPara(para); para = []; let q = []; while (i < lines.length && /^>\s?/.test(lines[i])) { q.push(lines[i].replace(/^>\s?/, '')); i++; } html += `<blockquote>${inline(q.join('\n')).replace(/\n/g, '<br>')}</blockquote>`; continue; }
    if (/^\s*\|.+\|\s*$/.test(ln) && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1] || '')) { flushPara(para); para = []; const cells = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => inline(c.trim())); html += '<div class="md-table"><table><thead><tr>' + cells(ln).map((c) => `<th>${c}</th>`).join('') + '</tr></thead><tbody>'; i += 2; while (i < lines.length && /^\s*\|.+\|\s*$/.test(lines[i])) { html += '<tr>' + cells(lines[i]).map((c) => `<td>${c}</td>`).join('') + '</tr>'; i++; } html += '</tbody></table></div>'; continue; }
    if (/^\s*---+\s*$/.test(ln)) { flushPara(para); para = []; html += '<hr>'; i++; continue; }
    if (!ln.trim()) { flushPara(para); para = []; i++; continue; }
    para.push(ln); i++;
  }
  flushPara(para); return html;
}
export function download(name, text, type = 'text/plain') { const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name }); document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); }
export async function downloadAuthed(path, fallbackName) {
  const res = await fetch('/api' + path, { credentials: 'same-origin' }); if (!res.ok) throw new Error('Download failed');
  const cd = res.headers.get('content-disposition') || ''; const m = cd.match(/filename\*=UTF-8''([^;]+)/); const blob = await res.blob();
  const a = h('a', { href: URL.createObjectURL(blob), download: m ? decodeURIComponent(m[1]) : fallbackName }); document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

/* ---------------- building blocks ---------------- */
export function skeleton(n = 3) { return h('div', { class: 'skel-page' }, h('div', { class: 'skeleton lg' }), h('div', { class: 'skeleton' }), h('div', { class: 'skel-grid' }, Array.from({ length: n }, () => h('div', { class: 'skeleton block' })))); }
export function emptyState(msg, action, { ico = 'sparkles', title } = {}) { return h('div', { class: 'empty' }, h('div', { class: 'empty-ico' }, icon(ico, { size: 24 })), title ? h('h3', null, title) : null, h('p', null, msg), action || null); }
export function sw(checked, onchange, label) { return h('label', { class: 'switch', 'data-tip': label || null }, h('input', { type: 'checkbox', role: 'switch', checked: !!checked, 'aria-label': label || '', onchange: (e) => onchange(e.target.checked, e.target) }), h('i')); }
export function field(label, input, hint) { return h('div', { class: 'field' }, h('label', { class: 'f' }, label), input, hint ? h('div', { class: 'hint' }, hint) : null); }
export const iconBtn = (ico, label, onclick, cls = 'btn ghost icon sm') => h('button', { class: cls, 'aria-label': label, 'data-tip': label, onclick }, icon(ico, { size: 17 }));
export function pageHead(title, sub, actions, ico) { return h('div', { class: 'page-head' }, h('div', { class: 'titles' }, h('h1', { class: 'page-title' }, ico ? icon(ico, { size: 26 }) : null, title), sub ? h('p', { class: 'page-sub' }, sub) : null), actions ? h('div', { class: 'page-actions' }, actions) : null); }
export function sectionHead(title, sub, actions, ico) { return h('div', { class: 'section-head' }, h('div', { class: 'titles' }, h('h2', { class: 'section-title' }, ico ? icon(ico, { size: 19 }) : null, title), sub ? h('p', { class: 'section-sub' }, sub) : null), actions || null); }
export function stat(label, value, { sub, ico, tone, progress } = {}) {
  return h('div', { class: 'stat' + (tone ? ' ' + tone : '') }, h('div', { class: 'stat-top' }, h('span', null, label), ico ? h('span', { class: 'stat-ico' }, icon(ico, { size: 16 })) : null),
    h('div', { class: 'stat-value' }, value), sub ? h('div', { class: 'stat-sub' }, sub) : null, progress != null ? h('div', { class: 'progress' }, h('i', { style: { width: Math.max(0, Math.min(100, progress)) + '%' } })) : null);
}
/** Segmented control. options: [[value, label, icon?]] */
export function seg(options, value, onchange, { sm = false, label } = {}) {
  const el = h('div', { class: 'seg' + (sm ? ' sm' : ''), role: 'radiogroup', 'aria-label': label || null });
  const paint = (v) => el.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.v === String(v))));
  for (const [v, l, ico] of options) el.append(h('button', { type: 'button', role: 'radio', dataset: { v: String(v) }, onclick: () => { paint(v); onchange(v); } }, ico ? icon(ico, { size: 15 }) : null, l));
  paint(value); return el;
}
export const kbd = (...keys) => h('span', { class: 'kbds' }, keys.map((k) => h('kbd', null, k)));
export const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const modKey = isMac ? '⌘' : 'Ctrl';

/** Minimal bar/area chart (inline SVG). series: [{ key, color, label }], rows: [{ label, [key]: number }] */
export function barChart(rows, series, { height = 200, stacked = true, fmtv = (v) => fmt.compact(v) } = {}) {
  const W = 720, H = height, L = 44, R = 8, T = 10, B = 24; const NS = 'http://www.w3.org/2000/svg'; const S = (tag, a = {}, ...kids) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); kids.forEach((c) => e.append(c)); return e; };
  const totals = rows.map((r) => stacked ? series.reduce((a, s) => a + (r[s.key] || 0), 0) : Math.max(...series.map((s) => r[s.key] || 0)));
  const max = Math.max(1, ...totals); const nice = Math.pow(10, Math.floor(Math.log10(max))); const top = Math.ceil(max / nice) * nice;
  const svg = S('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img' });
  for (let i = 0; i <= 4; i++) { const v = (top * i) / 4, y = T + (H - T - B) * (1 - i / 4); svg.append(S('line', { class: 'gl', x1: L, x2: W - R, y1: y, y2: y }), S('text', { class: 'ax', x: L - 6, y: y + 3.5, 'text-anchor': 'end' }, document.createTextNode(fmtv(v)))); }
  const n = rows.length || 1; const bw = Math.max(3, Math.min(34, ((W - L - R) / n) * 0.62)); const step = (W - L - R) / n;
  const wrap = h('div', { class: 'chart-wrap' }); const tip = h('div', { class: 'chart-tip', hidden: true });
  rows.forEach((r, i) => {
    const x = L + step * i + (step - bw) / 2; let y0 = H - B;
    const g = S('g'); series.forEach((s, j) => { const v = r[s.key] || 0; const hgt = ((H - T - B) * v) / top; const y = stacked ? y0 - hgt : H - B - hgt; const w = stacked ? bw : bw / series.length; const xx = stacked ? x : x + j * w;
      g.append(S('rect', { class: 'b', x: xx, y, width: Math.max(1, w - (stacked ? 0 : 1)), height: Math.max(0, hgt), rx: 3, fill: s.color })); if (stacked) y0 = y; });
    g.addEventListener('mouseenter', () => { tip.hidden = false; clear(tip).append(h('b', null, r.label), ...series.map((s) => h('div', null, h('span', { style: { color: s.color } }, '● '), `${s.label}: ${fmt.num(r[s.key] || 0)}`))); const pr = wrap.getBoundingClientRect(); tip.style.left = Math.min(pr.width - 160, (x / W) * pr.width) + 'px'; tip.style.top = '6px'; });
    g.addEventListener('mouseleave', () => { tip.hidden = true; });
    svg.append(g);
    if (n <= 16 || i % Math.ceil(n / 12) === 0) svg.append(S('text', { class: 'ax', x: x + bw / 2, y: H - 6, 'text-anchor': 'middle' }, document.createTextNode(r.label)));
  });
  wrap.append(svg, tip);
  return h('div', null, wrap, h('div', { class: 'chart-legend' }, series.map((s) => h('span', null, h('i', { style: { background: s.color } }), s.label))));
}
