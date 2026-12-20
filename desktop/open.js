#!/usr/bin/env node
'use strict';
/** Light desktop launcher (Linux, and a fallback anywhere): runs the server on this computer only and opens it
 *  in a Chromium-family "app" window when one is installed, otherwise in the default browser. Usage: maxmind-desktop [folder] */
const { spawn, execFileSync } = require('child_process'); const crypto = require('crypto'); const fs = require('fs'); const os = require('os'); const path = require('path'); const http = require('http');
const home = process.env.MAXMIND_HOME || (process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA || os.homedir(), 'MAXMIND') : process.platform === 'darwin' ? path.join(os.homedir(), 'Library/Application Support/MAXMIND') : path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share'), 'maxmind'));
const folder = process.argv[2] && fs.existsSync(process.argv[2]) && fs.statSync(process.argv[2]).isDirectory() ? path.resolve(process.argv[2]) : '';
const token = crypto.randomBytes(32).toString('hex');
const which = (c) => { try { return execFileSync(process.platform === 'win32' ? 'where' : 'which', [c], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().split(/\r?\n/)[0].trim() || null; } catch { return null; } };
const BROWSERS = process.platform === 'win32' ? [path.join(process.env['ProgramFiles(x86)'] || '', 'Microsoft/Edge/Application/msedge.exe'), path.join(process.env.ProgramFiles || '', 'Google/Chrome/Application/chrome.exe')].filter(fs.existsSync)
  : ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable', 'microsoft-edge', 'brave-browser', 'vivaldi'].map(which).filter(Boolean);
const app = BROWSERS[0];

fs.mkdirSync(home, { recursive: true });
const child = spawn(process.execPath, [path.join(__dirname, 'main.js')], { env: { ...process.env, MAXMIND_HOME: home, PORT: '0', HOST: '127.0.0.1', MAXMIND_DESKTOP_TOKEN: token, COOKIE_SECURE: '0', ALLOW_INSECURE_LOCAL: '1', MAXMIND_IDLE_EXIT_MINUTES: app ? '0' : '5' }, stdio: ['ignore', 'pipe', 'inherit', 'ipc'] });
const quit = () => { try { child.kill(); } catch { /* gone */ } process.exit(0); };
process.on('SIGINT', quit); process.on('SIGTERM', quit); child.on('exit', (c) => process.exit(c || 0));
child.stdout.on('data', (d) => process.stdout.write(d));
child.on('message', (m) => {
  if (!m || !m.port) return; const url = `http://127.0.0.1:${m.port}/api/auth/desktop?t=${token}${folder ? '&folder=' + encodeURIComponent(folder) : ''}`;
  const ping = () => http.get(`http://127.0.0.1:${m.port}/api/health`, (r) => { r.resume(); open(url); }).on('error', () => setTimeout(ping, 200)); ping();
});
function open(url) {
  if (app) { const b = spawn(app, [`--app=${url}`, `--user-data-dir=${path.join(home, 'window')}`, '--class=MAXMIND', '--window-size=1280,820', '--no-first-run', '--no-default-browser-check'], { stdio: 'ignore' }); b.on('exit', quit); b.on('error', () => fallback(url)); return; }
  fallback(url);
}
function fallback(url) {
  const c = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(c[0], c[1], { stdio: 'ignore', detached: true }).unref(); console.log('MAXMIND is open in your browser. It stops by itself a few minutes after you close the tab (or press Ctrl+C).');
}
