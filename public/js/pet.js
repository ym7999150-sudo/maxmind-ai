import { h } from './core.js';
import { t } from './i18n.js';

/**
 * Maxi, MAXMIND's owl. Lives in a corner of the app: breathes, blinks, watches the cursor,
 * flaps while an answer is being written and hops when it is done.
 * Drag it anywhere. Let go high up and it opens a parachute and floats down; low down it just drops and bounces.
 * Click it for a tip. Hide it from its × (bring it back from the command palette: "Show Maxi").
 */
const KEY = 'mm_pet', POS = 'mm_pet_x';
/* Maxi in pixel art: one character per pixel.
   B body  F face  E eye  W eye shine  K beak  P cheek  L belly  T tuft  S star  w wing  f foot  . empty */
const GRID = [
  '...TT......TT...',
  '...TBB.SS.BBT...',
  '..BBBBBBBBBBBB..',
  '.BBFFFFFFFFFFBB.',
  '.BFFWEFFFFWEFFB.',
  '.BFFEEFFFFEEFFB.',
  'wBPFFFFKKFFFFPBw',
  'wBBBFFFKKFFFBBBw',
  'wBBBBLLLLLLBBBBw',
  'wBBBLLBLLBLLBBBw',
  '.BBBLLLLLLLLBBB.',
  '..BBBBBBBBBBBB..',
  '....ff....ff....'
];
const PAL = { B: '#7c6cf2', F: '#efeaff', E: '#14112b', W: '#ffffff', K: '#f59e0b', P: '#f9a8d4', L: '#c9bcff', T: '#22d3ee', S: '#a5f3fc', w: '#5546cf', f: '#f59e0b' };
const PX = 7.5, OY = 124 - GRID.length * PX - 1;
function pixels(test) { let out = ''; GRID.forEach((row, y) => [...row].forEach((ch, x) => { if (test(ch, x)) out += `<rect x="${x * PX}" y="${(OY + y * PX).toFixed(1)}" width="${PX + 0.4}" height="${PX + 0.4}" fill="${PAL[ch]}"/>`; })); return out; }
const OWL = `<svg viewBox="0 0 120 124" class="maxi-svg pixel" shape-rendering="crispEdges" aria-hidden="true"><g class="mx-all">
  <g class="mx-feet">${pixels((c) => c === 'f')}</g>
  <g class="mx-body">${pixels((c) => 'BFKPLTS'.includes(c))}
    <g class="mx-eyes"><g class="mx-pupil">${pixels((c) => c === 'E' || c === 'W')}</g></g>
    <g class="mx-lids"><rect x="${3 * PX}" y="${OY + 4 * PX}" width="${3 * PX + 0.4}" height="${2 * PX + 0.4}" fill="${PAL.F}"/><rect x="${9 * PX}" y="${OY + 4 * PX}" width="${3 * PX + 0.4}" height="${2 * PX + 0.4}" fill="${PAL.F}"/></g></g>
  <g class="mx-wing mx-wl">${pixels((c, x) => c === 'w' && x < 8)}</g>
  <g class="mx-wing mx-wr">${pixels((c, x) => c === 'w' && x > 8)}</g>
</g></svg>`
const CG = ['.......CCCCCC.......', '....CCMMCCCCMMCC....', '..CCMMMMCCCCMMMMCC..', '.CCCMMMMCCCCMMMMCCC.', 'CCCCCCCCCCCCCCCCCCCC', '.s......s..s......s.', '..s......ss......s..', '...s.....ss.....s...'];
const CHUTE = `<svg viewBox="0 0 150 60" class="maxi-chute" shape-rendering="crispEdges" aria-hidden="true">${CG.map((row, y) => [...row].map((ch, x) => ch === '.' ? '' : `<rect x="${x * 7.5}" y="${y * 7.5}" width="${ch === 's' ? 2.5 : 7.9}" height="7.9" fill="${{ C: '#22d3ee', M: '#f472b6', s: '#c4b5fd' }[ch]}"${ch === 's' ? ' transform="translate(2.5 0)"' : ''}/>`).join('')).join('')}</svg>`

