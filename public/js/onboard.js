import { h, clear, state, GET, POST, errMsg } from './core.js';
import { t } from './i18n.js';
import { icon } from './icons.js';

/**
 * First-run guide: picture slides (a mock screen, a moving cursor, the spot to click or type), one after another.
 * Chat needs a model, so the guide makes the person connect one before it closes:
 * an API key (online models) or Qwen2.5-Coder on this computer (offline).
 */
const DONE = 'mm_tour_done';
const KEYS = [['Google AI Studio', 'https://aistudio.google.com/apikey', 'ob.free'], ['Groq', 'https://console.groq.com/keys', 'ob.free'], ['OpenRouter', 'https://openrouter.ai/keys', 'ob.someFree'], ['OpenAI', 'https://platform.openai.com/api-keys', 'ob.paid']];

export async function hasModel() {
  try { const { connections } = await GET('/connections'); return connections.some((c) => c.stats && c.stats.enabled > 0); } catch { return true; }
}
/** Opens the guide the first time, until it is finished or skipped (Skip is remembered; it can be opened again from the menu). */
export async function maybeOnboard() {
  if (state.mockMode || document.querySelector('.ob') || localStorage.getItem(DONE)) return;
  if (await hasModel() && localStorage.getItem('mm_tour_seen')) return;
  localStorage.setItem('mm_tour_seen', '1'); openTour({ forced: true });
}

/* ---------- pictures ---------- */
const win = (title, ...kids) => h('div', { class: 'ob-win' }, h('div', { class: 'ob-bar' }, h('i'), h('i'), h('i'), h('span', null, title)), h('div', { class: 'ob-body' }, ...kids));
const side = (active) => h('div', { class: 'ob-side' }, [['chat', 'nav.chat'], ['code', 'nav.code'], ['plug', 'nav.providers'], ['cpu', 'nav.local'], ['memory', 'nav.memory']].map(([ic, k]) => h('div', { class: 'ob-nav' + (k === active ? ' tgt' : '') }, icon(ic, { size: 12 }), h('span', null, t(k)))));
const typing = (text) => h('span', { class: 'ob-type', style: { '--n': String([...text].length) } }, text);
const tip = (text) => h('div', { class: 'ob-tip' }, text);

