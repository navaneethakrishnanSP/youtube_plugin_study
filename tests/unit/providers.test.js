import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, ProviderError } from '../../src/providers/errors.js';
import * as gemini from '../../src/providers/gemini.js';
import * as openai from '../../src/providers/openai-compat.js';
import { generate, testProvider } from '../../src/providers/index.js';
import { PROVIDERS } from '../../src/providers/config.js';

// Real Gemini 429 body captured in Stage 0 (trimmed).
const GEMINI_429_RPM = JSON.stringify({
  error: {
    code: 429,
    message: 'You exceeded your current quota... Please retry in 52.367596135s.',
    status: 'RESOURCE_EXHAUSTED',
    details: [
      { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier' }] },
      { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '52s' },
    ],
  },
});
const hdrs = (o = {}) => ({ get: (k) => o[k.toLowerCase()] ?? null });

test('classify: Gemini per-minute 429 -> rate with retry delay from the body', () => {
  assert.deepEqual(classify(429, GEMINI_429_RPM, hdrs()), { kind: 'rate', retryAfterMs: 52000, message: 'You exceeded your current quota... Please retry in 52.367596135s.' });
});

test('classify: Gemini per-day 429 -> quota', () => {
  const body = GEMINI_429_RPM.replace('PerMinutePerProjectPerModel', 'PerDayPerProjectPerModel');
  assert.equal(classify(429, body, hdrs()).kind, 'quota');
});

test('classify: OpenAI-style 429 with retry-after header and daily wording', () => {
  assert.deepEqual(classify(429, '{"error":{"message":"Rate limit reached"}}', hdrs({ 'retry-after': '7' })), {
    kind: 'rate', retryAfterMs: 7000, message: 'Rate limit reached',
  });
  assert.equal(classify(429, '{"error":{"message":"Rate limit reached for tokens per day (TPD)"}}', hdrs()).kind, 'quota');
});

test('classify: auth, model, credits, bad request, server error', () => {
  assert.equal(classify(401, '{"error":{"message":"Invalid API Key"}}', hdrs()).kind, 'auth');
  assert.equal(classify(403, '', hdrs()).kind, 'auth');
  assert.equal(classify(400, '{"error":{"message":"API key not valid. Please pass a valid API key.","status":"INVALID_ARGUMENT"}}', hdrs()).kind, 'auth');
  assert.equal(classify(404, '{"error":{"message":"models/x is not found"}}', hdrs()).kind, 'model');
  assert.equal(classify(400, '{"error":{"message":"The model `x` does not exist"}}', hdrs()).kind, 'model');
  assert.equal(classify(402, '{"error":{"message":"Insufficient credits"}}', hdrs()).kind, 'quota');
  assert.equal(classify(413, 'too large', hdrs()).kind, 'bad-request');
  assert.equal(classify(503, 'overloaded', hdrs()).kind, 'transient');
});

test('classify: never echoes a key back in the message', () => {
  const m = classify(400, '{"error":{"message":"bad key AIzaSyABCDEFGHIJKLMNOPQRSTUVWXYZ012345 and gsk_abcdef123"}}', hdrs()).message;
  assert.ok(!m.includes('AIzaSy') && !m.includes('gsk_abc'), m);
});

test('gemini.buildRequest: key in header, not URL; image as inline_data; thinking level', () => {
  const { url, init } = gemini.buildRequest({
    baseUrl: 'https://g.test/v1beta', model: 'gemini-x', apiKey: 'SECRET', system: 'sys',
    parts: [{ imageB64: 'AAA', mime: 'image/jpeg' }, { text: 'q' }], maxOutputTokens: 100, thinking: 'low',
  });
  assert.equal(url, 'https://g.test/v1beta/models/gemini-x:generateContent');
  assert.ok(!url.includes('SECRET'));
  assert.equal(init.headers['x-goog-api-key'], 'SECRET');
  const body = JSON.parse(init.body);
  assert.deepEqual(body.contents[0].parts, [{ inline_data: { mime_type: 'image/jpeg', data: 'AAA' } }, { text: 'q' }]);
  assert.deepEqual(body.generationConfig.thinkingConfig, { thinkingLevel: 'low' });
  assert.equal(body.system_instruction.parts[0].text, 'sys');
});

test('gemini.parseResponse: joins text parts, skips thought parts, reads usage', () => {
  const out = gemini.parseResponse({
    candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'hidden', thought: true }, { text: 'Hello ' }, { text: 'world' }] } }],
    usageMetadata: { promptTokenCount: 1895, candidatesTokenCount: 52 },
  });
  assert.deepEqual(out, { text: 'Hello world', finishReason: 'STOP', usage: { in: 1895, out: 52, thinking: 0 } });
});

