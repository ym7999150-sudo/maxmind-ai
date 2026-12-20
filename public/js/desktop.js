import { h } from './core.js';
import { t } from './i18n.js';
import { brandMark } from './icons.js';

/** Desktop window frame. The Windows and macOS apps open a frameless window; this draws its title bar:
 *  flowing waves, and three "liquid" orbs instead of the usual buttons (they melt together, lean toward the cursor, and each closes, shrinks or grows the window with its own motion). */
const W = window.chrome && window.chrome.webview, M = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.mm;
const post = W ? (m) => W.postMessage(m) : M ? (m) => M.postMessage(m) : null;
export const isDesktopFrame = () => !!post;

export function initDesktopFrame() {
  if (!post || document.querySelector('.tb')) return; const root = document.documentElement; root.classList.add('desktop', M ? 'mac' : 'win');
  const NS = 'http://www.w3.org/2000/svg'; const svg = (tag, attrs, kids = []) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); kids.forEach((c) => e.append(c)); return e; };
  const wave = (cls, d) => svg('path', { class: cls, d });
  const W1 = 'M0 22 Q 50 8 100 22 T 200 22 T 300 22 T 400 22 T 500 22 T 600 22 T 700 22 T 800 22 V40 H0Z', W2 = 'M0 26 Q 60 14 120 26 T 240 26 T 360 26 T 480 26 T 600 26 T 720 26 T 840 26 V40 H0Z';
  const waves = svg('svg', { class: 'tb-waves', viewBox: '0 0 400 40', preserveAspectRatio: 'none', 'aria-hidden': 'true' }, [wave('w1', W1), wave('w2', W2)]);
  const goo = svg('svg', { width: 0, height: 0, style: 'position:absolute' }, [svg('filter', { id: 'mm-goo' }, [svg('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: 3.2, result: 'b' }), svg('feColorMatrix', { in: 'b', mode: 'matrix', values: '1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -9', result: 'g' }), svg('feComposite', { in: 'SourceGraphic', in2: 'g', operator: 'atop' })])]);
  const glyph = { min: '<path d="M7 12h10"/>', max: '<path d="M8 8h8v8H8z"/>', restore: '<path d="M9 9h7v7H9zM7 14V7h7"/>', close: '<path d="m8 8 8 8M16 8l-8 8"/>' };
  const orb = (k, label, fn) => { const b = h('button', { class: 'orb orb-' + k, type: 'button', 'aria-label': label, 'data-tip': label, onclick: fn }); b.innerHTML = `<span class="blob"></span><svg viewBox="0 0 24 24" class="og" aria-hidden="true">${glyph[k]}</svg>`; return b; };
  const ripple = (e, cls) => { const r = h('span', { class: cls }); r.style.left = e.clientX + 'px'; r.style.top = e.clientY + 'px'; document.body.append(r); setTimeout(() => r.remove(), 900); };
  const bMin = orb('min', t('win.min'), () => { root.classList.add('mm-drip'); setTimeout(() => { post({ t: 'min' }); setTimeout(() => root.classList.remove('mm-drip'), 400); }, 330); });
  const bMax = orb('max', t('win.max'), (e) => { ripple(e, 'mm-ripple'); post({ t: 'max' }); });
  const bClose = orb('close', t('win.close'), () => { root.classList.add('mm-implode'); setTimeout(() => post({ t: 'close' }), 420); });
  const orbs = h('div', { class: 'orbs', role: 'group', 'aria-label': t('win.controls') }, bMin, bMax, bClose);
  const bar = h('div', { class: 'tb', role: 'banner' }, waves, goo, h('div', { class: 'tb-brand' }, brandMark(18), h('span', { class: 'tb-name' }, 'MAXMIND', h('i', null, ' AI'))), h('div', { class: 'tb-title', id: 'tbTitle' }), orbs);
  document.body.prepend(bar);
  // magnetic orbs: they lean toward the pointer
  orbs.addEventListener('pointermove', (e) => { for (const b of orbs.children) { const r = b.getBoundingClientRect(); const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2); const d = Math.hypot(dx, dy); const k = Math.max(0, 1 - d / 46) * 5; b.style.setProperty('--mx', (dx / (d || 1)) * k + 'px'); b.style.setProperty('--my', (dy / (d || 1)) * k + 'px'); } });
  orbs.addEventListener('pointerleave', () => { for (const b of orbs.children) { b.style.removeProperty('--mx'); b.style.removeProperty('--my'); } });
  bar.addEventListener('pointerdown', (e) => { if (e.button === 0 && !e.target.closest('.orbs,button,a,input')) post({ t: 'drag' }); });
  bar.addEventListener('dblclick', (e) => { if (!e.target.closest('.orbs')) post({ t: 'max' }); });
  const onHost = (m) => { if (m && m.state) { root.classList.toggle('maximized', m.state === 'maximized'); bMax.querySelector('.og').innerHTML = glyph[m.state === 'maximized' ? 'restore' : 'max']; } if (m && m.focus !== undefined) root.classList.toggle('blurred', !m.focus); };
  if (W) W.addEventListener('message', (e) => onHost(e.data)); window.__mmHost = onHost;
  const sync = () => { const el = document.getElementById('tbTitle'); if (el) el.textContent = document.title.replace(/ · MAXMIND AI$|^MAXMIND AI$/, ''); };
  new MutationObserver(sync).observe(document.querySelector('title'), { childList: true }); sync(); post({ t: 'ready' });
}
