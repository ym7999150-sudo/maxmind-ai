import { h, $, clear, state, GET, POST, PUT, PATCH, DEL, toast, errMsg, applyTheme, confirmDialog, modal, downloadAuthed, field, guard, menu, menuButton, closeMenu, initTooltips, kbd, modKey, iconBtn } from './core.js';
import { t, setLang, initLang, getLang, LANGS } from './i18n.js';
import { maybeOnboard, openTour } from './onboard.js';
import { initPet, showPet, hidePet } from './pet.js';
import { renderChat, openChat, newChat, chatHooks, focusComposer, isBusy, stopGeneration } from './views/chat.js';
import { renderProviders, providersHooks, addKeyWizard } from './views/providers.js';
import { renderModels } from './views/models.js';
import { renderTeam } from './views/team.js';
import { renderMap } from './views/map.js';
import { renderMonitor, stopMonitor } from './views/monitor.js';
import { renderMemory } from './views/memory.js';
import { renderSettings } from './views/settings.js';
import { renderTrain, stopTrain } from './views/train.js';
import { renderSavings } from './views/savings.js';
import { initDesktopFrame } from './desktop.js';
import { renderDownload, downloadCards } from './views/download.js';
import { renderLocal, stopLocal } from './views/local.js';
import { renderCode, renderSkills, codeBusy, stopCode } from './views/code.js';
import { icon, wordmark, brandMark } from './icons.js';

const root = $('#root');
const GROUPS = [
  ['workspace', [['chat', 'chat'], ['code', 'terminal'], ['coder', 'sparkles', true], ['memory', 'brain'], ['skills', 'wand']]],
  ['ai', [['providers', 'plug'], ['models', 'blocks'], ['local', 'cpu'], ['team', 'team'], ['train', 'terminal']]],
  ['insights', [['savings', 'leaf'], ['monitor', 'activity'], ['map', 'network']]],
  ['system', [['settings', 'gear'], ['download', 'download']]]
];
const VIEWS = GROUPS.flatMap(([, items]) => items.map(([id]) => id));
const ICON_OF = Object.fromEntries(GROUPS.flatMap(([, items]) => items.map(([id, ico]) => [id, ico])));
let appEl, chatsBox, content, titleBox, topActions, chatQuery = '', showArchived = false;
const ui = { rail: localStorage.getItem('mm_rail') === '1', collapsed: JSON.parse(localStorage.getItem('mm_navc') || '{}'), banner: sessionStorage.getItem('mm_eph_off') === '1' };

window.addEventListener('mm:unauth', () => { if (state.user) { state.user = null; boot(); } });
window.addEventListener('mm:pwchange', () => boot());
window.addEventListener('hashchange', () => { if (state.user && appEl) show(route()); });
matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => state.settings && state.settings.theme === 'system' && applyTheme(state.settings));
const route = () => { const v = location.hash.replace('#/', '').split('?')[0]; return VIEWS.includes(v) ? v : 'chat'; };
const mobile = () => matchMedia('(max-width: 899px)').matches;

async function boot() {
  initLang(); initTooltips(); initDesktopFrame(); let me;
  GET('/meta').then((m) => { state.meta = m; paintMeta(); if (m.desktop && !boot.hb) boot.hb = setInterval(() => fetch('/api/health').catch(() => {}), 60000); }).catch(() => {});
  try { me = await GET('/auth/me'); } catch { return loginScreen(); }
  state.user = me.user; state.csrf = me.csrf; state.settings = me.settings; state.mockMode = me.mockMode; state.openAccess = !!me.openAccess;
  await setLang(state.settings.language, { persist: true }); applyTheme(state.settings);
  if (me.user.mustChangePassword) return pwScreen(); shell(); maybeOnboard(); initPet();
}
async function switchLang(l) { await setLang(l); if (state.user) { try { state.settings = await PUT('/settings', { language: l }); } catch { /* ignore */ } shell(); } else loginScreen(); }
async function setTheme(theme) { state.settings.theme = theme; applyTheme(state.settings); try { state.settings = await PUT('/settings', { theme }); } catch { /* ignore */ } }
const toggleTheme = () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
async function signOut() { await POST('/auth/logout', {}).catch(() => {}); state.user = null; appEl = null; loginScreen(); }

