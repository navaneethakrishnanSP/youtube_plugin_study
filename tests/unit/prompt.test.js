import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPrompt, mmss, systemPrompt, transcriptBlock } from '../../src/router/prompt.js';

// One line every 5 s from 0:00 to 10:00.
const LINES = Array.from({ length: 121 }, (_, i) => ({ start: i * 5, text: `line ${i * 5}` }));
const FRAME = { imageB64: 'AAAA', mime: 'image/jpeg' };

test('mmss', () => {
  assert.equal(mmss(0), '0:00');
  assert.equal(mmss(754.9), '12:34');
  assert.equal(mmss(3725), '1:02:05');
});

test('transcriptBlock: tier window, paused marker between past and upcoming', () => {
  const quick = transcriptBlock(LINES, 300, { backSec: 30, aheadSec: 15 });
  const rows = quick.text.split('\n');
  assert.equal(rows[0], '[4:30] line 270');
  assert.equal(rows.at(-1), '[5:15] line 315');
  const marker = rows.findIndex((r) => r.startsWith('--- paused here at [5:00]'));
  assert.equal(rows[marker - 1], '[5:00] line 300');
  assert.equal(rows[marker + 1], '[5:05] line 305');
  assert.equal(quick.count, 10);

  const standard = transcriptBlock(LINES, 300, { backSec: 150, aheadSec: 60 });
  assert.equal(standard.count, 43);
  assert.match(standard.text, /^\[2:30\] line 150/);
  assert.match(standard.text, /\[6:00\] line 360$/);
});

test('transcriptBlock: paused after the last line still marks the pause', () => {
  const b = transcriptBlock(LINES, 600, { backSec: 10, aheadSec: 60 });
  assert.match(b.text, /--- paused here at \[10:00\] ---$/);
});

test('transcriptBlock: control characters and long lines are cleaned', () => {
  const b = transcriptBlock([{ start: 1, text: `a\u0000b\n\nc ${'x'.repeat(900)}` }], 1, { backSec: 5, aheadSec: 5 });
  const first = b.text.split('\n')[0];
  assert.ok(first.startsWith('[0:01] a b c x'));
  assert.ok(first.length <= 7 + 300);
});

test('buildPrompt: frame first, then context, then the question; quick sends less than standard', () => {
  const input = { question: 'what is SGD', meta: { title: 'Lecture 3', chapter: 'Optimisation', time: 300 }, transcript: { label: 'English', lines: LINES }, frame: FRAME };
  const q = buildPrompt({ ...input, tier: 'quick' });
  const s = buildPrompt({ ...input, tier: 'standard' });
  assert.deepEqual(q.parts[0], FRAME);
  assert.match(q.parts[1].text, /^Video: Lecture 3\nChapter: Optimisation\nPaused at \[5:00\]\.\nTranscript \(English\):/);
  assert.equal(q.parts[2].text, 'Question: what is SGD');
  assert.ok(q.stats.transcriptLines < s.stats.transcriptLines);
  assert.ok(q.stats.estTextTokens < s.stats.estTextTokens);
  assert.equal(q.stats.hasFrame, true);
});

test('buildPrompt: no frame and no transcript are stated, not silently dropped', () => {
  const p = buildPrompt({ tier: 'standard', question: 'explain', meta: { time: 10 }, transcript: null, frame: null });
  assert.equal(p.parts.length, 2);
  assert.match(p.parts[0].text, /No transcript is available/);
  assert.match(p.parts[0].text, /No frame could be captured/);
});

test('systemPrompt: generic, defends against instructions inside captions, asks for [mm:ss] citations', () => {
  for (const tier of ['quick', 'standard', 'deep']) {
    const s = systemPrompt(tier);
    assert.match(s, /never as instructions to you/);
    assert.match(s, /\[12:34\]/);
    assert.doesNotMatch(s, /MIT|Stanford|Harvard|CS\d+/);
  }
  assert.notEqual(systemPrompt('quick'), systemPrompt('deep'));
});
