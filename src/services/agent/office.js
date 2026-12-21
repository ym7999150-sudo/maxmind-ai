'use strict';
/**
 * Word, Excel and PDF files for the agent. Word and Excel come from public/js/office.mjs (the same code the chat uses
 * in the browser). PDF: the Markdown becomes a styled page that Edge or Chrome on this computer prints to PDF
 * (right-to-left Arabic comes out right). Where there is no such browser (Vercel), the agent is told to make Word instead.
 */
const fs = require('fs'); const os = require('os'); const path = require('path'); const { execFile } = require('child_process'); const { pathToFileURL } = require('url');

let mod = null;
const office = () => mod || (mod = import(pathToFileURL(path.join(__dirname, '..', '..', '..', 'public', 'js', 'office.mjs')).href));

const BROWSERS = process.platform === 'win32'
  ? [process.env['ProgramFiles(x86)'] + '\\Microsoft\\Edge\\Application\\msedge.exe', process.env.ProgramFiles + '\\Microsoft\\Edge\\Application\\msedge.exe', process.env.ProgramFiles + '\\Google\\Chrome\\Application\\chrome.exe', process.env['ProgramFiles(x86)'] + '\\Google\\Chrome\\Application\\chrome.exe', (process.env.LOCALAPPDATA || '') + '\\Google\\Chrome\\Application\\chrome.exe']
  : process.platform === 'darwin' ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Chromium.app/Contents/MacOS/Chromium']
    : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge', '/snap/bin/chromium'];
const browser = () => BROWSERS.find((p) => p && fs.existsSync(p)) || null;

/** HTML → PDF with a headless Edge/Chrome. Returns null when none is installed. */
async function pdfFromHtml(html) {
  const exe = browser(); if (!exe) return null;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-pdf-')); const src = path.join(dir, 'page.html'), out = path.join(dir, 'out.pdf'); fs.writeFileSync(src, html);
  try {
    await new Promise((res, rej) => execFile(exe, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-pdf-header-footer', `--user-data-dir=${path.join(dir, 'profile')}`, `--print-to-pdf=${out}`, pathToFileURL(src).href], { timeout: 60000, windowsHide: true }, (e) => (fs.existsSync(out) ? res() : rej(e || new Error('No PDF was written')))));
    return fs.readFileSync(out);
  } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* still locked by the browser: the temp folder cleans it */ } }
}

/** kind: docx | xlsx | pdf. text: Markdown (tables become sheets for xlsx; CSV works too). */
async function makeFile(kind, text, { title = '' } = {}) {
  const o = await office();
  if (kind === 'docx') return Buffer.from(o.docx(text, { title }));
  if (kind === 'xlsx') return Buffer.from(o.xlsx(text));
  if (kind === 'pdf') { const pdf = await pdfFromHtml(o.printHtml(text, { title })); if (!pdf) throw new Error('No Edge or Chrome on this computer to print a PDF. Make a .docx instead.'); return pdf; }
  throw new Error('Unsupported file type: ' + kind);
}
module.exports = { makeFile, pdfFromHtml, canPdf: () => !!browser() };