/* ------------------------------------------------------------------ auth screens */
function authLayout(card) {
  const langSel = h('select', { 'aria-label': t('shell.language'), onchange: (e) => switchLang(e.target.value) }, LANGS.map((l) => h('option', { value: l.id, selected: getLang() === l.id }, l.name)));
  const feat = (ico, a, b) => h('div', { class: 'auth-feat' }, h('span', { class: 'fi' }, icon(ico, { size: 19 })), h('div', null, h('b', null, a), h('span', null, b)));
  return h('div', { class: 'auth' },
    h('aside', { class: 'auth-brand' }, h('div', { class: 'auth-logo' }, h('img', { src: '/brand/logo.svg', alt: '' }), wordmark({ height: 16 })),
      h('div', { class: 'auth-hero' }, h('h1', null, t('auth.heroTitle')), h('p', null, t('auth.heroSub'))),
      h('div', { class: 'auth-feats' }, feat('route', t('auth.f1'), t('auth.f1d')), feat('leaf', t('auth.f2'), t('auth.f2d')), feat('shield', t('auth.f3'), t('auth.f3d'))),
      h('div', { class: 'auth-foot' }, 'MAXMIND AI · v' + ((state.meta && state.meta.version) || '3'))),
    h('main', { class: 'auth-main' }, h('div', { class: 'auth-top' }, langSel, iconBtn(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon', t('shell.toggleTheme'), () => { const d = document.documentElement; d.dataset.theme = d.dataset.theme === 'dark' ? 'light' : 'dark'; }, 'btn icon')),
      h('div', { class: 'auth-center' }, h('div', { class: 'auth-card' }, card))));
}
function pwInput(attrs) {
  const inp = h('input', { type: 'password', ...attrs }); let shown = false;
  const tog = h('button', { type: 'button', class: 'btn ghost icon sm in-end', 'aria-label': t('auth.show'), 'data-tip': t('auth.show'), onclick: () => { shown = !shown; inp.type = shown ? 'text' : 'password'; tog.replaceChildren(icon(shown ? 'eyeOff' : 'eye', { size: 16 })); tog.setAttribute('aria-label', t(shown ? 'auth.hide' : 'auth.show')); } }, icon('eye', { size: 16 }));
  inp.classList.add('has-end'); return { el: h('div', { class: 'input-icon' }, icon('lock', { size: 16 }), inp, tog), inp };
}
function loginScreen() {
  state.user = null; document.documentElement.dataset.theme = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  const u = h('input', { type: 'text', value: 'admin', autocomplete: 'username', 'aria-label': t('auth.username') }); const p = pwInput({ autocomplete: 'current-password', 'aria-label': t('auth.password') });
  const err = h('div', { class: 'auth-err', role: 'alert' }); const btn = h('button', { class: 'btn primary lg block', type: 'submit' }, t('auth.signIn')); const note = h('div', { class: 'callout auth-note first-run', hidden: true });
  const go = async (e) => { e.preventDefault(); err.textContent = ''; btn.classList.add('loading'); try { const r = await POST('/auth/login', { username: u.value, password: p.inp.value }); state.csrf = r.csrf; await boot(); } catch (er) { err.textContent = errMsg(er); } finally { btn.classList.remove('loading'); } };
  clear(root).append(authLayout(h('form', { onsubmit: go }, h('h2', null, t('auth.welcome')), h('p', { class: 'a-sub' }, t('auth.welcomeSub')),
    field(t('auth.username'), h('div', { class: 'input-icon' }, icon('user', { size: 16 }), u)), field(t('auth.password'), p.el), err, btn,
    note, h('button', { class: 'btn ghost block dl-link', type: 'button', onclick: () => modal({ title: t('dl.title'), sub: t('dl.sub'), ico: 'download', wide: true, body: downloadCards() }) }, icon('download', { size: 16 }), t('dl.get')))));
  p.inp.focus();
  (state.meta ? Promise.resolve(state.meta) : GET('/meta')).then((m) => { state.meta = m; if (!m.firstRun || !m.defaultPassword || !note.isConnected) return; const pw = m.defaultPassword;
    const cp = h('button', { class: 'btn sm copy-pw', type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(pw); } catch { /* fill still works */ } cp.classList.add('done'); cp.replaceChildren(icon('check', { size: 15 }), t('common.copied')); setTimeout(() => { cp.classList.remove('done'); cp.replaceChildren(icon('copy', { size: 15 }), t('common.copy')); }, 1800); } }, icon('copy', { size: 15 }), t('common.copy'));
    note.replaceChildren(icon('sparkles', { size: 17 }), h('div', { class: 'c-body' }, h('p', null, t('auth.firstTime2')), h('div', { class: 'cred' }, h('span', { class: 'muted xs' }, t('auth.username')), h('code', null, 'admin'), h('span', { class: 'muted xs' }, t('auth.pwLabel')), h('code', { dir: 'ltr' }, pw)),
      h('div', { class: 'row' }, cp, h('button', { class: 'btn sm primary', type: 'button', onclick: () => { u.value = 'admin'; p.inp.value = pw; btn.focus(); btn.classList.add('pulse-once'); } }, icon('enter', { size: 15 }), t('auth.useIt'))))); note.hidden = false; }).catch(() => {});
}
function pwScreen() {
  const c = pwInput({ autocomplete: 'current-password' }), n = pwInput({ autocomplete: 'new-password' }), n2 = pwInput({ autocomplete: 'new-password' }); const err = h('div', { class: 'auth-err', role: 'alert' });
  const rules = h('div', { class: 'pw-rules' }); const paint = () => { const v = n.inp.value; clear(rules).append(...[[v.length >= 10, 'auth.rule1'], [/[A-Za-z]/.test(v) && /\d/.test(v), 'auth.rule2'], [v && v !== 'MaxMind AI 2026', 'auth.rule3']].map(([ok, k]) => h('span', { class: ok ? 'ok' : '' }, icon(ok ? 'checkCircle' : 'dot', { size: 15 }), t(k)))); };
  n.inp.addEventListener('input', paint); paint();
  const go = async (e) => { e.preventDefault(); err.textContent = ''; if (n.inp.value !== n2.inp.value) { err.textContent = t('auth.mismatch'); return; } try { await POST('/auth/change-password', { currentPassword: c.inp.value, newPassword: n.inp.value }); toast(t('set.pwChanged'), 'ok'); await POST('/auth/logout', {}).catch(() => {}); state.user = null; loginScreen(); } catch (er) { err.textContent = errMsg(er); } };
  clear(root).append(authLayout(h('form', { onsubmit: go }, h('h2', null, t('auth.mustChange')), h('p', { class: 'a-sub' }, t('auth.mustChangeNote')),
    field(t('set.currentPw'), c.el), field(t('set.newPw'), n.el), rules, field(t('auth.confirmPw'), n2.el), err,
    h('div', { class: 'row', style: { marginTop: '16px' } }, h('button', { class: 'btn primary lg grow', type: 'submit' }, t('set.changePw')), h('button', { class: 'btn lg', type: 'button', onclick: signOut }, t('auth.signOut'))))));
  if (state.meta && state.meta.defaultPassword) { c.inp.value = state.meta.defaultPassword; n.inp.focus(); } else c.inp.focus();
}

