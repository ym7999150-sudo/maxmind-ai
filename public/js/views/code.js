import { h, clear, state, GET, POST, PUT, PATCH, DEL, toast, errMsg, guard, modal, confirmDialog, menuButton, iconBtn, renderMarkdown, highlight, downloadAuthed, fmt, field, sw, emptyState } from '../core.js';
import { t } from '../i18n.js';
import { icon } from '../icons.js';
import { logo } from './download.js';
import { dictate } from '../voice.js';

/** API Code: a coding workspace driven by the user's own API models (files, commands, ZIP, live preview). */
const LS = (k, d) => { try { return JSON.parse(localStorage.getItem('mm_code_' + k)) ?? d; } catch { return d; } }; const put = (k, v) => localStorage.setItem('mm_code_' + k, JSON.stringify(v));
const TOOL_ICO = { list_files: 'list', read_file: 'file', search: 'search', write_file: 'pen', edit_file: 'edit', delete_file: 'trash', run_command: 'terminal', open_path: 'external', computer: 'monitor', use_skill: 'wand', save_skill: 'wand', remember: 'brain', update_notes: 'note' };
const MODES = ['plan', 'ask', 'edits', 'auto'], MODE_ICO = { plan: 'compass', ask: 'shield', edits: 'edit', auto: 'bolt' };
let S = { id: LS('project', null), mode: LS('mode', 'ask'), model: LS('model', null), pc: false, busy: false, ctl: null };
export const codeBusy = () => S.busy; export const stopCode = () => S.ctl && S.ctl.abort();
const toolName = (n) => { const k = 'tool.' + n; return t(k) === k ? n.replace('__', ' · ') : t(k); };
/** Prose of a reply without its tool tags. */
const prose = (s) => s.replace(/<tool\s+name="[\s\S]*?<\/tool>/g, '').replace(/<tool[\s\S]*$/, '').replace(/<\/?[a-z]{0,6}$/i, '').trim(); // also a half-written tag at the end
const writing = (s) => { const a = s.lastIndexOf('<tool'); if (a < 0 || s.indexOf('</tool>', a) > 0) return null; const x = s.slice(a); return { name: (x.match(/name="([\w.:-]+)"/) || [])[1], path: (x.match(/<arg name="path">\s*([^<\n]+)/) || [])[1], lines: x.split('\n').length }; };

/** opts.coder: "Local Coder" — the same workspace, driven only by the free model on this computer (no internet, no key). */
export async function renderCode(root, opts = {}) {
  const coder = !!opts.coder; const meta = state.meta || {}; const local = !!(meta.features && meta.features.localTools); const canPc = !!(meta.features && meta.features.computer);
  let projects = [], models = [], project = null, openFile = null, view = 'files', box, log, side, input, send, bar;
  try { [projects, models] = await Promise.all([GET('/code/projects').then((r) => r.projects), GET('/code/models').then((r) => r.models)]); if (coder) { models = models.filter((m) => m.local); S.model = LS('coderModel', null); if (!models.some((m) => m.key === S.model)) S.model = (models.find((m) => /auto/.test(m.modelId)) || models[0] || {}).key || null; } else { S.model = LS('model', null); } } catch (e) { clear(root).append(emptyState(errMsg(e), null, { ico: 'alert' })); return; }
  const load = async (id) => { try { project = id ? await GET('/code/projects/' + id) : null; } catch (e) { toast(errMsg(e), 'err'); project = null; } S.id = project ? project.id : null; put('project', S.id); openFile = null; view = 'files'; paint(); };
  const create = guard(async (body = {}) => { const p = await POST('/code/projects', body); projects.unshift(p); await load(p.id); input && input.focus(); });

  function folderDialog() {
    const i = h('input', { type: 'text', dir: 'ltr', placeholder: 'D:\\my-project' });
    const m = modal({ title: t('code.openFolder'), sub: t('code.openFolderSub'), ico: 'external', body: h('div', { class: 'row nowrap' }, i, h('button', { class: 'btn', onclick: guard(async () => { const r = await POST('/code/browse'); if (r.path) i.value = r.path; }) }, t('code.browse'))), footer: h('button', { class: 'btn primary', onclick: guard(async () => { if (!i.value.trim()) return; m.close(); await create({ folder: i.value.trim() }); }) }, t('common.open')) });
  }
  async function pluginsDialog() {
    const list = h('div', { class: 'stack' }); const n = h('input', { type: 'text', dir: 'ltr', placeholder: 'github' }), c = h('input', { type: 'text', dir: 'ltr', placeholder: 'npx -y @modelcontextprotocol/server-filesystem D:\\docs' }), e = h('textarea', { rows: 2, dir: 'ltr', placeholder: 'API_TOKEN=...' });
    const draw = guard(async () => { const { plugins } = await GET('/code/plugins'); clear(list).append(...(plugins.length ? plugins.map((p) => h('div', { class: 'row nowrap' }, icon('plug', { size: 16 }), h('div', { class: 'grow' }, h('b', null, p.name), h('div', { class: 'muted xs mono ellipsis', dir: 'ltr' }, p.command)), sw(p.enabled, guard(async (v) => { await PATCH('/code/plugins/' + p.id, { enabled: v }); }), p.name), iconBtn('trash', t('common.delete'), guard(async () => { await DEL('/code/plugins/' + p.id); draw(); })))) : [h('p', { class: 'muted' }, t('code.noPlugins'))])); });
    const add = h('button', { class: 'btn primary', onclick: async () => { add.classList.add('loading'); try { const env = Object.fromEntries(e.value.split('\n').map((l) => l.match(/^\s*(\w+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].trim()])); const p = await POST('/code/plugins', { name: n.value, command: c.value, env }); toast(t('code.pluginOk', { n: p.tools.length }), 'ok'); n.value = c.value = e.value = ''; draw(); } catch (x) { toast(errMsg(x), 'err'); } add.classList.remove('loading'); } }, icon('plus', { size: 16 }), t('common.add'));
    modal({ title: t('code.plugins'), sub: t('code.pluginsSub'), ico: 'plug', size: 'md', body: h('div', { class: 'stack' }, list, h('hr'), field(t('common.name'), n), field(t('code.command'), c), field(t('code.env'), e, t('code.envHint')), h('div', { class: 'callout warn' }, icon('alert', { size: 16 }), h('div', { class: 'c-body' }, t('code.pluginWarn')))), footer: add }); draw();
  }
  async function githubDialog() {
    let st; try { st = await GET('/github'); } catch (e) { return toast(errMsg(e), 'err'); }
    if (!st.connected) { const tk = h('input', { type: 'password', dir: 'ltr', autocomplete: 'off', placeholder: 'github_pat_… / ghp_…' });
      const m = modal({ title: t('gh.title'), sub: t('gh.sub'), ico: 'link', body: h('div', null, field(t('gh.token'), tk, t('gh.tokenHint')), h('a', { class: 'btn sm', href: 'https://github.com/settings/tokens/new?scopes=repo&description=MAXMIND%20AI', target: '_blank', rel: 'noopener' }, logo('github', 15), t('gh.create'))), footer: h('button', { class: 'btn primary', onclick: guard(async () => { await POST('/github', { token: tk.value }); m.close(); toast(t('gh.connect') + ' ✓', 'ok'); githubDialog(); }) }, t('gh.connect')) }); tk.focus(); return; }
    const repo = h('input', { type: 'text', dir: 'ltr', value: project ? project.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'maxmind-project' : '' }), msg = h('input', { type: 'text', dir: 'auto', value: 'Update from MAXMIND AI' }); let priv = true; const out = h('div');
    const push = h('button', { class: 'btn primary', disabled: !project || !project.files.length, onclick: async () => { push.classList.add('loading'); try { const r = await POST(`/code/projects/${project.id}/github`, { repo: repo.value, message: msg.value, private: priv }); const url = (r.text.match(/https:\/\/\S+/) || [])[0]; out.replaceChildren(h('div', { class: 'callout ok' }, icon('checkCircle', { size: 16 }), h('div', { class: 'c-body' }, h('p', null, r.text.replace(/ \(commit.*$/, '')), url ? h('a', { href: url, target: '_blank', rel: 'noopener' }, url) : null))); } catch (e) { toast(errMsg(e), 'err'); } push.classList.remove('loading'); } }, logo('github', 15), t('gh.push'));
    const gm = modal({ title: t('gh.title'), sub: t('gh.linked', { u: st.login }), ico: 'link', body: h('div', null, project ? [field(t('gh.repo'), repo), field(t('gh.message'), msg), h('div', { class: 'row' }, sw(true, (v) => { priv = v; }, t('gh.private')), h('span', null, t('gh.private')))] : null, h('p', { class: 'muted sm' }, t('gh.askTip')), out), footer: [h('button', { class: 'btn ghost danger', onclick: guard(async () => { await DEL('/github'); toast(t('gh.unlink'), 'ok'); gm.close(); }) }, t('gh.unlink')), h('span', { class: 'spacer' }), push] });
  }
  const zipIt = guard(async () => { await downloadAuthed(`/code/projects/${project.id}/zip`, 'project.zip'); });

  if (coder && !models.length) {
    clear(root).append(h('div', { class: 'page coder-empty' }, h('div', { class: 'coder-hero' }, h('div', { class: 'coder-badge' }, icon('cpu', { size: 30 })), h('h1', null, t('nav.coder')), h('p', { class: 'muted' }, t(meta.serverless ? 'coder.web' : 'coder.none')),
      meta.serverless ? h('a', { class: 'btn primary', href: '#/download' }, icon('download', { size: 16 }), t('nav.download')) : h('a', { class: 'btn primary', href: '#/local' }, icon('download', { size: 16 }), t('coder.install')),
      h('ul', { class: 'coder-points' }, ['coder.p1', 'coder.p2', 'coder.p3', 'coder.p4'].map((k) => h('li', null, icon('check', { size: 15 }), t(k)))))));
    return;
  }
  const CHG = S.changes || (S.changes = new Map()); // project id → Map(path → { before, after, binary, created, deleted })
  const changes = () => { if (!project) return new Map(); if (!CHG.has(project.id)) CHG.set(project.id, new Map()); return CHG.get(project.id); };
  let steps = [], stepsBox, pop, popItems = [], popSel = 0, conOut = null; const conHist = [];
  const isFolder = () => !!(project && project.kind === 'folder' && local);
  function paint() {
    const sel = h('select', { class: 'ci-model', 'aria-label': t('models.model'), onchange: () => { S.model = sel.value || null; put(coder ? 'coderModel' : 'model', S.model); } }, coder ? null : h('option', { value: '' }, t('code.autoModel')), models.map((m) => h('option', { value: m.key, selected: m.key === S.model }, m.modelId)));
    modeWrap = h('span', { class: 'ci-mode-wrap' }, modeButton()); const modeBtn = modeWrap;
    const pcBtn = canPc ? h('button', { class: 'chip sm' + (S.pc ? ' pc-on' : ''), 'aria-pressed': String(S.pc), 'data-tip': t('code.pcTip'), onclick: async () => { if (!S.pc && !(await confirmDialog(t('code.pcWarn'), { danger: false, okText: t('code.pcOn') }))) return; S.pc = !S.pc; paint(); } }, icon('monitor', { size: 15 }), t('code.pc')) : null;
    bar = h('div', { class: 'code-bar' + (coder ? ' coder' : '') }, iconBtn('sidebar', t('code.threads'), () => { S.threads = !LS('threads', true); put('threads', S.threads); paint(); }, 'btn ghost icon sm'), coder ? h('span', { class: 'coder-tag', 'data-tip': t('coder.tip') }, icon('cpu', { size: 14 }), 'Local Coder', h('small', null, t('coder.offline'))) : null,
      h('b', { class: 'code-title ellipsis', dir: 'auto' }, project ? project.title : t(coder ? 'nav.coder' : 'nav.code')), project && project.kind === 'folder' ? h('span', { class: 'muted xs mono ellipsis code-root', dir: 'ltr' }, project.root) : null,
      h('span', { class: 'spacer' }), h('button', { class: 'btn ghost icon sm gh-btn', 'data-tip': 'GitHub', 'aria-label': 'GitHub', onclick: githubDialog }, logo('github', 17)), local ? iconBtn('plug', t('code.plugins'), pluginsDialog) : null, h('a', { class: 'btn ghost icon sm', href: '#/skills', 'data-tip': t('nav.skills'), 'aria-label': t('nav.skills') }, icon('wand', { size: 17 })), project ? h('button', { class: 'btn sm primary', onclick: zipIt }, icon('download', { size: 15 }), 'ZIP') : null);
    log = h('div', { class: 'code-log', 'aria-live': 'polite' }); side = h('div', { class: 'code-side' });
    input = h('textarea', { rows: 2, dir: 'auto', placeholder: t('code.placeholder2'), 'aria-label': t('code.placeholder'), oninput: onType, onkeydown: (e) => { if (popKey(e)) return; if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); go(); } }, onblur: () => setTimeout(closePop, 150) });
    send = h('button', { class: 'send-btn' + (S.busy ? ' stop' : ''), 'aria-label': t('chat.send'), onclick: () => (S.busy ? stopCode() : go()) }, icon(S.busy ? 'stop' : 'arrowUp', { size: 18 }));
    const mic = h('button', { class: 'btn ghost icon mic-c', type: 'button', 'aria-label': t('chat.voice'), 'data-tip': t('chat.voice'), onclick: () => dictate((x) => { if (x) { input.value += (input.value ? ' ' : '') + x; input.focus(); } }, (v) => { mic.classList.toggle('recording', v); mic.replaceChildren(icon(v ? 'stop' : 'mic', { size: 17 })); }) }, icon('mic', { size: 17 }));
    pop = h('div', { class: 'cmd-pop', role: 'listbox', hidden: true }); stepsBox = h('div', { class: 'cl-steps', hidden: !steps.length });
    const main = h('div', { class: 'code-main' }, log, h('div', { class: 'code-dock' }, stepsBox, h('div', { class: 'code-input2' }, pop, input, h('div', { class: 'ci-foot' }, modeBtn, sel, pcBtn, h('span', { class: 'spacer' }), h('span', { class: 'muted xs ci-hint' }, t('code.hint')), mic, send))));
    box = h('div', { class: 'code' + (LS('threads', true) ? ' with-threads' : '') }, bar, h('div', { class: 'code-body' }, LS('threads', true) ? threads() : null, main, side)); clear(root).append(box);
    paintSteps();
    if (!project) log.append(h('div', { class: 'code-hello' }, h('div', { class: 'mc-core' }, h('img', { src: '/brand/logo.svg', alt: '', width: 72 })), h('h2', null, t('code.hello')), h('p', { class: 'muted' }, t('code.helloSub')), h('div', { class: 'row', style: { justifyContent: 'center' } }, h('button', { class: 'btn primary', onclick: () => create() }, icon('plus', { size: 16 }), t('code.newProject')), local ? h('button', { class: 'btn', onclick: folderDialog }, icon('external', { size: 16 }), t('code.openFolder')) : null), models.length ? null : h('p', { class: 'warn-text' }, t('code.noModel'))));
    else { history(); paintSide(); }
    bottom();
  }
  let modeWrap = null;
  const modeButton = () => menuButton([icon(MODE_ICO[S.mode], { size: 15 }), h('span', { class: 'lbl' }, t('code.mode.' + S.mode)), icon('chevronDown', { size: 13 })], () => MODES.map((m) => ({ label: t('code.mode.' + m), desc: t('code.modeD.' + m), icon: MODE_ICO[m], checked: m === S.mode, onClick: () => setMode(m) })), { cls: 'chip sm ci-mode mode-' + S.mode, label: t('code.modeLabel'), align: 'start' });
  function setMode(m, quiet) { S.mode = m; put('mode', m); if (modeWrap) modeWrap.replaceChildren(modeButton()); if (!quiet) toast(t('code.modeNow', { m: t('code.mode.' + m) }), 'info'); }
  /** Threads: every project/folder, newest first, with search. */
  function threads() {
    const q = h('input', { type: 'search', placeholder: t('code.threadsSearch'), 'aria-label': t('code.threadsSearch'), oninput: () => draw() }); const list = h('div', { class: 'th-list' });
    const draw = () => { const s = q.value.trim().toLowerCase(); const pick = projects.filter((p) => !s || (p.title + ' ' + (p.root || '')).toLowerCase().includes(s)); const groups = [[t('code.thFolders'), pick.filter((p) => p.kind === 'folder')], [t('code.thCloud'), pick.filter((p) => p.kind !== 'folder')]];
      clear(list).append(...groups.filter(([, l]) => l.length).map(([g, l]) => h('div', { class: 'th-grp' }, h('div', { class: 'th-label' }, g), l.slice(0, 60).map((p) => h('button', { class: 'th-item' + (project && p.id === project.id ? ' on' : ''), onclick: () => load(p.id), title: p.root || p.title }, icon(p.kind === 'folder' ? 'external' : 'blocks', { size: 14 }), h('span', { class: 'ellipsis', dir: 'auto' }, p.title))))), ...(pick.length ? [] : [h('p', { class: 'muted xs center' }, t('common.none'))])); };
    draw();
    return h('aside', { class: 'code-threads' }, h('div', { class: 'th-top' }, h('button', { class: 'btn sm primary grow', onclick: () => create() }, icon('plus', { size: 15 }), t('code.newThread')), local ? iconBtn('external', t('code.openFolder'), folderDialog) : null), q, list,
      project ? h('button', { class: 'btn ghost xs danger th-del', onclick: async () => { if (!(await confirmDialog(t(project.kind === 'folder' ? 'code.removeFolderQ' : 'code.removeQ')))) return; await DEL('/code/projects/' + project.id); projects = projects.filter((p) => p.id !== project.id); load(projects[0] && projects[0].id); } }, icon('trash', { size: 13 }), t('code.removeProject')) : null);
  }
  /** Steps: the plan the agent keeps current while it works. */
  function paintSteps() { if (!stepsBox) return; stepsBox.hidden = !steps.length; if (!steps.length) return; const done = steps.filter((x) => x.status === 'done').length;
    clear(stepsBox).append(h('div', { class: 'st-head' }, icon('list', { size: 14 }), h('b', null, t('code.steps')), h('span', { class: 'muted xs' }, `${done}/${steps.length}`), h('span', { class: 'st-bar' }, h('i', { style: { width: (done / steps.length * 100) + '%' } }))), h('ol', null, steps.map((x) => h('li', { class: 'st-' + x.status, dir: 'auto' }, h('span', { class: 'st-ico' }, x.status === 'done' ? icon('check', { size: 12 }) : x.status === 'doing' ? h('span', { class: 'spin' }) : null), x.text)))); }
  // ---- "/" commands and "@" files in the input
  const CMDS = () => [['/plan', 'code.cmd.plan'], ['/ask', 'code.cmd.ask'], ['/edits', 'code.cmd.edits'], ['/auto', 'code.cmd.auto'], ['/new', 'code.cmd.new'], ['/clear', 'code.cmd.clear'], ['/init', 'code.cmd.init'], ['/diff', 'code.cmd.diff'], ['/files', 'code.cmd.files'], ...(isFolder() ? [['/console', 'code.cmd.console']] : []), ['/zip', 'code.cmd.zip']];
  function onType() {
    const v = input.value, at = v.slice(0, input.selectionStart).match(/(^|\s)@([^\s@]*)$/);
    if (/^\/\S*$/.test(v)) popItems = CMDS().filter(([c]) => c.startsWith(v)).map(([c, d]) => ({ label: c, desc: t(d), apply: () => { input.value = ''; runCmd(c); } }));
    else if (at && project) popItems = project.files.map((f) => f.path).filter((p) => p.toLowerCase().includes(at[2].toLowerCase())).slice(0, 8).map((p) => ({ label: '@' + p, desc: '', apply: () => { const s = input.selectionStart; const head = v.slice(0, s).replace(/@([^\s@]*)$/, '@' + p + ' '); input.value = head + v.slice(s); input.selectionStart = input.selectionEnd = head.length; } }));
    else popItems = [];
    popSel = 0; drawPop();
  }
  function drawPop() { if (!pop) return; pop.hidden = !popItems.length; clear(pop).append(...popItems.map((x, i) => h('button', { type: 'button', class: 'cp-item' + (i === popSel ? ' on' : ''), onmousedown: (e) => { e.preventDefault(); x.apply(); closePop(); input.focus(); } }, h('b', { class: 'mono', dir: 'ltr' }, x.label), x.desc ? h('span', { class: 'muted xs' }, x.desc) : null))); }
  const closePop = () => { popItems = []; drawPop(); };
  function popKey(e) { if (!popItems.length) return false; if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { popSel = (popSel + (e.key === 'ArrowDown' ? 1 : popItems.length - 1)) % popItems.length; drawPop(); e.preventDefault(); return true; }
    if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); popItems[popSel].apply(); closePop(); return true; } if (e.key === 'Escape') { closePop(); return true; } return false; }
  function runCmd(c) {
    if (['/plan', '/ask', '/edits', '/auto'].includes(c)) return setMode(c.slice(1));
    if (c === '/new') return create(); if (c === '/clear') return create(project && project.kind === 'folder' ? { folder: project.root } : {}); if (c === '/zip') return project && zipIt();
    if (c === '/init') { input.value = t('code.initMsg'); return go(); }
    if (['/diff', '/files', '/console'].includes(c)) { view = { '/diff': 'changes', '/files': 'files', '/console': 'console' }[c]; return project && paintSide(); }
  }
  const bottom = () => { log.scrollTop = log.scrollHeight; };
  const userMsg = (s) => h('div', { class: 'cl-user', dir: 'auto' }, s);
  const md = (s) => { const d = h('div', { class: 'md', dir: 'auto' }); d.innerHTML = renderMarkdown(s); return d; };
  function toolCard(name, brief, res) {
    const out = h('pre', { dir: 'auto' }); const st = h('span', { class: 'spin' }); const d = h('details', { class: 'cl-tool' }, h('summary', null, icon(TOOL_ICO[name] || 'plug', { size: 15 }), h('b', null, toolName(name)), h('span', { class: 'ellipsis mono', dir: 'ltr' }, brief || ''), st), out);
    d.finish = (ok, text) => { st.replaceWith(icon(ok ? 'check' : 'x', { size: 15, cls: ok ? 'ok-text' : 'bad-text' })); out.textContent = text || ''; }; if (res) d.finish(res.ok, res.text); return d;
  }
  function history() {
    for (const m of project.messages) {
      if (m.role === 'user') log.append(userMsg(m.content));
      else if (m.role === 'assistant') { const p = prose(m.content); if (p) log.append(md(p)); }
      else for (const r of m.content.matchAll(/<result tool="([\w.:-]+)">\n([\s\S]*?)\n<\/result>(?=\n<result tool=|$)/g)) log.append(toolCard(r[1], r[2].split('\n')[0].slice(0, 90), { ok: !/^ERROR|^The user declined/.test(r[2]), text: r[2].slice(0, 4000) }));
    }
  }
  const refreshFiles = async () => { if (!project) return; try { project.files = (await GET(`/code/projects/${project.id}/files`)).files; if (openFile && view === 'files') await show(openFile, true); else paintSide(); } catch { /* next event retries */ } };
  async function show(p, quiet) { if (/\.(docx|xlsx|pdf|zip|png|jpe?g|gif|webp|mp3|wav)$/i.test(p)) { try { await downloadAuthed(`/code/projects/${project.id}/raw?path=${encodeURIComponent(p)}`, p.split('/').pop()); } catch (e) { toast(errMsg(e), 'err'); } return; }
    try { openFile = p; const c = (await GET(`/code/projects/${project.id}/file?path=${encodeURIComponent(p)}`)).content; view = 'files'; paintSide(c); } catch (e) { openFile = null; paintSide(); if (!quiet) toast(errMsg(e), 'err'); } }
  function tree(files) { const root2 = {}; for (const f of files) { const parts = f.path.split('/'); let n = root2; parts.slice(0, -1).forEach((d) => { n = n[d + '/'] = n[d + '/'] || {}; }); n[parts.at(-1)] = f; }
    const draw = (n) => Object.keys(n).sort((a, b) => b.endsWith('/') - a.endsWith('/') || a.localeCompare(b)).map((k) => k.endsWith('/') ? h('details', { open: files.length < 80 }, h('summary', null, k.slice(0, -1)), h('div', { class: 'tr-kids' }, draw(n[k]))) : h('button', { class: 'tr-file' + (n[k].path === openFile ? ' on' : ''), onclick: () => show(n[k].path) }, icon('file', { size: 14 }), h('span', { class: 'ellipsis' }, k))); return draw(root2); }
  /** Line diff (LCS), enough for the files an agent touches. Returns [[' '|'-'|'+', line], ...]. */
  function diffLines(a, b) {
    const A = (a || '').replace(/\r/g, '').split('\n'), B = (b || '').replace(/\r/g, '').split('\n'); if (a == null) return B.map((l) => ['+', l]); if (b == null) return A.map((l) => ['-', l]);
    if (A.length * B.length > 4e6) return [...A.map((l) => ['-', l]), ...B.map((l) => ['+', l])];
    const n = A.length, m = B.length, L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = A[i] === B[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const out = []; let i = 0, j = 0; while (i < n && j < m) { if (A[i] === B[j]) { out.push([' ', A[i]]); i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) out.push(['-', A[i++]]); else out.push(['+', B[j++]]); }
    while (i < n) out.push(['-', A[i++]]); while (j < m) out.push(['+', B[j++]]); return out;
  }
  function diffView(c) {
    if (c.binary) return h('p', { class: 'muted xs', style: { padding: '8px 12px' } }, t('code.binaryChange'));
    const d = diffLines(c.before, c.after); const keep = new Set(); d.forEach(([k], i) => { if (k !== ' ') for (let x = Math.max(0, i - 3); x <= Math.min(d.length - 1, i + 3); x++) keep.add(x); });
    const rows = []; let gap = false; d.forEach(([k, l], i) => { if (!keep.has(i)) { if (!gap) rows.push(h('div', { class: 'df-gap' }, '⋯')); gap = true; return; } gap = false; rows.push(h('div', { class: 'df-' + (k === '+' ? 'add' : k === '-' ? 'del' : 'ctx') }, h('span', { class: 'df-k' }, k), l || ' ')); });
    return h('div', { class: 'df', dir: 'ltr' }, rows.slice(0, 1500));
  }
  const counts = (c) => { if (c.binary) return [0, 0]; const d = diffLines(c.before, c.after); return [d.filter((x) => x[0] === '+').length, d.filter((x) => x[0] === '-').length]; };
  async function undo(p) { const c = changes().get(p); if (!c) return; try { if (c.binary && !c.created) return toast(t('code.cantUndoBinary'), 'warn'); if (c.created) await DEL(`/code/projects/${project.id}/file?path=${encodeURIComponent(p)}`); else await PUT(`/code/projects/${project.id}/file`, { path: p, content: c.before }); changes().delete(p); toast(t('code.undone', { p }), 'ok'); refreshFiles(); } catch (e) { toast(errMsg(e), 'err'); } }
  function paintSide(content) {
    const ch = changes(); const tab = (v, ico, badge) => h('button', { class: 'tab', 'aria-selected': String(view === v), onclick: () => { view = v; paintSide(); } }, icon(ico, { size: 15 }), t('code.tab.' + v), badge ? h('span', { class: 'tab-n' }, String(badge)) : null); const hasHtml = project.files.some((f) => /\.html?$/.test(f.path));
    if (view === 'preview' && !hasHtml) view = 'files'; if (view === 'console' && !isFolder()) view = 'files';
    const body = h('div', { class: 'cs-body' }); clear(side).append(h('div', { class: 'tabs' }, tab('changes', 'edit', ch.size), tab('files', 'blocks'), hasHtml ? tab('preview', 'eye') : null, isFolder() ? tab('console', 'terminal') : null), body);
    if (view === 'changes') {
      if (!ch.size) { body.append(h('p', { class: 'muted center', style: { padding: '30px 12px' } }, t('code.noChanges'))); return; }
      body.append(h('div', { class: 'cg-top' }, h('span', { class: 'muted xs grow' }, t('code.changedN', { n: ch.size })), h('button', { class: 'btn xs', onclick: async () => { if (!(await confirmDialog(t('code.undoAllQ')))) return; for (const p of [...ch.keys()].reverse()) await undo(p); paintSide(); } }, icon('undo', { size: 13 }), t('code.undoAll'))));
      for (const [p, c] of ch) { const [ad, de] = counts(c); body.append(h('details', { class: 'cg-file', open: ch.size <= 3 }, h('summary', null, icon(c.created ? 'plus' : c.deleted ? 'trash' : 'edit', { size: 14 }), h('span', { class: 'mono ellipsis grow', dir: 'ltr' }, p), ad ? h('span', { class: 'df-n add' }, '+' + ad) : null, de ? h('span', { class: 'df-n del' }, '−' + de) : null, h('button', { class: 'btn ghost xs', onclick: (e) => { e.preventDefault(); undo(p).then(() => paintSide()); } }, t('code.undo'))), diffView(c))); }
      return;
    }
    if (view === 'console') {
      conOut = conOut || h('pre', { class: 'con-out', dir: 'ltr' }, t('code.consoleHello', { d: project.root }) + '\n'); let hi = conHist.length;
      const ci = h('input', { class: 'con-in mono', dir: 'ltr', spellcheck: 'false', placeholder: 'dir · git status · npm install', onkeydown: async (e) => {
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { hi = Math.max(0, Math.min(conHist.length, hi + (e.key === 'ArrowUp' ? -1 : 1))); ci.value = conHist[hi] || ''; e.preventDefault(); return; }
        if (e.key !== 'Enter' || !ci.value.trim()) return; const cmd = ci.value; ci.value = ''; conHist.push(cmd); hi = conHist.length; if (/^(cls|clear)$/i.test(cmd.trim())) { conOut.textContent = ''; return; }
        conOut.textContent += `❯ ${cmd}\n`; ci.disabled = true;
        try { const r = await POST(`/code/projects/${project.id}/console`, { command: cmd }); conOut.textContent += (r.output ? r.output + '\n' : '') + (r.code ? `[exit ${r.code}${r.note ? ' · ' + r.note : ''}]\n` : ''); } catch (er) { conOut.textContent += errMsg(er) + '\n'; }
        ci.disabled = false; ci.focus(); conOut.scrollTop = conOut.scrollHeight; refreshFiles(); } });
      body.append(h('div', { class: 'con' }, conOut, h('div', { class: 'con-row' }, h('span', { class: 'con-p' }, '❯'), ci))); setTimeout(() => { ci.focus(); conOut.scrollTop = conOut.scrollHeight; }, 30); return;
    }
    if (view === 'preview') { const page = project.files.find((f) => f.path === 'index.html') || project.files.filter((f) => /\.html?$/.test(f.path)).sort((a, b) => a.path.length - b.path.length)[0]; POST(`/code/projects/${project.id}/preview`).then((r) => { const u = r.url + page.path.split('/').map(encodeURIComponent).join('/'); body.append(h('iframe', { class: 'cs-frame', src: u, sandbox: 'allow-scripts allow-forms allow-modals allow-popups', title: t('code.tab.preview') }), h('a', { class: 'btn sm', href: u, target: '_blank', rel: 'noopener' }, icon('external', { size: 14 }), t('code.openTab'))); }).catch((e) => toast(errMsg(e), 'err')); return; }
    if (!project.files.length) { body.append(h('p', { class: 'muted center', style: { padding: '30px 12px' } }, t('code.noFiles'))); return; }
    body.append(h('div', { class: 'cs-tree', dir: 'ltr' }, tree(project.files)));
    if (content !== undefined && openFile) { const pre = h('pre', { class: 'cs-code', dir: 'ltr' }); pre.innerHTML = highlight(content.slice(0, 200000)); const edit = () => { const ta = h('textarea', { class: 'cs-edit mono', dir: 'ltr', spellcheck: 'false' }); ta.value = content; pre.replaceWith(ta); head.lastChild.replaceWith(h('button', { class: 'btn xs primary', onclick: guard(async () => { await PUT(`/code/projects/${project.id}/file`, { path: openFile, content: ta.value }); toast(t('common.saved'), 'ok'); show(openFile); }) }, t('common.save'))); };
      const head = h('div', { class: 'cs-head' }, h('span', { class: 'mono ellipsis grow', dir: 'ltr' }, openFile), h('button', { class: 'btn xs', onclick: edit }, t('common.edit'))); body.append(head, pre); }
  }

  async function go() {
    const text = input.value.trim(); if (!text || S.busy) return; if (!project) { await create(); if (!project) return; } input.value = ''; if (!project.messages.length) clear(log); log.append(userMsg(text)); project.messages.push({ role: 'user', content: text });
    steps = []; paintSteps(); const runMode = S.mode; closePop();
    S.busy = true; S.ctl = new AbortController(); send.classList.add('stop'); send.replaceChildren(icon('stop', { size: 18 })); const pid = project.id;
    const status = h('div', { class: 'stage' }, h('span', { class: 'pulse' }), h('span', { class: 'st-text' }, t('train.thinking'))); log.append(status); let acc = '', live = null, raf = 0; const cards = new Map(); let ft = 0;
    const near = () => log.scrollHeight - log.scrollTop - log.clientHeight < 120; const addEl = (el) => { const n = near(); status.before(el); if (n) bottom(); }; const say = (s) => { status.lastChild.textContent = s; };
    const draw = () => { raf = 0; const p = prose(acc); if (p) { if (!live) { live = md(''); addEl(live); } const n = near(); live.innerHTML = renderMarkdown(p); if (n) bottom(); } const w = writing(acc); if (w) say(`${toolName(w.name || '')}${w.path ? ' · ' + w.path : ''} (${w.lines})`); };
    const flush = () => { if (raf) { cancelAnimationFrame(raf); draw(); } };
    const on = { step: () => { flush(); acc = ''; live = null; say(t('train.thinking')); }, delta: (d) => { acc += d.text; if (!raf) raf = requestAnimationFrame(draw); }, notice: (d) => toast(d.text, 'warn'),
      tool: (d) => { flush(); const c = toolCard(d.name, d.brief); cards.set(d.id, c); addEl(c); say(toolName(d.name)); }, tool_done: (d) => { const c = cards.get(d.id); if (c) c.finish(d.ok, d.output); }, files: () => { clearTimeout(ft); ft = setTimeout(refreshFiles, 250); },
      plan: (d) => { steps = d.items || []; paintSteps(); },
      change: (d) => { const m = changes(); const old = m.get(d.path); m.set(d.path, { before: old ? old.before : d.before, after: d.after, binary: d.binary || (old && old.binary), created: old ? old.created : d.created, deleted: d.deleted }); if (old && old.created && d.deleted) m.delete(d.path); if (view === 'changes') paintSide(); else { const n = side.querySelector('.tab .tab-n') || null; if (!n) paintSide(); else n.textContent = String(m.size); } },
      approval: (d) => { const ans = (b) => guard(async () => { card.querySelectorAll('button').forEach((x) => { x.disabled = true; }); try { await POST('/code/approve/' + d.id, b); } finally { card.remove(); } }); const a = d.args; const bodyTxt = d.name === 'edit_file' ? `- ${a.find}\n+ ${a.replace}` : a.command || a.content || a.json || JSON.stringify(a, null, 1);
        const card = h('div', { class: 'cl-ask' }, h('div', { class: 'row' }, icon('shield', { size: 18 }), h('b', null, t('code.allowQ', { tool: toolName(d.name) })), d.args.path ? h('span', { class: 'mono', dir: 'ltr' }, d.args.path) : null), h('pre', { dir: 'ltr' }, bodyTxt), h('div', { class: 'row' }, h('button', { class: 'btn sm primary', onclick: ans({ ok: true }) }, t('code.allow')), h('button', { class: 'btn sm', onclick: ans({ ok: true, always: true }) }, t('code.allowAll', { tool: toolName(d.name) })), h('button', { class: 'btn sm danger', onclick: ans({ ok: false }) }, t('code.deny')))); status.before(card); say(t('code.waiting')); bottom(); },
      done: (d) => { if (runMode === 'plan' && !d.stopped) status.before(h('div', { class: 'bp-card' }, icon('compass', { size: 18 }), h('div', { class: 'grow' }, h('b', null, t('code.bpReady')), h('p', { class: 'muted xs' }, t('code.bpReadySub'))), h('button', { class: 'btn sm primary', onclick: (e) => { e.currentTarget.closest('.bp-card').remove(); setMode('edits', true); input.value = t('code.runPlanMsg'); go(); } }, icon('bolt', { size: 14 }), t('code.buildIt')), h('button', { class: 'btn sm', onclick: () => input.focus() }, t('code.refine'))));
        status.before(h('div', { class: 'cl-end muted xs' }, d.stopped ? t('code.stopped') : d.paused ? t('code.paused') : `${d.model} · ${fmt.compact(d.tokens.input + d.tokens.output)} ${t('det.tokens')} · ${fmt.ms(d.latencyMs)}`)); }, error: (d) => { status.before(h('div', { class: 'msg-error' }, h('div', { class: 'e-title' }, icon('alertCircle', { size: 16 }), t('common.error')), h('p', null, d.message), ['NO_COMPATIBLE_MODEL', 'NO_VISION_MODEL'].includes(d.code) ? h('a', { class: 'btn sm', href: '#/models' }, t('nav.models')) : null)); } };
    try {
      const res = await fetch(`/api/code/projects/${pid}/send`, { method: 'POST', credentials: 'same-origin', signal: S.ctl.signal, headers: { 'Content-Type': 'application/json', 'x-csrf-token': state.csrf }, body: JSON.stringify({ text, modelKey: S.model && models.some((m) => m.key === S.model) ? S.model : undefined, mode: S.mode, computer: S.pc }) });
      if (!res.ok) throw new Error(((await res.json().catch(() => null)) || { error: {} }).error.message || 'Request failed');
      const rd = res.body.getReader(), dec = new TextDecoder(); let buf = ''; for (;;) { const { value, done } = await rd.read(); if (done) break; buf += dec.decode(value, { stream: true }); let i; while ((i = buf.indexOf('\n\n')) >= 0) { const m = buf.slice(0, i).match(/^event: (.+)\ndata: (.+)$/s); buf = buf.slice(i + 2); if (m && on[m[1]]) on[m[1]](JSON.parse(m[2])); } }
    } catch (e) { if (e.name !== 'AbortError') on.error({ message: errMsg(e) }); else status.before(h('div', { class: 'cl-end muted xs' }, t('code.stopped'))); }
    if (raf) { cancelAnimationFrame(raf); draw(); } log.querySelectorAll('.cl-ask').forEach((x) => x.remove()); S.busy = false; S.ctl = null; status.remove();
    if (!box.isConnected) return; send.classList.remove('stop'); send.replaceChildren(icon('arrowUp', { size: 18 })); bottom(); refreshFiles(); GET('/code/projects').then((r) => { projects = r.projects; const me = projects.find((p) => p.id === pid); if (me && project && project.id === pid) { project.title = me.title; const l = bar.querySelector('.code-proj .ellipsis'); if (l) l.textContent = me.title; } }).catch(() => {});
  }
  const fold = new URLSearchParams(location.hash.split('?')[1] || '').get('folder');
  if (fold && local) { window.history.replaceState(null, '', '#/code'); const ex = projects.find((p) => p.kind === 'folder' && String(p.root).toLowerCase() === fold.toLowerCase()); if (ex) return load(ex.id); return create({ folder: fold }); }
  if (S.id && projects.some((p) => p.id === S.id)) await load(S.id); else paint();
}

