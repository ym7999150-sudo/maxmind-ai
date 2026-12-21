#!/usr/bin/env node
'use strict';
/**
 * MAXMIND Code in the terminal: a coding agent you talk to, working in the folder you open.
 * Same database, API keys, local Qwen, skills, memory and plugins as the web and desktop app.
 */
const path = require('path'); const fs = require('fs'); const readline = require('readline'); const { spawnSync } = require('child_process');
process.removeAllListeners('warning'); process.on('warning', () => {});
const log0 = console.log; console.log = () => {}; require('../scripts/ensure-env'); console.log = log0;
const { loadEnv } = require('../src/env'); const { createApp } = require('../src/app'); const { getSettings, updateSettings } = require('../src/services/settings');
const VERSION = require('../package.json').version;

/* ---------- colors and layout ---------- */
const tty = process.stdout.isTTY && !process.env.NO_COLOR; const c = (n) => (s) => tty ? `\x1b[${n}m${s}\x1b[0m` : String(s);
const rgb = (r, g, b) => c(`38;2;${r};${g};${b}`);
const A = rgb(167, 139, 250), C = rgb(34, 211, 238), P = rgb(244, 114, 182), D = c('90'), B = c('1'), I = c('3'), G = rgb(74, 222, 128), R = rgb(248, 113, 113), Y = rgb(250, 204, 21), U = c('4');
/** Everything printed is kept, so the screen can be drawn again when the window changes size. */
const shown_ = []; const out = (s = '') => { process.stdout.write(s + '\n'); shown_.push(s); if (shown_.length > 4000) shown_.splice(0, 1000); }; const W = () => Math.max(40, Math.min(110, (process.stdout.columns || 90) - 1));
const strip = (s) => String(s).replace(/\x1b\[[0-9;]*m/g, ''); const vlen = (s) => [...strip(s)].length;
const pad = (s, n) => s + ' '.repeat(Math.max(0, n - vlen(s)));
const grad = (str, shift = 0) => { if (!tty) return str; const st = [[167, 139, 250], [34, 211, 238], [244, 114, 182]]; const n = str.length; return [...str].map((ch, i) => { const x = ((i / Math.max(1, n - 1)) + shift) % 1 * 2; const k = Math.min(1, Math.floor(x)); const t = x - k; const [p, q] = [st[k], st[k + 1]]; const c3 = p.map((v, j) => Math.round(v + (q[j] - v) * t)); return ch === ' ' ? ch : `\x1b[38;2;${c3.join(';')}m${ch}`; }).join('') + '\x1b[0m'; };
const ART = ['███╗   ███╗ █████╗ ██╗  ██╗███╗   ███╗██╗███╗   ██╗██████╗ ', '████╗ ████║██╔══██╗╚██╗██╔╝████╗ ████║██║████╗  ██║██╔══██╗', '██╔████╔██║███████║ ╚███╔╝ ██╔████╔██║██║██╔██╗ ██║██║  ██║', '██║╚██╔╝██║██╔══██║ ██╔██╗ ██║╚██╔╝██║██║██║╚██╗██║██║  ██║', '██║ ╚═╝ ██║██║  ██║██╔╝ ██╗██║ ╚═╝ ██║██║██║ ╚████║██████╔╝', '╚═╝     ╚═╝╚═╝  ╚═╝╚═╝  ╚═╝╚═╝     ╚═╝╚═╝╚═╝  ╚═══╝╚═════╝ '];
/** Maxi in pixel art, drawn with half blocks: each character cell holds two pixels (top colour, bottom colour). Same grid as public/js/pet.js. */
const OWL_GRID = ['...TT......TT...', '...TBB.SS.BBT...', '..BBBBBBBBBBBB..', '.BBFFFFFFFFFFBB.', '.BFFWEFFFFWEFFB.', '.BFFEEFFFFEEFFB.', 'wBPFFFFKKFFFFPBw', 'wBBBFFFKKFFFBBBw', 'wBBBBLLLLLLBBBBw', 'wBBBLLBLLBLLBBBw', '.BBBLLLLLLLLBBB.', '..BBBBBBBBBBBB..', '....ff....ff....', '................'];
const OWL_PAL = { B: [124, 108, 242], F: [239, 234, 255], E: [20, 17, 43], W: [255, 255, 255], K: [245, 158, 11], P: [249, 168, 212], L: [201, 188, 255], T: [34, 211, 238], S: [165, 243, 252], w: [85, 70, 207], f: [245, 158, 11] };
function pixelOwl() {
  if (!tty) return [' ,_, ', '(O,O)', '/)  )', ' " " '];
  const out = [];
  for (let y = 0; y < OWL_GRID.length; y += 2) {
    let line = '';
    for (let x = 0; x < 16; x++) { const a = OWL_PAL[OWL_GRID[y][x]], b = OWL_PAL[(OWL_GRID[y + 1] || '')[x]];
      line += a && b ? `\x1b[38;2;${a.join(';')}m\x1b[48;2;${b.join(';')}m▀` : a ? `\x1b[38;2;${a.join(';')}m\x1b[49m▀` : b ? `\x1b[38;2;${b.join(';')}m\x1b[49m▄` : '\x1b[0m '; }
    out.push(line + '\x1b[0m');
  }
  return out;
}
/** A rounded box, like the welcome card. */
function box(lines, color = A, width = Math.min(W(), 72)) {
  const inner = width - 4; out(color('╭' + '─'.repeat(width - 2) + '╮'));
  for (const l of lines) out(color('│') + ' ' + pad(l, inner) + ' ' + color('│'));
  out(color('╰' + '─'.repeat(width - 2) + '╯'));
}

const MODES = { ask: 'asks before edits and commands', edits: 'edits files, asks before commands', auto: 'runs everything without asking' };
const MODE_HINT = { ask: () => D('⏸ ask before edits'), edits: () => G('⏵⏵ accept edits on'), auto: () => R('⏵⏵⏵ auto mode on') };
const HELP = [['/cd <folder>', 'work in another folder'], ['/init', 'write MAXMIND.md: how this project works, read every time'], ['/remote', 'control this session from your phone (QR code)'], ['/engines', 'connect Ollama / LM Studio running here'], ['/new [folder]', 'new session, here or in another folder'], ['/resume', 'continue an earlier session'], ['/model', 'choose the model'], ['/mode', 'ask | edits | auto (or Shift+Tab)'], ['/status', 'folder, model, mode, providers'], ['/cost', 'tokens used in this session'], ['/key', 'add an API key'], ['/max 1000000', 'output limit in tokens'], ['/computer', 'turn mouse/keyboard control on or off'], ['/skills', 'list skills'], ['/memory', 'show what is remembered'], ['/plugins', 'list, add <name> <command>, remove <name>'], ['/zip', 'save the project as a ZIP'], ['/clear', 'clear the screen'], ['/help', 'this list'], ['/exit', 'quit']];
const SHORTCUTS = [['/', 'commands'], ['!', 'run a shell command, e.g. !git status'], ['@', 'file path, Tab completes'], ['Shift+Tab', 'switch permission mode'], ['Esc', 'stop the answer'], ['↑ ↓', 'earlier messages'], ['Ctrl+C ×2', 'quit']];
const TOOL = { read_file: 'Read', write_file: 'Write', edit_file: 'Update', list_files: 'List', search: 'Search', run_command: 'Bash', open_path: 'Open', computer: 'Computer', remember: 'Remember' };
const VERBS = ['Thinking', 'Pondering', 'Crafting', 'Brewing', 'Tinkering', 'Weaving', 'Computing', 'Assembling', 'Conjuring', 'Cooking'];

async function main() {
  const args = process.argv.slice(2); const flag = (n) => { const i = args.indexOf(n); if (i < 0) return undefined; const v = args[i + 1]; args.splice(i, 2); return v; };
  if (args.includes('--help') || args.includes('-h')) { out('maxmind [folder] [-p "one task, then exit"] [--mode ask|edits|auto]'); return; }
  if (args.includes('--version') || args.includes('-v')) { out(VERSION); return; }
  const oneShot = flag('-p'); let mode = flag('--mode') || 'ask'; if (!MODES[mode]) throw new Error('Unknown mode: ' + mode); const folder = path.resolve(args[0] || process.cwd());
  if (!fs.existsSync(folder) || !fs.statSync(folder).isDirectory()) throw new Error('No such folder: ' + folder);
  let cfg; try { cfg = loadEnv(); } catch (e) { out(R(e.message)); process.exitCode = 1; return; }
  const { app, ctx, ready, close } = createApp(cfg); await ready; const { db, code, skills, memory, connections } = ctx; const u = (await db.get('SELECT id FROM users ORDER BY created_at LIMIT 1')).id;
  let freeText = null; let project = null, modelKey = null, pc = false, ctl = null, waiting = null, selecting = null, atPrompt = false; const lines = []; const used = { input: 0, output: 0, turns: 0 };
  const isTTY = !!process.stdin.isTTY && tty;

  /** Tab completes /commands and @paths in the open folder. */
  const completer = (l) => {
    const at = l.match(/@([^\s@]*)$/); if (at) { const part = at[1].replace(/\\/g, '/'); const dir = part.includes('/') ? part.slice(0, part.lastIndexOf('/') + 1) : ''; let hits = [];
      try { hits = fs.readdirSync(path.join(project.root, dir), { withFileTypes: true }).filter((e) => !e.name.startsWith('.') && e.name !== 'node_modules').map((e) => '@' + dir + e.name + (e.isDirectory() ? '/' : '')).filter((x) => x.startsWith('@' + part)); } catch { /* not a folder */ }
      return [hits, '@' + part]; }
    return [l.startsWith('/') ? HELP.map((x) => x[0].split(' ')[0] + ' ').filter((x) => x.startsWith(l)) : [], l];
  };
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY, historySize: 300, completer });
  let closed = false;
  rl.on('line', (l) => { if (selecting) return; if (waiting) { const w = waiting; waiting = null; w(l); } else if (!ctl || !process.stdin.isTTY) lines.push(l); });
  rl.on('close', () => { closed = true; if (ctl && process.stdin.isTTY) ctl.abort(); if (waiting) { const w = waiting; waiting = null; w(null); } });
  const ask = (q) => new Promise((res) => { if (lines.length) { process.stdout.write(q); out(lines[0]); return res(lines.shift()); } if (closed) return res(null); rl.setPrompt(q); rl.prompt(); waiting = res; });
  let lastInt = 0; rl.on('SIGINT', () => { if (ctl) { ctl.abort(); return; } if (Date.now() - lastInt < 2000) return rl.close(); lastInt = Date.now(); out(D('\n  Press Ctrl+C again to quit.')); rl.prompt(); });

  /* ---------- the input bar: a line above, a line below, hints under it ---------- */
  const hint = () => { const left = D('  ? for shortcuts'), right = MODE_HINT[mode]() + D(' (shift+tab to cycle)'); return left + ' '.repeat(Math.max(2, W() - vlen(left) - vlen(right))) + right; };
  /** readline clears everything under the prompt when it redraws, so the line and hints are drawn again after each redraw. */
  const below = () => { if (!atPrompt) return; process.stdout.write('\x1b7\x1b[1B\r\x1b[2K' + D('─'.repeat(W())) + '\x1b[1B\r\x1b[2K' + hint() + '\x1b8'); };
  const repaintHint = below;
  /** When the window changes size, the old lines wrap: draw the input bar again at the new width. */
  let drawnW = 0, rz = 0;
  process.stdout.on('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (!atPrompt || !isTTY) return; process.stdout.write('\x1b[2J\x1b[3J\x1b[H' + shown_.map((x) => x + '\n').join('') + D('─'.repeat(W())) + '\n'); drawnW = W(); rl.prompt(true); }, 150); });
  { const proto = Object.getPrototypeOf(Object.getPrototypeOf(rl)) || {}; const all = [rl, Object.getPrototypeOf(rl), proto]; let key = null; for (const o of all) for (const k of Object.getOwnPropertySymbols(o)) if (String(k) === 'Symbol(_refreshLine)' || String(k) === 'Symbol(kRefreshLine)') key = k;
    for (const k of [key, '_refreshLine'].filter(Boolean)) { const orig = rl[k]; if (typeof orig === 'function') Object.defineProperty(rl, k, { configurable: true, writable: true, value: function (...a) { const r = orig.apply(this, a); below(); return r; } }); } }
  async function input() {
    if (!isTTY) return ask(A('> '));
    process.stdout.write(D('─'.repeat(W())) + '\n'); drawnW = W(); process.stdout.write('\n' + D('─'.repeat(W())) + '\n' + hint() + '\x1b[2A\r');
    atPrompt = true; const p = ask(B('> ')); below(); const l = await p; atPrompt = false;
    if (l === null) return null;
    const rows = Math.max(1, Math.ceil((2 + vlen(l)) / (process.stdout.columns || 90)));
    process.stdout.write(`\x1b[${rows + 1}A\r\x1b[J`); out(D('> ') + (l.trim() ? l : '')); return l;
  }
  if (process.stdin.isTTY) process.stdin.on('keypress', (s, k) => {
    if (!k) return;
    if (selecting) { selecting(k, s); return; }
    if (k.name === 'tab' && k.shift && atPrompt) { const m = Object.keys(MODES); mode = m[(m.indexOf(mode) + 1) % m.length]; repaintHint(); }
    else if (k.name === 'escape' && ctl) ctl.abort();
  });

  /** Arrow keys or numbers pick an option; Enter confirms; Esc picks the last one. */
  function choose(opts) {
    if (!isTTY) return ask(opts.map((o, j) => `  ${j + 1}. ${o}`).join('\n') + '\n' + A('❯ ')).then((a) => { const n = parseInt(a, 10); if (n >= 1 && n <= opts.length) return n - 1; if (a === null) return opts.length - 1; if (!a.trim() || /^y(es)?$/i.test(a.trim())) return 0; freeText = /^no?$/i.test(a.trim()) ? '' : a.trim(); return opts.length - 1; });
    return new Promise((res) => {
      let i = 0; const n = opts.length;
      const draw = (first) => { if (!first) process.stdout.write(`\x1b[${n}A`); opts.forEach((o, j) => process.stdout.write('\r\x1b[2K' + (j === i ? A(`  ❯ ${j + 1}. ${o}`) : `    ${D(j + 1 + '.')} ${o}`) + '\n')); };
      draw(true); const hist = rl.history; rl.history = []; const w = rl._writeToOutput; rl._writeToOutput = () => {};
      const done = (k) => { selecting = null; rl.history = hist; rl._writeToOutput = w; rl.line = ''; rl.cursor = 0; i = k; draw(); opts.forEach((o, j) => shown_.push(j === i ? A(`  ❯ ${j + 1}. ${o}`) : `    ${D(j + 1 + '.')} ${o}`)); res(k); };
      selecting = (key, s) => { if (key.name === 'up') { i = (i + n - 1) % n; draw(); } else if (key.name === 'down' || key.name === 'tab') { i = (i + 1) % n; draw(); } else if (key.name === 'return' || key.name === 'enter') done(i); else if (key.name === 'escape') done(n - 1); else if (/^[1-9]$/.test(s || '') && +s <= n) done(+s - 1); };
    });
  }

  /* ---------- spinner ---------- */
  const spin = (() => { const g = '·✢✳✶✻✽✻✶✳✢'; let t = null, i = 0, txt = '', t0 = 0, verb = ''; const wipe = () => process.stdout.write('\r\x1b[2K');
    return { tok: 0, on(s) { txt = s || ''; if (!tty) return; if (!t) { t0 = Date.now(); verb = VERBS[Math.floor(Math.random() * VERBS.length)]; t = setInterval(() => { const secs = Math.round((Date.now() - t0) / 1000); const tk = this.tok ? ` · ↓ ${this.tok > 999 ? (this.tok / 1000).toFixed(1) + 'k' : this.tok} tokens` : ''; process.stdout.write(`\r\x1b[2K${P(g[i++ % g.length])} ${P((txt || verb) + '…')} ${D(`(${secs}s${tk} · esc to interrupt)`)}`.slice(0, W() + 60)); }, 110); } }, off() { if (t) { clearInterval(t); t = null; wipe(); } } }; })();

  /* ---------- markdown for the answer ---------- */
  const inline = (l) => l.replace(/\*\*([^*]+)\*\*/g, (_, x) => B(x)).replace(/(^|\s)\*([^*\s][^*]*)\*/g, (_, a, x) => a + I(x)).replace(/`([^`]+)`/g, (_, x) => C(x)).replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, (_, x, url) => x + ' ' + D(U(url)));
  function md(l, st) {
    if (/^\s*```/.test(l)) { st.code = !st.code; return st.code ? D('┌─ ' + (l.replace(/^\s*```/, '').trim() || 'code')) : D('└─'); }
    if (st.code) return D('│ ') + C(l);
    let m; if ((m = l.match(/^(#{1,4})\s+(.*)$/))) return B(m[1].length === 1 ? A(m[2]) : m[2]);
    if ((m = l.match(/^(\s*)[-*+]\s+(.*)$/))) return m[1] + A('•') + ' ' + inline(m[2]);
    if ((m = l.match(/^(\s*)(\d+)\.\s+(.*)$/))) return m[1] + A(m[2] + '.') + ' ' + inline(m[3]);
    if ((m = l.match(/^>\s?(.*)$/))) return D('▎ ') + I(inline(m[1]));
    if (/^\s*([-*_])\1\1+\s*$/.test(l)) return D('─'.repeat(30));
    return inline(l);
  }
  const shown = (s) => s.replace(/<tool\s+name="[\s\S]*?<\/tool>/g, '').replace(/<t?o?o?l?[^>]*$/, '').replace(/<tool[\s\S]*$/, '');
  const summary = (name, ok, text) => { const L = text.replace(/\s+$/, '').split('\n'); if (!ok) return L.slice(0, 4).map(R);
    if (name === 'read_file') return [D(`Read ${B(L.length)} lines`)]; if (name === 'list_files') return [D(`Listed ${B(L.length)} entries`)]; if (name === 'search') return [D(`Found ${B(L.filter(Boolean).length)} matches`)];
    const show = L.slice(0, name === 'run_command' ? 6 : 3).map((x) => D(x.slice(0, W() - 8))); if (L.length > show.length) show.push(D(`… +${L.length - show.length} lines`)); return show; };

  async function work(text) {
    ctl = new AbortController(); let acc = '', printed = 0, failed = null; const st = { code: false, first: true }; spin.tok = 0; spin.on();
    const flush = (end) => {
      const s = shown(acc).replace(/\s+$/, ''); const upto = end ? s.length : s.lastIndexOf('\n') + 1;
      if (upto > printed) { const part = s.slice(printed, upto).replace(/\n$/, ''); if (printed === 0 ? part.trim() : true) { spin.off(); const rows = part.replace(printed ? /$^/ : /^\n+/, '').split('\n').map((l) => md(l, st)); rows.forEach((r) => { out((st.first ? '⏺ ' : '  ') + r); st.first = false; }); } printed = upto; }
      const w = acc.slice(Math.max(0, acc.lastIndexOf('<tool'))); const m = w.match(/^<tool\s+name="([\w.:-]+)"/); if (!end) spin.on(m ? `${TOOL[m[1]] || m[1]} ${(w.match(/<arg name="path">\s*([^<\n]+)/) || [])[1] || ''}`.trim() : '');
    };
    const emit = (e, d) => {
      if (e === 'step') { acc = ''; printed = 0; st.first = true; spin.on(); }
      else if (e === 'delta') { acc += d.text; spin.tok += Math.ceil(d.text.length / 4); flush(false); }
      else if (e === 'tool') { flush(true); spin.off(); out(); out(`${A('⏺')} ${B(TOOL[d.name] || d.name)}${d.brief ? '(' + d.brief.split('\n')[0].slice(0, W() - 20) + ')' : ''}`); spin.on(TOOL[d.name] || d.name); }
      else if (e === 'tool_done') { spin.off(); summary(d.name || '', d.ok, d.output || '').forEach((x, i) => out(D(i ? '     ' : '  ⎿  ') + x)); out(); st.first = true; spin.on(); }
      else if (e === 'notice') { spin.off(); out(Y('  ! ' + d.text)); }
    };
    const approve = async (q) => {
      flush(true); spin.off(); const nm = TOOL[q.name] || q.name; const target = q.args.path || '';
      out(); out(D('─'.repeat(W())));
      out(' ' + B(q.name === 'edit_file' ? 'Edit file' : q.name === 'write_file' ? 'Create file' : q.name === 'run_command' ? 'Bash command' : nm) + (target ? '  ' + C(target) : ''));
      const body = q.name === 'edit_file' ? [...q.args.find.split('\n').map((l) => R('- ' + l)), ...q.args.replace.split('\n').map((l) => G('+ ' + l))] : (q.args.command || q.args.content || q.args.json || JSON.stringify(q.args)).split('\n').map((l) => (q.name === 'write_file' ? G('+ ') : '  ') + l);
      body.slice(0, 40).forEach((l) => out('   ' + l)); if (body.length > 40) out(D(`   … +${body.length - 40} lines`)); out();
      if (oneShot !== undefined) { out(R('  Denied: run with --mode auto to allow this without asking.')); return 'No user is present to approve it.'; }
      out(' ' + (q.name === 'run_command' ? 'Do you want to run this command?' : `Do you want to ${q.name === 'edit_file' ? 'make this edit to' : q.name === 'write_file' ? 'create' : 'allow'} ${B(path.basename(target) || nm)}?`));
      const k = await choose(['Yes', `Yes, and don't ask again for ${nm} in this session`, 'No, and tell MAXMIND what to do differently (esc)']);
      if (k === 0) { spin.on(); return true; } if (k === 1) { spin.on(); return 'always'; }
      let why = freeText; freeText = null; if (why === null) why = await ask(A('  ❯ what should it do instead? (Enter to just stop) ')); spin.on(); return (why || '').trim();
    };
    try {
      const r = await code.send({ userId: u, projectId: project.id, text, modelKey, mode, computer: pc, signal: ctl.signal, emit, ask: approve }); flush(true); spin.off();
      used.input += r.tokens.input; used.output += r.tokens.output; used.turns++;
      out(D(r.stopped ? '\n  ⎿  Interrupted by user' : `\n  ${r.model} · ${(r.tokens.input + r.tokens.output).toLocaleString('en')} tokens · ${(r.latencyMs / 1000).toFixed(1)}s`));
    } catch (e) { spin.off(); failed = e; out(R('  ✖ ' + e.message)); if (e.code === 'NO_COMPATIBLE_MODEL') out(D('  Add a model: /key for an API key, or install Qwen from the app (Local AI).')); }
    finally { spin.off(); ctl = null; out(); } return !failed;
  }

  /* ---------- commands ---------- */
  const pick = async (title, items) => { if (!items.length) { out(D('  Nothing here yet.')); return null; } out(' ' + B(title)); const k = await choose(items); return k >= 0 && k < items.length ? k : null; };
  async function addKey() {
    out(D('  Paste the key (it is stored encrypted in the local database).')); const w = rl._writeToOutput; let hide = false; if (process.stdin.isTTY) rl._writeToOutput = (s) => { if (!hide) w.call(rl, s); }; const p = ask(A('  ❯ API key: ')); hide = true; const k = ((await p) || '').trim(); rl._writeToOutput = w; out(); if (!k) return; if (rl.history) rl.history.shift();
    spin.on('Checking the key and its models'); try { const pv = await connections.preview(u, { apiKey: k }); if (!pv.ok) throw new Error(pv.error || pv.status + '. Add it from the app to choose the provider yourself.'); const h = await connections.previewHealth(u, pv.pendingId); const ok = Object.entries(h.models).filter(([, v]) => v.state === 'HEALTHY').map(([m]) => m); await connections.save(u, { pendingId: pv.pendingId, name: pv.provider.name, enableModelIds: ok }); spin.off(); out(G(`  ✔ ${pv.provider.name}: ${ok.length} working models enabled.`)); } catch (e) { spin.off(); out(R('  ✖ ' + e.message)); }
  }
  const openFolder = async (f) => { const old = (await code.list(u)).find((p) => p.kind === 'folder' && path.resolve(p.root).toLowerCase() === f.toLowerCase()); project = old || await code.create(u, { folder: f }); };
  const models = () => code.models(u);
  async function welcome() {
    const m = (await models())[0]; out();
    if (W() >= 66 && tty) ART.forEach((l, i) => out('  ' + grad(l, i * 0.04))); else out('  ' + grad('M A X M I N D'));
    out();
    const ow = pixelOwl(); const side = [`${P('✻')} Welcome to ${B('MAXMIND Code')}${D('  v' + VERSION)}`, '', D('Maxi here. /help for help, ? for shortcuts'), '', '', '', ''];
    box([...ow.map((l, i) => `${l}   ${side[i] || ''}`), `  ${D('cwd:')}   ${project.root}`, `  ${D('model:')} ${m ? C(m.modelId) : Y('none yet: /key, or Qwen from the app')}`, `  ${D('mode:')}  ${mode} ${D('· ' + MODES[mode])}`]);
    out(); out(D(' Tips for getting started:')); out();
    [`Ask MAXMIND to build, explain or fix code in this folder`, `Use ${A('@')} to point at a file, ${A('!')} to run a shell command`, `Press ${A('Shift+Tab')} to change what it may do without asking`, `Type ${A('/')} to see every command`].forEach((t, i) => out(D(` ${i + 1}. `) + t)); out();
  }
  /** Phone remote: the same server, reachable on this Wi-Fi with a secret link, only while this terminal runs. */
  let remoteSrv = null, remoteUrl = '';
  async function remote(a) {
    if (String(a || '').trim() === 'off') { if (!remoteSrv) return out(D('  Remote control is off.')); await new Promise((r) => remoteSrv.close(r)); remoteSrv = null; cfg.remoteToken = null; await ctx.auth.endRemote(); return out(G('  ✔ Remote control is off. The phone link no longer works.')); }
    if (!remoteSrv) {
      cfg.openAccess = false; cfg.remoteOnly = true; cfg.remoteToken = require('crypto').randomBytes(24).toString('hex');
      remoteSrv = app.listen(Number(process.env.MAXMIND_REMOTE_PORT) || 0, '0.0.0.0'); await new Promise((r, j) => { remoteSrv.once('listening', r); remoteSrv.once('error', j); });
      const ips = Object.values(require('os').networkInterfaces()).flat().filter((n) => n && n.family === 'IPv4' && !n.internal).map((n) => n.address); const host = ips.find((x) => /^192\.168\./.test(x)) || ips.find((x) => /^(10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(x)) || ips[0] || '127.0.0.1';
      remoteUrl = `http://${host}:${remoteSrv.address().port}/api/auth/remote?t=${cfg.remoteToken}&folder=${encodeURIComponent(project.root)}`;
    }
    out(' ' + B('Remote control') + D('  scan with your phone camera (same Wi-Fi)')); out();
    if (tty) require('qrcode-terminal').generate(remoteUrl, { small: true }, (q) => q.split('\n').forEach((l) => out('   ' + l)));
    out('  ' + C(remoteUrl)); out();
    out(D('  On the phone you get this session in API Code: chat, files, approvals, ZIP.'));
    out(Y('  Anyone with this link on your network can use this session. It stops when you close this terminal or type /remote off.'));
  }
  const cmds = {
    remote,
    engines: async () => { spin.on('Looking for Ollama, LM Studio, Jan, llama.cpp'); const l = await ctx.engines.list(u); spin.off(); if (!l.length) return out(D('  None running here. Start Ollama or LM Studio, then try again.')); const k = await pick('Found on this computer', l.map((e) => `${e.name}  ${D(e.models.length + ' models')}${e.connected ? G('  connected') : ''}`)); if (k === null) return; spin.on('Connecting ' + l[k].name); try { const r = await ctx.engines.connect(u, l[k].id); spin.off(); out(G(`  ✔ ${r.name}: ${r.models} models ready. Pick one with /model.`)); } finally { spin.off(); } },
    init: () => work('Look through this project (list_files, read the important files) and write MAXMIND.md in the project root with: what the project is, how to install, run and test it, the folder structure, and the conventions to follow. Keep it short and factual. If MAXMIND.md exists, improve it instead.'),
    help: () => { out(' ' + B('Commands')); HELP.forEach(([a, b]) => out('  ' + A(a.padEnd(18)) + D(b))); out(); out(' ' + B('Shortcuts')); SHORTCUTS.forEach(([a, b]) => out('  ' + A(a.padEnd(18)) + D(b))); },
    clear: async () => { process.stdout.write('\x1b[2J\x1b[3J\x1b[H'); await welcome(); },
    cd: async (a) => { if (!a) return out(D('  ' + project.root)); const f = path.resolve(project.root, a.replace(/^["']|["']$/g, '')); if (!fs.existsSync(f) || !fs.statSync(f).isDirectory()) throw new Error('No such folder: ' + f); await openFolder(f); out(G('  ✔ Now working in ') + project.root); },
    new: async (a) => { const f = path.resolve(project.root, a || '.'); project = await code.create(u, { folder: f }); out(G('  ✔ New session in ') + project.root); },
    resume: async () => { const l = (await code.list(u)).filter((p) => p.kind !== 'cloud').slice(0, 15); const i = await pick('Earlier sessions', l.map((p) => p.title + D('  ' + p.root))); if (i !== null) { project = l[i]; out(G('  ✔ ') + project.title); } },
    model: async () => { const l = await models(); const i = await pick('Models', ['Auto ' + D('(best one per message)'), ...l.map((m) => m.modelId + D('  ' + m.providerName))]); if (i === null) return; modelKey = i === 0 ? null : l[i - 1].key; out(G('  ✔ ') + (i === 0 ? 'Auto' : l[i - 1].modelId)); },
    mode: async (a) => { if (!MODES[a]) { const k = Object.keys(MODES); const i = await pick('Permission mode', k.map((m) => m.padEnd(6) + D(MODES[m]))); if (i === null) return; a = k[i]; } mode = a; out(G('  ✔ ') + mode + D(' · ' + MODES[mode])); },
    status: async () => { const l = await models(); const prov = [...new Set(l.map((m) => m.providerName))]; [['Version', VERSION], ['Folder', project.root], ['Session', project.title], ['Model', modelKey ? modelKey.split(':').pop() : 'Auto'], ['Mode', mode + D(' · ' + MODES[mode])], ['Providers', prov.length ? prov.join(', ') : Y('none, add one with /key')], ['Models', l.length], ['Computer control', pc ? Y('on') : 'off']].forEach(([k, v]) => out('  ' + D(k.padEnd(18)) + v)); },
    cost: () => out(`  ${D('Turns')} ${used.turns}   ${D('input')} ${used.input.toLocaleString('en')}   ${D('output')} ${used.output.toLocaleString('en')}   ${D('total')} ${B((used.input + used.output).toLocaleString('en'))} tokens`),
    max: async (a) => { const n = parseInt(String(a).replace(/[,_]/g, ''), 10); if (n) await updateSettings(db, u, { chat: { maxOutputTokens: n } }); out('  Output limit: ' + B((await getSettings(db, u)).chat.maxOutputTokens.toLocaleString('en')) + ' tokens'); },
    computer: () => { if (!code.canControl) return out(R('  Available on Windows only.')); pc = !pc; out(pc ? Y('  Computer control is ON. Screenshots go to your API provider. Esc stops it.') : G('  Computer control is off.')); },
    skills: async () => { const l = await skills.list(u); if (!l.length) out(D('  No skills yet. Ask: "save this as a skill".')); l.forEach((s) => out(`  ${s.enabled ? G('●') : D('○')} ${B(s.name)} ${D(s.description.slice(0, 80))}`)); },
    memory: async () => { const l = await memory.list(u); if (!l.length) out(D('  Nothing remembered yet. Say: "remember that my name is …"')); l.forEach((m) => out('  • ' + m.content)); },
    plugins: async (a) => { const m = String(a || '').match(/^add\s+(\S+)\s+(.+)$/), r = String(a || '').match(/^remove\s+(\S+)$/); if (m) { spin.on('Starting the plugin'); try { const p = await code.addPlugin(u, { name: m[1], command: m[2] }); spin.off(); out(G(`  ✔ ${p.name}: `) + p.tools.join(', ')); } finally { spin.off(); } return; } const l = await code.listPlugins(u); if (r) { const p = l.find((x) => x.name === r[1]); if (!p) throw new Error('No such plugin.'); await code.removePlugin(u, p.id); return out(G('  ✔ Removed')); } if (!l.length) out(D('  None. Example: /plugins add files npx -y @modelcontextprotocol/server-filesystem D:\\docs')); l.forEach((p) => out(`  ${p.enabled ? G('●') : D('○')} ${B(p.name)} ${D(p.command)}`)); },
    zip: async () => { const z = await code.archive(u, project.id); const f = path.join(path.dirname(project.root), z.name); fs.writeFileSync(f, z.buf, { flag: 'wx' }); out(G('  ✔ ') + f); }, key: addKey
  };
  /** "!cmd" runs a shell command in the folder, like typing it yourself. */
  function bang(cmd) { const r = spawnSync(cmd, { shell: true, cwd: project.root, encoding: 'utf8', timeout: 120000, maxBuffer: 8 << 20 }); const o = ((r.stdout || '') + (r.stderr || '')).replace(/\s+$/, ''); out(`${A('⏺')} ${B('Bash')}(${cmd})`); (o || '(no output)').split('\n').slice(0, 40).forEach((x, i) => out(D(i ? '     ' : '  ⎿  ') + (r.status ? R(x) : x))); out(); }

  let ok = true;
  try {
    await openFolder(folder);
    if (oneShot !== undefined) ok = await work(oneShot);
    else {
      await welcome();
      for (;;) {
        const l = await input(); if (l === null) break; const t = l.trim(); if (!t) continue;
        if (t === '?') { SHORTCUTS.forEach(([a, b]) => out('  ' + A(a.padEnd(14)) + D(b))); out(); continue; }
        if (t === '/') { const i = await pick('Commands', HELP.map(([a, b]) => a.padEnd(16) + D(b))); if (i === null) continue; const nm = HELP[i][0].split(' ')[0].slice(1); if (nm === 'exit') break; try { await cmds[nm](''); } catch (e) { out(R('  ✖ ' + e.message)); } out(); continue; }
        if (t.startsWith('!')) { bang(t.slice(1).trim()); continue; }
        const m = t.match(/^\/(\w+)(?:\s+([\s\S]*))?$/); if (m && ['exit', 'quit'].includes(m[1])) break;
        if (m && cmds[m[1]]) { try { await cmds[m[1]](m[2]); } catch (e) { out(R('  ✖ ' + e.message)); } out(); continue; }
        if (m) { out(R(`  Unknown command /${m[1]}. Type / to see them.`)); continue; }
        await work(t);
      }
    }
  } finally { rl.close(); await close(); } process.exit(ok ? 0 : 1);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