/* ------------------------------------------------------------------ shell */
function navItem(id, ico, isNew) {
  return h('button', { class: 'nav-item', dataset: { view: id }, 'data-tip': ui.rail ? t('nav.' + id) : null, onclick: () => go(id) }, icon(ico, { size: 18 }), h('span', { class: 'nav-text' }, t('nav.' + id)), isNew ? h('span', { class: 'nav-new' }, t('nav.new')) : null);
}
function go(view) { if (location.hash !== '#/' + view) location.hash = '#/' + view; else show(view); appEl && appEl.classList.remove('drawer-open'); }
function userMenuItems() {
  const th = (state.settings && state.settings.theme) || 'system';
  return [{ header: true, label: state.user.username }, { label: t('nav.settings'), icon: 'gear', onClick: () => go('settings') }, { sep: true }, { header: true, label: t('shell.theme') },
    ...[['dark', 'moon'], ['light', 'sun'], ['system', 'monitor']].map(([v, ico]) => ({ label: t('theme.' + v), icon: ico, checked: th === v, onClick: () => setTheme(v) })), { sep: true }, { header: true, label: t('shell.language') },
    ...LANGS.map((l) => ({ label: l.name, icon: 'languages', checked: getLang() === l.id, onClick: () => switchLang(l.id) })), { sep: true },
    { label: t('shell.shortcuts'), icon: 'keyboard', hint: kbd(modKey, '/'), onClick: shortcutsModal }, { label: t('ob.guide'), icon: 'help', onClick: () => openTour() }, state.openAccess ? null : { label: t('auth.signOut'), icon: 'logout', danger: true, onClick: signOut }].filter(Boolean);
}
function shell() {
  const initials = (state.user.username || '?').slice(0, 2).toUpperCase();
  const deploy = h('span', { class: 'deploy-badge' }, t('shell.local'));
  const side = h('aside', { class: 'side', id: 'side', 'aria-label': t('shell.menu') },
    h('div', { class: 'side-head' }, h('a', { class: 'brand', href: '#/chat', 'aria-label': 'MAXMIND AI' }, brandMark(28), wordmark({ height: 13 })),
      iconBtn('sidebar', t(ui.rail ? 'shell.expand' : 'shell.collapse'), () => toggleRail(), 'btn ghost icon sm rail-toggle')),
    h('div', { class: 'side-new' }, h('button', { class: 'btn primary', onclick: () => startNewChat(), 'data-tip': ui.rail ? t('chat.new') : null }, icon('penSquare', { size: 17 }), h('span', { class: 'lbl' }, t('chat.new')), kbd('Alt', 'N'))),
    h('div', { class: 'side-search' }, h('div', { class: 'input-icon' }, icon('search', { size: 15 }), h('input', { type: 'search', placeholder: t('chat.search'), 'aria-label': t('chat.search'), value: chatQuery, oninput: (e) => { chatQuery = e.target.value; clearTimeout(shell.t); shell.t = setTimeout(loadChats, 220); } }))),
    h('div', { class: 'side-scroll' },
      GROUPS.map(([g, items]) => { const grp = h('div', { class: 'nav-group' + (ui.collapsed[g] ? ' collapsed' : '') }, h('button', { class: 'nav-label', 'aria-expanded': String(!ui.collapsed[g]), onclick: (e) => { ui.collapsed[g] = !ui.collapsed[g]; localStorage.setItem('mm_navc', JSON.stringify(ui.collapsed)); grp.classList.toggle('collapsed', !!ui.collapsed[g]); e.currentTarget.setAttribute('aria-expanded', String(!ui.collapsed[g])); } }, t('navg.' + g), icon('chevronDown', { size: 14 })),
        h('div', { class: 'nav-items' }, items.filter(([id]) => id !== 'train' || state.settings.dev.unlocked).map(([id, ico, isNew]) => navItem(id, ico, isNew)))); return grp; }),
      h('div', { class: 'side-chats' }, h('div', { class: 'chats-head' }, h('span', { class: 'nav-label' }, t('shell.recent')), h('span', { class: 'spacer' }),
        menuButton(icon('more', { size: 16 }), () => [{ label: t('chat.showArchived'), icon: 'archive', checked: showArchived, onClick: () => { showArchived = !showArchived; loadChats(); } }], { label: t('common.more') })),
      chatsBox = h('div', { id: 'chatList', role: 'list' }))),
    h('div', { class: 'side-foot' }, menuButton([h('span', { class: 'avatar' }, initials), h('span', { class: 'u-text' }, h('span', { class: 'u-name' }, state.user.username), h('span', { class: 'u-meta' }, deploy)), icon('chevronsUpDown', { size: 16 })], userMenuItems, { cls: 'user-btn', label: state.user.username, align: 'start' })));
  titleBox = h('div', { class: 'top-title' }); topActions = h('div', { class: 'row nowrap', style: { gap: '4px' } });
  const top = h('header', { class: 'topbar' }, iconBtn('menu', t('shell.menu'), () => appEl.classList.toggle('drawer-open'), 'btn ghost icon sm mobile-only'), titleBox,
    h('button', { class: 'cmdk-trigger', onclick: openPalette, 'aria-label': t('shell.search') }, icon('search', { size: 15 }), h('span', { class: 'lbl' }, t('shell.search')), kbd(modKey, 'K')), topActions,
    iconBtn(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon', t('shell.toggleTheme'), async (e) => { await toggleTheme(); e.currentTarget && e.currentTarget.replaceChildren(icon(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon', { size: 17 })); }));
  content = h('main', { class: 'content', id: 'content' });
  appEl = h('div', { class: 'app' + (ui.rail ? ' rail' : '') }, side, h('div', { class: 'scrim', onclick: () => appEl.classList.remove('drawer-open') }),
    h('div', { class: 'main' }, h('div', { class: 'banners', id: 'banners' }), top, content));
  clear(root).append(appEl);
  shell.deploy = deploy; paintMeta();
  chatHooks.onChanged = loadChats; chatHooks.onTitle = paintChatTitle; providersHooks.goModels = (connId) => { location.hash = '#/models'; show('models', { connectionId: connId }); };
  loadChats(); show(route()); registerSW();
}
function toggleRail() { ui.rail = !ui.rail; localStorage.setItem('mm_rail', ui.rail ? '1' : '0'); appEl.classList.toggle('rail', ui.rail); document.querySelectorAll('.nav-item').forEach((b) => b.setAttribute('data-tip', ui.rail ? b.querySelector('.nav-text').textContent : '')); }
function paintMeta() {
  const m = state.meta; if (!m || !appEl) return;
  if (shell.deploy) { shell.deploy.textContent = m.serverless ? t('shell.cloud') : t('shell.local'); shell.deploy.classList.toggle('cloud', !!m.serverless); }
  const b = $('#banners'); if (!b) return; clear(b);
  if (m.mockMode || state.mockMode) b.append(h('div', { class: 'banner bad', role: 'alert' }, icon('alert', { size: 16 }), h('span', { class: 'b-text' }, 'DEVELOPMENT / MOCK MODE — ' + t('app.mockWarn'))));
  if (m.storage && m.storage.ephemeral && !ui.banner) b.append(h('div', { class: 'banner warn', role: 'status' }, icon('database', { size: 16 }), h('span', { class: 'b-text' }, t('shell.ephemeral')), h('button', { class: 'btn ghost sm', onclick: () => { ui.banner = true; sessionStorage.setItem('mm_eph_off', '1'); paintMeta(); } }, t('shell.dismiss'))));
}