test('openai.buildRequest: bearer only when a key exists; image as data URL', () => {
  const withKey = openai.buildRequest({ provider: 'groq', baseUrl: 'https://x/v1', model: 'm', apiKey: 'K', system: 's', parts: [{ text: 'q' }, { imageB64: 'BBB', mime: 'image/png' }], maxOutputTokens: 9 });
  assert.equal(withKey.url, 'https://x/v1/chat/completions');
  assert.equal(withKey.init.headers.authorization, 'Bearer K');
  const body = JSON.parse(withKey.init.body);
  assert.deepEqual(body.messages[1].content[1], { type: 'image_url', image_url: { url: 'data:image/png;base64,BBB' } });
  assert.equal(body.max_tokens, 9);
  const noKey = openai.buildRequest({ provider: 'ollama', baseUrl: 'http://localhost:11434/v1', model: 'm', apiKey: null, system: 's', parts: [{ text: 'q' }], maxOutputTokens: 9 });
  assert.equal(noKey.init.headers.authorization, undefined);
});

test('openai.parseResponse: string or array content, strips <think>', () => {
  assert.equal(openai.parseResponse({ choices: [{ message: { content: '<think>secret</think> Red' } }] }).text, 'Red');
  assert.equal(openai.parseResponse({ choices: [{ message: { content: [{ type: 'text', text: 'Re' }, { type: 'text', text: 'd' }] } }] }).text, 'Red');
  assert.deepEqual(openai.parseResponse({ choices: [{ message: { content: 'x' } }], usage: { prompt_tokens: 3, completion_tokens: 1 } }).usage, { in: 3, out: 1, thinking: 0 });
});

const fakeFetch = (status, body, headers = {}) => async () => ({ ok: status < 300, status, text: async () => body, headers: hdrs(headers) });

test('generate: missing key is an auth error before any network call', async () => {
  let called = false;
  await assert.rejects(
    generate({ providerId: 'groq', tier: 'quick', apiKey: null, system: 's', parts: [{ text: 'q' }], maxOutputTokens: 5 }, async () => { called = true; }),
    (e) => e instanceof ProviderError && e.kind === 'auth',
  );
  assert.equal(called, false);
});

test('generate: OpenRouter 200-with-error body is still an error', async () => {
  await assert.rejects(
    generate({ providerId: 'openrouter', tier: 'quick', apiKey: 'k', system: 's', parts: [{ text: 'q' }], maxOutputTokens: 5 },
      fakeFetch(200, JSON.stringify({ error: { code: 429, message: 'Rate limit exceeded: free-models-per-day' } }))),
    (e) => e.kind === 'quota',
  );
});

test('testProvider: success reports model, latency and whether the image was seen', async () => {
  const r = await testProvider({ providerId: 'groq', apiKey: 'k' }, fakeFetch(200, JSON.stringify({ choices: [{ message: { content: 'Red' } }] })));
  assert.equal(r.ok, true);
  assert.equal(r.sawImage, true);
  assert.equal(r.model, 'qwen/qwen3.8-27b');
  const blind = await testProvider({ providerId: 'groq', apiKey: 'k' }, fakeFetch(200, JSON.stringify({ choices: [{ message: { content: 'I cannot see images' } }] })));
  assert.equal(blind.sawImage, false);
});

test('testProvider: failures become a plain message and never throw', async () => {
  const r = await testProvider({ providerId: 'gemini', apiKey: 'bad' }, fakeFetch(400, '{"error":{"message":"API key not valid."}}'));
  assert.equal(r.ok, false);
  assert.equal(r.kind, 'auth');
  assert.match(r.message, /rejected the key/);
  const offline = await testProvider({ providerId: 'ollama', apiKey: null }, async () => { throw new TypeError('Failed to fetch'); });
  assert.equal(offline.kind, 'network');
  assert.match(offline.message, /Check that Ollama is running/);
});

