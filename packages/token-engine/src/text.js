'use strict';
/**
 * Text normalization, tokenization and light stemming (Arabic incl. Egyptian, English). Pure JS, deterministic, no dependencies.
 * `norm`/`tokenize` are the v2 functions, kept byte-for-byte (stored cache rows use norm() as query_norm).
 */
const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[ً-ٰٟـ]/g, '').replace(/[إأآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه');
const tokenize = (s) => norm(s).split(/[^\p{L}\p{N}_]+/u).filter((t) => t.length > 1);

const AR_PUNCT = { '،': ',', '؛': ';', '؟': '?', '٪': '%', '٫': '.', '٬': ',', '۔': '.' };
/**
 * Unicode + Arabic normalization: compatibility folding (fullwidth, ligatures, Arabic presentation forms), lowercase,
 * Latin accent folding, Arabic diacritics/Quranic marks/tatweel removed, hamza/madda seats and alef wasla -> bare letter,
 * alef maqsura -> ya, ta marbuta -> ha, Arabic-Indic and Persian digits -> ASCII, Arabic punctuation -> ASCII.
 * opts.punct: 'keep' (default) | 'space' (every non letter/digit becomes a space, whitespace collapsed).
 * opts.splitCamel: insert a space at camelCase humps first (code identifiers become separate words).
 */
function normalizeText(s, { punct = 'keep', splitCamel = false } = {}) {
  let t = String(s == null ? '' : s);
  if (splitCamel) t = t.replace(/([a-z\d])([A-Z])/g, '$1 $2');
  t = t.normalize('NFKD').toLowerCase()
    .replace(/[̀-ًͯ-ٰٟۖ-ۭـ]/g, '')
    .replace(/ٱ/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
    .replace(/[٠-٩۰-۹]/g, (d) => String.fromCharCode(48 + d.charCodeAt(0) - (d.charCodeAt(0) >= 0x6F0 ? 0x6F0 : 0x660)))
    .replace(/[،؛؟٪-٬۔]/g, (c) => AR_PUNCT[c])
    .normalize('NFC');
  if (punct === 'space') t = t.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return t;
}
/** Case/punctuation/diacritic-insensitive form used for exact matching ("What is X?" === "what is x"). */
const canonical = (s) => normalizeText(s, { punct: 'space' });

// Stop-words are dropped ONLY for relevance scoring (never for cache similarity, so negations like "not" stay significant).
const STOP = new Set(('the a an and or of to in on for with is are was were be been it this that these those as at by from can could should would will you your i me my we our they them he she his her what which who how why when where do does did not please about into than then so if but just have has had there here also more some any its it\'s im i\'m'
  + ' في من على الى إلى عن مع هذا هذه ذلك تلك هو هي هم انا أنا انت أنت نحن ما ماذا كيف لماذا متى اين أين هل او أو ثم لكن كل بعض قد لقد كان كانت يكون التي الذي الذين'
  + ' ده دي دا دول اللي عشان علشان بتاع بتاعت كده يعني بس اوي خالص اه ايوه').split(' ').map((w) => normalizeText(w)));

// ---------- light stemmers ----------
const AR_ARTICLES = ['وال', 'بال', 'كال', 'فال', 'لل', 'ال'];
const AR_SUFFIXES = ['هما', 'كما', 'تما', 'ها', 'هم', 'هن', 'كم', 'كن', 'نا', 'ون', 'ين', 'ات', 'ان', 'يه', 'تم', 'وا', 'ه', 'ي', 'ت'];
/** Arabic light stemmer (Larkey light10 family + Egyptian-friendly suffixes). Never reduces a word below 2 (article) / 3 (affix) letters. */
function stemArabic(w) {
  if (w.length < 4) return w;
  let s = w, art = false;
  for (const p of AR_ARTICLES) if (s.startsWith(p) && s.length - p.length >= 2) { s = s.slice(p.length); art = true; break; }
  if (!art) {
    if ((s[0] === 'و' || s[0] === 'ف') && s.length - 1 >= 3) s = s.slice(1);
    if ((s[0] === 'ب' || s[0] === 'ك' || s[0] === 'ل') && s.length - 1 >= 4) s = s.slice(1);
    else if (s[0] === 'س' && s.length >= 5 && 'يتنا'.includes(s[1]) && /(ون|ين|ان|وا)$/.test(s)) s = s.slice(1);
  }
  for (let pass = 0; pass < 2; pass++) {
    let cut = false;
    for (const x of AR_SUFFIXES) if (s.length - x.length >= 3 && s.endsWith(x)) { s = s.slice(0, -x.length); cut = true; break; }
    if (!cut) break;
  }
  return s;
}
const VOWEL = /[aeiouy]/;
/** English light stemmer: plurals, -ing, -ed, -ly, final -e, consonant undoubling. Consistent rather than linguistically perfect. */
function stemEnglish(w) {
  if (w.length <= 3 || !/^[a-z]+$/.test(w)) return w;
  let s = w;
  if (s.endsWith('ies') && s.length > 4) s = s.slice(0, -3) + 'y';
  else if (/(?:ss|ch|sh|x|z)es$/.test(s)) s = s.slice(0, -2);
  else if (s.endsWith('s') && !/(?:ss|us|is)$/.test(s)) s = s.slice(0, -1);
  let undouble = false;
  if (s.length >= 6 && s.endsWith('ing') && VOWEL.test(s.slice(0, -3))) { s = s.slice(0, -3); undouble = true; }
  else if (s.length >= 5 && s.endsWith('ed') && !s.endsWith('eed') && VOWEL.test(s.slice(0, -2))) { s = s.slice(0, -2); undouble = true; }
  else if (s.length >= 7 && s.endsWith('ly')) s = s.slice(0, -2);
  if (undouble && /([b-df-hj-km-np-rtv-xz])\1$/.test(s)) s = s.slice(0, -1);
  if (s.length >= 4 && s.endsWith('e') && !s.endsWith('ee')) s = s.slice(0, -1);
  return s;
}
const stemMemo = new Map();
/** Stem one normalized word (Arabic or English; other scripts unchanged). Memoized. */
function stem(w) {
  let r = stemMemo.get(w); if (r !== undefined) return r;
  const k = w.charCodeAt(0);
  r = k >= 0x600 && k <= 0x6FF ? stemArabic(w) : (k >= 97 && k <= 122 ? stemEnglish(w) : w);
  if (stemMemo.size > 100000) stemMemo.clear();
  stemMemo.set(w, r); return r;
}
/** Normalized words (punctuation removed, camelCase split). */
const words = (s) => { const t = normalizeText(s, { punct: 'space', splitCamel: true }); return t ? t.split(' ') : []; };
/** Retrieval terms: normalized, stop-words removed (default), stemmed; words shorter than 2 chars are ignored. */
function terms(s, { stop = true } = {}) {
  const out = [];
  for (const w of words(s)) { if (w.length < 2 || (stop && STOP.has(w))) continue; out.push(stem(w)); }
  return out;
}
/** v3 keyTokens: stemmed retrieval terms without stop-words (v2 returned the unstemmed tokens). */
const keyTokens = (s) => terms(s);

// ---------- detectors used by the semantic-cache guards ----------
const NEG = new Set(['not', 'no', 'never', 'without', 'none', 'nobody', 'nothing', 'neither', 'nor', 'cannot', 'nowhere', 'dont', 'doesnt', 'didnt', 'isnt', 'arent', 'wasnt', 'werent', 'wont', 'cant', 'couldnt', 'shouldnt', 'wouldnt', 'hasnt', 'havent', 'hadnt', 'aint',
  ...['لا', 'ليس', 'ليست', 'لست', 'لسنا', 'ليسوا', 'لم', 'لن', 'مش', 'مو', 'مب', 'مافيش', 'مفيش', 'بدون', 'دون', 'غير', 'بلا'].map((w) => normalizeText(w))]);
/** Number of negation markers (English incl. n't contractions; Arabic MSA + Egyptian incl. the ما...ش circumfix). */
function negations(s) {
  const t = normalizeText(s); let n = (t.match(/n['’]t\b/g) || []).length;
  for (const w of t.replace(/[^\p{L}\p{N}]+/gu, ' ').split(' ')) if (NEG.has(w) || (w.length >= 5 && /^(?:ما|مب).{2,}ش$/.test(w))) n++;
  return n;
}
/** Numbers mentioned (ASCII after normalization), as a sorted list. */
const numbers = (s) => (normalizeText(s).match(/\d+(?:[.,:/]\d+)*/g) || []).map((x) => x.replace(/,(?=\d{3}\b)/g, '')).sort();
const QW = { what: 'what', which: 'what', why: 'why', how: 'how', when: 'when', who: 'who', whom: 'who', whose: 'who', where: 'where' };
const QW_AR = Object.fromEntries([['ماذا', 'what'], ['ما', 'what'], ['ايه', 'what'], ['اي', 'what'], ['لماذا', 'why'], ['ليه', 'why'], ['ليش', 'why'], ['كيف', 'how'], ['ازاي', 'how'], ['كم', 'howmany'], ['بكام', 'howmany'], ['كام', 'howmany'],
  ['متي', 'when'], ['امتي', 'when'], ['ايمتي', 'when'], ['مين', 'who'], ['من', 'who'], ['اين', 'where'], ['فين', 'where'], ['وين', 'where'], ['هل', 'yesno']].map(([k, v]) => [normalizeText(k), v]));
const EG_TAIL = new Set(['ايه', 'فين', 'امتي', 'ازاي', 'ليه', 'مين', 'كام', 'بكام'].map((w) => normalizeText(w)));
const YESNO = new Set(['is', 'are', 'am', 'do', 'does', 'did', 'can', 'could', 'should', 'would', 'will', 'was', 'were', 'has', 'have', 'may', 'shall']);
/** Question type: what|why|how|howmany|when|who|where|yesno|null (English + Arabic + Egyptian, incl. trailing Egyptian question words). */
function questionType(s) {
  const w = normalizeText(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(Boolean); if (!w.length) return null;
  for (let i = 0; i < Math.min(3, w.length); i++) {
    const x = w[i];
    if (x === 'how' && (w[i + 1] === 'many' || w[i + 1] === 'much')) return 'howmany';
    if (QW[x]) return QW[x];
    if (QW_AR[x] && (x !== normalizeText('من') || i === 0)) return QW_AR[x];
  }
  for (const x of w.slice(-2)) if (EG_TAIL.has(x)) return QW_AR[x];
  return YESNO.has(w[0]) ? 'yesno' : null;
}
/** Character-trigram frequency map over the canonical text (word-boundary padded). */
function trigrams(s) {
  const t = ' ' + canonical(s) + ' '; const m = new Map();
  for (let i = 0; i + 3 <= t.length; i++) { const g = t.slice(i, i + 3); m.set(g, (m.get(g) || 0) + 1); }
  return m;
}
function cosine(a, b) {
  if (!a.size || !b.size) return 0; let dot = 0, na = 0, nb = 0;
  for (const [g, x] of a) { na += x * x; const y = b.get(g); if (y) dot += x * y; }
  for (const y of b.values()) nb += y * y;
  return dot / Math.sqrt(na * nb);
}
function jaccard(A, B) { if (!A.size || !B.size) return 0; let i = 0; const [s, l] = A.size < B.size ? [A, B] : [B, A]; for (const x of s) if (l.has(x)) i++; return i / (A.size + B.size - i); }
const hasArabic = (s) => /[؀-ۿ]/.test(String(s || ''));

module.exports = { norm, tokenize, normalizeText, canonical, STOP, stemArabic, stemEnglish, stem, words, terms, keyTokens, negations, numbers, questionType, trigrams, cosine, jaccard, hasArabic };