/* ------------------------------------------------------------------ chat list (grouped by date, per-chat menu) */
async function loadChats() {
  if (!chatsBox) return;
  try {
    const d = await GET(`/chats?q=${encodeURIComponent(chatQuery)}${showArchived ? '&archived=1' : ''}`); state.chats = d.chats; clear(chatsBox);
    if (!d.chats.length) { chatsBox.append(h('div', { class: 'chats-empty' }, t('chat.noChats'))); return; }
    const day = 86400000, start = new Date(); start.setHours(0, 0, 0, 0); const t0 = start.getTime();
    const bucket = (c) => showArchived ? 'archived' : c.pinned ? 'pinned' : c.updatedAt >= t0 ? 'today' : c.updatedAt >= t0 - day ? 'yesterday' : c.updatedAt >= t0 - 7 * day ? 'week' : 'older';
    let last = null;
    for (const c of d.chats) {
      const b = bucket(c); if (b !== last) { chatsBox.append(h('div', { class: 'chat-group-label' }, t('shell.' + b))); last = b; }
      const item = h('div', { class: 'chat-item' + (c.id === state.chatId ? ' on' : ''), role: 'listitem', tabindex: 0, title: c.title,
        onclick: (e) => { if (e.target.closest('.kebab')) return; openFromList(c.id); }, onkeydown: (e) => { if (e.key === 'Enter' && e.target === item) openFromList(c.id); } },
        c.pinned ? icon('pin', { size: 14 }) : null, h('span', { class: 't', dir: 'auto' }, c.title),
        menuButton(icon('more', { size: 16 }), () => chatMenu(c), { cls: 'btn ghost icon kebab', label: t('shell.chatActions') }));
      chatsBox.append(item);
    }
  } catch { /* sidebar is best-effort */ }
}
function openFromList(id) { location.hash = '#/chat'; show('chat').then(() => openChat(id)).then(() => { loadChats(); paintChatTitle(); }); appEl.classList.remove('drawer-open'); }
function chatMenu(c) {
  return [{ label: t('common.rename'), icon: 'edit', onClick: () => renameChat(c) }, { label: c.pinned ? t('chat.pin') : t('chat.pin'), icon: c.pinned ? 'pinOff' : 'pin', onClick: async () => { await PATCH('/chats/' + c.id, { pinned: !c.pinned }); loadChats(); } },
    { label: 'Markdown (.md)', icon: 'download', onClick: () => downloadAuthed(`/chats/${c.id}/export?format=markdown`, 'chat.md') }, { label: 'JSON', icon: 'file', onClick: () => downloadAuthed(`/chats/${c.id}/export?format=json`, 'chat.json') },
    { label: t('chat.archive'), icon: c.archived ? 'unarchive' : 'archive', onClick: async () => { await PATCH('/chats/' + c.id, { archived: !c.archived }); if (state.chatId === c.id) startNewChat(); loadChats(); } },
    { sep: true }, { label: t('common.delete'), icon: 'trash', danger: true, onClick: async () => { if (await confirmDialog(t('chat.confirmDelete'))) { await DEL('/chats/' + c.id); if (state.chatId === c.id) startNewChat(); loadChats(); } } }];
}
function renameChat(c) {
  const i = h('input', { type: 'text', value: c.title, maxlength: 120 });
  const save = guard(async () => { await PATCH('/chats/' + c.id, { title: i.value }); m.close(); loadChats(); paintChatTitle(); });
  i.addEventListener('keydown', (e) => e.key === 'Enter' && save());
  const m = modal({ title: t('common.rename'), ico: 'edit', size: 'sm', body: i, footer: [h('button', { class: 'btn', onclick: () => m.close() }, t('common.cancel')), h('button', { class: 'btn primary', onclick: save }, t('common.save'))] });
}
function startNewChat() { newChat(); if (state.view !== 'chat') go('chat'); else { paintChatTitle(); loadChats(); } setTimeout(focusComposer, 50); appEl && appEl.classList.remove('drawer-open'); }