export function initPet() {
  if (document.querySelector('.maxi') || localStorage.getItem(KEY) === 'off') return;
  const el = h('div', { class: 'maxi', role: 'img', 'aria-label': 'Maxi', tabindex: '0' });
  el.innerHTML = CHUTE + OWL;
  const bubble = h('div', { class: 'maxi-say', role: 'status' });
  const close = h('button', { class: 'maxi-x', type: 'button', 'aria-label': t('pet.hide'), title: t('pet.hide'), onclick: (e) => { e.stopPropagation(); hidePet(); } }, '×');
  const shadow = h('div', { class: 'maxi-shadow' });
  el.append(bubble, close); document.body.append(shadow, el);
  const pupil = el.querySelector('.mx-pupil');
  const size = () => el.offsetWidth || 84;
  /** Where it stands: on top of the message box when it is above it (perched), otherwise on the bottom of the window. */
  const ground = (atX = x) => { const c = document.querySelector('.composer'); const floor = window.innerHeight - size() - 14; if (!c) return floor; const r = c.getBoundingClientRect(); const mid = atX + size() / 2; return r.width && mid > r.left + 8 && mid < r.right - 8 && r.top > 80 ? Math.min(floor, r.top - size() + 10) : floor; };
  const saved = localStorage.getItem(POS); let x = saved === null ? NaN : Number(saved); if (!(x >= 0)) { const c = document.querySelector('.composer'); const r = c && c.getBoundingClientRect(); x = r && r.width ? (document.documentElement.dir === 'rtl' ? r.left + 26 : r.right - size() - 26) : window.innerWidth - size() - 28; } let y = ground(), vx = 0, vy = 0;
  let mode = 'rest', chute = false, tm = 0, raf = 0, lastT = 0;
  const place = () => { x = Math.max(6, Math.min(window.innerWidth - size() - 6, x)); el.style.transform = `translate(${x}px, ${y}px) rotate(${el._rot || 0}deg)`; shadow.style.transform = `translate(${x + size() * 0.18}px, ${ground() + size() - 4}px) scale(${Math.max(0.3, 1 - (ground() - y) / 400)})`; shadow.style.opacity = String(Math.max(0.15, 0.55 - (ground() - y) / 600)); };
  const setState = (s) => { el.dataset.state = s; };
  const say = (text, ms = 3800) => { bubble.textContent = text; bubble.classList.add('on'); clearTimeout(say.t); say.t = setTimeout(() => bubble.classList.remove('on'), ms); };
  place(); setState('idle'); setTimeout(() => say(t('pet.hello')), 1600);

  // eyes follow the pointer
  window.addEventListener('pointermove', (e) => { if (mode === 'drag') return; const r = el.getBoundingClientRect(); const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height * 0.45); const d = Math.hypot(dx, dy) || 1; const k = Math.min(1, d / 260) * 4.2; pupil.setAttribute('transform', `translate(${(dx / d) * k} ${(dy / d) * k})`); }, { passive: true });
  // blinking
  (function blink() { el.classList.add('blink'); setTimeout(() => el.classList.remove('blink'), 140); setTimeout(blink, 2600 + Math.random() * 3800); })();

  // drag, throw, parachute
  let grab = null;
  el.addEventListener('pointerdown', (e) => { if (e.button !== 0 || e.target === close) return; e.preventDefault(); el.setPointerCapture(e.pointerId); cancelAnimationFrame(raf); grab = { dx: e.clientX - x, dy: e.clientY - y, sx: e.clientX, sy: e.clientY, t: performance.now(), moved: false, px: e.clientX, py: e.clientY, pt: performance.now() }; mode = 'drag'; setState('held'); chute = false; el.classList.remove('chute'); });
  el.addEventListener('pointermove', (e) => { if (!grab) return; const now = performance.now(); vx = (e.clientX - grab.px) / Math.max(8, now - grab.pt) * 16; vy = (e.clientY - grab.py) / Math.max(8, now - grab.pt) * 16; grab.px = e.clientX; grab.py = e.clientY; grab.pt = now; if (Math.hypot(e.clientX - grab.sx, e.clientY - grab.sy) > 4) grab.moved = true; x = e.clientX - grab.dx; y = Math.min(ground(), e.clientY - grab.dy); el._rot = Math.max(-28, Math.min(28, vx * 2.2)); place(); });
  const release = () => { if (!grab) return; const moved = grab.moved; grab = null; el._rot = 0;
    if (!moved) { mode = 'rest'; setState('idle'); poke(); return; }
    if (ground() - y > 120) { chute = true; el.classList.add('chute'); setState('chute'); say(t('pet.whee'), 2400); vy = Math.min(vy, 0); } else setState('fall');
    mode = 'fall'; lastT = performance.now(); tm = 0; raf = requestAnimationFrame(fall); };
  el.addEventListener('pointerup', release); el.addEventListener('pointercancel', release);
  function fall(now) {
    const dt = Math.min(32, now - lastT) / 16; lastT = now; tm += dt;
    if (chute) { vy = Math.min(1.25, vy + 0.06 * dt); vx *= 0.96; x += (vx + Math.sin(tm / 18) * 0.9) * dt; el._rot = Math.sin(tm / 18) * 9; }
    else { vy += 0.9 * dt; x += vx * dt; vx *= 0.99; el._rot = Math.max(-25, Math.min(25, vx * 2)); }
    y += vy * dt;
    if (y >= ground()) { y = ground(); el._rot = 0;
      if (!chute && vy > 6) { vy = -vy * 0.38; vx *= 0.7; el.classList.add('squash'); setTimeout(() => el.classList.remove('squash'), 160); }
      else { land(); return; } }
    place(); raf = requestAnimationFrame(fall);
  }
  function land() { place(); mode = 'rest'; el.classList.remove('chute'); el.classList.add('land'); setTimeout(() => el.classList.remove('land'), 520); setState('idle'); localStorage.setItem(POS, String(Math.round(x))); if (chute) say(t('pet.landed'), 2200); chute = false; }
  function poke() { el.classList.remove('hop'); void el.offsetWidth; el.classList.add('hop'); const tips = t('pet.tips').split('|'); say(tips[Math.floor(Math.random() * tips.length)], 5200); }
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); poke(); } });

  // reacts to the chat
  window.addEventListener('mm:busy', (e) => { if (mode !== 'rest') return; if (e.detail) { setState('think'); } else { setState('idle'); el.classList.remove('hop'); void el.offsetWidth; el.classList.add('hop'); } });
  const settle = () => { if (mode !== 'rest') return; const g = ground(); if (Math.abs(g - y) > 2) { if (g > y + 20) { mode = 'fall'; chute = false; vy = 0; vx = 0; lastT = performance.now(); setState('fall'); raf = requestAnimationFrame(fall); } else { y = g; place(); } } };
  window.addEventListener('resize', settle); setInterval(settle, 700);
}
export function hidePet() { localStorage.setItem(KEY, 'off'); document.querySelectorAll('.maxi,.maxi-shadow').forEach((n) => { n.classList.add('bye'); setTimeout(() => n.remove(), 400); }); }
export function showPet() { localStorage.removeItem(KEY); initPet(); }