const SCENES = {
  hello: () => h('div', { class: 'ob-hello' }, h('div', { class: 'ob-orb' }, h('img', { src: '/logo.svg', alt: '' })),
    ...[['chat', 'nav.chat'], ['code', 'nav.code'], ['cpu', 'nav.local'], ['mic', 'ob.voice'], ['memory', 'nav.memory'], ['team', 'nav.team']].map(([ic, k], i) => h('span', { class: 'ob-chip', style: { '--i': String(i) } }, icon(ic, { size: 13 }), t(k)))),
  choose: () => h('div', { class: 'ob-two' }, h('div', { class: 'ob-path' }, icon('cloud', { size: 26 }), h('b', null, t('ob.apiTitle')), h('small', null, t('ob.apiShort'))), h('div', { class: 'ob-or' }, t('ob.or')), h('div', { class: 'ob-path' }, icon('cpu', { size: 26 }), h('b', null, t('ob.locTitle')), h('small', null, t('ob.locShort')))),
  apiGet: () => win('aistudio.google.com/apikey', h('div', { class: 'ob-site' }, h('b', null, 'API Keys'), h('p', null, t('ob.siteNote')), h('button', { class: 'ob-btn tgt' }, '+ Create API key'), tip(t('ob.tipCreate')))),
  apiCopy: () => win('aistudio.google.com/apikey', h('div', { class: 'ob-site' }, h('b', null, t('ob.newKey')), h('div', { class: 'ob-key' }, h('code', null, 'AIzaSyB7••••••••••••••••Qk'), h('button', { class: 'ob-btn sm tgt' }, icon('copy', { size: 12 }), ' Copy')), tip(t('ob.tipCopy')))),
  apiPaste: () => win('MAXMIND AI', h('div', { class: 'ob-form' }, h('label', null, t('wiz.apiKey')), h('div', { class: 'ob-input' }, typing('AIzaSyB7xQ••••••••Qk')), h('label', null, t('wiz.provider')), h('div', { class: 'ob-input' }, t('wiz.autoDetect')), h('button', { class: 'ob-btn tgt late' }, icon('plug', { size: 12 }), ' ', t('ob.connect')), tip(t('ob.tipPaste')))),
  locOpen: () => win('MAXMIND AI', h('div', { class: 'ob-app' }, side('nav.local'), h('div', { class: 'ob-main' }, h('div', { class: 'ob-line w60' }), h('div', { class: 'ob-line w40' }), tip(t('ob.tipLocal'))))),
  locPick: () => win('MAXMIND AI · ' + t('nav.local'), h('div', { class: 'ob-sizes' }, ['0.5B', '1.5B', '3B'].map((s, i) => h('div', { class: 'ob-size' + (i === 1 ? ' rec' : '') }, i === 1 ? h('em', null, t('loc.rec')) : null, h('b', null, s), h('div', { class: 'ob-line w60' }), h('button', { class: 'ob-btn sm' + (i === 1 ? ' tgt' : '') }, icon('download', { size: 11 }), ' ', t('loc.install'))))), tip(t('ob.tipPick'))),
  locWait: () => win('MAXMIND AI · ' + t('nav.local'), h('div', { class: 'ob-wait' }, h('div', { class: 'ob-ring' }), h('div', null, h('b', null, t('loc.model')), h('p', null, t('ob.waitNote'))))),
  chat: () => win('MAXMIND AI', h('div', { class: 'ob-app' }, side('nav.chat'), h('div', { class: 'ob-main chat' }, h('div', { class: 'ob-bubble' }, t('ob.sampleA')),
    h('div', { class: 'ob-composer' }, typing(t('ob.sampleQ')), h('span', { class: 'ob-send tgt late' }, icon('arrowUp', { size: 12 })))))),
  more: () => win('MAXMIND AI', h('div', { class: 'ob-app' }, side('nav.code'), h('div', { class: 'ob-main' }, h('div', { class: 'ob-feats' }, [['code', 'ob.fCode'], ['mic', 'ob.fVoice'], ['memory', 'ob.fMem'], ['download', 'ob.fZip']].map(([ic, k], i) => h('div', { class: 'ob-feat', style: { '--i': String(i) } }, icon(ic, { size: 14 }), h('span', null, t(k)))))))),
  done: () => h('div', { class: 'ob-hello done' }, h('div', { class: 'ob-check' }, icon('check', { size: 40 })))
};

/** Puts the cursor on the picture's target and plays the click. */
function aim(scene) {
  const tg = scene.querySelector('.tgt'); if (!tg) return;
  const cur = h('div', { class: 'ob-cur' + (tg.classList.contains('late') ? ' late' : '') }); cur.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22"><path d="M4 2l15 9-6.5 1.6L16 20l-3 1.4-3.4-7.3L4 18z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>';
  scene.append(cur);
  requestAnimationFrame(() => { const a = scene.getBoundingClientRect(), b = tg.getBoundingClientRect(); cur.style.setProperty('--tx', (b.left - a.left + b.width / 2) + 'px'); cur.style.setProperty('--ty', (b.top - a.top + b.height / 2) + 'px'); cur.classList.add('go'); });
}

