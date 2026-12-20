'use strict';
/** Output limits: every model has its own ceiling, so a big user limit is fitted per model and long answers are continued automatically. */
const LADDER = [128000, 64000, 32000, 16000, 8000, 4000, 2000, 1000, 500];
const isCut = (reason) => /^(length|max_tokens|max_output_tokens|model_length)$/i.test(String(reason || ''));
/** The provider rejected our output limit: read the allowed value from its message, else step down. null = not about the limit. */
function fitMax(message, requested) {
  const m = String(message || ''); if (!/token|max_|context|length|afford|credit|too large/i.test(m)) return null;
  const nums = (m.replace(/(\d),(?=\d{3}\b)/g, '$1').match(/\d+/g) || []).map(Number).filter((n) => n >= 256 && n < requested);
  const step = LADDER.find((n) => n < requested); if (!nums.length) return step || null;
  const best = Math.max(...nums); return best < requested * 0.97 ? best : (step || null);
}
/** Glue a continuation onto a cut answer: drop a re-opened code fence and any repeated overlap. */
function joinCut(prev, next) {
  const open = ((prev.match(/^\s*```/gm) || []).length % 2) === 1;
  if (open) next = next.replace(/^\s*```[\w-]*\n/, '');
  for (let n = Math.min(240, prev.length, next.length); n >= 12; n--) if (prev.endsWith(next.slice(0, n))) return next.slice(n);
  return next;
}
const CONTINUE = 'Your output was cut by the length limit. Continue from the exact character where it stopped. Do not repeat anything, do not add any preface, and do not re-open the code block or tag you were inside.';
module.exports = { isCut, fitMax, joinCut, CONTINUE };
