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

test('a block as wide as the rows of a grid is one of its entries', () => {
  // Skroutz's list of products (2026-12-10): cards 283px wide, four to a row, 24px apart,
  // and a shelf of sponsored products as wide as a row, between two rows.
  const el = (left, top, width, height) => ({ getBoundingClientRect: () => ({ left, top, width, height, right: left + width, bottom: top + height }) });
  const card = (col, row) => el(475 + col * 307, row * 500, 283, 480);
  const grid = [0, 1, 2, 3].flatMap((col) => [card(col, 0), card(col, 1), card(col, 3)]);
  const shelf = el(475, 1000, 1204, 427);
  assert.equal(blocks.rowsSpanned(shelf.getBoundingClientRect(), [...grid, shelf], shelf).length, 12);
  assert.equal(blocks.rowsSpanned(el(475, 1000, 1000, 427).getBoundingClientRect(), [...grid], null), null, 'narrower than the rows');
  assert.equal(blocks.rowsSpanned(el(400, 1000, 1279, 427).getBoundingClientRect(), [...grid], null), null, 'wider than the rows');
  const oneRow = [0, 1, 2, 3].map((col) => card(col, 0));
  assert.equal(blocks.rowsSpanned(shelf.getBoundingClientRect(), [...oneRow, shelf], shelf), null, 'one row is not a grid');
  const pairs = [card(0, 0), card(1, 0), card(0, 1)];
  assert.equal(blocks.rowsSpanned(el(475, 1000, 590, 400).getBoundingClientRect(), pairs, null), null, 'a row of one is not a row');
});

test('a banner is low, wide enough, and has its label by its edge', () => {
  // Skroutz's sponsor over a list (2026-12-10): 1500x172, "Ad" 5px above its bottom, window 905px high.
  const r = (width, height) => ({ top: 124, bottom: 124 + height, width, height });
  const label = { top: 275, bottom: 291 };
  assert.ok(blocks.isBanner(r(1500, 172), label, 'bottom', 137, 905));
  assert.ok(!blocks.isBanner(r(1500, 172), label, 'top', 137, 905), 'the label is not by the top');
  assert.ok(!blocks.isBanner(r(1500, 400), label, 'bottom', 137, 905), 'taller than 40% of the window: could be the page');
  assert.ok(!blocks.isBanner(r(200, 172), label, 'bottom', 137, 905), 'too narrow to be a banner');
  assert.ok(!blocks.isBanner(r(1500, 260), { top: 280, bottom: 296 }, 'bottom', 137, 905), '88px from the bottom: too far, whatever the filter reaches');
  assert.ok(!blocks.isBanner(r(1500, 172), { top: 250, bottom: 266 }, 'bottom', 20, 905), 'further than the filter reaches');
});

test('template sizes come from the filters\' hints', () => {
  assert.deepEqual(templates.sizes([{ sizes: [13] }]), [12, 13, 14]);
  assert.deepEqual(templates.sizes([{ sizes: [13, 17] }, { sizes: [14] }]), [12, 13, 14, 15, 16, 17, 18]);
  assert.deepEqual(templates.sizes([{ sizes: [13] }, {}]), [11, 12, 13, 14, 15, 16, 17, 18], 'no hint means the usual range');
});