/* ------------------------------------------------------------------ top bar title */
function paintChatTitle() {
  if (!titleBox) return; clear(titleBox); clear(topActions);
  if (state.view !== 'chat') { titleBox.append(h('h1', null, t('nav.' + state.view))); return; }
  const c = state.chats.find((x) => x.id === state.chatId);
  if (!c) { titleBox.append(h('h1', null, t('chat.new'))); return; }
  const btn = h('button', { class: 'title-btn', 'data-tip': t('shell.renameTitle'), onclick: () => {
    const inp = h('input', { type: 'text', class: 'title-input', value: c.title, maxlength: 120 });
    const done = async (saveIt) => { if (saveIt && inp.value.trim() && inp.value !== c.title) { try { await PATCH('/chats/' + c.id, { title: inp.value }); c.title = inp.value; loadChats(); } catch (e) { toast(errMsg(e), 'err'); } } paintChatTitle(); };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); }); inp.addEventListener('blur', () => done(true));
    titleBox.replaceChildren(inp); inp.focus(); inp.select(); } }, h('span', { class: 'ellipsis', dir: 'auto' }, c.title));
  titleBox.append(btn);
  topActions.append(menuButton(icon('more', { size: 17 }), () => chatMenu(c), { label: t('shell.chatActions') }), iconBtn('penSquare', t('chat.new'), startNewChat));
}

