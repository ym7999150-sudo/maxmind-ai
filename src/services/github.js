'use strict';
const { MaxMindError } = require('@maxmind-ai/core');
const API = 'https://api.github.com';
const fail = (msg, status = 400) => { throw new MaxMindError('GITHUB', msg, { status }); };

/** GitHub link: the user's own token (encrypted), and agent tools that list repos and push a project as one commit. */
function createGithub({ db, vault, fetchImpl = fetch, api = process.env.GITHUB_API_URL || API }) {
  const aad = (u) => 'github:' + u;
  async function token(u) { const r = await db.get('SELECT * FROM user_secrets WHERE user_id=? AND name=?', u, 'github'); return r ? vault.decrypt({ ciphertext: r.ct, iv: r.iv, tag: r.tag }, aad(u)) : null; }
  async function gh(t, method, p, body) {
    const r = await fetchImpl(api + p, { method, headers: { Authorization: 'Bearer ' + t, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'MAXMIND-AI', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60000) });
    const j = r.status === 204 ? {} : await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(`GitHub ${r.status}: ${j.message || r.statusText}`); e.status = r.status; throw e; } return j;
  }
  async function status(u) { const t = await token(u); if (!t) return { connected: false }; const r = await db.get('SELECT label FROM user_secrets WHERE user_id=? AND name=?', u, 'github'); return { connected: true, login: r.label }; }
  async function connect(u, t) {
    t = String(t || '').trim(); if (!/^[\w-]{20,255}$/.test(t)) fail('This does not look like a GitHub token.');
    let me; try { me = await gh(t, 'GET', '/user'); } catch (e) { fail(e.status === 401 ? 'GitHub refused this token.' : e.message, 400); }
    const e = vault.encrypt(t, aad(u)); await db.run('DELETE FROM user_secrets WHERE user_id=? AND name=?', u, 'github');
    await db.run('INSERT INTO user_secrets(user_id,name,label,ct,iv,tag,updated_at) VALUES(?,?,?,?,?,?,?)', u, 'github', me.login, e.ciphertext, e.iv, e.tag, Date.now()); return { connected: true, login: me.login };
  }
  const disconnect = async (u) => { await db.run('DELETE FROM user_secrets WHERE user_id=? AND name=?', u, 'github'); return { connected: false }; };

  /** Pushes every file of the workspace as one commit; creates the repository when it does not exist. */
  async function push(t, ws, { repo, message, branch, private: priv }) {
    const me = await gh(t, 'GET', '/user'); let [owner, name] = String(repo || '').includes('/') ? String(repo).split('/') : [me.login, repo];
    name = String(name || '').trim().replace(/\.git$/, ''); if (!/^[\w.-]{1,100}$/.test(name)) throw new Error('Give a repository name (letters, digits, - _ .).');
    let r, created = false; try { r = await gh(t, 'GET', `/repos/${owner}/${name}`); } catch (e) { if (e.status !== 404) throw e; if (owner !== me.login) throw new Error(`Repository ${owner}/${name} was not found.`); r = await gh(t, 'POST', '/user/repos', { name, private: priv !== false && priv !== 'false', auto_init: true, description: 'Built with MAXMIND AI' }); created = true; }
    const br = branch || r.default_branch || 'main'; const files = (await ws.list()).filter((f) => !/(^|\/)(\.git|node_modules)\//.test(f.path));
    if (!files.length) throw new Error('The project has no files to push.'); if (files.length > 2000) throw new Error('Too many files (over 2000).');
    let head; for (let i = 0; i < 5; i++) { try { head = await gh(t, 'GET', `/repos/${owner}/${name}/git/ref/heads/${encodeURIComponent(br)}`); break; } catch (e) { if (e.status !== 404 && e.status !== 409) throw e; if (!created) break; await new Promise((x) => setTimeout(x, 1500)); } }
    const tree = []; let bytes = 0;
    for (const f of files) { const b = await ws.raw(f.path); bytes += b.length; if (bytes > 80 * 1048576) throw new Error('The project is larger than 80 MB.'); const blob = await gh(t, 'POST', `/repos/${owner}/${name}/git/blobs`, { content: b.toString('base64'), encoding: 'base64' }); tree.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.sha }); }
    const tr = await gh(t, 'POST', `/repos/${owner}/${name}/git/trees`, { tree });
    const c = await gh(t, 'POST', `/repos/${owner}/${name}/git/commits`, { message: String(message || 'Update from MAXMIND AI').slice(0, 2000), tree: tr.sha, parents: head ? [head.object.sha] : [] });
    if (head) await gh(t, 'PATCH', `/repos/${owner}/${name}/git/refs/heads/${encodeURIComponent(br)}`, { sha: c.sha, force: false }); else await gh(t, 'POST', `/repos/${owner}/${name}/git/refs`, { ref: 'refs/heads/' + br, sha: c.sha });
    return `Pushed ${files.length} files to https://github.com/${owner}/${name}/tree/${br} (commit ${c.sha.slice(0, 7)})${created ? '. The repository was created ' + (r.private ? 'as private.' : 'as public.') : '.'}`;
  }
  /** Agent tools, offered only when the user linked GitHub. Every call asks first unless the mode is full auto. */
  async function tools(u, ws) {
    const t = await token(u); if (!t) return [];
    return [
      { full: 'github__repos', description: 'List the user\'s GitHub repositories (most recently pushed first).', inputSchema: { type: 'object', properties: {} }, call: async () => ({ text: (await gh(t, 'GET', '/user/repos?sort=pushed&per_page=50')).map((x) => `${x.full_name}${x.private ? ' (private)' : ''} ${x.html_url}`).join('\n') || '(no repositories)' }) },
      { full: 'github__push', description: 'Upload ALL project files to a GitHub repository as one commit (creates the repository, private by default, if it does not exist). Overwrites the branch content with the project.', inputSchema: { type: 'object', properties: { repo: { type: 'string', description: 'name or owner/name' }, message: { type: 'string' }, branch: { type: 'string' }, private: { type: 'boolean' } }, required: ['repo'] }, call: async (a) => ({ text: await push(t, ws, a) }) }
    ];
  }
  return { status, connect, disconnect, tools, push: async (u, ws, a) => push((await token(u)) || fail('Link GitHub first.'), ws, a) };
}
module.exports = { createGithub };
