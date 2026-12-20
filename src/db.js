'use strict';
/**
 * Async storage layer. One API, two engines:
 *   - SQLite (node:sqlite) for local installs and tests (file or :memory:)
 *   - Postgres (pg) for serverless/cloud (Vercel + Neon, Supabase, any Postgres)
 * Services write SQL in the SQLite dialect with `?` placeholders; the Postgres engine translates it.
 * API: { dialect, ephemeral, ready, get, all, run, tx, id, close, sql: { dayBucket } }
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const V1 = `
CREATE TABLE users(id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, must_change_password INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, last_login_at INTEGER);
CREATE TABLE sessions(id_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, csrf TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, ip TEXT, ua TEXT);
CREATE INDEX idx_sessions_user ON sessions(user_id);
CREATE TABLE user_settings(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, json TEXT NOT NULL DEFAULT '{}');
CREATE TABLE providers(id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, base_url TEXT NOT NULL, protocol TEXT NOT NULL, classification TEXT DEFAULT 'UNKNOWN', created_at INTEGER NOT NULL, PRIMARY KEY(user_id,id));
CREATE TABLE connections(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, provider_id TEXT NOT NULL, name TEXT NOT NULL, key_mask TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'UNKNOWN', provider_health TEXT NOT NULL DEFAULT 'UNKNOWN', detection TEXT, last_error TEXT, created_at INTEGER NOT NULL, last_validated_at INTEGER, last_health_at INTEGER);
CREATE INDEX idx_conn_user ON connections(user_id);
CREATE TABLE provider_credentials(connection_id TEXT PRIMARY KEY REFERENCES connections(id) ON DELETE CASCADE, ciphertext TEXT NOT NULL, iv TEXT NOT NULL, tag TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1);
CREATE TABLE ai_models(id TEXT PRIMARY KEY, connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE, model_id TEXT NOT NULL, name TEXT, kind TEXT, kind_source TEXT, context_window INTEGER,
  input_modalities TEXT, output_modalities TEXT, pricing TEXT, discovered_at INTEGER NOT NULL, UNIQUE(connection_id, model_id));
CREATE INDEX idx_models_conn ON ai_models(connection_id);
CREATE TABLE model_capabilities(model_pk TEXT PRIMARY KEY REFERENCES ai_models(id) ON DELETE CASCADE, json TEXT NOT NULL);
CREATE TABLE model_health(model_pk TEXT PRIMARY KEY REFERENCES ai_models(id) ON DELETE CASCADE, state TEXT NOT NULL, latency_ms INTEGER, http_status INTEGER, error TEXT, checked_at INTEGER NOT NULL);
CREATE TABLE model_profiles(model_pk TEXT PRIMARY KEY REFERENCES ai_models(id) ON DELETE CASCADE, enabled INTEGER NOT NULL DEFAULT 0, json TEXT NOT NULL DEFAULT '{}');
CREATE TABLE agents(id TEXT PRIMARY KEY, name TEXT NOT NULL, requires TEXT NOT NULL);
CREATE TABLE agent_health(user_id TEXT NOT NULL, agent_id TEXT NOT NULL, state TEXT NOT NULL, detail TEXT, checked_at INTEGER NOT NULL, PRIMARY KEY(user_id, agent_id));
CREATE TABLE chats(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL, pinned INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0, summary TEXT NOT NULL DEFAULT '', summary_upto INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX idx_chats_user ON chats(user_id, updated_at);
CREATE TABLE messages(id TEXT PRIMARY KEY, chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE, seq INTEGER NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, meta TEXT, created_at INTEGER NOT NULL);
CREATE INDEX idx_messages_chat ON messages(chat_id, seq);
CREATE TABLE attachments(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, chat_id TEXT, message_id TEXT, name TEXT NOT NULL, mime TEXT NOT NULL, kind TEXT NOT NULL, size INTEGER NOT NULL, path TEXT NOT NULL, text_tokens INTEGER, created_at INTEGER NOT NULL);
CREATE TABLE memories(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, content TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'user', created_at INTEGER NOT NULL);
CREATE TABLE token_usage(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, chat_id TEXT, message_id TEXT, input_tokens INTEGER, output_tokens INTEGER, total_tokens INTEGER, est_cost REAL, cache_hit INTEGER NOT NULL DEFAULT 0, compression_pct INTEGER, team_calls INTEGER, models INTEGER, measured INTEGER NOT NULL, latency_ms INTEGER, created_at INTEGER NOT NULL);
CREATE INDEX idx_tu_user ON token_usage(user_id, created_at);
CREATE TABLE model_usage(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, model_pk TEXT, connection_id TEXT, chat_id TEXT, role TEXT, status TEXT NOT NULL, latency_ms INTEGER, input_tokens INTEGER, output_tokens INTEGER, measured INTEGER, error TEXT, created_at INTEGER NOT NULL);
CREATE INDEX idx_mu_model ON model_usage(model_pk, created_at);
CREATE INDEX idx_mu_user ON model_usage(user_id, created_at);
CREATE TABLE routing_decisions(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, chat_id TEXT, message_id TEXT, json TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE team_runs(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, chat_id TEXT, message_id TEXT, strategy TEXT, steps TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE cache_entries(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, signature TEXT NOT NULL, query TEXT NOT NULL, query_norm TEXT NOT NULL, answer TEXT NOT NULL, model_pks TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, hits INTEGER NOT NULL DEFAULT 0);
CREATE INDEX idx_cache_user ON cache_entries(user_id, signature);
CREATE TABLE audit_log(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, event TEXT NOT NULL, detail TEXT, ip TEXT, created_at INTEGER NOT NULL);
CREATE INDEX idx_audit_user ON audit_log(user_id, created_at);
`;
const V2 = `
CREATE TABLE pending_previews(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, def_json TEXT NOT NULL, models_json TEXT NOT NULL, health_json TEXT, detection_json TEXT,
  key_ciphertext TEXT NOT NULL, key_iv TEXT NOT NULL, key_tag TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE INDEX idx_pending_user ON pending_previews(user_id);
CREATE TABLE login_attempts(key TEXT PRIMARY KEY, n INTEGER NOT NULL, until_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE attachment_blobs(id TEXT PRIMARY KEY REFERENCES attachments(id) ON DELETE CASCADE, data BLOB NOT NULL, text TEXT);
CREATE TABLE token_calibration(model_pk TEXT PRIMARY KEY, ratio REAL NOT NULL, n INTEGER NOT NULL, updated_at INTEGER NOT NULL);
ALTER TABLE token_usage ADD COLUMN cached_tokens INTEGER;
ALTER TABLE token_usage ADD COLUMN original_tokens INTEGER;
ALTER TABLE token_usage ADD COLUMN saved_tokens INTEGER;
ALTER TABLE token_usage ADD COLUMN output_budget INTEGER;
`;
const V4 = `
CREATE TABLE user_secrets(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, label TEXT, ct TEXT NOT NULL, iv TEXT NOT NULL, tag TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(user_id, name));
`;
const V3 = `
CREATE TABLE code_projects(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL, kind TEXT NOT NULL, root TEXT, notes TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX idx_code_user ON code_projects(user_id, updated_at);
CREATE TABLE code_files(project_id TEXT NOT NULL REFERENCES code_projects(id) ON DELETE CASCADE, path TEXT NOT NULL, content TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(project_id, path));
CREATE TABLE code_messages(id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES code_projects(id) ON DELETE CASCADE, seq INTEGER NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX idx_code_msgs ON code_messages(project_id, seq);
CREATE TABLE skills(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', content TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, source TEXT NOT NULL DEFAULT 'user', chat_id TEXT REFERENCES chats(id) ON DELETE CASCADE, updated_at INTEGER NOT NULL);
CREATE INDEX idx_skills_user ON skills(user_id);
CREATE TABLE plugins(id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, command TEXT NOT NULL, env_ct TEXT, env_iv TEXT, env_tag TEXT, enabled INTEGER NOT NULL DEFAULT 1);
`;
const MIGRATIONS = [{ version: 1, name: 'initial', sql: V1 }, { version: 2, name: 'serverless_state_and_token_engine_v3', sql: V2 }, { version: 3, name: 'code_skills_plugins', sql: V3 }, { version: 4, name: 'user_secrets', sql: V4 }];

/** SQLite DDL -> Postgres DDL (ms timestamps need BIGINT; blobs are BYTEA). */
const pgDDL = (sql) => sql.replace(/INTEGER PRIMARY KEY AUTOINCREMENT/g, 'BIGSERIAL PRIMARY KEY').replace(/\bINTEGER\b/g, 'BIGINT').replace(/\bREAL\b/g, 'DOUBLE PRECISION').replace(/\bBLOB\b/g, 'BYTEA');
const statements = (sql) => sql.split(/;\s*\n/).map((s) => s.trim().replace(/;$/, '')).filter(Boolean);