/** Skills page: write, import (SKILL.md), switch on/off; also shows what each chat learned by itself. */
export async function renderSkills(root) {
  const { skills } = await GET('/skills').catch((e) => { toast(errMsg(e), 'err'); return { skills: [] }; }); const again = () => renderSkills(root); const { pageHead, sectionHead } = await import('../core.js');
  const edit = (s = {}) => {
    const n = h('input', { type: 'text', dir: 'auto', value: s.name || '', maxlength: 50 }), d = h('input', { type: 'text', dir: 'auto', value: s.description || '', maxlength: 500 }), c = h('textarea', { rows: 12, dir: 'auto' }); c.value = s.content || '';
    const f = h('input', { type: 'file', accept: '.md,.txt', hidden: true, onchange: async () => { if (f.files[0]) c.value = await f.files[0].text(); } });
    const m = modal({ title: t(s.id ? 'sk.edit' : 'sk.new'), ico: 'wand', size: 'md', body: h('div', null, field(t('common.name'), n), field(t('sk.desc'), d, t('sk.descHint')), field(t('sk.content'), c), f), footer: [h('button', { class: 'btn', onclick: () => f.click() }, icon('upload', { size: 15 }), 'SKILL.md'), h('span', { class: 'spacer' }), h('button', { class: 'btn primary', onclick: guard(async () => { await POST('/skills', { id: s.id, name: n.value, description: d.value, content: c.value, enabled: s.enabled !== false }); m.close(); again(); }) }, t('common.save'))] });
  };
  const card = (s) => h('div', { class: 'card' }, h('div', { class: 'row nowrap' }, h('span', { class: 'stat-ico' }, icon('wand', { size: 16 })), h('b', { class: 'grow ellipsis', dir: 'auto' }, s.name), sw(s.enabled, guard(async (v) => { await POST('/skills', { ...s, enabled: v }); s.enabled = v; }), s.name)), h('p', { class: 'muted sm', dir: 'auto', style: { margin: '10px 0' } }, s.description || s.content.slice(0, 120)), h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => edit(s) }, t('common.edit')), h('button', { class: 'btn sm ghost danger', onclick: guard(async () => { if (await confirmDialog(t('sk.deleteQ'))) { await DEL('/skills/' + s.id); again(); } }) }, t('common.delete')), h('span', { class: 'spacer' }), h('span', { class: 'muted xs' }, fmt.ago(s.updatedAt))));
  const mine = skills.filter((s) => s.source !== 'auto'), auto = skills.filter((s) => s.source === 'auto'); const set = state.settings;
  clear(root).append(h('div', { class: 'page' }, pageHead(t('nav.skills'), t('sk.sub'), h('button', { class: 'btn primary', onclick: () => edit() }, icon('plus', { size: 16 }), t('sk.new')), 'wand'), mine.length ? h('div', { class: 'grid' }, mine.map(card)) : emptyState(t('sk.empty'), null, { ico: 'wand' }),
    h('section', { class: 'section' }, sectionHead(t('sk.auto'), t('sk.autoSub'), sw(set.skills.autoLearn, guard(async (v) => { state.settings = await PUT('/settings', { skills: { autoLearn: v } }); toast(t('common.saved'), 'ok'); }), t('sk.auto')), 'brain'), auto.length ? h('div', { class: 'grid' }, auto.map(card)) : h('p', { class: 'muted' }, t('sk.autoEmpty')))));
}
