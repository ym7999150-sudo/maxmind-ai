'use strict';
/**
 * MaxMind Token Engine v3. Everything here is LOCAL: no extra API calls, no tokens spent.
 * Token numbers produced here are ESTIMATES (flagged as such); real usage comes from provider responses,
 * and the host can learn a per-model correction factor from them (updateCalibration).
 */
const T = require('./text');
const { norm, tokenize, terms, keyTokens, canonical, negations, numbers, questionType, trigrams, cosine, jaccard, hasArabic } = T;

// ---------------------------------------------------------------- token estimation
const CJK = /[぀-ヿ㐀-鿿가-힯豈-﫿]/;
/**
 * BPE-style estimate calibrated on modern tokenizers (o200k / Claude / Gemini):
 * Latin words: common words (≤6 letters) 1 token, longer ones +1 per ~4 letters, digit groups of 3, each symbol ~1 (code is symbol-dense),
 * Arabic ~2.6 chars/token, CJK ~1 char/token, indentation runs ~1 token per 4 spaces.
 * opts.ratio: per-model correction learned from real usage (default 1).
 */
function estimateTokens(s, { ratio = 1 } = {}) {
  s = String(s || ''); if (!s) return 0;
  let n = 0;
  const re = /([A-Za-z]+)|(\d+)|([؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]+)|([ \t]{2,})|(\n+)|(\s)|(.)/gsu;
  let m;
  while ((m = re.exec(s))) {
    if (m[1]) n += m[1].length <= 6 ? 1 : 1 + Math.ceil((m[1].length - 6) / 4);
    else if (m[2]) n += Math.ceil(m[2].length / 3);
    else if (m[3]) n += Math.max(1, Math.ceil(m[3].length / 2.6));
    else if (m[4]) n += Math.ceil(m[4].length / 4);
    else if (m[5]) n += Math.ceil(m[5].length / 2);
    else if (m[6]) continue; // single spaces merge into the next token
    else n += CJK.test(m[7]) ? 1 : (m[7].codePointAt(0) > 0xFFFF ? 2 : 1);
  }
  return Math.ceil(n * (ratio > 0 ? ratio : 1));
}
/** Learn provider-tokenizer drift: EMA of measured/estimated, clamped [0.5, 2.5]. Returns null for samples too small to trust. */
const createCalibration = () => ({ ratio: 1, n: 0 });
function updateCalibration(prev, estimated, measured) {
  if (!(estimated >= 50) || !(measured >= 20)) return null;
  const r = Math.min(2.5, Math.max(0.5, measured / estimated));
  const n = ((prev && prev.n) || 0) + 1; const a = Math.max(0.15, 1 / n);
  const ratio = prev && prev.n ? prev.ratio + a * (r - prev.ratio) : r;
  return { ratio: +Math.min(2.5, Math.max(0.5, ratio)).toFixed(4), n };
}
const msgText = (m) => typeof m.content === 'string' ? m.content : (m.content || []).map((p) => p.text || '').join(' ');
const msgTokens = (m, ratio) => estimateTokens(msgText(m), { ratio }) + 4;