/** SQLite-dialect query -> Postgres: ? -> $n (outside quotes), INSERT OR IGNORE, case-insensitive LIKE. */
function toPg(sql) {
  let out = '', n = 0, q = null;
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    if (q) { out += c; if (c === q) q = null; continue; }
    if (c === "'" || c === '"') { q = c; out += c; continue; }
    out += c === '?' ? '$' + (++n) : c;
  }
  if (/^\s*INSERT\s+OR\s+IGNORE\s+INTO/i.test(out)) out = out.replace(/^\s*INSERT\s+OR\s+IGNORE\s+INTO/i, 'INSERT INTO') + ' ON CONFLICT DO NOTHING';
  return out.replace(/\bLIKE\b/g, 'ILIKE');
}

function sqliteEngine(file) {
  const { DatabaseSync } = require('node:sqlite');
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
  let lock = Promise.resolve();
  const exclusive = (fn) => { const p = lock.then(fn, fn); lock = p.then(() => {}, () => {}); return p; };
  const q = {
    get: async (sql, ...p) => db.prepare(sql).get(...p),
    all: async (sql, ...p) => db.prepare(sql).all(...p),
    run: async (sql, ...p) => { const r = db.prepare(sql).run(...p); return { changes: Number(r.changes) }; }
  };
  const guarded = {}; for (const k of Object.keys(q)) guarded[k] = (...a) => exclusive(() => q[k](...a));
  return {
    dialect: 'sqlite', ...guarded,
    exec: async (sql) => db.exec(sql),
    tx: (fn) => exclusive(async () => { db.exec('BEGIN'); try { const r = await fn(q); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } }),
    migrate: async () => {
      db.exec('CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, name TEXT, applied_at INTEGER)');
      const done = new Set(db.prepare('SELECT version FROM schema_migrations').all().map((r) => r.version));
      for (const m of MIGRATIONS) if (!done.has(m.version)) {
        db.exec('BEGIN'); try { for (const s of statements(m.sql)) db.exec(s); db.prepare('INSERT INTO schema_migrations VALUES(?,?,?)').run(m.version, m.name, Date.now()); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
      }
    },
    close: async () => db.close(),
    dayBucket: (col) => `strftime('%Y-%m-%d', ${col}/1000, 'unixepoch')`
  };
}

function postgresEngine(url) {
  const pg = require('pg');
  pg.types.setTypeParser(20, (v) => (v == null ? null : Number(v)));
  pg.types.setTypeParser(1700, (v) => (v == null ? null : parseFloat(v)));
  const pool = new pg.Pool({ connectionString: url, max: Number(process.env.DB_POOL_MAX || 5), idleTimeoutMillis: 10000, allowExitOnIdle: true });
  try { const { attachDatabasePool } = require('@vercel/functions'); if (process.env.VERCEL && attachDatabasePool) attachDatabasePool(pool); } catch { /* optional */ }
  const make = (c) => ({
    get: async (sql, ...p) => (await c.query(toPg(sql), p)).rows[0],
    all: async (sql, ...p) => (await c.query(toPg(sql), p)).rows,
    run: async (sql, ...p) => ({ changes: (await c.query(toPg(sql), p)).rowCount || 0 })
  });
  const tx = async (fn) => { const c = await pool.connect(); try { await c.query('BEGIN'); const r = await fn(make(c)); await c.query('COMMIT'); return r; } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); } };
  return {
    dialect: 'postgres', ...make(pool), tx,
    migrate: () => tx(async (t) => {
      await t.run('SELECT pg_advisory_xact_lock(4207011)');
      await t.run('CREATE TABLE IF NOT EXISTS schema_migrations(version BIGINT PRIMARY KEY, name TEXT, applied_at BIGINT)');
      const done = new Set((await t.all('SELECT version FROM schema_migrations')).map((r) => Number(r.version)));
      for (const m of MIGRATIONS) if (!done.has(m.version)) { for (const s of statements(pgDDL(m.sql))) await t.run(s); await t.run('INSERT INTO schema_migrations VALUES(?,?,?)', m.version, m.name, Date.now()); }
    }),
    close: () => pool.end(),
    dayBucket: (col) => `to_char(to_timestamp(${col}/1000.0) AT TIME ZONE 'UTC', 'YYYY-MM-DD')`
  };
}

/** opts: string (sqlite path / ':memory:' / postgres URL) or { url, ephemeral } */
function openDb(opts) {
  const o = typeof opts === 'string' ? { url: opts } : (opts || {});
  const url = String(o.url || ':memory:');
  const isPg = /^postgres(ql)?:\/\//i.test(url);
  const e = isPg ? postgresEngine(url) : sqliteEngine(url);
  const ready = e.migrate();
  ready.catch(() => {}); // surfaced by the first query that awaits `ready`
  const wait = (fn) => async (...a) => { await ready; return fn(...a); };
  return {
    dialect: e.dialect, ephemeral: !!o.ephemeral, ready,
    get: wait(e.get), all: wait(e.all), run: wait(e.run), tx: wait(e.tx),
    id: () => crypto.randomUUID(),
    close: async () => { await ready.catch(() => {}); return e.close(); },
    sql: { dayBucket: e.dayBucket }
  };
}
module.exports = { openDb, MIGRATIONS, toPg, pgDDL };
