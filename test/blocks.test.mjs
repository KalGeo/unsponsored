// The part of the judge that needs no page: is a label near the edge its filter names?
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../src/blocks.js';
import '../src/templates.js';

const { blocks, templates } = globalThis.Unsponsored;
const block = { top: 100, bottom: 400 };
const at = (top) => ({ top, bottom: top + 14 });

test('a label counts when it is within reach of the filter\'s edge', () => {
  assert.ok(blocks.within(at(134), block, 'top', 130));
  assert.ok(blocks.within(at(230), block, 'top', 130));
  assert.ok(!blocks.within(at(231), block, 'top', 130));
  assert.ok(!blocks.within(at(370), block, 'top', 130), 'a word at the bottom is not a top label');

  assert.ok(blocks.within(at(370), block, 'bottom', 50));
  assert.ok(blocks.within(at(336), block, 'bottom', 50));
  assert.ok(!blocks.within(at(335), block, 'bottom', 50));
  assert.ok(!blocks.within(at(134), block, 'bottom', 50), 'a word at the top is not a bottom label');
});

test('a label may poke a little past the edge, not far', () => {
  assert.ok(blocks.within(at(95), block, 'top', 130));
  assert.ok(!blocks.within(at(90), block, 'top', 130));
  assert.ok(blocks.within(at(391), block, 'bottom', 50));
  assert.ok(!blocks.within(at(396), block, 'bottom', 50));
});

test('template sizes come from the filters\' hints', () => {
  assert.deepEqual(templates.sizes([{ sizes: [13] }]), [12, 13, 14]);
  assert.deepEqual(templates.sizes([{ sizes: [13, 17] }, { sizes: [14] }]), [12, 13, 14, 15, 16, 17, 18]);
  assert.deepEqual(templates.sizes([{ sizes: [13] }, {}]), [11, 12, 13, 14, 15, 16, 17, 18], 'no hint means the usual range');
});