test('config: every provider has a model per tier and an https URL (except local Ollama)', () => {
  for (const p of PROVIDERS) {
    for (const tier of ['quick', 'standard', 'deep']) assert.ok(p.models[tier], `${p.id}.${tier}`);
    if (p.id !== 'ollama') assert.match(p.baseUrl, /^https:\/\//);
  }
});

test('openrouter: sends a free-only fallback list and reports the model that answered', async () => {
  let sent;
  const r = await generate(
    { providerId: 'openrouter', tier: 'quick', apiKey: 'k', system: 's', parts: [{ text: 'q' }], maxOutputTokens: 5 },
    async (_url, init) => {
      sent = JSON.parse(init.body);
      return new Response(JSON.stringify({ model: 'google/gemma-4-26b-a4b-it:free', choices: [{ message: { content: 'ok' } }] }), { status: 200 });
    },
  );
  assert.equal(sent.model, undefined);
  assert.equal(sent.models[0], 'google/gemma-4-31b-it:free');
  assert.ok(sent.models.length > 1);
  assert.ok(sent.models.every((m) => m.endsWith(':free')));
  assert.equal(r.model, 'google/gemma-4-26b-a4b-it:free');
});

test('openrouter: a paid fallback is refused before any request', () => {
  assert.throws(
    () => openai.buildRequest({ provider: 'openrouter', baseUrl: 'https://x', model: 'a:free', fallbacks: ['paid/model'], apiKey: 'k', system: 's', parts: [], maxOutputTokens: 5 }),
    /must be :free/,
  );
});

test('groq and ollama send a single model, no fallback list', () => {
  const { init } = openai.buildRequest({ provider: 'groq', baseUrl: 'https://x', model: 'm', apiKey: 'k', system: 's', parts: [], maxOutputTokens: 5 });
  const body = JSON.parse(init.body);
  assert.equal(body.model, 'm');
  assert.equal(body.models, undefined);
});

test('classify: OpenRouter upstream reason from metadata.raw is kept in the message', () => {
  const body = JSON.stringify({ error: { code: 429, message: 'Provider returned error', metadata: { raw: 'google/gemma-4-31b-it:free is temporarily rate-limited upstream', provider_name: 'Google AI Studio' } } });
  const c = classify(429, body, hdrs());
  assert.equal(c.kind, 'rate');
  assert.match(c.message, /^Provider returned error: .*rate-limited upstream/);
});

test('timeouts are their own kind; Ollama gets a long timeout and a loading hint', async () => {
  const timeoutErr = Object.assign(new Error('signal timed out'), { name: 'TimeoutError' });
  const r = await testProvider({ providerId: 'ollama', apiKey: null }, async () => { throw timeoutErr; });
  assert.equal(r.kind, 'timeout');
  assert.match(r.message, /loads the model/);
  const g = await testProvider({ providerId: 'groq', apiKey: 'k' }, async () => { throw timeoutErr; });
  assert.match(g.message, /took too long/);
  assert.ok(PROVIDERS.find((p) => p.id === 'ollama').timeoutMs >= 60_000);
});

test('openrouter: reasoning is turned off so it cannot eat the token budget; others untouched', () => {
  const or = JSON.parse(openai.buildRequest({ provider: 'openrouter', baseUrl: 'https://x', model: 'a:free', apiKey: 'k', system: 's', parts: [], maxOutputTokens: 5 }).init.body);
  assert.deepEqual(or.reasoning, { effort: 'none' });
  const ol = JSON.parse(openai.buildRequest({ provider: 'ollama', baseUrl: 'http://x', model: 'm', apiKey: null, system: 's', parts: [], maxOutputTokens: 5 }).init.body);
  assert.equal(ol.reasoning, undefined);
});

test('empty answer names the model that actually answered', async () => {
  await assert.rejects(
    generate({ providerId: 'openrouter', tier: 'quick', apiKey: 'k', system: 's', parts: [{ text: 'q' }], maxOutputTokens: 5 },
      fakeFetch(200, JSON.stringify({ model: 'nvidia/nemotron-3.5-super-vl:free', choices: [{ message: { content: '' }, finish_reason: 'length' }] }))),
    (e) => /nemotron-3\.5-super-vl:free returned an empty answer \(finish_reason length\)/.test(e.message),
  );
});
