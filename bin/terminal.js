#!/usr/bin/env node
'use strict';
/** MAXMIND Code in the terminal. Same database, API keys, skills, memory and plugins as the web/desktop app. */
const path = require('path'); const readline = require('readline');
process.removeAllListeners('warning'); process.on('warning', () => {});
const log0 = console.log; console.log = () => {}; require('../scripts/ensure-env'); console.log = log0;
const { loadEnv } = require('../src/env'); const { createApp } = require('../src/app'); const { getSettings, updateSettings } = require('../src/services/settings');
const tty = process.stdout.isTTY && !process.env.NO_COLOR; const c = (n) => (s) => tty ? `\x1b[${n}m${s}\x1b[0m` : String(s);
const V = c('38;5;141'), C = c('38;5;80'), D = c('90'), B = c('1'), G = c('32'), R = c('31'), Y = c('33'); const out = (s = '') => process.stdout.write(s + '\n'); const W = () => Math.min(100, (process.stdout.columns || 80) - 2);
const strip = (s) => s.replace(/\x1b\[[0-9;]*m/g, '');
const MODES = { ask: 'asks before commands and edits', edits: 'edits files, asks before commands', auto: 'runs everything without asking' };
const HELP = [['/new [folder]', 'new session, here or in another folder'], ['/resume', 'continue an earlier project'], ['/model', 'choose the model'], ['/mode', 'ask | edits | auto'], ['/max 1000000', 'output limit in tokens'], ['/computer', 'turn mouse/keyboard control on or off'], ['/skills', 'list skills'], ['/memory', 'show what is remembered'], ['/plugins', 'list, add <name> <command>, remove <name>'], ['/zip', 'save the project as a ZIP'], ['/key', 'add an API key'], ['/clear', 'clear the screen'], ['/exit', 'quit']];

async function main() {
  const args = process.argv.slice(2); const flag = (n) => { const i = args.indexOf(n); if (i < 0) return undefined; const v = args[i + 1]; args.splice(i, 2); return v; };
  if (args.includes('--help') || args.includes('-h')) { out('maxmind [folder] [-p "one task, then exit"] [--mode ask|edits|auto]'); return; }
  const oneShot = flag('-p'); let mode = flag('--mode') || 'ask'; if (!MODES[mode]) throw new Error('Unknown mode: ' + mode); let folder = path.resolve(args[0] || process.cwd());
  let cfg; try { cfg = loadEnv(); } catch (e) { out(R(e.message)); process.exitCode = 1; return; }
  const { ctx, ready, close } = createApp(cfg); await ready; const { db, code, skills, memory, connections } = ctx; const u = (await db.get('SELECT id FROM users ORDER BY created_at LIMIT 1')).id;
  let project = null, modelKey = null, pc = false, ctl = null, waiting = null, lines = [];
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY, historySize: 200, completer: (l) => [l.startsWith('/') ? HELP.map((h) => h[0].split(' ')[0] + ' ').filter((x) => x.startsWith(l)) : [], l] });
  let closed = false; rl.on('line', (l) => { if (waiting) { const w = waiting; waiting = null; w(l); } else if (!ctl || !process.stdin.isTTY) lines.push(l); }); rl.on('close', () => { closed = true; if (ctl && process.stdin.isTTY) ctl.abort(); if (waiting) waiting(null); });
  const ask = (q) => new Promise((res) => { if (lines.length) { process.stdout.write(q); out(lines[0]); return res(lines.shift()); } if (closed) return res(null); rl.setPrompt(q); rl.prompt(); waiting = res; });
  let lastInt = 0; rl.on('SIGINT', () => { if (ctl) { ctl.abort(); return; } if (Date.now() - lastInt < 2000) return rl.close(); lastInt = Date.now(); out(D('\nPress Ctrl+C again to quit.')); rl.prompt(); });
  const openFolder = async (f) => { const old = (await code.list(u)).find((p) => p.kind === 'folder' && path.resolve(p.root).toLowerCase() === f.toLowerCase()); project = old || await code.create(u, { folder: f }); };
  await openFolder(folder); const models = () => code.models(u);

  const ART = ['███╗   ███╗ █████╗ ██╗  ██╗███╗   ███╗██╗███╗   ██╗██████╗ ', '████╗ ████║██╔══██╗╚██╗██╔╝████╗ ████║██║████╗  ██║██╔══██╗', '██╔████╔██║███████║ ╚███╔╝ ██╔████╔██║██║██╔██╗ ██║██║  ██║', '██║╚██╔╝██║██╔══██║ ██╔██╗ ██║╚██╔╝██║██║██║╚██╗██║██║  ██║', '██║ ╚═╝ ██║██║  ██║██╔╝ ██╗██║ ╚═╝ ██║██║██║ ╚████║██████╔╝', '╚═╝     ╚═╝╚═╝  ╚═╝╚═╝  ╚═╝╚═╝     ╚═╝╚═╝╚═╝  ╚═══╝╚═════╝ '];
  /** violet → cyan → pink, per character (true color where the terminal has it) */
  const grad = (str, shift = 0) => { if (!tty) return str; const st = [[167, 139, 250], [34, 211, 238], [244, 114, 182]]; const n = str.length; return [...str].map((ch, i) => { const x = ((i / Math.max(1, n - 1)) + shift) % 1 * 2; const k = Math.min(1, Math.floor(x)); const t = x - k; const [p, q] = [st[k], st[k + 1]]; const c3 = p.map((v, j) => Math.round(v + (q[j] - v) * t)); return ch === ' ' ? ch : `\x1b[38;2;${c3.join(';')}m${ch}`; }).join('') + '\x1b[0m'; };
  let lastTok = 0;
  function banner(m) {
    const w = W(); out();
    if (w >= 64) ART.forEach((l, i) => out('  ' + grad(l, i * 0.04))); else out('  ' + grad('M A X M I N D'));
    out('  ' + grad('─'.repeat(Math.min(w - 4, 60)), 0.3)); out(`  ${B('Code')} ${D('v' + require('../package.json').version)}  ${D('·')}  ${m ? C(m.modelId) : R('no API model yet, type /key')}`);
    out(`  ${D('folder')} ${project.root}`); out();
    const tip = (k, v) => `${V(k)} ${D(v)}`; out('  ' + [tip('/', 'commands'), tip('Tab', 'complete'), tip('Ctrl+C', 'stop'), tip('/mode', mode)].join(D('   '))); out();
  }
  const status = () => { const w = W(); const parts = [V('◆ ' + (modelKey ? modelKey.split(':').pop() : 'auto')), C(mode), pc ? Y('control ON') : null, D(path.basename(project.root)), lastTok ? D(lastTok.toLocaleString('en') + ' tok') : null].filter(Boolean); const txt = parts.join(D(' │ ')); out(D('─'.repeat(Math.max(0, w - strip(txt).length - 3))) + ' ' + txt); };
  const spin = (() => { const f = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'; let t = null, i = 0, txt = ''; const wipe = () => process.stdout.write('\r\x1b[2K'); return { on(s) { txt = s; if (!tty || t) return; t = setInterval(() => process.stdout.write(`\r\x1b[2K${V(f[i++ % f.length])} ${D(txt.slice(0, W() - 4))}`), 90); }, off() { if (t) { clearInterval(t); t = null; wipe(); } } }; })();
  const shown = (s) => s.replace(/<tool\s+name="[\s\S]*?<\/tool>/g, '').replace(/<t?o?o?l?[^>]*$/, '').replace(/<tool[\s\S]*$/, '');
  const paint = (s) => s.split('\n').map((l) => /^#{1,4} /.test(l) ? B(l.replace(/^#+ /, '')) : l.replace(/\*\*([^*]+)\*\*/g, (_, x) => B(x)).replace(/`([^`]+)`/g, (_, x) => C(x))).join('\n');

  async function work(text) {
    ctl = new AbortController(); let acc = '', printed = 0, failed = null; spin.on('Thinking… (Ctrl+C to stop)');
    const flush = (end) => { const s = shown(acc).replace(/\s+$/, ''); const upto = end ? s.length : s.lastIndexOf('\n') + 1; if (upto > printed) { const part = s.slice(printed, upto).replace(printed ? /$^/ : /^\n+/, ''); if (part.trim()) { spin.off(); out((printed ? '  ' : V('● ')) + paint(part.replace(/\n$/, '')).split('\n').join('\n  ')); } printed = upto; } const w = acc.slice(Math.max(0, acc.lastIndexOf('<tool'))); const m = w.match(/^<tool\s+name="([\w.:-]+)"/); if (!end) spin.on(m ? `${m[1]} ${(w.match(/<arg name="path">\s*([^<\n]+)/) || [])[1] || ''} (${w.split('\n').length} lines)` : 'Thinking… (Ctrl+C to stop)'); };
    const emit = (e, d) => {
      if (e === 'step') { acc = ''; printed = 0; spin.on('Thinking… (Ctrl+C to stop)'); } else if (e === 'delta') { acc += d.text; flush(false); }
      else if (e === 'tool') { flush(true); spin.off(); out(`${C('⏺')} ${B(d.name)}${d.brief ? D('(') + d.brief.split('\n')[0].slice(0, W() - 24) + D(')') : ''}`); spin.on(d.name); }
      else if (e === 'tool_done') { spin.off(); const L = d.output.split('\n'); out(L.slice(0, 5).map((x, i) => D(i ? '     ' : '  ⎿  ') + (d.ok ? D(x.slice(0, W() - 6)) : R(x.slice(0, W() - 6)))).join('\n') + (L.length > 5 ? '\n' + D(`     … +${L.length - 5} lines`) : '')); spin.on('Thinking… (Ctrl+C to stop)'); }
      else if (e === 'notice') { spin.off(); out(Y('! ' + d.text)); }
    };
    const approve = async (q) => {
      flush(true); spin.off(); const body = q.name === 'edit_file' ? R(q.args.find.split('\n').map((l) => '- ' + l).join('\n')) + '\n' + G(q.args.replace.split('\n').map((l) => '+ ' + l).join('\n')) : (q.args.command || q.args.content || q.args.json || JSON.stringify(q.args)).split('\n').slice(0, 30).join('\n');
      out(Y('╭─ ' + q.name + (q.args.path ? ' ' + q.args.path : ''))); out(body.split('\n').map((l) => Y('│ ') + l).join('\n')); out(Y('╰─')); if (oneShot !== undefined) { out(R('  Denied: run with --mode auto to allow this without a prompt.')); return 'No user is present to approve it.'; }
      const a = ((await ask(`  ${B('1')} Yes   ${B('2')} Always allow ${q.name} here   ${B('3')} No, or type what to do instead\n  ${V('❯')} `)) ?? '3').trim(); spin.on('Working…'); return /^(1|y|yes|)$/i.test(a) ? true : a === '2' ? 'always' : /^(3|n|no)$/i.test(a) ? '' : a;
    };
    try { const r = await code.send({ userId: u, projectId: project.id, text, modelKey, mode, computer: pc, signal: ctl.signal, emit, ask: approve }); flush(true); spin.off(); lastTok = r.tokens.input + r.tokens.output; out(D(r.stopped ? '\n  Stopped.' : `\n  ${r.model} · ${(r.tokens.input + r.tokens.output).toLocaleString('en')} tokens · ${(r.latencyMs / 1000).toFixed(1)}s`)); }
    catch (e) { spin.off(); failed = e; out(R('✖ ' + e.message)); if (e.code === 'NO_COMPATIBLE_MODEL') out(D('  Add one with /key')); } finally { spin.off(); ctl = null; out(); } return !failed;
  }
  const pick = async (title, items) => { if (!items.length) { out(D('  Nothing here yet.')); return null; } out(B(title)); items.forEach((x, i) => out(`  ${C(String(i + 1).padStart(2))}  ${x}`)); const n = parseInt(await ask(V('❯ number: ')), 10); return n >= 1 && n <= items.length ? n - 1 : null; };
  async function addKey() {
    out(D('  Paste the key (it is encrypted in the local database).')); const w = rl._writeToOutput; let hide = false; if (process.stdin.isTTY) rl._writeToOutput = (s) => { if (!hide) w.call(rl, s); }; const p = ask(V('❯ API key: ')); hide = true; const k = ((await p) || '').trim(); rl._writeToOutput = w; out(); if (!k) return; if (rl.history) rl.history.shift();
    spin.on('Checking the key and its models…'); try { const pv = await connections.preview(u, { apiKey: k }); if (!pv.ok) throw new Error(pv.error || pv.status + '. Add it from the app to choose the provider yourself.'); const h = await connections.previewHealth(u, pv.pendingId); const ok = Object.entries(h.models).filter(([, v]) => v.state === 'HEALTHY').map(([m]) => m); await connections.save(u, { pendingId: pv.pendingId, name: pv.provider.name, enableModelIds: ok }); spin.off(); out(G(`✔ ${pv.provider.name}: ${ok.length} working models enabled.`)); } catch (e) { spin.off(); out(R('✖ ' + e.message)); }
  }
  const cmds = {
    help: () => HELP.forEach(([a, b]) => out('  ' + C(a.padEnd(18)) + D(b))), clear: async () => { process.stdout.write('\x1b[2J\x1b[3J\x1b[H'); banner((await models())[0]); },
    new: async (a) => { project = await code.create(u, { folder: path.resolve(a || project.root || folder) }); out(G('✔ New session in ') + project.root); },
    resume: async () => { const l = (await code.list(u)).filter((p) => p.kind !== 'cloud').slice(0, 20); const i = await pick('Projects', l.map((p) => p.title + D('  ' + p.root))); if (i !== null) { project = l[i]; out(G('✔ ') + project.title); } },
    model: async () => { const l = await models(); const i = await pick('Models', l.map((m) => m.modelId + D('  ' + m.providerName))); if (i !== null) { modelKey = l[i].key; out(G('✔ ') + l[i].modelId); } },
    mode: async (a) => { if (!MODES[a]) { const k = Object.keys(MODES); const i = await pick('Permissions', k.map((m) => m.padEnd(6) + D(MODES[m]))); if (i === null) return; a = k[i]; } mode = a; out(G('✔ ') + mode + D(' · ' + MODES[mode])); },
    max: async (a) => { const n = parseInt(String(a).replace(/[,_]/g, ''), 10); if (n) await updateSettings(db, u, { chat: { maxOutputTokens: n } }); out('  Output limit: ' + B((await getSettings(db, u)).chat.maxOutputTokens.toLocaleString('en')) + ' tokens'); },
    computer: () => { if (!code.canControl) return out(R('  Available on Windows only.')); pc = !pc; out(pc ? Y('  Computer control is ON. Screenshots go to your API provider. Ctrl+C stops it.') : G('  Computer control is off.')); },
    skills: async () => { const l = await skills.list(u); if (!l.length) out(D('  No skills yet. Ask: "save this as a skill".')); l.forEach((s) => out(`  ${s.enabled ? G('●') : D('○')} ${B(s.name)} ${D(s.description.slice(0, 80))}`)); },
    memory: async () => { const l = await memory.list(u); if (!l.length) out(D('  Nothing remembered yet.')); l.forEach((m) => out('  • ' + m.content)); },
    plugins: async (a) => { const m = String(a || '').match(/^add\s+(\S+)\s+(.+)$/), r = String(a || '').match(/^remove\s+(\S+)$/); if (m) { spin.on('Starting the plugin…'); try { const p = await code.addPlugin(u, { name: m[1], command: m[2] }); spin.off(); out(G(`✔ ${p.name}: `) + p.tools.join(', ')); } finally { spin.off(); } return; } const l = await code.listPlugins(u); if (r) { const p = l.find((x) => x.name === r[1]); if (!p) throw new Error('No such plugin.'); await code.removePlugin(u, p.id); return out(G('✔ Removed')); } if (!l.length) out(D('  None. Example: /plugins add files npx -y @modelcontextprotocol/server-filesystem D:\\docs')); l.forEach((p) => out(`  ${p.enabled ? G('●') : D('○')} ${B(p.name)} ${D(p.command)}`)); },
    zip: async () => { const z = await code.archive(u, project.id); const f = path.join(path.dirname(project.root), z.name); require('fs').writeFileSync(f, z.buf, { flag: 'wx' }); out(G('✔ ') + f); }, key: addKey
  };
  let ok = true;
  try {
    if (oneShot !== undefined) ok = await work(oneShot);
    else { banner((await models())[0]); for (;;) { if (tty) status(); const l = await ask(V('❯ ')); if (l !== null && l.trim() === '/') { const k = Object.keys(cmds); const i = await pick('Commands', HELP.map(([a, b]) => a.padEnd(16) + D(b))); if (i !== null) { const nm = HELP[i][0].split(' ')[0].slice(1); if (cmds[nm]) { try { await cmds[nm](''); } catch (e) { out(R('✖ ' + e.message)); } } else if (nm === 'exit') break; } continue; } if (l === null) break; const t = l.trim(); if (!t) continue; const m = t.match(/^\/(\w+)(?:\s+(.*))?$/); if (m && ['exit', 'quit'].includes(m[1])) break; if (m && cmds[m[1]]) { try { await cmds[m[1]](m[2]); } catch (e) { out(R('✖ ' + e.message)); } out(); } else await work(t); } }
  } finally { rl.close(); await close(); } process.exit(ok ? 0 : 1);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
