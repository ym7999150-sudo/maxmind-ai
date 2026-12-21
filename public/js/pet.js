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
    <radialGradient id="mxBody" cx=".34" cy=".26" r=".9"><stop offset="0" stop-color="#b3a6ff"/><stop offset=".38" stop-color="#8573f5"/><stop offset=".78" stop-color="#5b48d8"/><stop offset="1" stop-color="#3d2ca8"/></radialGradient>
    <radialGradient id="mxFace" cx=".5" cy=".3" r=".75"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#e2dafe"/></radialGradient>
    <radialGradient id="mxIris" cx=".38" cy=".32" r=".75"><stop offset="0" stop-color="#7ff3ff"/><stop offset=".55" stop-color="#18b4d6"/><stop offset="1" stop-color="#0e5b78"/></radialGradient>
    <linearGradient id="mxBeak" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fde68a"/><stop offset="1" stop-color="#f59e0b"/></linearGradient>
    <linearGradient id="mxWing" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7a67ee"/><stop offset="1" stop-color="#3a2a9e"/></linearGradient>
    <radialGradient id="mxBelly" cx=".5" cy=".35" r=".8"><stop offset="0" stop-color="#f7f5ff"/><stop offset="1" stop-color="#d9d0fd"/></radialGradient>
    <radialGradient id="mxShade" cx=".5" cy="1" r=".7"><stop offset="0" stop-color="#1e1166" stop-opacity=".45"/><stop offset="1" stop-color="#1e1166" stop-opacity="0"/></radialGradient>
    <radialGradient id="mxGlow" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#a5f3fc" stop-opacity=".9"/><stop offset="1" stop-color="#22d3ee" stop-opacity="0"/></radialGradient>
  </defs>
  <g class="mx-all">
    <g class="mx-feet" fill="#f59e0b"><circle cx="46" cy="116.5" r="3.2"/><circle cx="51.5" cy="118" r="3.2"/><circle cx="57" cy="116.5" r="3.2"/><circle cx="63" cy="116.5" r="3.2"/><circle cx="68.5" cy="118" r="3.2"/><circle cx="74" cy="116.5" r="3.2"/></g>
    <g class="mx-body">
      <path d="M60 18 C50 18 42 21 36.5 27 C31 19 23 13.5 17 11 C18.5 20 21 30 25.5 38.5 C20 48 18 60 18 72 C18 98 36 116 60 116 C84 116 102 98 102 72 C102 60 100 48 94.5 38.5 C99 30 101.5 20 103 11 C97 13.5 89 19 83.5 27 C78 21 70 18 60 18 Z" fill="url(#mxBody)" stroke="#2a1a8c" stroke-opacity=".35" stroke-width="1.4"/>
      <path d="M60 18 C50 18 42 21 36.5 27 C31 19 23 13.5 17 11 C18.5 20 21 30 25.5 38.5 C20 48 18 60 18 72 C18 98 36 116 60 116 C84 116 102 98 102 72 C102 60 100 48 94.5 38.5 C99 30 101.5 20 103 11 C97 13.5 89 19 83.5 27 C78 21 70 18 60 18 Z" fill="url(#mxShade)"/>
      <ellipse cx="42" cy="34" rx="15" ry="9" fill="#fff" opacity=".16" transform="rotate(-20 42 34)"/>
      <ellipse cx="60" cy="93" rx="25" ry="21" fill="url(#mxBelly)"/>
      <path d="M41 86 q4.75 5 9.5 0 q4.75 5 9.5 0 q4.75 5 9.5 0 q4.75 5 9.5 0 M45.5 95 q4.75 5 9.5 0 q4.75 5 9.5 0 q4.75 5 9.5 0 M50 104 q5 4.5 10 0 q5 4.5 10 0" fill="none" stroke="#b9a9fb" stroke-width="1.5" stroke-linecap="round" opacity=".85"/>
      <path d="M60 42 C51 31 31 32 26.5 47 C22 63 33.5 76 47.5 76 C53.5 76 57.5 73 60 69.5 C62.5 73 66.5 76 72.5 76 C86.5 76 98 63 93.5 47 C89 32 69 31 60 42 Z" fill="url(#mxFace)"/>
      <circle cx="44.5" cy="55" r="13" fill="#fff" stroke="#2e1065" stroke-opacity=".22" stroke-width="1.2"/><circle cx="75.5" cy="55" r="13" fill="#fff" stroke="#2e1065" stroke-opacity=".22" stroke-width="1.2"/>
      <g class="mx-eyes"><g class="mx-pupil">
        <circle cx="44.5" cy="56" r="9" fill="url(#mxIris)"/><circle cx="75.5" cy="56" r="9" fill="url(#mxIris)"/>
        <circle cx="44.5" cy="56.5" r="4.6" fill="#0b1026"/><circle cx="75.5" cy="56.5" r="4.6" fill="#0b1026"/>
        <circle cx="41.4" cy="52.6" r="2.7" fill="#fff"/><circle cx="72.4" cy="52.6" r="2.7" fill="#fff"/>
        <circle cx="47.6" cy="59.6" r="1.2" fill="#fff" opacity=".85"/><circle cx="78.6" cy="59.6" r="1.2" fill="#fff" opacity=".85"/>
      </g></g>
      <g class="mx-lids"><ellipse cx="44.5" cy="55" rx="13.6" ry="13.6" fill="#8b7cf6"/><ellipse cx="75.5" cy="55" rx="13.6" ry="13.6" fill="#8b7cf6"/></g>
      <path d="M35 41 Q44.5 37 54 41 M66 41 Q75.5 37 85 41" fill="none" stroke="#6d5ae6" stroke-width="1.8" stroke-linecap="round" opacity=".35"/>
      <path d="M60 63 C56.2 63 55.4 66.8 57 70 L60 75.5 L63 70 C64.6 66.8 63.8 63 60 63 Z" fill="url(#mxBeak)" stroke="#c2410c" stroke-opacity=".35" stroke-width=".8"/>
      <ellipse cx="32.5" cy="68" rx="5.5" ry="3.4" fill="#f472b6" opacity=".38"/><ellipse cx="87.5" cy="68" rx="5.5" ry="3.4" fill="#f472b6" opacity=".38"/>
      <circle cx="60" cy="27" r="7" fill="url(#mxGlow)"/><path d="M60 21.5 L61.4 25.6 L65.5 27 L61.4 28.4 L60 32.5 L58.6 28.4 L54.5 27 L58.6 25.6 Z" fill="#ecfeff"/>
    </g>
    <g class="mx-wing mx-wl"><path d="M22 64 C11 74 12.5 95 27 104 C31.5 95 33.5 82 31 70 C29 66 25.5 63.5 22 64 Z" fill="url(#mxWing)"/><path d="M18 80 q5 3 9 0 M19.5 89 q4.5 3 8.5 0" stroke="#a99bff" stroke-width="1.3" fill="none" opacity=".6" stroke-linecap="round"/></g>
    <g class="mx-wing mx-wr"><path d="M98 64 C109 74 107.5 95 93 104 C88.5 95 86.5 82 89 70 C91 66 94.5 63.5 98 64 Z" fill="url(#mxWing)"/><path d="M102 80 q-5 3 -9 0 M100.5 89 q-4.5 3 -8.5 0" stroke="#a99bff" stroke-width="1.3" fill="none" opacity=".6" stroke-linecap="round"/></g>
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