// ---------------------------------------------------------------- lossless / near-lossless compression
/** Whitespace squeeze outside fenced code: fewer wasted tokens, same content. */
function squeeze(text) {
  return String(text || '').split(/(```[\s\S]*?```)/g).map((part, i) => i % 2 ? part : part.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/[ \t]{2,}/g, ' ')).join('').trim();
}
/** Shorten long fenced code blocks to first/last lines (code is the most token-expensive part of old turns). */
function trimCode(text, maxLines = 14) {
  return String(text || '').replace(/```([^\n`]*)\n([\s\S]*?)```/g, (m, lang, body) => {
    const lines = body.split('\n'); if (lines.length <= maxLines) return m;
    const head = lines.slice(0, Math.ceil(maxLines * 0.6)), tail = lines.slice(-Math.floor(maxLines * 0.4));
    return '```' + lang + '\n' + head.join('\n') + `\n… [${lines.length - head.length - tail.length} lines omitted] …\n` + tail.join('\n') + '```';
  });
}
/** Re-serialize JSON (fenced ```json blocks and whole-message JSON) without whitespace. Lossless. */
function minifyJson(text) {
  const tryMin = (s) => { const t = s.trim(); if (!/^[[{]/.test(t)) return null; try { return JSON.stringify(JSON.parse(t)); } catch { return null; } };
  const whole = tryMin(String(text || '')); if (whole) return whole;
  return String(text || '').replace(/```(json|JSON|jsonc)?\n([\s\S]*?)```/g, (m, lang, body) => { const x = tryMin(body); return x ? '```json\n' + x + '\n```' : m; });
}
/** Collapse runs of identical lines into one line with a repeat count (logs, tables, pasted output). */
function dedupeLines(text) {
  const lines = String(text || '').split('\n'); const out = [];
  for (let i = 0; i < lines.length;) { let j = i + 1; while (j < lines.length && lines[j] === lines[i] && lines[i].trim()) j++; out.push(j - i > 2 ? `${lines[i]} (×${j - i})` : lines.slice(i, j).join('\n')); i = j; }
  return out.join('\n');
}
/** Strip comments from fenced code (history only). Conservative: never touches text inside string literals. */
function stripComments(code, lang = '') {
  const l = lang.toLowerCase(); const hash = /^(py|python|sh|bash|zsh|rb|ruby|yaml|yml|toml|r|perl|ps1|powershell)$/.test(l); const sql = /^(sql|lua|hs|haskell)$/.test(l); const html = /^(html|xml|svg|vue)$/.test(l);
  let out = '', i = 0, q = null;
  while (i < code.length) {
    const c = code[i], c2 = code.slice(i, i + 2);
    if (q) { out += c; if (c === '\\') { out += code[i + 1] || ''; i += 2; continue; } if (c === q) q = null; i++; continue; }
    if (c === '"' || c === "'" || c === '`') { q = c; out += c; i++; continue; }
    if (html && code.startsWith('<!--', i)) { const e = code.indexOf('-->', i + 4); i = e < 0 ? code.length : e + 3; continue; }
    if (!hash && !sql && !html && c2 === '/*') { const e = code.indexOf('*/', i + 2); i = e < 0 ? code.length : e + 2; continue; }
    if ((!hash && !sql && !html && c2 === '//' && code[i - 1] !== ':') || (hash && c === '#' && code[i + 1] !== '!') || (sql && c2 === '--')) { while (i < code.length && code[i] !== '\n') i++; continue; }
    out += c; i++;
  }
  return out.split('\n').map((x) => x.replace(/[ \t]+$/, '')).filter((x, k, a) => x.trim() || (a[k - 1] || '').trim()).join('\n');
}
/** Remove markdown decoration that carries no meaning for the model (history only). */
const plainMarkdown = (t) => t.replace(/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/gm, '').replace(/\*\*([^*\n]+)\*\*/g, '$1').replace(/__([^_\n]+)__/g, '$1').replace(/^#{1,6}\s+/gm, '');

/** Keep head and tail of a long text; for history also strip comments, minify JSON and collapse repeated lines. */
function compressText(text, maxChars, { history = false } = {}) {
  text = squeeze(text);
  if (history) {
    text = minifyJson(text);
    text = text.split(/(```[^\n`]*\n[\s\S]*?```)/g).map((part, i) => {
      if (!(i % 2)) return dedupeLines(plainMarkdown(part));
      const m = part.match(/^```([^\n`]*)\n([\s\S]*?)```$/); return m ? '```' + m[1] + '\n' + stripComments(m[2], m[1].trim()) + '```' : part;
    }).join('');
  }
  if (!maxChars || text.length <= maxChars) return text;
  text = trimCode(text); if (text.length <= maxChars) return text;
  const head = Math.floor(maxChars * 0.65), tail = Math.floor(maxChars * 0.25);
  return text.slice(0, head).trimEnd() + '\n…[trimmed ' + (text.length - head - tail) + ' chars]…\n' + text.slice(text.length - tail).trimStart();
}

// ---------------------------------------------------------------- retrieval: BM25 + MMR
/** Okapi BM25 over pre-tokenized documents. Returns one score per document. */
function bm25Scores(docs, query, { k1 = 1.2, b = 0.75 } = {}) {
  const q = [...new Set(query)]; if (!q.length || !docs.length) return docs.map(() => 0);
  const N = docs.length; const avg = docs.reduce((a, d) => a + d.length, 0) / N || 1;
  const df = new Map(); for (const d of docs) for (const w of new Set(d)) df.set(w, (df.get(w) || 0) + 1);
  return docs.map((d) => {
    if (!d.length) return 0; const tf = new Map(); for (const w of d) tf.set(w, (tf.get(w) || 0) + 1);
    let s = 0;
    for (const w of q) { const f = tf.get(w); if (!f) continue; const n = df.get(w) || 0; const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5)); s += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * d.length / avg)); }
    return s;
  });
}
/** Maximal marginal relevance: pick k items balancing relevance and novelty (sets = term sets). */
function mmr(items, k, lambda = 0.72) {
  const chosen = []; const pool = items.slice();
  while (chosen.length < k && pool.length) {
    let best = -1, bestV = -Infinity;
    for (let i = 0; i < pool.length; i++) { const red = chosen.length ? Math.max(...chosen.map((c) => jaccard(c.set, pool[i].set))) : 0; const v = lambda * pool[i].rel - (1 - lambda) * red; if (v > bestV) { bestV = v; best = i; } }
    chosen.push(pool.splice(best, 1)[0]);
  }
  return chosen;
}
/** Top-k relevant older messages (BM25 + mild recency + MMR), returned in chronological order. */
function selectRelevant(history, query, k = 3, minScore = 0.15) {
  const q = terms(query); if (!q.length || !history.length) return [];
  const toks = history.map((m) => terms(msgText(m))); const sc = bm25Scores(toks, q); const max = Math.max(...sc);
  if (!(max > 0)) return [];
  const items = sc.map((s, i) => ({ i, rel: (s / max) * (1 + 0.1 * (i / history.length)), raw: s, set: new Set(toks[i]) })).filter((x) => x.raw > 0 && x.rel >= Math.max(minScore, 0.3));
  return mmr(items, k).sort((a, b) => a.i - b.i).map((x) => history[x.i]);
}

