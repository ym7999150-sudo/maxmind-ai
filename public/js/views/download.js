import { h, clear, toast } from '../core.js';
import { t } from '../i18n.js';
import { icon } from '../icons.js';

/** Download page: the desktop apps and the terminal, served from the GitHub release. Works signed out too (login screen). */
export const REPO = 'https://github.com/ym7999150-sudo/maxmind-ai';
const REL = REPO + '/releases/latest/download/';
const LOGO = {
  windows: '<path d="M3 5.5 10.5 4.5v7H3zM11.5 4.4 21 3v8.5h-9.5zM3 12.5h7.5v7L3 18.5zM11.5 12.5H21V21l-9.5-1.4z" fill="currentColor" stroke="none"/>',
  apple: '<path d="M16.4 12.6c0-2.3 1.9-3.4 2-3.5-1.1-1.6-2.8-1.8-3.4-1.8-1.4-.2-2.8.8-3.5.8s-1.8-.8-3-.8C6.9 7.4 5.4 8.3 4.6 9.8c-1.7 2.9-.4 7.2 1.2 9.6.8 1.2 1.8 2.5 3 2.4 1.2 0 1.7-.8 3.1-.8s1.8.8 3.1.8c1.3 0 2.1-1.2 2.9-2.4.9-1.3 1.3-2.6 1.3-2.7-.1 0-2.8-1-2.8-4.1zM14.1 5.6c.6-.8 1.1-1.9 1-3-.9 0-2.1.6-2.7 1.4-.6.7-1.1 1.8-1 2.9 1 .1 2.1-.5 2.7-1.3z" fill="currentColor" stroke="none"/>',
  kali: '<path d="M3 15c3-1 5-4 6-7 1 3 3 4 6 4 2 0 4-1 6-3-1 4-4 7-8 8-3 1-7 0-10-2zM9 8c0-2 1-4 3-5M14 12c1 2 1 5-1 8"/>',
  linux: '<path d="M12 2.5c-2.2 0-3.3 1.8-3.3 4.2 0 1.6-.5 2.6-1.6 4.1C5.8 12.6 5 14.5 5.4 16.4c-.9.5-1.6 1.2-1.2 2.1.5 1 2 .6 3 1.5 1 .9 2.3 1.6 3.3.6.6-.3 2.4-.3 3 0 1 1 2.3.3 3.3-.6 1-.9 2.5-.5 3-1.5.4-.9-.3-1.6-1.2-2.1.4-1.9-.4-3.8-1.7-5.6-1.1-1.5-1.6-2.5-1.6-4.1 0-2.4-1.1-4.2-3.3-4.2z"/><circle cx="10.4" cy="7" r=".7" fill="currentColor"/><circle cx="13.6" cy="7" r=".7" fill="currentColor"/><path d="M10.6 9.2c.8.6 2 .6 2.8 0"/>',
  github: '<path d="M12 2.5a9.5 9.5 0 0 0-3 18.5c.5.1.7-.2.7-.5v-1.7c-2.7.6-3.2-1.2-3.2-1.2-.5-1.1-1.1-1.4-1.1-1.4-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.3 1.1 2.9.8.1-.6.3-1.1.6-1.3-2.1-.2-4.4-1.1-4.4-4.7 0-1 .4-1.9 1-2.6-.1-.2-.4-1.2.1-2.5 0 0 .8-.3 2.6 1a9 9 0 0 1 4.8 0c1.8-1.2 2.6-1 2.6-1 .5 1.3.2 2.3.1 2.5.6.7 1 1.5 1 2.6 0 3.7-2.3 4.5-4.4 4.7.3.3.6.9.6 1.8v2.6c0 .3.2.6.7.5A9.5 9.5 0 0 0 12 2.5z" fill="currentColor" stroke="none"/>'
};
export const logo = (k, s = 22) => { const sp = h('span', { class: 'os-logo' }); sp.innerHTML = `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">${LOGO[k]}</svg>`; return sp; };
const myOS = () => { const u = navigator.userAgent; if (/Kali/i.test(u)) return 'kali'; return /Windows/.test(u) ? 'windows' : /Mac/.test(u) && !/iPhone|iPad/.test(u) ? 'mac' : /Linux/.test(u) && !/Android/.test(u) ? 'linux' : null; };
const copyBox = (cmd) => h('div', { class: 'cmd' }, h('code', { dir: 'ltr' }, cmd), h('button', { class: 'btn ghost icon sm', type: 'button', 'aria-label': t('common.copy'), 'data-tip': t('common.copy'), onclick: async (e) => { await navigator.clipboard.writeText(cmd); const b = e.currentTarget; b.classList.add('ok'); b.replaceChildren(icon('check', { size: 15 })); toast(t('common.copied'), 'ok'); setTimeout(() => { b.classList.remove('ok'); b.replaceChildren(icon('copy', { size: 15 })); }, 1600); } }, icon('copy', { size: 15 })));