/* ---------- the guide ---------- */
export function openTour({ forced = false } = {}) {
  document.querySelector('.ob')?.remove();
  const st = { path: null, connected: false, i: 0 };
  const steps = () => ['hello', 'choose', ...(st.path === 'local' ? ['locOpen', 'locPick', 'locWait', 'locDo'] : ['apiGet', 'apiCopy', 'apiPaste', 'apiDo']), 'chat', 'more', 'done'];
  const pic = h('div', { class: 'ob-pic' }), txt = h('div', { class: 'ob-txt' }), bar = h('i'), count = h('span', { class: 'ob-count' });
  const back = h('button', { class: 'btn', onclick: () => move(-1) }, icon('arrowLeft', { size: 15 }), t('ob.back'));
  const next = h('button', { class: 'btn primary', onclick: () => move(1) });
  const finish = (how) => { localStorage.setItem(DONE, how); root.classList.add('out'); setTimeout(() => root.remove(), 320); };
  const close = h('button', { class: 'btn ghost sm ob-skip', type: 'button', onclick: () => finish(st.connected ? '1' : 'skipped') }, t('ob.skip'), icon('arrowRight', { size: 14 }));
  const card = h('div', { class: 'ob-card', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('ob.title') }, h('div', { class: 'ob-top' }, h('b', null, t('ob.title')), count, close), h('div', { class: 'ob-prog' }, bar), pic, txt, h('div', { class: 'ob-foot' }, back, h('span', { class: 'grow' }), next));
  const root = h('div', { class: 'ob' }, card); document.body.append(root);
  root.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName !== 'INPUT' && !next.disabled) move(1); if (e.key === 'Escape') finish(st.connected ? '1' : 'skipped'); });

  function move(d) {
    const list = steps(); const id = list[st.i];
    if (d > 0 && id === 'done') { finish('1'); return; }
    st.i = Math.max(0, Math.min(list.length - 1, st.i + d)); paint(d);
  }
  function setNext(enabled, label) { next.disabled = !enabled; clear(next).append(label || t('ob.next'), icon('arrowRight', { size: 15 })); }

  function paint(dir = 1) {
    const list = steps(); const id = list[st.i];
    count.textContent = t('ob.stepOf', { n: st.i + 1, all: list.length }); bar.style.width = ((st.i + 1) / list.length * 100) + '%';
    back.hidden = st.i === 0; setNext(true);
    card.classList.remove('fwd', 'bwd'); void card.offsetWidth; card.classList.add(dir < 0 ? 'bwd' : 'fwd');
    clear(pic); clear(txt);
    const head = (k) => [h('h2', null, t('ob.' + k + '.t')), h('p', null, t('ob.' + k + '.d'))];
    if (id === 'choose') return chooseStep(head);
    if (id === 'apiDo') return apiStep(head);
    if (id === 'locDo') return localStep(head);
    const scene = h('div', { class: 'ob-scene' }, SCENES[id]()); pic.append(scene); aim(scene);
    txt.append(...head(id));
    if (id === 'apiGet') txt.append(h('div', { class: 'ob-links' }, KEYS.map(([n, u, k]) => h('a', { href: u, target: '_blank', rel: 'noopener noreferrer', class: 'ob-link' }, icon('external', { size: 13 }), h('b', null, n), h('small', null, t(k))))));
    if (id === 'done') setNext(true, t('ob.start'));
  }

  function chooseStep(head) {
    txt.append(...head('choose'));
    let localOk = !state.meta || !state.meta.serverless;
    const opt = (p, ic, k) => h('button', { class: 'ob-opt' + (st.path === p ? ' on' : ''), onclick: () => { st.path = p; paint(0); } }, h('span', { class: 'ob-opt-ico' }, icon(ic, { size: 22 })), h('div', null, h('b', null, t('ob.' + k + 'Title')), h('small', null, t('ob.' + k + 'Long'))), st.path === p ? icon('checkCircle', { size: 18 }) : null);
    const lo = opt('local', 'cpu', 'loc'); if (!localOk) { lo.disabled = true; lo.append(h('em', { class: 'ob-na' }, t('ob.locWeb'))); }
    pic.append(h('div', { class: 'ob-choose' }, opt('api', 'cloud', 'api'), lo));
    setNext(!!st.path);
  }

  async function apiStep(head) {
    txt.append(...head('apiDo'));
    const already = await hasModel(); if (already) st.connected = true;
    const key = h('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', dir: 'ltr', placeholder: t('wiz.pasteKey'), 'aria-label': t('wiz.apiKey') });
    const sel = h('select', { 'aria-label': t('wiz.provider') }, h('option', { value: 'auto' }, t('wiz.autoDetect')));
    GET('/providers').then((r) => r.providers.forEach((p) => sel.append(h('option', { value: p.id }, p.name)))).catch(() => {});
    const out = h('div', { class: 'ob-status' }); const go = h('button', { class: 'btn primary' }, icon('plug', { size: 15 }), t('ob.connect'));
    const say = (ic, cls, msg) => out.replaceChildren(h('div', { class: 'ob-say ' + cls }, icon(ic, { size: 15 }), h('span', null, msg)));
    go.onclick = async () => {
      const k = key.value.trim(); if (!k) { say('alert', 'bad', t('wiz.needKey')); key.focus(); return; }
      go.disabled = true; say('refresh', 'run spin', t('ob.checking'));
      try {
        const pv = await POST('/connections/preview', sel.value === 'auto' ? { apiKey: k } : { apiKey: k, providerId: sel.value });
        if (!pv.ok) { go.disabled = false; return say('xCircle', 'bad', pv.status === 'AUTH_FAILED' ? t('wiz.authFailed') : pv.status === 'UNKNOWN_PROVIDER' ? t('ob.unknown') : (pv.error || t('wiz.validationFailed'))); }
        say('refresh', 'run spin', t('wiz.testingModels', { n: pv.modelCount }));
        const hl = await POST(`/connections/preview/${pv.pendingId}/health`, {});
        let ids = pv.models.filter((m) => hl.models[m.modelId] && hl.models[m.modelId].state === 'HEALTHY').map((m) => m.modelId);
        if (!ids.length) ids = pv.models.filter((m) => hl.models[m.modelId] && ['DEGRADED', 'RATE_LIMITED', 'UNKNOWN'].includes(hl.models[m.modelId].state)).map((m) => m.modelId);
        if (!ids.length) { go.disabled = false; return say('xCircle', 'bad', t('ob.noneWork')); }
        await POST('/connections', { pendingId: pv.pendingId, name: pv.provider.name, enableModelIds: ids });
        key.value = ''; st.connected = true; say('checkCircle', 'ok', t('ob.connected', { p: pv.provider.name, n: ids.length })); setNext(true); next.focus();
      } catch (e) { go.disabled = false; say('xCircle', 'bad', errMsg(e)); }
    };
    key.addEventListener('keydown', (e) => { if (e.key === 'Enter') go.click(); });
    pic.append(h('div', { class: 'ob-do' }, h('label', { class: 'f' }, t('wiz.apiKey')), key, h('label', { class: 'f' }, t('wiz.provider')), sel, h('div', { class: 'row' }, go), out));
    if (already) say('checkCircle', 'ok', t('ob.already'));
    setNext(st.connected); setTimeout(() => key.focus(), 50);
  }

  let timer = 0;
  async function localStep(head) {
    txt.append(...head('locDo')); clearTimeout(timer);
    const box = h('div', { class: 'ob-do' }); pic.append(box);
    const draw = async () => {
      let s; try { s = await GET('/local'); } catch (e) { box.replaceChildren(h('p', null, errMsg(e))); return; }
      if (!root.isConnected) return;
      const j = s.installing; const busy = j && !j.error && j.phase !== 'ready';
      const inst = s.models.find((m) => m.installed);
      if (j && j.phase === 'ready' || (inst && !busy)) { try { await POST('/local/connect'); } catch { /* shown below if it failed */ } st.connected = await hasModel(); }
      box.replaceChildren();
      if (!s.available) { box.append(h('div', { class: 'ob-say bad' }, icon('alert', { size: 15 }), h('span', null, t('loc.na.' + s.reason))), h('button', { class: 'btn', onclick: () => { st.path = 'api'; st.i = 1; paint(-1); } }, t('ob.useApi'))); setNext(false); return; }
      if (st.connected) { box.append(h('div', { class: 'ob-say ok' }, icon('checkCircle', { size: 15 }), h('span', null, t('ob.locReady', { m: 'Qwen2.5-Coder ' + (inst ? inst.size : (j && j.size) || '') })))); setNext(true); return; }
      const pct = j && j.total ? Math.min(100, Math.round(j.done / j.total * 100)) : 0;
      box.append(h('div', { class: 'ob-sizes real' }, s.models.map((m) => { const rec = m.size === s.hardware.recommended; const mine = busy && j.size === m.size;
        return h('div', { class: 'ob-size' + (rec ? ' rec' : '') }, rec ? h('em', null, t('loc.rec')) : null, h('b', null, m.size), h('small', null, `${m.gb} GB · ${t('loc.ram', { n: m.needGb })}`),
          mine ? h('div', { class: 'ob-pbar' }, h('i', { style: { width: pct + '%' } }), h('span', null, pct + '%')) : h('button', { class: 'btn sm' + (rec ? ' primary' : ''), disabled: busy, onclick: async () => { try { await POST('/local/install', { size: m.size }); } catch (e) { box.prepend(h('div', { class: 'ob-say bad' }, h('span', null, errMsg(e)))); } draw(); } }, icon('download', { size: 13 }), t('loc.install'))); })),
        j && j.error ? h('div', { class: 'ob-say bad' }, icon('alertCircle', { size: 15 }), h('span', null, j.error)) : h('p', { class: 'muted sm' }, busy ? t(j.phase === 'engine' ? 'loc.engine' : 'loc.model') : t('ob.locHint', { ram: s.hardware.totalGb })));
      setNext(false); if (busy) timer = setTimeout(draw, 900);
    };
    draw();
  }
  paint();
}
