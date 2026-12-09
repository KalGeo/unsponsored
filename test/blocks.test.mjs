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

test('an entry is in a column by its left edge or by its centre', () => {
  const ad = { left: 335, width: 732 };       // Reddit's ad above the comments (2026-12-09)
  const tol = 732 * 0.03;
  assert.ok(blocks.stacked({ left: 335, width: 732 }, ad, tol), 'the comments below it: same left edge');
  assert.ok(blocks.stacked({ left: 327, width: 748 }, ad, tol), 'the post above it: 8px wider on both sides, same centre');
  assert.ok(!blocks.stacked({ left: 351, width: 732 }, ad, tol), 'moved to one side');
  assert.ok(!blocks.stacked({ left: 1091, width: 732 }, ad, tol), 'another column');
  assert.ok(!blocks.stacked({ left: 335, width: 316 }, ad, tol), 'not as wide');
});

test('template sizes come from the filters\' hints', () => {
  assert.deepEqual(templates.sizes([{ sizes: [13] }]), [12, 13, 14]);
  assert.deepEqual(templates.sizes([{ sizes: [13, 17] }, { sizes: [14] }]), [12, 13, 14, 15, 16, 17, 18]);
  assert.deepEqual(templates.sizes([{ sizes: [13] }, {}]), [11, 12, 13, 14, 15, 16, 17, 18], 'no hint means the usual range');
});
