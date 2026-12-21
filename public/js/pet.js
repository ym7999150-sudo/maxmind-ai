import { h } from './core.js';
import { t } from './i18n.js';

/**
 * Maxi, MAXMIND's owl. Lives in a corner of the app: breathes, blinks, watches the cursor,
 * flaps while an answer is being written and hops when it is done.
 * Drag it anywhere. Let go high up and it opens a parachute and floats down; low down it just drops and bounces.
 * Click it for a tip. Hide it from its × (bring it back from the command palette: "Show Maxi").
 */
const KEY = 'mm_pet', POS = 'mm_pet_x';
const OWL = `
<svg viewBox="0 0 120 124" class="maxi-svg" aria-hidden="true">
  <defs>
    <linearGradient id="mxBody" x1="0" y1="0" x2="0.4" y2="1"><stop offset="0" stop-color="#8b7cf6"/><stop offset=".55" stop-color="#6d5ae6"/><stop offset="1" stop-color="#4c3fc2"/></linearGradient>
    <linearGradient id="mxTuft" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5eead4"/><stop offset="1" stop-color="#22d3ee"/></linearGradient>
    <linearGradient id="mxWing" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5b49d6"/><stop offset="1" stop-color="#3b2fa3"/></linearGradient>
    <radialGradient id="mxShine" cx=".35" cy=".25" r=".6"><stop offset="0" stop-color="#fff" stop-opacity=".45"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
  </defs>
  <g class="mx-all">
    <g class="mx-feet"><path d="M48 112 l-4 6 M48 112 l0 7 M48 112 l4 6 M72 112 l-4 6 M72 112 l0 7 M72 112 l4 6" stroke="#f59e0b" stroke-width="3" stroke-linecap="round"/></g>
    <g class="mx-wing mx-wl"><ellipse cx="22" cy="74" rx="11" ry="24" fill="url(#mxWing)"/><path d="M16 66 q6 4 12 0 M16 76 q6 4 12 0 M17 86 q5 3 10 0" stroke="#8b7cf6" stroke-width="1.6" fill="none" opacity=".7"/></g>
    <g class="mx-wing mx-wr"><ellipse cx="98" cy="74" rx="11" ry="24" fill="url(#mxWing)"/><path d="M92 66 q6 4 12 0 M92 76 q6 4 12 0 M93 86 q5 3 10 0" stroke="#8b7cf6" stroke-width="1.6" fill="none" opacity=".7"/></g>
    <g class="mx-body">
      <path d="M30 36 L24 12 L46 28 Z" fill="url(#mxTuft)"/><path d="M90 36 L96 12 L74 28 Z" fill="url(#mxTuft)"/>
      <ellipse cx="60" cy="70" rx="40" ry="44" fill="url(#mxBody)"/>
      <ellipse cx="60" cy="70" rx="40" ry="44" fill="url(#mxShine)"/>
      <ellipse cx="60" cy="86" rx="24" ry="24" fill="#ede9fe" opacity=".92"/>
      <path d="M50 82 q5 4 10 0 q5 4 10 0 M46 92 q7 4 14 0 q7 4 14 0" stroke="#a78bfa" stroke-width="1.6" fill="none"/>
      <path class="mx-m" d="M51 104 v-8 l4.5 5 l4.5 -5 v8" stroke="#22d3ee" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity=".9"/>
      <circle cx="44" cy="57" r="17" fill="#f5f3ff"/><circle cx="76" cy="57" r="17" fill="#f5f3ff"/>
      <g class="mx-eyes"><g class="mx-pupil"><circle cx="44" cy="58" r="8.5" fill="#1e1b4b"/><circle cx="76" cy="58" r="8.5" fill="#1e1b4b"/><circle cx="41" cy="54.5" r="3" fill="#fff"/><circle cx="73" cy="54.5" r="3" fill="#fff"/></g></g>
      <g class="mx-lids"><ellipse cx="44" cy="57" rx="18" ry="18" fill="url(#mxBody)"/><ellipse cx="76" cy="57" rx="18" ry="18" fill="url(#mxBody)"/></g>
      <path d="M60 66 l-6 5 l6 8 l6 -8 z" fill="#fbbf24"/><path d="M56 70 l4 3 l4 -3" stroke="#d97706" stroke-width="1.2" fill="none"/>
      <circle cx="31" cy="72" r="5" fill="#f472b6" opacity=".45"/><circle cx="89" cy="72" r="5" fill="#f472b6" opacity=".45"/>
    </g>
  </g>
</svg>`;
const CHUTE = `
<svg viewBox="0 0 160 110" class="maxi-chute" aria-hidden="true">
  <defs><linearGradient id="mxC1" x1="0" x2="1"><stop offset="0" stop-color="#a78bfa"/><stop offset=".5" stop-color="#22d3ee"/><stop offset="1" stop-color="#f472b6"/></linearGradient></defs>
  <path d="M8 46 Q80 -26 152 46 Q134 36 116 46 Q98 36 80 46 Q62 36 44 46 Q26 36 8 46 Z" fill="url(#mxC1)"/>
  <path d="M44 46 Q62 0 80 -2 M116 46 Q98 0 80 -2" stroke="#fff" stroke-opacity=".35" stroke-width="2" fill="none"/>
  <path d="M10 46 L62 104 M44 46 L66 104 M80 46 L80 104 M116 46 L94 104 M150 46 L98 104" stroke="#c4b5fd" stroke-width="1.2" opacity=".8"/>
</svg>`;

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
