import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTabState, isYouTube, withTab } from '../../src/background/tab-state.js';

function fakeArea() {
  /** @type {Record<string, any>} */
  let data = {};
  return {
    async get(key) {
      return key in data ? { [key]: data[key] } : {};
    },
    async set(items) {
      data = { ...data, ...items };
    },
  };
}

test('isYouTube accepts youtube pages only', () => {
  assert.equal(isYouTube('https://www.youtube.com/watch?v=abc'), true);
  assert.equal(isYouTube('https://www.youtube.com/'), true);
  assert.equal(isYouTube('https://m.youtube.com/watch?v=abc'), false);
  assert.equal(isYouTube('https://evil.com/www.youtube.com'), false);
  assert.equal(isYouTube('chrome://newtab/'), false);
  assert.equal(isYouTube(''), false);
  assert.equal(isYouTube(undefined), false);
});

test('withTab returns a new map and never mutates the input', () => {
  const before = { 1: true };
  const after = withTab(before, 2, true);
  assert.deepEqual(before, { 1: true });
  assert.deepEqual(after, { 1: true, 2: true });
  assert.deepEqual(withTab(after, 1, false), { 2: true });
});

test('tabs start off and toggle independently', async () => {
  const tabs = createTabState(fakeArea());
  assert.equal(await tabs.isOn(10), false);
  await tabs.set(10, true);
  await tabs.set(11, true);
  await tabs.set(11, false);
  assert.equal(await tabs.isOn(10), true);
  assert.equal(await tabs.isOn(11), false);
});