/* ------------------------------------------------------------------ MaxCoder mode: a short boot sequence in, a quick fade out */
function modeTransition(enter) {
  document.querySelectorAll('.mc-boot').forEach((x) => x.remove()); if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const ov = h('div', { class: 'mc-boot' + (enter ? '' : ' leave'), 'aria-hidden': 'true', onclick: () => ov.remove() }, h('div', { class: 'mc-aura' }), h('div', { class: 'mc-core' }, h('img', { src: '/brand/logo.svg', alt: '' }), enter ? h('div', { class: 'mc-name' }, 'MaxCoder') : null, enter ? h('div', { class: 'mc-load' }, h('i')) : null));
  document.body.append(ov); setTimeout(() => ov.remove(), enter ? 2300 : 600);
}

/* ------------------------------------------------------------------ views */
async function show(view, preset) {
  if (!VIEWS.includes(view) || (view === 'train' && !state.settings.dev.unlocked)) view = 'chat'; const from = state.view; state.view = view; if ((view === 'train') !== (from === 'train')) modeTransition(view === 'train'); appEl.classList.toggle('mc-mode', view === 'train'); stopMonitor(); stopTrain(); stopLocal(); closeMenu();
  document.querySelectorAll('.nav-item').forEach((b) => { if (b.dataset.view === view) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  document.title = (view === 'chat' ? '' : t('nav.' + view) + ' · ') + 'MAXMIND AI';
  paintChatTitle(); clear(content); content.style.padding = ''; content.scrollTop = 0;
  const r = { local: () => renderLocal(content), download: () => renderDownload(content), code: () => renderCode(content), coder: () => renderCode(content, { coder: true }), skills: () => renderSkills(content), chat: () => renderChat(content), providers: () => renderProviders(content), models: () => renderModels(content, preset), team: () => renderTeam(content), map: () => renderMap(content), monitor: () => renderMonitor(content), memory: () => renderMemory(content), train: () => renderTrain(content), settings: () => renderSettings(content, { rerender: shell }), savings: () => renderSavings(content) }[view];
  await r(); if (view === 'chat') paintChatTitle();
}

/* ------------------------------------------------------------------ command palette */
const fuzzy = (q, s) => { q = q.toLowerCase(); s = s.toLowerCase(); if (!q) return 1; const i = s.indexOf(q); if (i >= 0) return 3 - i / 100; let j = 0; for (const ch of s) if (ch === q[j]) j++; return j === q.length ? 1 : 0; };
function openPalette() {
  if (document.querySelector('.cmdk-overlay')) return; closeMenu();
  const items = [
    ...VIEWS.map((v) => ({ group: t('cmd.nav'), label: t('nav.' + v), icon: ICON_OF[v], run: () => go(v) })),
    { group: t('cmd.actions'), label: t('cmd.newChat'), icon: 'penSquare', hint: kbd('Alt', 'N'), run: startNewChat },
    { group: t('cmd.actions'), label: t('cmd.addKey'), icon: 'key', run: () => { go('providers'); setTimeout(() => addKeyWizard(), 150); } },
    { group: t('cmd.actions'), label: t('cmd.toggleTheme'), icon: 'sun', run: toggleTheme },
    { group: t('cmd.actions'), label: t('cmd.switchLang'), icon: 'languages', run: () => switchLang(getLang() === 'ar' ? 'en' : 'ar') },
    { group: t('cmd.actions'), label: t('cmd.toggleSide'), icon: 'sidebar', hint: kbd(modKey, 'B'), run: () => (mobile() ? appEl.classList.toggle('drawer-open') : toggleRail()) },
    { group: t('cmd.actions'), label: t('shell.shortcuts'), icon: 'keyboard', hint: kbd(modKey, '/'), run: shortcutsModal },
    { group: t('cmd.actions'), label: t('ob.guide'), icon: 'help', run: () => openTour() },
    { group: t('cmd.actions'), label: document.querySelector('.maxi') ? t('pet.hide') : t('pet.show'), icon: 'sparkles', run: () => (document.querySelector('.maxi') ? hidePet() : showPet()) },
    ...['account', 'security', 'appearance', 'chat', 'tokens', 'memory', 'files', 'voice'].map((s) => ({ group: t('cmd.settings'), label: t('set.' + s), icon: 'sliders', run: () => { location.hash = '#/settings'; setTimeout(() => { const el = document.getElementById('s-' + s); el && el.scrollIntoView({ behavior: 'smooth' }); }, 250); } })),
    ...state.chats.slice(0, 30).map((c) => ({ group: t('cmd.chats'), label: c.title, icon: 'chat', run: () => openFromList(c.id) })),
    state.openAccess ? null : { group: t('cmd.actions'), label: t('cmd.signOut'), icon: 'logout', run: signOut }
  ].filter(Boolean);
  let sel = 0, shown = [];
  const input = h('input', { type: 'text', placeholder: t('cmd.placeholder'), role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'cmdk-list', 'aria-autocomplete': 'list', autocomplete: 'off', spellcheck: 'false' });
  const list = h('div', { class: 'cmdk-list', id: 'cmdk-list', role: 'listbox' });
  const paint = () => {
    const q = input.value.trim(); shown = items.map((it) => ({ it, s: fuzzy(q, it.label) })).filter((x) => x.s > 0).sort((a, b) => (q ? b.s - a.s : 0)).map((x) => x.it); sel = Math.min(sel, Math.max(0, shown.length - 1));
    clear(list); if (!shown.length) { list.append(h('div', { class: 'cmdk-empty' }, t('cmd.empty'))); return; }
    let g = null; shown.forEach((it, i) => { if (!q && it.group !== g) { list.append(h('div', { class: 'cmdk-group' }, it.group)); g = it.group; }
      list.append(h('div', { class: 'cmdk-item', role: 'option', id: 'cmdk-' + i, 'aria-selected': String(i === sel), onmousemove: () => { if (sel !== i) { sel = i; mark(); } }, onclick: () => runIt(i) }, icon(it.icon || 'dot', { size: 17 }), h('span', { class: 'ci-label', dir: 'auto' }, it.label), h('span', { class: 'ci-hint' }, it.hint || (q ? it.group : '')))); });
    mark();
  };
  const mark = () => { list.querySelectorAll('.cmdk-item').forEach((el, i) => el.setAttribute('aria-selected', String(i === sel))); const cur = list.querySelector('#cmdk-' + sel); if (cur) { cur.scrollIntoView({ block: 'nearest' }); input.setAttribute('aria-activedescendant', cur.id); } };
  const runIt = (i) => { const it = shown[i]; if (!it) return; close(); it.run(); };
  input.addEventListener('input', () => { sel = 0; paint(); });
  input.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') { e.preventDefault(); sel = (sel + 1) % Math.max(1, shown.length); mark(); } else if (e.key === 'ArrowUp') { e.preventDefault(); sel = (sel - 1 + shown.length) % Math.max(1, shown.length); mark(); } else if (e.key === 'Enter') { e.preventDefault(); runIt(sel); } else if (e.key === 'Escape') { e.preventDefault(); close(); } });
  const ov = h('div', { class: 'overlay cmdk-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('shell.search'), onmousedown: (e) => { if (e.target === ov) close(); } },
    h('div', { class: 'cmdk' }, h('div', { class: 'cmdk-input' }, icon('search', { size: 18 }), input, kbd('Esc')), list,
      h('div', { class: 'cmdk-foot' }, h('span', null, kbd('↑', '↓'), t('cmd.navigate')), h('span', null, kbd('↵'), t('cmd.select')), h('span', null, kbd('Esc'), t('cmd.close')))));
  const prev = document.activeElement; const close = () => { ov.classList.add('closing'); setTimeout(() => ov.remove(), 150); if (prev && prev.focus) prev.focus(); };
  document.body.append(ov); paint(); input.focus();
}
function shortcutsModal() {
  const row = (label, keys) => h('div', { class: 'shortcut' }, h('span', null, label), kbd(...keys));
  modal({ title: t('sc.title'), ico: 'keyboard', size: 'md', body: h('div', { class: 'shortcuts' },
    h('div', { class: 'shortcut-group' }, t('sc.general')), row(t('sc.palette'), [modKey, 'K']), row(t('sc.newChat'), ['Alt', 'N']), row(t('sc.sidebar'), [modKey, 'B']), row(t('sc.shortcuts'), [modKey, '/']), row(t('sc.search'), ['/']),
    h('div', { class: 'shortcut-group' }, t('sc.chat')), row(t('sc.send'), ['Enter']), row(t('sc.newline'), ['Shift', 'Enter']), row(t('sc.stop'), ['Esc']), row(t('sc.focus'), ['Shift', 'Esc'])) });
}
document.addEventListener('keydown', (e) => {
  if (!state.user || !appEl) return;
  const typing = e.target.closest && e.target.closest('input,textarea,select,[contenteditable=true]'); const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
  else if (mod && e.key === '/') { e.preventDefault(); shortcutsModal(); }
  else if (mod && e.key.toLowerCase() === 'b' && !typing) { e.preventDefault(); mobile() ? appEl.classList.toggle('drawer-open') : toggleRail(); }
  else if (e.altKey && e.key.toLowerCase() === 'n') { e.preventDefault(); startNewChat(); }
  else if (e.key === '/' && !typing && !mod && !document.querySelector('.overlay')) { e.preventDefault(); openPalette(); }
  else if (e.key === 'Escape' && e.shiftKey) { e.preventDefault(); if (state.view === 'chat') focusComposer(); }
  else if (e.key === 'Escape' && codeBusy() && state.view === 'code' && !document.querySelector('.overlay,.menu')) stopCode();
  else if (e.key === 'Escape' && isBusy() && !document.querySelector('.overlay,.menu')) stopGeneration();
});

/* ------------------------------------------------------------------ PWA */
function registerSW() { if (!('serviceWorker' in navigator) || registerSW.done) return; registerSW.done = true; if (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname)) navigator.serviceWorker.register('/sw.js').catch(() => {}); }

boot();
export { addKeyWizard };
