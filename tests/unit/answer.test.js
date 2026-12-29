import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// answer.js is a classic content script; load it into a sandbox like util.js.
const sandbox = {};
vm.runInNewContext(readFileSync(new URL('../../src/content/answer.js', import.meta.url), 'utf8'), sandbox);
const ns = sandbox.__ytStudy;
const plain = (x) => JSON.parse(JSON.stringify(x));

test('parseClock', () => {
  assert.equal(ns.parseClock('0:05'), 5);
  assert.equal(ns.parseClock('12:34'), 754);
  assert.equal(ns.parseClock('1:02:03'), 3723);
  assert.equal(ns.parseClock('12:60'), null);
  assert.equal(ns.parseClock('abc'), null);
});

test('parseInline: bold, code, times; everything else stays text', () => {
  assert.deepEqual(plain(ns.parseInline('The **gradient** is `dL/dw`, see [12:40].')), [
    { t: 'text', v: 'The ' },
    { t: 'b', v: 'gradient' },
    { t: 'text', v: ' is ' },
    { t: 'code', v: 'dL/dw' },
    { t: 'text', v: ', see ' },
    { t: 'time', v: 760, label: '12:40' },
    { t: 'text', v: '.' },
  ]);
  // Markup-looking text is just text: the panel never parses it as HTML.
  assert.deepEqual(plain(ns.parseInline('<img src=x onerror=alert(1)>')), [{ t: 'text', v: '<img src=x onerror=alert(1)>' }]);
  assert.deepEqual(plain(ns.parseInline('[link](javascript:alert(1))')), [{ t: 'text', v: '[link](javascript:alert(1))' }]);
});

test('parseAnswer: paragraphs, lists, headings, code blocks', () => {
  const blocks = plain(ns.parseAnswer('# Idea\nFirst line\ncontinues.\n\n- one\n- two [1:05]\n1. a\n2) b\n```\nx = 1\n  y\n```\nEnd'));
  assert.deepEqual(blocks.map((b) => b.type), ['h', 'p', 'ul', 'ol', 'pre', 'p']);
  assert.deepEqual(blocks[1].spans, [{ t: 'text', v: 'First line continues.' }]);
  assert.equal(blocks[2].items.length, 2);
  assert.deepEqual(blocks[2].items[1].at(-1), { t: 'time', v: 65, label: '1:05' });
  assert.equal(blocks[3].items.length, 2);
  assert.equal(blocks[4].text, 'x = 1\n  y');
});

test('parseAnswer: unterminated code fence and huge input are handled', () => {
  assert.deepEqual(plain(ns.parseAnswer('```\nopen')), [{ type: 'pre', text: 'open' }]);
  assert.ok(ns.parseAnswer('a'.repeat(100_000))[0].spans[0].v.length <= 20_000);
  assert.deepEqual(plain(ns.parseAnswer('')), []);
});

test('laterTimes: only times after the pause, sorted, no repeats', () => {
  const blocks = ns.parseAnswer('Before [0:50]. Later [2:10] and [1:30].\n- again [2:10]');
  assert.deepEqual(plain(ns.laterTimes(blocks, 60)), [{ v: 90, label: '1:30' }, { v: 130, label: '2:10' }]);
  assert.deepEqual(plain(ns.laterTimes(blocks, 500)), []);
});