// ---------------------------------------------------------------- semantic answer cache
/**
 * Hybrid lexical similarity in [0,1]: stemmed-term Jaccard + character-trigram cosine (robust to typos/morphology),
 * capped when the two texts differ in numbers, negation or question type (those change the answer).
 */
function similarity(a, b) {
  const ca = canonical(a), cb = canonical(b); if (!ca || !cb) return 0; if (ca === cb) return 1;
  const A = new Set(terms(a, { stop: false })), B = new Set(terms(b, { stop: false }));
  let s = 0.55 * jaccard(A, B) + 0.45 * cosine(trigrams(a), trigrams(b));
  if (numbers(a).join('|') !== numbers(b).join('|')) s = Math.min(s, 0.5);
  if ((negations(a) % 2) !== (negations(b) % 2)) s = Math.min(s, 0.6);
  const qa = questionType(a), qb = questionType(b); if (qa && qb && qa !== qb) s = Math.min(s, 0.7);
  return +s.toFixed(4);
}
function findCached(entries, query, threshold = 0.92, now = Date.now()) {
  let best = null; const qn = norm(query).trim();
  for (const e of entries) {
    if (e.expiresAt && e.expiresAt < now) continue;
    const s = e.queryNorm === qn ? 1 : similarity(e.query, query);
    if (s >= threshold && (!best || s > best.similarity)) best = { entry: e, similarity: +s.toFixed(3) };
  }
  return best;
}
/** Remove consecutive duplicate messages (prompt deduplication). */
function dedupeMessages(msgs) { const out = []; for (const m of msgs) { const p = out[out.length - 1]; if (p && p.role === m.role && msgText(p) === msgText(m)) continue; out.push(m); } return out; }

