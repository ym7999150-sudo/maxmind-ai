import { h, clear, state, GET, POST, PUT, toast, errMsg, fmt, applyTheme, sw, guard, skeleton, pageHead, seg } from '../core.js';
import { t, setLang, LANGS } from '../i18n.js';
import { icon } from '../icons.js';

const SECTIONS = [['account', 'user'], ['security', 'shield'], ['appearance', 'palette'], ['language', 'languages'], ['chat', 'chat'], ['tokens', 'leaf'], ['models', 'blocks'], ['providers', 'plug'], ['memory', 'brain'], ['files', 'file'], ['voice', 'mic'], ['notifications', 'info'], ['developer', 'code'], ['advanced', 'sliders']];

export async function renderSettings(root, { rerender }) {
  const s = state.settings;
  const save = guard(async (patch, { reapply = false } = {}) => { state.settings = await PUT('/settings', patch); if (reapply) applyTheme(state.settings); toast(t('common.saved'), 'ok'); });
  const row = (label, desc, control, stacked) => h('div', { class: 'set-row' + (stacked ? ' stacked' : '') }, h('div', { class: 'sr-text' }, h('div', { class: 'sr-label' }, label), desc ? h('div', { class: 'sr-desc' }, desc) : null), h('div', { class: 'sr-control' }, control));
  const num = (path, min, max, step = 1) => { const [a, b] = path.split('.'); const e = h('input', { type: 'number', min, max, step, value: s[a][b], dir: 'ltr', onchange: () => { const v = Math.min(max, Math.max(min, +e.value)); e.value = v; s[a][b] = v; save({ [a]: { [b]: v } }); } }); return e; };
  const toggle = (path, label) => { const [a, b] = path.split('.'); return sw(s[a][b] !== false, (v) => { s[a][b] = v; save({ [a]: { [b]: v } }); }, label); };
  const card = (id, ico, ...kids) => h('section', { id: 's-' + id, class: 'card set-card' }, h('div', { class: 'card-head' }, h('h2', { class: 'card-title' }, icon(ico, { size: 18 }), t('set.' + id))), ...kids);
  const cur = h('input', { type: 'password', autocomplete: 'current-password' }), nw = h('input', { type: 'password', autocomplete: 'new-password' });
  const acc = h('input', { type: 'color', value: s.accent, 'aria-label': t('set.accent'), onchange: (e) => { s.accent = e.target.value; applyTheme(s); save({ accent: s.accent }); } });
  const audit = h('div', null, h('div', { class: 'skeleton' }), h('div', { class: 'skeleton' }));
  GET('/audit?limit=60').then((d) => { clear(audit).append(h('div', { class: 'tablewrap', style: { maxHeight: '300px' } }, h('table', null, h('tbody', null, d.events.map((e) => h('tr', null, h('td', { class: 'sm', style: { whiteSpace: 'nowrap' } }, fmt.time(e.at)), h('td', null, h('span', { class: 'badge' }, e.event)), h('td', { class: 'audit-ev' }, e.detail ? JSON.stringify(e.detail).slice(0, 110) : ''))))))); }).catch(() => clear(audit));
  const meta = state.meta || {};
  const nav = h('nav', { class: 'subnav', 'aria-label': t('set.title') }, SECTIONS.map(([x, ico]) => h('a', { href: '#s-' + x, onclick: (e) => { e.preventDefault(); document.getElementById('s-' + x).scrollIntoView({ behavior: 'smooth', block: 'start' }); } }, icon(ico, { size: 16 }), t('set.' + x))));
  const sysPrompt = h('textarea', { rows: 4, dir: 'auto', maxlength: 4000, onchange: () => save({ chat: { systemPrompt: sysPrompt.value } }) }); sysPrompt.value = s.chat.systemPrompt;
  const body = h('div', null,
    card('account', 'user', row(t('set.signedInAs'), null, h('strong', null, state.user.username)), row(meta.serverless ? t('shell.cloud') : t('shell.local'), meta.storage ? `${meta.storage.dialect === 'postgres' ? 'Postgres' : 'SQLite'}${meta.storage.ephemeral ? ' · temporary' : ''} · v${meta.version || ''}` : null, h('span', { class: 'deploy-badge' + (meta.serverless ? ' cloud' : '') }, meta.serverless ? 'Vercel' : 'Node.js'))),
    card('security', 'shield', h('p', { class: 'muted sm' }, t('set.securityNote')), h('div', { class: 'grid-2' }, h('div', null, h('label', { class: 'f' }, t('set.currentPw')), cur), h('div', null, h('label', { class: 'f' }, t('set.newPw')), nw)), h('div', { class: 'hint' }, t('set.pwRules')),
      h('button', { class: 'btn primary', style: { marginTop: '12px' }, onclick: guard(async () => { await POST('/auth/change-password', { currentPassword: cur.value, newPassword: nw.value }); cur.value = nw.value = ''; toast(t('set.pwChanged'), 'ok'); }) }, icon('lock', { size: 16 }), t('set.changePw')),
      h('h4', { style: { marginTop: '22px' } }, t('set.auditLog')), audit),
    card('appearance', 'palette', row(t('set.theme'), null, seg([['dark', t('theme.dark'), 'moon'], ['light', t('theme.light'), 'sun'], ['system', t('theme.system'), 'monitor']], s.theme, (v) => { s.theme = v; applyTheme(s); save({ theme: v }); }, { sm: true })), row(t('set.accent'), t('set.accentNote'), acc)),
    card('language', 'languages', row(t('set.language'), null, seg(LANGS.map((l) => [l.id, l.name]), s.language, guard(async (v) => { await setLang(v); await save({ language: v }); rerender(); }), { sm: true }))),
    card('chat', 'chat', row(t('set.defaultMode'), null, h('select', { onchange: (e) => { s.chat.mode = e.target.value; save({ chat: { mode: e.target.value } }); } }, ['auto', 'smart', 'manual', 'team'].map((m) => h('option', { value: m, selected: s.chat.mode === m }, t('mode.' + m))))),
      row(t('set.systemPrompt'), t('set.systemPromptHint'), sysPrompt, true), row(t('set.maxOut'), null, num('chat.maxOutputTokens', 1000, 1000000, 1000)), row(t('set.showDetails'), null, toggle('chat.showRequestDetails', t('set.showDetails')))),
    card('tokens', 'leaf', h('p', { class: 'muted sm' }, t('set.tokensNote')),
      h('h4', null, t('set.tokensSaving')), row(t('set.cacheFriendly'), t('set.cacheFriendlyD'), toggle('tokens.cacheFriendly', t('set.cacheFriendly'))), row(t('set.providerCache'), t('set.providerCacheD'), toggle('tokens.providerCache', t('set.providerCache'))),
      row(t('set.concise'), t('set.conciseD'), toggle('tokens.concise', t('set.concise'))), row(t('set.compressHistory'), t('set.compressHistoryD'), toggle('tokens.compressHistory', t('set.compressHistory'))),
      row(t('set.cache'), t('set.cacheThrHint'), toggle('tokens.cacheEnabled', t('set.cache'))),
      h('h4', { style: { marginTop: '18px' } }, t('set.tokensAdvanced')), row(t('set.maxIn'), null, num('tokens.maxInputTokens', 500, 200000, 100)), row(t('set.keepLast'), null, num('tokens.keepLast', 1, 12)), row(t('set.cacheThr'), null, num('tokens.cacheThreshold', 0.5, 1, 0.01)), row(t('set.cacheTtl'), null, num('tokens.cacheTtlHours', 1, 720)),
      h('a', { class: 'btn sm', href: '#/savings', style: { marginTop: '12px' } }, icon('leaf', { size: 15 }), t('nav.savings'))),
    card('models', 'blocks', h('p', { class: 'muted sm' }, t('set.modelsNote')), row(t('set.healthTtl'), t('set.healthTtlHint'), num('advanced.healthTtlMinutes', 1, 1440)), h('a', { class: 'btn sm', href: '#/models' }, t('nav.models'))),
    card('providers', 'plug', h('p', { class: 'muted sm' }, t('set.providersNote')), h('a', { class: 'btn sm', href: '#/providers' }, t('nav.providers'))),
    card('memory', 'brain', row(t('mem.enabled'), t('set.memoryNote'), toggle('memory.enabled', t('mem.enabled')))),
    card('files', 'file', row(t('set.maxDoc'), t('set.filesNote'), num('files.maxDocTokens', 200, 20000, 100))),
    card('voice', 'mic', row(t('set.voiceLang'), t('set.voiceNote'), h('select', { onchange: (e) => { s.voice.lang = e.target.value; save({ voice: { lang: e.target.value } }); } }, ['auto', 'ar-EG', 'ar-SA', 'en-US', 'en-GB'].map((x) => h('option', { value: x, selected: s.voice.lang === x }, x === 'auto' ? t('set.auto') : x))))),
    card('notifications', 'info', row(t('set.toasts'), null, toggle('notifications.toasts', t('set.toasts')))),
    card('developer', 'code', ...(s.dev.unlocked ? [h('p', { class: 'dev-on' }, icon('checkCircle', { size: 16 }), t('dev.on')), h('div', { class: 'row' }, h('a', { class: 'btn sm primary', href: '#/train' }, 'MaxCoder'), h('button', { class: 'btn sm', onclick: guard(async () => { state.settings = await POST('/dev/lock', {}); location.reload(); }) }, t('dev.lock')))]
      : (() => { const code = h('input', { type: 'password', inputmode: 'numeric', autocomplete: 'off', maxlength: 12, dir: 'ltr', class: 'dev-code', 'aria-label': t('dev.code'), placeholder: '••••' }); const box = h('div', { class: 'row dev-row' }, code, h('button', { class: 'btn primary', onclick: async () => { try { state.settings = await POST('/dev/unlock', { code: code.value }); toast('MaxCoder ✓', 'ok'); location.hash = '#/train'; location.reload(); } catch (e) { box.classList.remove('shake'); void box.offsetWidth; box.classList.add('shake'); code.value = ''; toast(e.code === 'BAD_CODE' || /Wrong code/.test(e.message) ? t('dev.bad') : errMsg(e), 'err'); } } }, icon('lock', { size: 15 }), t('dev.unlock')));
        code.addEventListener('keydown', (e) => { if (e.key === 'Enter') box.querySelector('.btn').click(); }); return [row(t('dev.code'), t('dev.note'), box)]; })())),
    card('advanced', 'sliders', h('p', { class: 'muted sm' }, t('set.advancedNote')), h('p', null, state.mockMode ? h('span', { class: 'badge bad' }, 'DEVELOPMENT / MOCK MODE') : h('span', { class: 'badge ok' }, h('span', { class: 'dot' }), t('set.prodMode')))));
  clear(root).append(h('div', { class: 'page' }, pageHead(t('set.title'), null, null, 'gear'), h('div', { class: 'settings-layout' }, nav, body)));
  // highlight the section in view
  const links = [...nav.querySelectorAll('a')]; const obs = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) links.forEach((a) => a.classList.toggle('on', a.getAttribute('href') === '#' + e.target.id)); }, { root: root, rootMargin: '-20% 0px -70% 0px' });
  body.querySelectorAll('.set-card').forEach((c) => obs.observe(c));
}
