import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const sandbox = {};
vm.runInNewContext(readFileSync(new URL('../../src/content/transcript.js', import.meta.url), 'utf8'), sandbox);
const ns = sandbox.__ytStudy;
// Objects created inside the vm have a different prototype, so compare as plain JSON.
const plain = (x) => JSON.parse(JSON.stringify(x));

test('parseJson3: manual track', () => {
  const json = {
    events: [
      { tStartMs: 5000, dDurationMs: 2000, segs: [{ utf8: 'second line' }] },
      { tStartMs: 1000, dDurationMs: 3000, segs: [{ utf8: 'first\nline' }] },
    ],
  };
  assert.deepEqual(plain(ns.parseJson3(json)), [
    { start: 1, end: 4, text: 'first line' },
    { start: 5, end: 7, text: 'second line' },
  ]);
});

test('parseJson3: auto-generated quirks (word segments, newline-only append events, no segs)', () => {
  const json = {
    events: [
      { tStartMs: 0, dDurationMs: 9000, id: 1, wpWinPosId: 1 },
      { tStartMs: 100, dDurationMs: 4000, segs: [{ utf8: 'gradient' }, { utf8: ' descent', tOffsetMs: 400 }] },
      { tStartMs: 4100, dDurationMs: 10, aAppend: 1, segs: [{ utf8: '\n' }] },
      { tStartMs: 4200, segs: [{ utf8: 'steps' }] },
    ],
  };
  assert.deepEqual(plain(ns.parseJson3(json)), [
    { start: 0.1, end: 4.1, text: 'gradient descent' },
    { start: 4.2, end: 4.2, text: 'steps' },
  ]);
});

test('parseJson3: garbage in, empty out', () => {
  for (const bad of [null, undefined, {}, { events: 'x' }, { events: [{ segs: 'x' }] }]) {
    assert.deepEqual(plain(ns.parseJson3(bad)), []);
  }
});

test('pickTrack preference order', () => {
  const asrEn = { languageCode: 'en', kind: 'asr' };
  const manEnUS = { languageCode: 'en-US' };
  const manFr = { languageCode: 'fr' };
  const asrHi = { languageCode: 'hi', kind: 'asr' };
  assert.equal(ns.pickTrack([asrEn, manFr, manEnUS], null), manEnUS);
  assert.equal(ns.pickTrack([asrHi, asrEn, manFr], null), asrEn);
  assert.equal(ns.pickTrack([asrHi, manFr], null), manFr);
  assert.equal(ns.pickTrack([asrHi], null), asrHi);
  assert.equal(ns.pickTrack([asrEn, manEnUS, manFr], 'fr'), manFr, 'keeps the track the user has on');
  assert.equal(ns.pickTrack([], null), null);
  assert.equal(ns.pickTrack(undefined, null), null);
});

test('trackLabel marks auto-generated', () => {
  assert.equal(ns.trackLabel({ languageCode: 'en', kind: 'asr', name: 'English' }), 'English (auto-generated)');
  assert.equal(
    ns.trackLabel({ languageCode: 'en', kind: 'asr', name: 'English (auto-generated)' }),
    'English (auto-generated)',
    'no double suffix',
  );
  assert.equal(ns.trackLabel({ languageCode: 'en-US', name: 'English (United States)' }), 'English (United States)');
  assert.equal(ns.trackLabel({ languageCode: 'de' }), 'de');
});

const lines = Array.from({ length: 100 }, (_, i) => ({ start: i * 10, end: i * 10 + 9, text: `line ${i}` }));

test('windowAround: 150 s back, 60 s ahead, roles', () => {
  const w = ns.windowAround(lines, 500);
  assert.equal(w.from, 350);
  assert.equal(w.lines[0].start, 350);
  assert.equal(w.lines[w.lines.length - 1].start, 560);
  const current = w.lines.filter((l) => l.role === 'current');
  assert.equal(current.length, 1);
  assert.equal(current[0].start, 500);
  assert.ok(w.lines.filter((l) => l.start < 500).every((l) => l.role === 'past'));
  assert.ok(w.lines.filter((l) => l.start > 500).every((l) => l.role === 'upcoming'));
  assert.equal(w.lines.filter((l) => l.role === 'upcoming').length, 6);
});

test('windowAround: paused between lines -> the line before is current', () => {
  const w = ns.windowAround(lines, 505);
  assert.equal(w.lines.find((l) => l.role === 'current').start, 500);
});

test('windowAround: near the start and past the end', () => {
  const start = ns.windowAround(lines, 20);
  assert.equal(start.from, 0);
  assert.equal(start.lines[0].start, 0);
  const end = ns.windowAround(lines, 995);
  assert.equal(end.lines[end.lines.length - 1].start, 990);
  assert.equal(end.lines.filter((l) => l.role === 'upcoming').length, 0);
  assert.equal(ns.windowAround([], 100).lines.length, 0);
});

test('windowAround: before the first caption, nothing is current', () => {
  const late = [{ start: 30, end: 35, text: 'a' }, { start: 40, end: 45, text: 'b' }];
  const w = ns.windowAround(late, 10);
  assert.equal(w.lines.filter((l) => l.role === 'current').length, 0);
  assert.ok(w.lines.every((l) => l.role === 'upcoming'));
});

test('estimateTokens', () => {
  assert.equal(ns.estimateTokens(''), 0);
  assert.equal(ns.estimateTokens('abcd'), 1);
  assert.equal(ns.estimateTokens('abcde'), 2);
});
