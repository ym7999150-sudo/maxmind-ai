'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const TE = require('@maxmind-ai/token-engine');
const P = require('@maxmind-ai/providers');

const conv = (n, fill = 60) => Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `${i % 2 ? 'A' : 'Q'}${i} ${i % 6 === 0 ? 'postgres index tuning' : 'pasta sauce recipe'} ` + 'word '.repeat(fill) }));

test('token engine v3: cache-friendly context keeps a byte-identical prefix between compactions', () => {
  const h = conv(10); const opts = { summary: '', query: 'next question', systemTokens: 200, userTokens: 20, budget: { maxInputTokens: 8000 } };
  const a = TE.buildContext({ ...opts, history: h });
  const b = TE.buildContext({ ...opts, history: [...h, { role: 'user', content: 'Q10 hi' }, { role: 'assistant', content: 'A10 hello' }] });
  assert.equal(a.stats.cacheFriendly, true);
  assert.deepEqual(b.messages.slice(0, a.messages.length).map((m) => m.content), a.messages.map((m) => m.content), 'old turns are not re-compressed or shifted');
  assert.equal(a.retrievedBlock, null);
  // retrieval from summarized messages goes to retrievedBlock, never into the prefix
  const c = TE.buildContext({ ...opts, history: h.slice(-2), archive: conv(30), query: 'postgres index tuning again' });
  assert.match(c.retrievedBlock, /postgres index tuning/); assert.ok(!c.messages.some((m) => /Relevant earlier/.test(m.content)));
  assert.ok(c.stats.sentTokens < c.stats.originalTokens);
  // budget is always respected
  const d = TE.buildContext({ ...opts, history: conv(80, 200), budget: { maxInputTokens: 3000 } });
  assert.ok(d.stats.sentTokens <= 3000 - 220); for (let i = 1; i < d.messages.length; i++) assert.notEqual(d.messages[i].role, d.messages[i - 1].role);
});

test('token engine v3: compaction happens in large steps (append-only in between)', () => {
  const small = TE.planCompaction({ history: conv(6), maxInputTokens: 6000, keepLast: 4 }); assert.equal(small.compact, false);
  const big = TE.planCompaction({ history: conv(60, 120), maxInputTokens: 6000, keepLast: 4 });
  assert.equal(big.compact, true); assert.ok(big.foldCount > 10, 'folds many turns at once');
  const rest = conv(60, 120).slice(big.foldCount); assert.equal(rest[0].role, 'user', 'tail starts at a user turn');
  assert.ok(rest.reduce((a, m) => a + TE.msgTokens(m), 0) <= 0.4 * 6000 + 400);
  assert.equal(TE.planCompaction({ history: conv(60, 120), maxInputTokens: 6000, keepLast: 4, cacheFriendly: false }).foldCount, 52, 'legacy sliding window available');
});

test('token engine v3: similarity guards (numbers, negation, question type) and Arabic stemming', () => {
  assert.equal(TE.similarity('What is the capital of France?', 'what is the capital of france'), 1);
  assert.ok(TE.similarity('How much is 15 times 4?', 'How much is 15 times 5?') <= 0.5, 'different numbers never share an answer');
  assert.ok(TE.similarity('Is coffee healthy?', 'Is coffee not healthy?') <= 0.6, 'negation flips meaning');
  assert.ok(TE.similarity('Why is the sky blue?', 'What is the sky blue?') <= 0.7, 'question type matters');
  assert.ok(TE.similarity('ما هي فوائد القهوة', 'ما فوائد قهوة') > 0.6, 'Arabic article/inflection tolerant');
  assert.ok(TE.similarity('capital of France', 'best pasta recipe') < 0.2);
});

test('token engine v3: compression is lossless for JSON, strips history comments, collapses repeats', () => {
  const j = '{\n  "a": 1,\n  "b": [1, 2, 3]\n}'; assert.equal(TE.compressText(j, 0, { history: true }), '{"a":1,"b":[1,2,3]}');
  const code = '```js\n// helper\nconst a = "http://x"; // keep url\n/* block */\nfunction f() { return a; }\n```';
  const out = TE.compressText(code, 0, { history: true }); assert.ok(!/helper|block/.test(out)); assert.match(out, /http:\/\/x/);
  assert.match(TE.compressText(Array(6).fill('same line').join('\n'), 0, { history: true }), /same line \(×6\)/);
  assert.equal(TE.compressText('keep // this', 0), 'keep // this', 'current message untouched beyond whitespace');
});

