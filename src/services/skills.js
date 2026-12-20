'use strict';
const { MaxMindError } = require('@maxmind-ai/core');
const TE = require('@maxmind-ai/token-engine');
/** Skills: reusable instructions. source 'user' (written by the user or saved by the agent) or 'auto' (learned from one chat, always loaded in it). */
function createSkills({ db }) {
  const pub = (r) => ({ id: r.id, name: r.name, description: r.description, content: r.content, enabled: !!r.enabled, source: r.source, chatId: r.chat_id, updatedAt: r.updated_at });
  const slug = (s) => String(s || '').trim().replace(/^\//, '').replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-|-$/g, '').slice(0, 50);
  const err = (m, s = 400) => { throw new MaxMindError(s === 404 ? 'NOT_FOUND' : 'BAD_SKILL', m, { status: s }); };
  async function list(u) { return (await db.all('SELECT * FROM skills WHERE user_id=? ORDER BY updated_at DESC LIMIT 300', u)).map(pub); }
  async function save(u, { id, name, description = '', content, enabled = true, source = 'user', chatId = null }) {
    content = String(content || '').trim().slice(0, 40000); const fm = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/); // SKILL.md front matter
    if (fm) { const g = (k) => ((fm[1].match(new RegExp('^' + k + ':\\s*(.+)$', 'm')) || [])[1] || '').replace(/^["']|["']$/g, ''); name = name || g('name'); description = description || g('description'); content = content.slice(fm[0].length).trim(); }
    name = slug(name); description = String(description || '').trim().slice(0, 500); if (!name || !content) err('A skill needs a name and content.');
    const old = id ? await db.get('SELECT id FROM skills WHERE id=? AND user_id=?', id, u) : chatId ? await db.get('SELECT id FROM skills WHERE user_id=? AND chat_id=?', u, chatId) : await db.get("SELECT id FROM skills WHERE user_id=? AND name=? AND source='user'", u, name);
    if (id && !old) err('Skill not found.', 404); const sid = old ? old.id : db.id();
    if (old) await db.run('UPDATE skills SET name=?,description=?,content=?,enabled=?,updated_at=? WHERE id=?', name, description, content, enabled ? 1 : 0, Date.now(), sid);
    else await db.run('INSERT INTO skills(id,user_id,name,description,content,enabled,source,chat_id,updated_at) VALUES(?,?,?,?,?,?,?,?,?)', sid, u, name, description, content, enabled ? 1 : 0, source, chatId, Date.now());
    return pub(await db.get('SELECT * FROM skills WHERE id=?', sid));
  }
  async function remove(u, id) { if (!(await db.run('DELETE FROM skills WHERE id=? AND user_id=?', id, u)).changes) err('Skill not found.', 404); return { ok: true }; }
  /** Text block for a normal chat turn: this chat's own learned skill + the best matching enabled skills (or an explicit /name). */
  async function blockFor(u, text, chatId) {
    const all = (await list(u)).filter((s) => s.enabled); const picked = all.filter((s) => s.source === 'auto' && s.chatId === chatId);
    const q = new Set(TE.terms(text)); const explicit = (text.match(/(?:^|\s)\/([\p{L}\p{N}_-]+)/gu) || []).map((x) => x.trim().slice(1).toLowerCase());
    const score = (s) => explicit.includes(s.name.toLowerCase()) ? 99 : new Set(TE.terms(s.name.replace(/[-_]/g, ' ') + ' ' + s.description).filter((w) => q.has(w))).size;
    picked.push(...all.filter((s) => s.source !== 'auto').map((s) => ({ s, v: score(s) })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v).slice(0, 2).map((x) => x.s));
    return { block: picked.length ? '[Skills to apply]\n' + picked.map((s) => `## ${s.name}\n${s.content.slice(0, 8000)}`).join('\n\n') : '', names: picked.map((s) => s.name) };
  }
  return { list, save, remove, blockFor };
}
module.exports = { createSkills };
