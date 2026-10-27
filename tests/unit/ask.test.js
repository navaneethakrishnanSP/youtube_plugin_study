import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAskHandler, validateContext, allFailedMessage } from '../../src/background/ask.js';
import { ProviderError } from '../../src/providers/errors.js';

const ALL = { keys: { gemini: 'g', groq: 'q', openrouter: 'o' }, settings: {} };
const CONTEXT = {
  type: 'context',
  meta: { title: 'Lecture', chapter: null, time: 30 },
  frame: { mime: 'image/jpeg', imageB64: 'QUJD' },
  transcript: { label: 'English', lines: [{ start: 25, text: 'before' }, { start: 40, text: 'after' }] },
};

/** A fake runtime.Port: records what the handler posts, lets the test send and disconnect. */
function fakePort() {
  const sent = [];
  const onMsg = [];
  const onDisc = [];
  let resolveDone;
  const finished = new Promise((r) => (resolveDone = r));
  return {
    sent,
    finished,
    postMessage(m) {
      sent.push(m);
      if (['answer', 'error', 'hint'].includes(m.type)) resolveDone(m);
      if (m.type === 'need-context') queueMicrotask(() => onMsg.forEach((fn) => fn(CONTEXT)));
    },
    onMessage: { addListener: (fn) => onMsg.push(fn) },
    onDisconnect: { addListener: (fn) => onDisc.push(fn) },
    send: (m) => onMsg.forEach((fn) => fn(m)),
    disconnect: () => onDisc.forEach((fn) => fn()),
  };
}

async function ask(question, { setup = ALL, generate, forceDeep = false } = {}) {
  const calls = [];
  const handle = createAskHandler({
    loadSetup: async () => setup,
    generate: async (req) => {
      calls.push(req);
      return generate(req, calls.length);
    },
  });
  const port = fakePort();
  handle(port);
  port.send({ type: 'ask', question, forceDeep });
  const last = await port.finished;
  return { last, calls, sent: port.sent };
}

const ok = (req) => ({ text: `answer from ${req.providerId}`, model: `${req.providerId}-model`, usage: { in: 100, out: 20, thinking: 0 } });

test('filler gets the hint and never touches a provider or the frame', async () => {
  const r = await ask('thanks', { generate: ok });
  assert.equal(r.last.type, 'hint');
  assert.equal(r.calls.length, 0);
  assert.ok(!r.sent.some((m) => m.type === 'need-context'));
});

test('standard question: asks for a 768 px frame, then Gemini answers with model and usage', async () => {
  const r = await ask('explain this slide', { generate: ok });
  assert.deepEqual(r.sent[0], { type: 'need-context', tier: 'standard', frameEdge: 768 });
  assert.equal(r.calls.length, 1);
  assert.equal(r.calls[0].providerId, 'gemini');
  assert.equal(r.calls[0].tier, 'standard');
  assert.equal(r.calls[0].thinking, 'low');
  assert.deepEqual(r.calls[0].parts[0], CONTEXT.frame);
  assert.match(r.calls[0].parts[1].text, /\[0:25\] before\n--- paused here at \[0:30\]/);
  assert.equal(r.last.type, 'answer');
  assert.equal(r.last.text, 'answer from gemini');
  assert.equal(r.last.providerLabel, 'Google Gemini');
  assert.deepEqual(r.last.usage, { in: 100, out: 20, thinking: 0 });
  assert.equal(r.last.pausedAt, 30);
  assert.deepEqual(r.last.switched, []);
});

test('Ctrl+Enter: deep tier, 1024 px, high thinking on Gemini, no thinking param for others', async () => {
  const r = await ask('what is SGD', {
    forceDeep: true,
    generate: (req, n) => {
      if (n === 1) throw new ProviderError('rate', '429');
      return ok(req);
    },
  });
  assert.equal(r.sent[0].frameEdge, 1024);
  assert.equal(r.calls[0].thinking, 'high');
  assert.equal(r.calls[1].providerId, 'groq');
  assert.equal(r.calls[1].thinking, null);
});

test('fallback: busy and out-of-allowance providers are skipped, with a progress line for each switch', async () => {
  const r = await ask('explain this slide', {
    generate: (req, n) => {
      if (n === 1) throw new ProviderError('rate', '429');
      if (n === 2) throw new ProviderError('quota', 'daily');
      return ok(req);
    },
  });
  assert.deepEqual(r.calls.map((c) => c.providerId), ['gemini', 'groq', 'openrouter']);
  const notes = r.sent.filter((m) => m.type === 'progress').map((m) => m.note);
  assert.equal(notes.length, 3);
  assert.match(notes[0], /^Asking Google Gemini/);
  assert.match(notes[1], /Gemini .* is busy; trying Groq/);
  assert.match(notes[2], /Groq .* is out of free allowance; trying OpenRouter/);
  assert.equal(r.last.provider, 'openrouter');
  assert.deepEqual(r.last.switched.map((s) => s.kind), ['rate', 'quota']);
});

test('everything out of quota: the quota-out message only', async () => {
  const r = await ask('explain this slide', { generate: () => { throw new ProviderError('quota', 'x'); } });
  assert.equal(r.last.type, 'error');
  assert.equal(r.last.code, 'all-failed');
  assert.match(r.last.message, /^Quota out:/);
  assert.equal(r.calls.length, 4); // gemini flash, groq, openrouter, gemini flash-lite
});