// ---------------------------------------------------------------- extractive summary v2
const CONSTRAINT = /\b(must|should|need to|needs to|don'?t|do not|never|always|required?|only|avoid|without|exactly|deadline)\b|لازم|يجب|ممنوع|ما\s?تعمل|متعمل|بدون|مطلوب|ضروري|دايما|دائما|ابدا|أبدا|فقط/i;
const FACT = /\d|https?:\/\/|`[^`]+`|\b[\w-]+\.(?:js|ts|py|json|md|sql|css|html|java|go|rs|cs|php|rb|yml|yaml)\b/i;
const sentencesOf = (t) => String(t).replace(/```[\s\S]*?```/g, ' [code] ').replace(/\s+/g, ' ').trim().split(/(?<=[.!?؟؛])\s+|\s+(?=-\s)/).map((s) => s.trim()).filter((s) => s.length >= 8);
/**
 * Extractive rolling summary (no model call): per old message, the most informative sentence(s) by TF-IDF,
 * always keeping constraints/decisions and facts (numbers, URLs, files, identifiers); near-duplicates dropped.
 * Idempotent: pass the previous summary to extend it.
 */
function extendSummary(prevSummary, oldMessages, maxChars = 1800) {
  const lines = prevSummary ? prevSummary.split('\n').filter(Boolean) : [];
  const sents = oldMessages.map((m) => sentencesOf(m.content));
  const df = new Map(); let nS = 0; for (const ss of sents) for (const s of ss) { nS++; for (const w of new Set(terms(s))) df.set(w, (df.get(w) || 0) + 1); }
  const score = (s) => { const ws = terms(s); if (!ws.length) return 0; let v = 0; for (const w of new Set(ws)) v += Math.log(1 + nS / (df.get(w) || 1)); return v / Math.sqrt(ws.length) + (CONSTRAINT.test(s) ? 2.5 : 0) + (FACT.test(s) ? 1 : 0); };
  oldMessages.forEach((m, i) => {
    const cap = m.role === 'user' ? 170 : 130; const ss = sents[i]; if (!ss.length) return;
    const ranked = ss.map((s, j) => ({ s, j, v: score(s) + (j === 0 ? 0.6 : 0) })).sort((a, b) => b.v - a.v);
    const keep = [ranked[0]]; const extra = ranked.slice(1).find((x) => CONSTRAINT.test(x.s));
    if (extra) keep.push(extra);
    let text = keep.sort((a, b) => a.j - b.j).map((x) => x.s).join(' … '); if (text.length > cap) text = text.slice(0, cap - 1).trimEnd() + '…';
    const line = `${m.role === 'user' ? 'U' : 'A'}: ${text}`;
    if (lines.slice(-6).some((l) => similarity(l, line) > 0.8)) return;
    lines.push(line);
  });
  let out = lines.join('\n');
  while (out.length > maxChars && lines.length > 4) { lines.splice(0, Math.ceil(lines.length / 6)); out = '[…earlier omitted]\n' + lines.join('\n'); }
  return out;
}

// ---------------------------------------------------------------- cache-friendly context
/**
 * Decide when to fold old turns into the summary. With cacheFriendly the conversation stays append-only and is
 * compacted in large steps (when the unsummarized tail passes compactAt × budget, fold until it is ≤ compactTo × budget),
 * so the prompt prefix is byte-identical between compactions and provider prompt caches keep hitting.
 */
function planCompaction({ history = [], maxInputTokens = 6000, keepLast = 4, ratio = 1, cacheFriendly = true, compactAt = 0.7, compactTo = 0.4 } = {}) {
  const tok = history.map((m) => msgTokens(m, ratio)); const total = tok.reduce((a, b) => a + b, 0);
  if (!cacheFriendly) { const keep = keepLast * 2; if (history.length <= keep || total < 1500) return { compact: false, foldCount: 0, keepFrom: 0 }; return { compact: true, foldCount: history.length - keep, keepFrom: history.length - keep }; }
  if (total <= compactAt * maxInputTokens || history.length <= keepLast) return { compact: false, foldCount: 0, keepFrom: 0 };
  let rest = total, fold = 0; const minKeep = Math.max(1, keepLast);
  while (fold < history.length - minKeep && rest > compactTo * maxInputTokens) { rest -= tok[fold]; fold++; }
  if (fold < history.length && history[fold].role === 'assistant' && fold < history.length - 1) fold++; // keep the tail starting at a user turn
  return { compact: fold > 0, foldCount: fold, keepFrom: fold };
}
const MSG_CAP = { user: 8000, assistant: 6000 }; // position-independent caps keep each message's compressed form stable across turns

/**
 * Build the context actually sent to the model.
 * history: unsummarized messages (chronological, EXCLUDING the new user message); archive: already-summarized messages (retrieval only).
 * cacheFriendly (default): prefix = [summary pair][history in order] (append-only between compactions); relevant archived
 * snippets come back as `retrievedBlock` for the caller to append to the NEW user message instead of shifting the prefix.
 */
function buildContext({ history = [], archive = [], summary = '', query = '', systemTokens = 0, userTokens = 0, budget = {}, keepLast = 4, retrieveK = 3, cacheFriendly = true, compressHistory = true, ratio = 1 }) {
  const maxIn = budget.maxInputTokens || 6000;
  const originalTokens = [...archive, ...history].reduce((a, m) => a + msgTokens(m), 0);
  const room = Math.max(0, maxIn - systemTokens - userTokens - 50);
  let dropped = 0;
  const finish = (out, usedSummary, retrievedBlock, extra) => {
    const merged = [];
    for (const m of dedupeMessages(out)) { const p = merged[merged.length - 1]; if (p && p.role === m.role) p.content += '\n\n' + m.content; else merged.push({ ...m }); }
    while (merged.length && merged[0].role !== 'user') merged.shift();
    const sentTokens = merged.reduce((a, m) => a + msgTokens(m), 0) + (retrievedBlock ? estimateTokens(retrievedBlock) : 0);
    return { messages: merged, retrievedBlock: retrievedBlock || null, stats: { originalTokens, sentTokens, compressionPct: originalTokens ? Math.max(0, Math.round((1 - sentTokens / originalTokens) * 100)) : 0,
      usedSummary, droppedParts: dropped, savedTokens: Math.max(0, originalTokens - sentTokens), estimated: true, cacheFriendly, ...extra } };
  };
  if (cacheFriendly) {
    const tail = history.map((m) => ({ role: m.role, content: compressText(msgText(m), MSG_CAP[m.role] || 6000, { history: compressHistory }) }));
    const rel = selectRelevant(archive, query, retrieveK).map((m) => `${m.role === 'user' ? 'U' : 'A'}: ${compressText(msgText(m), 700, { history: true }).replace(/\n+/g, ' ')}`);
    let block = rel.length ? '[Relevant earlier context]\n' + rel.join('\n') : '';
    const tailTok = tail.map((m) => msgTokens(m, ratio)); let tailSum = tailTok.reduce((a, b) => a + b, 0);
    const sumTok = summary ? estimateTokens(summary, { ratio }) + 12 : 0;
    const cost = (withSum) => tailSum + (block ? estimateTokens(block, { ratio }) : 0) + (withSum ? sumTok : 0);
    let withSummary = !!summary;
    while (cost(withSummary) > room && rel.length) { rel.pop(); block = rel.length ? '[Relevant earlier context]\n' + rel.join('\n') : ''; dropped++; }
    while (cost(withSummary) > room && tail.length > 1) { tail.shift(); tailSum -= tailTok.shift(); dropped++; }
    if (cost(withSummary) > room && withSummary) { withSummary = false; dropped++; }
    const out = []; if (withSummary) out.push({ role: 'user', content: `[Conversation summary so far]\n${summary}` }, { role: 'assistant', content: 'Understood.' });
    out.push(...tail);
    return finish(out, withSummary, block, { stablePrefixMessages: out.length, retrieved: rel.length, retrievedChars: block.length });
  }
  // legacy (v2) layout: recent window + summary + relevant older messages inside the prefix
  const all = [...archive, ...history];
  const recent = all.slice(-keepLast); const older = all.slice(0, Math.max(0, all.length - keepLast));
  const relevant = selectRelevant(older, query, retrieveK);
  const compress = (m, max) => ({ role: m.role, content: compressText(msgText(m), max, { history: compressHistory }) });
  const rel = relevant.map((m) => { const c = compress(m, 900); return { m: c, tokens: msgTokens(c, ratio) }; });
  const rec = recent.map((m, i) => { const c = compress(m, i >= recent.length - 2 ? 3500 : 900); return { m: c, tokens: msgTokens(c, ratio) }; });
  const sumTok = summary ? estimateTokens(summary, { ratio }) + 6 : 0;
  let total = rec.reduce((a, x) => a + x.tokens, 0) + sumTok + rel.reduce((a, x) => a + x.tokens, 0);
  while (total > room && rel.length) { total -= rel.pop().tokens; dropped++; }
  let includeSummary = !!summary;
  if (total > room && includeSummary) { total -= sumTok; includeSummary = false; dropped++; }
  while (total > room && rec.length > 1) { total -= rec.shift().tokens; dropped++; }
  const out = [];
  if (includeSummary) out.push({ role: 'user', content: `[Conversation summary so far]\n${summary}` }, { role: 'assistant', content: 'Understood.' });
  if (rel.length) out.push({ role: 'user', content: '[Earlier relevant messages follow]' }, { role: 'assistant', content: 'Understood.' }, ...rel.map((x) => x.m));
  for (const x of rec) out.push(x.m);
  return finish(out, includeSummary, null, { retrieved: rel.length, stablePrefixMessages: 0, retrievedChars: 0 });
}

/** Relevant chunks of a large document for a query (BM25 + MMR + neighbour context), in document order, within a token budget. */
function selectDocumentChunks(text, query, maxTokens = 1500) {
  text = String(text || ''); if (estimateTokens(text) <= maxTokens) return { text, truncated: false, chunks: 1 };
  const blocks = text.split(/(```[\s\S]*?```)/g).flatMap((p, i) => i % 2 ? [p] : p.split(/\n{2,}|(?<=[.!?])\s{2,}|\n(?=#{1,6}\s)/));
  const paras = blocks.map((p) => p.trim()).filter(Boolean);
  const chunks = []; let cur = '';
  for (const p of paras) { if ((cur + p).length > 800 && cur) { chunks.push(cur); cur = ''; } cur += (cur ? '\n' : '') + p; } if (cur) chunks.push(cur);
  const toks = chunks.map((c) => terms(c)); const sc = bm25Scores(toks, terms(query)); const max = Math.max(...sc, 0);
  const items = chunks.map((c, i) => ({ i, rel: (max > 0 ? sc[i] / max : 0) + (i === 0 ? 0.35 : 0) + (/^#{1,6}\s/.test(c) ? 0.05 : 0), set: new Set(toks[i]) }));
  const order = mmr(items.slice().sort((a, b) => b.rel - a.rel).slice(0, 40), Math.min(40, items.length), 0.8);
  const keep = new Set(); let used = 0; const sep = estimateTokens('\n…\n');
  const add = (i) => { if (keep.has(i) || i < 0 || i >= chunks.length) return false; const tk = estimateTokens(chunks[i]) + sep; if (used + tk > maxTokens) return false; keep.add(i); used += tk; return true; };
  for (const x of order) { if (x.rel <= 0 && keep.size) continue; add(x.i); }
  for (const i of [...keep]) if (sc[i] > 0) { add(i + 1); } // neighbour context when budget remains
  const sel = [...keep].sort((a, b) => a - b).map((i) => chunks[i]);
  return { text: sel.join('\n…\n'), truncated: true, chunks: sel.length, totalChunks: chunks.length };
}

// ---------------------------------------------------------------- output + team savings
/** Output tokens cost 3–5× input: cap them by task (the user's max stays the ceiling; Continue resumes a cut answer). */
function adaptiveMaxTokens(task = {}, userMax = 2048, { mode = 'adaptive' } = {}) {
  if (mode !== 'adaptive') return userMax;
  const code = task.type === 'coding'; const c = task.complexity;
  const cap = c === 'simple' ? (code ? 1400 : 700) : c === 'medium' ? (code ? 2600 : 1600) : userMax;
  return Math.max(Math.min(userMax, 256), Math.min(userMax, cap));
}
/** A STATIC length instruction (identical every turn, so it never breaks the cached system prefix). */
function conciseHint(task, lang = 'en') {
  return lang === 'ar' ? 'اجعل طول الإجابة على قدر السؤال: إجابة مباشرة وقصيرة للأسئلة البسيطة، وتفصيل فقط عند الحاجة أو الطلب. لا تكرر السؤال ولا تضف مقدمات.'
    : 'Match answer length to the question: direct and brief for simple questions, detailed only when needed or asked. Do not restate the question or add preambles.';
}
/** How much two independent drafts agree (0..1, conservative: min of term-Jaccard and trigram cosine, numbers must match). */
function draftAgreement(a, b) {
  if (!a || !b) return 0; if (canonical(a) === canonical(b)) return 1;
  let s = Math.min(jaccard(new Set(terms(a)), new Set(terms(b))), cosine(trigrams(a), trigrams(b)));
  if (numbers(a).join('|') !== numbers(b).join('|')) s = Math.min(s, 0.5);
  return +s.toFixed(4);
}

// ---------------------------------------------------------------- images
/** Vision input tokens per provider (published formulas; 'other' uses the Anthropic rule as a middle estimate). */
function imageTokens({ width, height, provider = 'other' }) {
  let w = Math.max(1, width | 0), h = Math.max(1, height | 0);
  if (provider === 'openai') { const s1 = Math.min(1, 2048 / Math.max(w, h)); w *= s1; h *= s1; const s2 = Math.min(1, 768 / Math.min(w, h)); w *= s2; h *= s2; return 85 + 170 * Math.ceil(w / 512) * Math.ceil(h / 512); }
  if (provider === 'gemini') return w <= 384 && h <= 384 ? 258 : 258 * Math.ceil(w / 768) * Math.ceil(h / 768);
  const r = recommendImageSize({ width: w, height: h }); return Math.ceil((r.width * r.height) / 750);
}
/** Largest size that loses nothing for vision models: long edge ≤ 1568 px and ≤ ~1.15 MP. */
function recommendImageSize({ width, height }) {
  let s = Math.min(1, 1568 / Math.max(width, height)); const area = width * height * s * s;
  if (area > 1150000) s *= Math.sqrt(1150000 / area);
  return { width: Math.max(1, Math.round(width * s)), height: Math.max(1, Math.round(height * s)) };
}

// ---------------------------------------------------------------- money
/** Cost from REAL usage and officially-provided pricing only; null when pricing is unknown (never invented). */
function estimateCost(usage, pricing) {
  if (!usage || !pricing || (pricing.inputPer1M == null && pricing.outputPer1M == null)) return null;
  const inP = pricing.inputPer1M || 0; const cached = Math.min(usage.cachedInput || 0, usage.input || 0); const write = Math.min(usage.cacheWrite || 0, (usage.input || 0) - cached);
  const plain = (usage.input || 0) - cached - write;
  return (plain * inP + cached * (pricing.cachedInputPer1M ?? inP) + write * (pricing.cacheWritePer1M ?? inP) + (usage.output || 0) * (pricing.outputPer1M || 0)) / 1e6;
}
/** Savings vs. sending everything every time. estSavedCost is null unless pricing is known. */
function savingsSummary({ originalTokens = 0, sentTokens = 0, cachedInput = 0, pricing = null } = {}) {
  const savedTokens = Math.max(0, Math.round(originalTokens - sentTokens));
  const savedPct = originalTokens > 0 ? Math.round((savedTokens / originalTokens) * 100) : 0;
  let estSavedCost = null;
  if (pricing && pricing.inputPer1M != null) { const inP = pricing.inputPer1M; estSavedCost = +((savedTokens * inP + (cachedInput || 0) * Math.max(0, inP - (pricing.cachedInputPer1M ?? inP))) / 1e6).toFixed(6); }
  return { savedTokens, savedPct, cacheSavedTokens: cachedInput || 0, estSavedCost };
}

// v2 compatibility
function idfMap(docs) { const df = new Map(); for (const d of docs) for (const w of new Set(d)) df.set(w, (df.get(w) || 0) + 1); const N = docs.length || 1; return (w) => Math.log(1 + (N - (df.get(w) || 0) + 0.5) / ((df.get(w) || 0) + 0.5)); }

module.exports = { squeeze, trimCode, minifyJson, dedupeLines, stripComments, keyTokens, estimateTokens, createCalibration, updateCalibration, msgTokens, msgText, compressText, extendSummary, selectRelevant, bm25Scores, mmr,
  similarity, findCached, dedupeMessages, planCompaction, buildContext, selectDocumentChunks, adaptiveMaxTokens, conciseHint, draftAgreement, imageTokens, recommendImageSize, estimateCost, savingsSummary,
  idfMap, norm, tokenize, terms, normalizeText: T.normalizeText, hasArabic };