test('token engine v3: summary keeps constraints and facts; estimates, calibration, budgets, money', () => {
  const s = TE.extendSummary('', [{ role: 'user', content: 'Build an API. It must use port 8080 and never log passwords. Thanks a lot for the help today.' }]);
  assert.match(s, /8080/); assert.match(s, /^U:/);
  assert.ok(TE.estimateTokens('hello world') <= 3 && TE.estimateTokens('مرحبا بكم في التطبيق') >= 4);
  assert.equal(TE.estimateTokens('x'.repeat(430), { ratio: 2 }), 2 * TE.estimateTokens('x'.repeat(430)));
  let c = null; for (let i = 0; i < 20; i++) c = TE.updateCalibration(c, 1000, 1300) || c; assert.ok(Math.abs(c.ratio - 1.3) < 0.01);
  assert.equal(TE.updateCalibration(null, 10, 12), null, 'tiny samples ignored');
  assert.equal(TE.adaptiveMaxTokens({ complexity: 'simple', type: 'chat' }, 4000), 700); assert.equal(TE.adaptiveMaxTokens({ complexity: 'complex' }, 4000), 4000); assert.equal(TE.adaptiveMaxTokens({ complexity: 'simple' }, 300), 300);
  assert.equal(TE.conciseHint({ complexity: 'simple' }, 'en'), TE.conciseHint({ complexity: 'complex' }, 'en'), 'static hint never breaks the cached system prefix');
  assert.equal(TE.draftAgreement('The answer is 42 because of X.', 'The answer is 42 because of X.'), 1); assert.ok(TE.draftAgreement('Use Postgres with an index.', 'Bake the pasta for 20 minutes.') < 0.3);
  assert.equal(TE.estimateCost({ input: 1e6, output: 0, cachedInput: 5e5 }, { inputPer1M: 2, cachedInputPer1M: 0.2, outputPer1M: 8 }), 1.1);
  assert.deepEqual(TE.savingsSummary({ originalTokens: 1000, sentTokens: 250, cachedInput: 100 }), { savedTokens: 750, savedPct: 75, cacheSavedTokens: 100, estSavedCost: null });
  assert.equal(TE.imageTokens({ width: 1024, height: 1024, provider: 'openai' }), 765); assert.equal(TE.imageTokens({ width: 300, height: 300, provider: 'gemini' }), 258);
  assert.deepEqual(TE.recommendImageSize({ width: 4000, height: 3000 }).width <= 1568, true);
});

test('token engine v3: performance budgets', () => {
  const h = conv(500, 40); let t = performance.now(); TE.buildContext({ history: h, query: 'postgres', systemTokens: 100, userTokens: 10, budget: { maxInputTokens: 6000 } }); assert.ok(performance.now() - t < 250, 'buildContext 500 msgs');
  const entries = Array.from({ length: 200 }, (_, i) => ({ query: `question number ${i} about topic ${i % 17}`, queryNorm: 'x', expiresAt: Date.now() + 1e6 }));
  t = performance.now(); TE.findCached(entries, 'question about topic 3'); assert.ok(performance.now() - t < 150, 'findCached 200 entries');
  const doc = Array.from({ length: 2000 }, (_, i) => `Paragraph ${i} ${i === 1500 ? 'the secret launch code is mentioned here' : 'lorem ipsum dolor sit amet consectetur'}`).join('\n\n');
  t = performance.now(); const sel = TE.selectDocumentChunks(doc, 'secret launch code', 400); assert.ok(performance.now() - t < 600); assert.match(sel.text, /secret launch code/);
});

const serve = (handler) => new Promise((r) => { const s = http.createServer(handler); s.listen(0, '127.0.0.1', () => r({ url: `http://127.0.0.1:${s.address().port}`, close: () => new Promise((x) => s.close(x)) })); });

test('providers: Anthropic cache_control breakpoints + cache usage; OpenAI/DeepSeek/Gemini cached-token parsing', async () => {
  const bodies = []; const srv = await serve((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { const j = JSON.parse(b || '{}'); bodies.push(j); res.writeHead(200);
    if (req.url.includes('/messages')) return res.end(JSON.stringify({ content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 10, cache_read_input_tokens: 900, cache_creation_input_tokens: 50, output_tokens: 5 } }));
    if (req.url.includes('generateContent')) return res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }], usageMetadata: { promptTokenCount: 100, cachedContentTokenCount: 60, totalTokenCount: 110 } }));
    return res.end(JSON.stringify({ choices: [{ message: { content: 'ok' } }], usage: { prompt_tokens: 100, completion_tokens: 3, prompt_tokens_details: { cached_tokens: 64 } } })); }); });
  const long = 'context '.repeat(800);
  const A = await P.adapters.anthropic.chat({ baseUrl: srv.url + '/v1', apiKey: 'k', allowInsecureLocal: true }, { model: 'm', system: 'sys', messages: [{ role: 'user', content: long }, { role: 'assistant', content: 'noted' }, { role: 'user', content: 'q' }], cache: { enabled: true } });
  const ab = bodies.pop(); assert.equal(ab.system[0].cache_control.type, 'ephemeral'); assert.equal(ab.messages[1].content[0].cache_control.type, 'ephemeral'); assert.equal(typeof ab.messages[2].content, 'string');
  assert.deepEqual([A.usage.input, A.usage.cachedInput, A.usage.cacheWrite, A.usage.output], [960, 900, 50, 5]);
  await P.adapters.anthropic.chat({ baseUrl: srv.url + '/v1', apiKey: 'k', allowInsecureLocal: true }, { model: 'm', system: 'sys', messages: [{ role: 'user', content: 'q' }], cache: { enabled: false } });
  assert.equal(typeof bodies.pop().system, 'string', 'caching can be switched off');
  const O = await P.adapters['openai-compatible'].chat({ baseUrl: srv.url + '/v1', apiKey: 'k', allowInsecureLocal: true }, { model: 'm', messages: [{ role: 'user', content: 'q' }], cache: { key: 'abc' } });
  assert.equal(O.usage.cachedInput, 64); assert.equal(bodies.pop().prompt_cache_key, undefined, 'prompt_cache_key only for api.openai.com');
  const G = await P.adapters.gemini.chat({ baseUrl: srv.url + '/v1beta', apiKey: 'AIzaX', allowInsecureLocal: true }, { model: 'g', messages: [{ role: 'user', content: 'q' }] });
  assert.equal(G.usage.cachedInput, 60); await srv.close();
});
