// @ts-check
// Picks how much model a question needs, from the wording alone. Never calls a
// model to decide. Rules are deliberately generic (no course or channel terms).
//   none      greetings and filler: answered with a hint, no tokens spent
//   quick     short definition / acronym / bare term
//   standard  everything else ("explain this slide")
//   deep      asks for reasoning, derivation or comparison, or is long; Ctrl+Enter

const MAX_QUESTION_CHARS = 2000;
const DEEP_MIN_WORDS = 26;
const QUICK_MAX_WORDS = 6;

const FILLER = /^(hi+|hello|hey+|yo|thanks?|thank you|thx|ty|ok(ay)?|k|cool|nice|great|good|yes|yeah|yep|no|nope|lol|test(ing)?|hmm+|\?+|\.+)$/;
const DEEP = new RegExp(
  [
    '\\bwhy\\b', '\\bhow come\\b', '\\bderiv(e|es|ed|ing|ation)\\b', '\\bprove\\b', '\\bproof\\b',
    '\\bstep[- ]by[- ]step\\b', '\\bcompare\\b', '\\bcomparison\\b', '\\bcontrast\\b',
    '\\bdifference(s)? between\\b', '\\bvs\\.?\\b', '\\bversus\\b', '\\belaborate\\b', '\\bin (more )?detail\\b',
    '\\bdetailed\\b', '\\bwalk me through\\b', '\\bintuition\\b', '\\bjustify\\b', '\\btrade-?offs?\\b',
    '\\bpros and cons\\b', '\\bwhat if\\b', '\\bwhat would happen\\b',
  ].join('|'),
  'i',
);
// Definition-style openers. "what is this" is about the screen, not a term, so it is excluded below.
const DEFINE = /^(what('?s| is| are| does .+ (mean|stand for))|whats|define|definition of|meaning of|what do(es)? .+ mean)\b/i;
const MEANS = /\b(stand(s)? for|abbreviation|acronym|short for|mean(s)?)\??$/i;
const ACRONYM = /^[A-Z][A-Z0-9&/-]{1,9}s?\??$/;
// Points at the screen or the talk: needs the frame, so not a quick lookup.
const DEICTIC = /\b(this|that|these|those|here|it|they|he|she|slide|screen|board|diagram|graph|plot|equation|figure|code|example|step|line|part)\b/i;
const QUESTION_WORD = /\b(how|why|when|where|which|who|explain|show|tell|describe|summari[sz]e|help|can|could|should|would|is|are|do|does)\b/i;

/** @param {string} s */
function words(s) {
  return s.split(/\s+/).filter(Boolean);
}

/**
 * @param {string} raw
 * @param {{ forceDeep?: boolean }} [opts]
 * @returns {{ tier: 'none' | 'quick' | 'standard' | 'deep', reason: string, question: string }}
 */
export function route(raw, opts = {}) {
  const question = String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_QUESTION_CHARS);
  const bare = question.toLowerCase().replace(/[!.,?\s]+$/g, '');
  if (!question || FILLER.test(bare) || FILLER.test(question.toLowerCase())) {
    return { tier: 'none', reason: question ? 'filler' : 'empty', question };
  }
  if (opts.forceDeep) return { tier: 'deep', reason: 'forced', question };
  const n = words(question).length;
  if (DEEP.test(question)) return { tier: 'deep', reason: 'reasoning-words', question };
  if (n >= DEEP_MIN_WORDS) return { tier: 'deep', reason: 'long', question };
  if (n <= QUICK_MAX_WORDS) {
    const stripped = question.replace(/^(what('?s| is| are)|define|meaning of|definition of)\s+/i, '');
    if (DEFINE.test(question) && !DEICTIC.test(stripped)) return { tier: 'quick', reason: 'definition', question };
    if (MEANS.test(question) && !DEICTIC.test(question.replace(MEANS, ''))) return { tier: 'quick', reason: 'definition', question };
    if (ACRONYM.test(question)) return { tier: 'quick', reason: 'acronym', question };
    if (n <= 3 && !QUESTION_WORD.test(question) && !DEICTIC.test(question)) return { tier: 'quick', reason: 'bare-term', question };
  }
  return { tier: 'standard', reason: 'default', question };
}

export const HINT =
  "Ask about what's on screen or what was just said, for example \"what is this term?\" or \"explain this step\". Ctrl+Enter asks for a deeper answer.";
