#!/usr/bin/env node
'use strict';
/** Desktop builds.
 *   node desktop/build.js stage            -> build/stage/app   (the app with its production node_modules; used by every platform)
 *   node desktop/build.js win [--node X]   -> dist/MAXMIND-windows-x64.exe + dist/maxmind-terminal-windows-x64.exe (Windows only)
 * macOS (.dmg) and Linux (.deb, .tar.gz) are packaged in .github/workflows/release.yml from the same stage. */
const fs = require('fs'); const path = require('path'); const { execFileSync } = require('child_process');
const { zip } = require('../src/services/agent/zip');
const ROOT = path.join(__dirname, '..'), BUILD = path.join(ROOT, 'build'), DIST = path.join(ROOT, 'dist'), STAGE = path.join(BUILD, 'stage', 'app');
const VERSION = require('../package.json').version;
const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const KEEP = /^(server\.js|package\.json|\.env\.example|LICENSE|src\/|public\/|packages\/[^/]+\/(?!test\/)|bin\/|scripts\/|config\/|trainer\/[^/]+\.(py|json|txt)$|desktop\/(main|open)\.js$)/;

function stage() {
  fs.rmSync(path.join(BUILD, 'stage'), { recursive: true, force: true }); fs.mkdirSync(STAGE, { recursive: true });
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: ROOT }).toString().split('\n').filter((f) => f && KEEP.test(f) && fs.existsSync(path.join(ROOT, f)));
  for (const f of files) { const d = path.join(STAGE, f); fs.mkdirSync(path.dirname(d), { recursive: true }); fs.copyFileSync(path.join(ROOT, f), d); }
  // production dependencies, with the workspace links turned into real folders
  const skip = /[\\/](test|tests|docs?|\.github|example|examples)[\\/]|\.(md|map|ts)$/i;
  fs.cpSync(path.join(ROOT, 'node_modules'), path.join(STAGE, 'node_modules'), { recursive: true, dereference: true, filter: (s) => !skip.test(path.relative(ROOT, s).replace(/^node_modules/, '')) || /LICENSE/i.test(s) });
  for (const p of fs.readdirSync(path.join(STAGE, 'node_modules', '@maxmind-ai'))) fs.rmSync(path.join(STAGE, 'node_modules', '@maxmind-ai', p, 'node_modules'), { recursive: true, force: true });
  console.log(`staged ${files.length} files + node_modules -> ${path.relative(ROOT, STAGE)}`);
}
function walk(dir, base = dir, out = []) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p, base, out); else out.push(path.relative(base, p).replace(/\\/g, '/')); } return out; }

/** WebView2 SDK (Microsoft's NuGet package) for the window; the runtime itself is part of Windows 10/11. */
function webview2() {
  const dir = path.join(BUILD, 'webview2'); const pkg = path.join(dir, 'pkg');
  if (!fs.existsSync(path.join(pkg, 'lib'))) {
    fs.mkdirSync(pkg, { recursive: true }); const nupkg = path.join(dir, 'webview2.nupkg'); const v = arg('--webview2') || '1.0.2903.40';
    console.log('downloading Microsoft.Web.WebView2 ' + v + ' from nuget.org');
    execFileSync('curl', ['-fsSL', '-o', nupkg, `https://www.nuget.org/api/v2/package/Microsoft.Web.WebView2/${v}`], { stdio: 'inherit' });
    execFileSync(process.platform === 'win32' ? path.join(process.env.WINDIR || 'C:\\Windows', 'System32', 'tar.exe') : 'unzip', process.platform === 'win32' ? ['-xf', 'webview2.nupkg', '-C', 'pkg'] : ['-q', 'webview2.nupkg', '-d', 'pkg'], { cwd: dir, stdio: 'inherit' });
  }
  const lib = fs.readdirSync(path.join(pkg, 'lib')).filter((d) => /^net4/.test(d)).sort().pop();
  return { core: path.join(pkg, 'lib', lib, 'Microsoft.Web.WebView2.Core.dll'), forms: path.join(pkg, 'lib', lib, 'Microsoft.Web.WebView2.WinForms.dll'), loader: path.join(pkg, 'runtimes', 'win-x64', 'native', 'WebView2Loader.dll') };
}
function win() {
  if (process.platform !== 'win32') throw new Error('The Windows build runs on Windows.');
  if (!process.argv.includes('--no-stage')) stage(); const wv = webview2(); const nodeExe = arg('--node') || process.execPath;
  const work = path.join(BUILD, 'win'); fs.rmSync(work, { recursive: true, force: true }); fs.mkdirSync(work, { recursive: true }); fs.mkdirSync(DIST, { recursive: true });
  console.log('packing payload...');
  const entries = [{ name: 'node.exe', data: fs.readFileSync(nodeExe) }, ...['core', 'forms', 'loader'].map((k) => ({ name: 'wv/' + path.basename(wv[k]), data: fs.readFileSync(wv[k]) })), ...walk(STAGE).map((f) => ({ name: 'app/' + f, data: fs.readFileSync(path.join(STAGE, f)) }))];
  fs.writeFileSync(path.join(work, 'payload.zip'), zip(entries)); fs.writeFileSync(path.join(work, 'payload.ver'), `${VERSION}-${Date.now().toString(36)}`);
  const csc = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'); const ico = path.join(ROOT, 'public', 'favicon.ico');
  const common = ['/nologo', '/optimize+', '/platform:x64', `/win32icon:${ico}`, `/resource:${path.join(work, 'payload.zip')},payload.zip`, `/resource:${path.join(work, 'payload.ver')},payload.ver`, '/r:System.IO.Compression.dll', '/r:System.IO.Compression.FileSystem.dll'];
  const src = path.join(__dirname, 'win', 'Launcher.cs');
  execFileSync(csc, [...common, '/target:winexe', `/out:${path.join(DIST, 'MAXMIND-windows-x64.exe')}`, '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', `/r:${wv.core}`, `/r:${wv.forms}`, src], { stdio: 'inherit' });
  execFileSync(csc, [...common, '/target:exe', '/define:TERMINAL', `/out:${path.join(DIST, 'maxmind-terminal-windows-x64.exe')}`, src], { stdio: 'inherit' });
  for (const f of ['MAXMIND-windows-x64.exe', 'maxmind-terminal-windows-x64.exe']) console.log(`${f}  ${(fs.statSync(path.join(DIST, f)).size / 1048576).toFixed(1)} MB`);
}
const cmd = process.argv[2]; if (cmd === 'stage') stage(); else if (cmd === 'win') win(); else { console.log('usage: node desktop/build.js stage | win [--node path\\to\\node.exe]'); process.exit(1); }
