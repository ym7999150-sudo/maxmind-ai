'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { toPg, pgDDL, openDb } = require('../src/db');
const { loadEnv } = require('../src/env');
const { createApp } = require('../src/app');
const { createHandler } = require('../api');
const { fakeProvider, client } = require('./helpers');

const secrets = () => ({ ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64'), AUTH_SECRET: crypto.randomBytes(40).toString('base64url') });
const listen = (app) => new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r({ base: `http://127.0.0.1:${s.address().port}`, close: () => new Promise((x) => s.close(x)) })); });

test('storage: SQLite-dialect SQL is translated for Postgres; DDL maps types', () => {
  assert.equal(toPg('SELECT * FROM t WHERE a=? AND b=?'), 'SELECT * FROM t WHERE a=$1 AND b=$2');
  assert.equal(toPg("SELECT '?' x, a FROM t WHERE b=? AND c='it''s ?'"), "SELECT '?' x, a FROM t WHERE b=$1 AND c='it''s ?'");
  assert.equal(toPg('INSERT OR IGNORE INTO t(a) VALUES(?)'), 'INSERT INTO t(a) VALUES($1) ON CONFLICT DO NOTHING');
  assert.match(toPg('SELECT 1 FROM chats WHERE title LIKE ?'), /ILIKE \$1/);
  assert.equal(pgDDL('id INTEGER PRIMARY KEY AUTOINCREMENT, n INTEGER, c REAL, d BLOB'), 'id BIGSERIAL PRIMARY KEY, n BIGINT, c DOUBLE PRECISION, d BYTEA');
});

test('storage: async SQLite engine — tx rollback, blobs, day buckets', async () => {
  const db = openDb(':memory:'); await db.ready;
  await db.run('INSERT INTO users(id,username,password_hash,created_at) VALUES(?,?,?,?)', 'u', 'x', 'h', Date.now());
  await assert.rejects(db.tx(async (t) => { await t.run('INSERT INTO memories(id,user_id,content,created_at) VALUES(?,?,?,?)', 'm1', 'u', 'a', 1); throw new Error('boom'); }));
  assert.equal((await db.get('SELECT COUNT(*) n FROM memories')).n, 0, 'rolled back');
  await db.run('INSERT INTO attachments(id,user_id,name,mime,kind,size,path,created_at) VALUES(?,?,?,?,?,?,?,?)', 'f', 'u', 'a.png', 'image/png', 'image', 3, 'db', 1);
  await db.run('INSERT INTO attachment_blobs(id,data,text) VALUES(?,?,?)', 'f', Buffer.from([1, 2, 3]), null);
  assert.deepEqual([...Buffer.from((await db.get('SELECT data FROM attachment_blobs WHERE id=?', 'f')).data)], [1, 2, 3]);
  assert.equal((await db.get(`SELECT ${db.sql.dayBucket('?')} d`, Date.UTC(2026, 11, 20, 12))).d, '2026-12-20');
  await db.close();
});

test('serverless: missing secrets → bilingual setup page + JSON 503, never a crash', async () => {
  const h = createHandler({ ENCRYPTION_KEY: '', AUTH_SECRET: '', VERCEL: '1' });
  const call = (url) => new Promise((resolve) => { const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { resolve({ status: this.statusCode, body: String(b), headers: this.headers }); } }; h({ url }, res); });
  const page = await call('/'); assert.equal(page.status, 503); assert.match(page.body, /ENCRYPTION_KEY=[A-Za-z0-9+/=]{40,}/); assert.match(page.body, /إعداد/);
  const api = await call('/api/meta'); assert.equal(JSON.parse(api.body).error.code, 'SETUP_REQUIRED');
});

test('serverless: no database attached → ephemeral SQLite reported by /api/meta; uploads capped', async () => {
  const cfg = loadEnv({ overrides: { ...secrets(), VERCEL: '1', DATABASE_URL: '', POSTGRES_URL: '', NEON_DATABASE_URL: '', MAX_UPLOAD_MB: '10' } });
  assert.equal(cfg.serverless, true); assert.equal(cfg.db.ephemeral, true); assert.equal(cfg.maxUploadBytes, 3 * 1048576); assert.equal(cfg.cookieSecure, true);
  cfg.db.url = ':memory:'; const a = createApp(cfg); await a.ready; const s = await listen(a.app);
  const meta = await (await fetch(s.base + '/api/meta')).json();
  assert.deepEqual([meta.serverless, meta.storage.ephemeral, meta.features.maxcoderLocal], [true, true, false]);
  const st = a.ctx.trainer.serviceInfo(); assert.equal(st.available, false);
  await s.close(); await a.close();
});

test('serverless: state lives in the DB — preview saved by another instance, lockout survives restarts', async () => {
  const file = path.join(os.tmpdir(), `mm-sl-${crypto.randomBytes(4).toString('hex')}.db`); const env = { ...secrets(), DATABASE_URL: 'file:' + file, ALLOW_INSECURE_LOCAL: '1', MAXCODER_FALLBACK: '0', MAXMIND_LOGIN: 'on' };
  const A = createApp(loadEnv({ overrides: env })); const B = createApp(loadEnv({ overrides: env })); await A.ready; await B.ready;
  const sa = await listen(A.app), sb = await listen(B.app); const fp = await fakeProvider();
  try {
    const ca = client(sa.base); await ca.login(); await ca.post('/api/auth/change-password', { currentPassword: 'MaxMind AI 2026', newPassword: 'Str0ng-Passw0rd!' }); await ca.login('admin', 'Str0ng-Passw0rd!');
    const pv = await ca.post('/api/connections/preview', { apiKey: 'good-key', baseUrl: fp.url, providerName: 'Fake' }); assert.equal(pv.json.ok, true);
    const cb = client(sb.base); await cb.login('admin', 'Str0ng-Passw0rd!');
    const saved = await cb.post('/api/connections', { pendingId: pv.json.pendingId, name: 'X', enableModelIds: ['m-a'] }); assert.equal(saved.status, 201, JSON.stringify(saved.json));
    for (let i = 0; i < 6; i++) await client(sa.base).login('admin', 'wrong-pass-' + i);
    assert.equal((await client(sb.base).login('admin', 'Str0ng-Passw0rd!')).status, 429, 'lockout shared across instances');
  } finally { await sa.close(); await sb.close(); await fp.close(); await A.close(); await B.close(); for (const f of [file, file + '-wal', file + '-shm']) fs.rmSync(f, { force: true }); }
});
