import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// util.js is a classic script (content scripts can't be ES modules), so load it into a sandbox.
const sandbox = { URL };
vm.runInNewContext(readFileSync(new URL('../../src/content/util.js', import.meta.url), 'utf8'), sandbox);
const ns = sandbox.__ytStudy;

test('formatTime', () => {
  assert.equal(ns.formatTime(0), '0:00');
  assert.equal(ns.formatTime(5.9), '0:05');
  assert.equal(ns.formatTime(2702.8), '45:02');
  assert.equal(ns.formatTime(3600), '1:00:00');
  assert.equal(ns.formatTime(6119), '1:41:59');
  assert.equal(ns.formatTime(-3), '0:00');
  assert.equal(ns.formatTime(NaN), '0:00');
});

test('choosePlacement uses the column only in default layout', () => {
  assert.equal(ns.choosePlacement({ theater: false, fullscreen: false, hasColumn: true }), 'column');
  assert.equal(ns.choosePlacement({ theater: true, fullscreen: false, hasColumn: true }), 'overlay');
  assert.equal(ns.choosePlacement({ theater: false, fullscreen: true, hasColumn: true }), 'overlay');
  assert.equal(ns.choosePlacement({ theater: false, fullscreen: false, hasColumn: false }), 'overlay');
});

test('videoIdFromUrl', () => {
  assert.equal(ns.videoIdFromUrl('https://www.youtube.com/watch?v=Ub3GoFaUcds&t=600s'), 'Ub3GoFaUcds');
  assert.equal(ns.videoIdFromUrl('https://www.youtube.com/'), null);
  assert.equal(ns.videoIdFromUrl('not a url'), null);
});

test('panel blocks keys and clicks from reaching YouTube', () => {
  for (const t of ['keydown', 'keypress', 'keyup', 'click', 'dblclick']) {
    assert.ok(ns.ISOLATED_EVENTS.includes(t), t);
  }
});