export function downloadCards() {
  const me = myOS();
  const card = (os, title, sub, files, extra) => h('div', { class: 'dl-card' + (me === os ? ' mine' : ''), style: { '--d': ['windows', 'mac', 'kali', 'linux'].indexOf(os) * 90 + 'ms' } }, me === os ? h('span', { class: 'dl-mine' }, t('dl.yours')) : null,
    h('div', { class: 'dl-head' }, logo(os === 'mac' ? 'apple' : os, 30), h('div', null, h('h3', null, title), h('p', { class: 'muted sm' }, sub))),
    h('div', { class: 'dl-files' }, files.map(([label, file, hint]) => h('a', { class: 'btn ' + (hint ? '' : 'primary'), href: REL + file, rel: 'noopener' }, icon('download', { size: 16 }), h('span', null, label), hint ? h('small', { class: 'muted' }, hint) : null))), extra);
  return h('div', { class: 'dl' },
    h('div', { class: 'dl-grid' },
      card('windows', 'Windows', t('dl.winSub'), [[t('dl.app'), 'MAXMIND-windows-x64.exe'], [t('dl.terminal'), 'maxmind-terminal-windows-x64.exe', 'CLI']], h('p', { class: 'xs muted' }, t('dl.winNote'))),
      card('mac', 'macOS', t('dl.macSub'), [['Apple Silicon (M1-M4)', 'MAXMIND-macos-arm64.dmg'], ['Intel', 'MAXMIND-macos-x64.dmg', 'x64']], h('p', { class: 'xs muted' }, t('dl.macNote'))),
      card('kali', 'Kali Linux', t('dl.kaliSub'), [['.deb (apt)', 'maxmind-linux-x64.deb']], h('div', null, copyBox('sudo apt install ./maxmind-linux-x64.deb'), h('p', { class: 'xs muted' }, t('dl.kaliNote')))),
      card('linux', 'Linux', t('dl.linuxSub'), [['.deb (Ubuntu / Debian / Mint)', 'maxmind-linux-x64.deb'], ['.tar.gz', 'maxmind-linux-x64.tar.gz', t('dl.any')]], h('p', { class: 'xs muted' }, t('dl.linuxNote')))),
    h('div', { class: 'dl-term' }, h('div', { class: 'dl-term-head' }, icon('terminal', { size: 20 }), h('div', null, h('h3', null, t('dl.termTitle')), h('p', { class: 'muted sm' }, t('dl.termSub')))),
      h('div', { class: 'term-demo', dir: 'ltr', 'aria-hidden': 'true' }, h('span', { class: 'tp' }, '❯ '), h('span', { class: 'tt' }, 'maxmind D:\\MOMO'), h('span', { class: 'caret' })),
      h('div', { class: 'dl-cmds' }, h('b', null, 'Windows'), copyBox('maxmind-terminal-windows-x64.exe "D:\\MOMO"'), h('b', null, 'Linux'), copyBox('sudo apt install ./maxmind-linux-x64.deb && maxmind ~/my-project'), h('b', null, 'macOS'), copyBox('sudo ln -sf /Applications/MAXMIND.app/Contents/Resources/maxmind /usr/local/bin/maxmind'))),
    h('p', { class: 'xs muted center' }, h('a', { href: REPO + '/releases', target: '_blank', rel: 'noopener' }, logo('github', 14), ' ', t('dl.all'))));
}
export function renderDownload(root) {
  clear(root).append(h('div', { class: 'page' }, h('div', { class: 'dl-hero' }, h('div', { class: 'dl-orb' }, h('img', { src: '/brand/logo.svg', alt: '', width: 64 })), h('h1', null, t('dl.title')), h('p', { class: 'muted' }, t('dl.sub'))), downloadCards()));
}
