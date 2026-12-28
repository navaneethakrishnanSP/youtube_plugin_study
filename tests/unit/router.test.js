import { test } from 'node:test';
import assert from 'node:assert/strict';
import { route } from '../../src/router/route.js';
import { BUDGETS, chainFor } from '../../src/router/chains.js';

// Generic study questions across topics; none tied to a course, school or channel.
const CASES = {
  none: ['', '   ', 'hi', 'Hello!', 'thanks', 'Thank you.', 'ok', 'okay', 'cool', 'lol', '???', 'test', 'hmm'],
  quick: [
    'what is SGD',
    "what's a hash map?",
    'define entropy',
    'meaning of amortized',
    'KL divergence',
    'eigenvalue',
    'RNN?',
    'what does ReLU stand for',
    'what does idempotent mean',
    'TCP',
    'what are monads',
    'definition of a heap',
    'what is a gradient',
    'big O',
  ],
  standard: [
    'what is this',
    'what is happening here',
    'explain this slide',
    'what does this equation say',
    'how does backpropagation work',
    'can you summarise the last part',
    'what is the speaker drawing on the board',
    'how do I read this graph',
    'explain the code on screen',
    'what is the second term in that formula',
    'which data structure is she using here',
    'what does this mean',
  ],
  deep: [
    'why does momentum help here',
    'derive the update rule',
    'prove this lemma',
    'step by step, how did they get this result',
    'compare quicksort and mergesort',
    'difference between a process and a thread',
    'TCP vs UDP',
    'elaborate on the second point',
    'explain the intuition behind the attention weights',
    'what if the learning rate were ten times bigger',
    'walk me through the proof sketch on the slide',
    'I understand the definition of a gradient but I do not understand how the chain rule is applied across the layers in the network diagram shown here',
  ],
};

for (const [tier, questions] of Object.entries(CASES)) {
  test(`route: ${tier} questions`, () => {
    for (const q of questions) assert.equal(route(q).tier, tier, JSON.stringify(q));
  });
}

test('route: Ctrl+Enter forces deep, but never for filler', () => {
  assert.equal(route('what is SGD', { forceDeep: true }).tier, 'deep');
  assert.equal(route('explain this slide', { forceDeep: true }).tier, 'deep');
  assert.equal(route('thanks', { forceDeep: true }).tier, 'none');
});

test('route: normalises whitespace and caps length', () => {
  assert.equal(route('  define\n\n  entropy  ').question, 'define entropy');
  assert.equal(route('x'.repeat(5000)).question.length, 2000);
  assert.equal(route(/** @type {any} */ (null)).tier, 'none');
});

test('chainFor: only set-up providers, in tier order', () => {
  const all = { keys: { gemini: 'g', groq: 'q', openrouter: 'o' }, settings: { ollama: { enabled: true } } };
  const ids = (tier, setup) => chainFor(tier, setup).map((s) => `${s.providerId}:${s.modelTier}`);
  assert.deepEqual(ids('quick', all), ['ollama:quick', 'gemini:quick', 'groq:quick', 'openrouter:quick']);
  assert.deepEqual(ids('standard', all), ['gemini:standard', 'groq:standard', 'openrouter:standard', 'gemini:quick', 'ollama:standard']);
  assert.deepEqual(ids('deep', all), ['gemini:deep', 'groq:deep', 'openrouter:deep', 'gemini:quick']);
  assert.match(chainFor('deep', { keys: { gemini: 'g' }, settings: {} }).at(-1)?.caution ?? '', /smaller/);
  // Ollama off and no Gemini key: only what is set up remains.
  assert.deepEqual(ids('quick', { keys: { groq: 'q' }, settings: {} }), ['groq:quick']);
  assert.deepEqual(ids('deep', { keys: {}, settings: { ollama: { enabled: true } } }), []);
});

test('chainFor: the local model in Standard carries a caution; labels name the model', () => {
  const chain = chainFor('standard', { keys: { gemini: 'g' }, settings: { ollama: { enabled: true } } });
  assert.equal(chain.at(-1)?.providerId, 'ollama');
  assert.match(chain.at(-1)?.caution ?? '', /Double-check/);
  assert.equal(chain[0].caution, null);
  assert.equal(chain[0].label, 'Google Gemini (gemini-3.8-flash)');
});

test('budgets grow with the tier', () => {
  assert.ok(BUDGETS.quick.frameEdge < BUDGETS.standard.frameEdge && BUDGETS.standard.frameEdge < BUDGETS.deep.frameEdge);
  assert.ok(BUDGETS.quick.backSec < BUDGETS.standard.backSec);
  assert.ok(BUDGETS.quick.maxOutputTokens < BUDGETS.deep.maxOutputTokens);
  assert.deepEqual([BUDGETS.standard.timeoutMs, BUDGETS.deep.timeoutMs], [25_000, 40_000]);
});