test('mixed failures name each provider and reason', () => {
  assert.equal(
    allFailedMessage([{ label: 'Groq (m)', kind: 'auth' }, { label: 'OpenRouter (m)', kind: 'timeout' }]),
    'No provider could answer: Groq (m) rejected the key; OpenRouter (m) was too slow.',
  );
});

test('no providers set up: a settings message, no context requested', async () => {
  const r = await ask('explain this slide', { setup: { keys: {}, settings: {} }, generate: ok });
  assert.equal(r.last.code, 'no-providers');
  assert.ok(!r.sent.some((m) => m.type === 'need-context'));
});

test('local model in the standard chain carries its caution', async () => {
  const r = await ask('explain this slide', {
    setup: { keys: {}, settings: { ollama: { enabled: true } } },
    generate: ok,
  });
  assert.equal(r.last.provider, 'ollama');
  assert.match(r.last.caution, /Double-check/);
});

test('closing the panel cancels: the signal aborts and nothing more is sent', async () => {
  const handle = createAskHandler({
    loadSetup: async () => ALL,
    generate: (req) => new Promise((_, reject) => req.signal.addEventListener('abort', () => reject(new ProviderError('network', 'aborted')))),
  });
  const port = fakePort();
  handle(port);
  port.send({ type: 'ask', question: 'explain this slide' });
  await new Promise((r) => setTimeout(r, 20));
  const before = port.sent.length;
  port.disconnect();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(port.sent.length, before);
  assert.ok(!port.sent.some((m) => m.type === 'error' || m.type === 'answer'));
});

test('validateContext rejects bad shapes and oversized input', () => {
  assert.ok(validateContext(CONTEXT));
  assert.equal(validateContext({ ...CONTEXT, meta: { time: -1 } }), null);
  assert.equal(validateContext({ ...CONTEXT, meta: { time: NaN } }), null);
  assert.equal(validateContext({ ...CONTEXT, frame: { mime: 'image/png', imageB64: 'QUJD' } }), null);
  assert.equal(validateContext({ ...CONTEXT, frame: { mime: 'image/jpeg', imageB64: 'not base64!' } }), null);
  assert.equal(validateContext({ ...CONTEXT, transcript: { label: 'x', lines: new Array(1001).fill({ start: 0, text: 'a' }) } }), null);
  assert.equal(validateContext({ ...CONTEXT, transcript: { label: 'x', lines: [{ start: 'a', text: 'b' }] } }), null);
  const ok2 = validateContext({ ...CONTEXT, frame: null, transcript: null, meta: { time: 1, title: 'x'.repeat(999) } });
  assert.equal(ok2.meta.title.length, 300);
  assert.equal(ok2.frame, null);
});

test('a tab whose study mode is off is refused before any work', async () => {
  let disconnected = false;
  let loaded = false;
  const handle = createAskHandler({ loadSetup: async () => { loaded = true; return ALL; }, generate: ok });
  const port = fakePort();
  port.disconnect = () => { disconnected = true; };
  handle(port, async () => false);
  port.send({ type: 'ask', question: 'explain this slide' });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(disconnected, true);
  assert.equal(loaded, false);
  assert.equal(port.sent.length, 0);
});

test('a slow provider gets "still waiting" lines with the time and when it moves on', async () => {
  const handle = createAskHandler({
    loadSetup: async () => ALL,
    waitTickMs: 15,
    generate: (req) => new Promise((resolve) => setTimeout(() => resolve(ok(req)), 80)),
  });
  const port = fakePort();
  handle(port);
  port.send({ type: 'ask', question: 'explain this slide' });
  const last = await port.finished;
  assert.equal(last.type, 'answer');
  const waiting = port.sent.filter((m) => m.type === 'progress' && /^Still waiting for Google Gemini/.test(m.note));
  assert.ok(waiting.length >= 2, `got ${waiting.length}`);
  assert.match(waiting[0].note, /moves on after 25 s\)$/);
  // The ticker stops once the answer is in.
  const count = port.sent.length;
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(port.sent.length, count);
});

test('cloud providers get the tier limit; the local model keeps its cold-load limit', async () => {
  const notes = async (question, setup, forceDeep = false) => {
    const handle = createAskHandler({
      loadSetup: async () => setup,
      waitTickMs: 15,
      generate: (req) => new Promise((resolve) => setTimeout(() => resolve(ok(req)), 40)),
    });
    const port = fakePort();
    handle(port);
    port.send({ type: 'ask', question, forceDeep });
    await port.finished;
    return port.sent.filter((m) => m.type === 'progress' && /^Still waiting/.test(m.note)).map((m) => m.note);
  };
  assert.match((await notes('explain this slide', ALL, true))[0], /moves on after 40 s\)$/);
  assert.match((await notes('what is SGD', { keys: {}, settings: { ollama: { enabled: true } } }))[0], /^Still waiting for Ollama.*moves on after 120 s\)$/);
});

test('switched entries carry a plain reason', async () => {
  const r = await ask('explain this slide', {
    generate: (req, n) => {
      if (n === 1) throw new ProviderError('timeout', 'slow');
      return ok(req);
    },
  });
  assert.deepEqual(r.last.switched.map((s) => s.reason), ['was too slow']);
});
