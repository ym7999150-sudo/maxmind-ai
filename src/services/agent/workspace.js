'use strict';
const fs = require('fs'); const fsp = fs.promises; const path = require('path');
const { MaxMindError } = require('@maxmind-ai/core');
const bad = (m) => new MaxMindError('BAD_PATH', m, { status: 400 });
const SKIP = new Set(['node_modules', '.git', '.next', 'dist', 'build', '__pycache__', '.venv', 'venv', '.cache']);
const MAX_FILE = 2 * 1048576;
/** A full path that points inside the project folder is turned into a project path; anything outside is refused. */
function clean(p, root) {
  if (root && path.isAbsolute(String(p || '').trim())) { const rel = path.relative(root, path.resolve(String(p).trim())); if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) p = rel; }
  p = String(p || '').trim().replace(/\\/g, '/').replace(/^\.\//, ''); const n = path.posix.normalize(p);
  if (!p || n === '.' || n.startsWith('..') || n.startsWith('/') || /^[a-z]:/i.test(n) || n.includes('\0')) throw bad(`Path must stay inside the project: ${p}`);
  return n;
}
/** Private workspace stored in the database (cloud). Binary files (Word, Excel, PDF) are kept as base64 behind a marker. */
const B64 = '\u0000B64\u0000';
function dbWorkspace(db, projectId) {
  return { kind: 'cloud', root: null,
    list: async () => (await db.all('SELECT path, LENGTH(content) size FROM code_files WHERE project_id=? ORDER BY path', projectId)).map((r) => ({ path: r.path, size: r.size })),
    read: async (p) => { const r = await db.get('SELECT content FROM code_files WHERE project_id=? AND path=?', projectId, clean(p)); if (!r) throw bad(`File not found: ${p}`); if (r.content.startsWith(B64)) throw bad('Binary file: cannot be read as text.'); return r.content; },
    raw: async (p) => { const r = await db.get('SELECT content FROM code_files WHERE project_id=? AND path=?', projectId, clean(p)); if (!r) throw bad(`File not found: ${p}`); return r.content.startsWith(B64) ? Buffer.from(r.content.slice(B64.length), 'base64') : Buffer.from(r.content); },
    write: async (p, c) => { if (c.length > MAX_FILE) throw bad('File is larger than 2 MB.'); if (Buffer.isBuffer(c) || c instanceof Uint8Array) c = B64 + Buffer.from(c).toString('base64'); await db.run('INSERT INTO code_files(project_id,path,content,updated_at) VALUES(?,?,?,?) ON CONFLICT(project_id,path) DO UPDATE SET content=excluded.content, updated_at=excluded.updated_at', projectId, clean(p), c, Date.now()); },
    remove: async (p) => { p = clean(p); const a = await db.run('DELETE FROM code_files WHERE project_id=? AND (path=? OR substr(path,1,?)=?)', projectId, p, p.length + 1, p + '/'); if (!a.changes) throw bad(`File not found: ${p}`); } };
}
/** Real folder on this computer. Symlinks may not escape the root. */
function dirWorkspace(root, kind) {
  root = path.resolve(root);
  async function full(p) {
    const f = path.join(root, clean(p, root)); const base = await fsp.realpath(root); let q = f;
    for (;;) { try { const r = await fsp.realpath(q); if (r !== base && !r.startsWith(base + path.sep)) throw bad('That path leaves the project folder.'); return f; } catch (e) { if (e.code !== 'ENOENT') throw e; q = path.dirname(q); } }
  }
  return { kind, root,
    async list() { const out = []; const walk = async (d, rel) => { for (const e of (await fsp.readdir(d, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) { if (out.length >= 2000 || SKIP.has(e.name) || e.isSymbolicLink()) continue; const r = rel ? rel + '/' + e.name : e.name; if (e.isDirectory()) await walk(path.join(d, e.name), r); else if (e.isFile()) out.push({ path: r, size: (await fsp.stat(path.join(d, e.name)).catch(() => ({ size: 0 }))).size }); } }; await walk(root, ''); return out; },
    async raw(p) { const f = await full(p); const st = await fsp.stat(f).catch(() => null); if (!st || !st.isFile()) throw bad(`File not found: ${p}`); if (st.size > 20 * MAX_FILE) throw bad('File is too large.'); return fsp.readFile(f); },
    async read(p) { const b = await this.raw(p); if (b.length > MAX_FILE) throw bad('File is larger than 2 MB.'); if (b.subarray(0, 4096).includes(0)) throw bad('Binary file: cannot be read as text.'); return b.toString('utf8'); },
    async write(p, c) { if (c.length > MAX_FILE) throw bad('File is larger than 2 MB.'); const f = await full(p); await fsp.mkdir(path.dirname(f), { recursive: true }); await fsp.writeFile(f, c); },
    async remove(p) { const f = await full(p); if (!fs.existsSync(f)) throw bad(`File not found: ${p}`); await fsp.rm(f, { recursive: true }); } };
}
module.exports = { dbWorkspace, dirWorkspace, clean };
