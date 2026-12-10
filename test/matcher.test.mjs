// node --test test/
// The word bitmaps in fixtures/glyphs.json were rendered by Chrome (see test/harness),
// so these scenes are built from real glyphs, not approximations.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { look, findBlobs, decodeTemplates } from '../src/matcher.js';

const fx = JSON.parse(readFileSync(new URL('./fixtures/glyphs.json', import.meta.url), 'utf8'));
const templates = decodeTemplates(fx.templates);
const bitmap = (g) => ({ ...g, data: Uint8Array.from(atob(g.b64), (c) => c.charCodeAt(0)) });
const label = (word, size) => bitmap(fx.templates.find((t) => t.word === word && t.size === size));
const glyph = (word) => bitmap(fx.glyphs[word]);

const W = 400, H = 120;
const scene = (bg = 255) => new Uint8Array(W * H).fill(bg);

// Paints a word with its ink's top-left corner at (x, y); returns the ink width.
function paint(gray, g, x, y, fg = 101, bg = 255) {
  for (let j = 0; j < g.h; j++) {
    for (let i = 0; i < g.w; i++) {
      const px = x - g.pad + i, py = y - g.pad + j;
      if (px < 0 || py < 0 || px >= W || py >= H) continue;
      gray[py * W + px] = Math.round(bg + ((fg - bg) * g.data[j * g.w + i]) / 255);
    }
  }
  return g.w - 2 * g.pad;
}
function fill(gray, x, y, w, h, v) {
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) gray[j * W + i] = v;
}
const find = (gray) => look(gray, W, H, templates);

test('a label on its own is found where it was painted', () => {
  const g = scene();
  paint(g, label('Ad', 13), 60, 40);
  const hits = find(g);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].word, 'Ad');
  assert.ok(Math.abs(hits[0].x - 60) <= 1 && Math.abs(hits[0].y - 40) <= 1, `at ${hits[0].x},${hits[0].y}`);
  assert.ok(hits[0].score > 0.95);
});

test('light text on a dark surface is found too', () => {
  const g = scene(37);
  paint(g, label('Ad', 13), 60, 40, 176, 37);
  assert.deepEqual(find(g).map((h) => h.word), ['Ad']);
});

test('the heading-sized label is found', () => {
  const g = scene();
  paint(g, label('Sponsored', 17), 30, 30);
  assert.deepEqual(find(g).map((h) => h.word), ['Sponsored']);
});

test('a separator dot after the label does not hide it', () => {
  const g = scene();
  const w = paint(g, label('Ad', 13), 60, 40);
  fill(g, 60 + w + 4, 45, 2, 2, 101);
  assert.deepEqual(find(g).map((h) => h.word), ['Ad']);
});

// A ring d px across, centred on the line of a word whose ink is inkH tall: with an
// "i" inside (ⓘ), filled (●), or empty (an O or, taller, a Q).
function ring(gray, x, y, inkH, d, { inside = 'i', v = 101 } = {}) {
  const cx = x + d / 2, cy = y + inkH / 2, R = d / 2;
  for (let py = Math.floor(cy - R - 1); py <= cy + R + 1; py++) {
    for (let px = Math.floor(x - 1); px <= x + d + 1; px++) {
      const dx = px + 0.5 - cx, dy = py + 0.5 - cy, r = Math.hypot(dx, dy);
      const onRing = Math.abs(r - (R - 0.6)) < 0.7;
      const stem = Math.abs(dx) < 0.7 && dy > -R * 0.12 && dy < R * 0.5;
      const dot = Math.abs(dx) < 0.7 && Math.abs(dy + R * 0.42) < 0.7;
      if (onRing || (inside === 'i' && (stem || dot)) || (inside === 'fill' && r < R - 0.6)) gray[py * W + px] = v;
    }
  }
}

test('an info icon or an emoji after the label does not hide it', () => {
  // Skroutz: "Ad ⓘ", the icon 12px across, 4px after the word and reaching 1px past
  // its ink above and below (2026-12-10).
  const t = label('Ad', 13);
  const inkH = t.h - 2 * t.pad;
  for (const [d, gap, inside] of [[inkH + 2, 4, 'i'], [inkH + 3, 4, 'i'], [inkH + 3, 5, 'i'], [inkH + 5, 6, 'i'], [inkH + 2, 4, 'fill'], [inkH + 4, 4, 'fill']]) {
    const g = scene(248);
    const w = paint(g, t, 60, 40, 112, 248);
    ring(g, 60 + w + gap, 40, inkH, d, { inside, v: 112 });
    assert.deepEqual(find(g).map((h) => h.word), ['Ad'], `${d}px ${inside}, ${gap}px after`);
  }
});

test('a round letter or a tall narrow one after the label is still a word', () => {
  const t = label('Ad', 13);
  const inkH = t.h - 2 * t.pad;
  for (const [d, what] of [[inkH, 'an O'], [inkH + 2, 'a Q, or a taller empty ring']]) {
    const g = scene();
    const w = paint(g, t, 60, 40);
    ring(g, 60 + w + 4, 40, inkH, d, { inside: 'none' });
    assert.equal(find(g).length, 0, what);
  }
  // Dense and as wide as tall, but no taller than the word: a bold M.
  const m = scene();
  const w1 = paint(m, t, 60, 40);
  fill(m, 60 + w1 + 4, 40, inkH, inkH, 101);
  assert.equal(find(m).length, 0, 'a dense letter as tall as the word');
  // Taller than the word but narrow: a parenthesis, from just above the word's top
  // to below its baseline.
  const p = scene();
  const w2 = paint(p, t, 60, 40);
  fill(p, 60 + w2 + 4, 39, 2, inkH + 4, 101);
  assert.equal(find(p).length, 0, 'a tall stroke');
});

test('an avatar beside the label does not hide it', () => {
  const g = scene();
  fill(g, 12, 20, 40, 40, 90);
  paint(g, label('Ad', 13), 60, 44);
  assert.deepEqual(find(g).map((h) => h.word), ['Ad']);
});

test('the same word inside a sentence is not a label', () => {
  const after = scene();
  const w = paint(after, label('Ad', 13), 60, 40);
  paint(after, glyph('ago'), 60 + w + 4, 43);
  assert.equal(find(after).length, 0, 'followed by a word');

  const before = scene();
  const w2 = paint(before, glyph('ago'), 60, 43);
  paint(before, label('Ad', 13), 60 + w2 + 4, 40);
  assert.equal(find(before).length, 0, 'preceded by a word');
});

test('look-alike words are not labels', () => {
  for (const word of ['Add', 'Ads', 'Ab', 'At', 'Al', 'Id', 'Sponsor', 'Sponsors']) {
    const g = scene();
    paint(g, glyph(word), 60, 40);
    assert.equal(find(g).length, 0, word);
  }
});

test('nothing is found in a picture', () => {
  const g = scene();
  let s = 7;
  for (let i = 0; i < g.length; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; g[i] = s >> 23; }
  assert.equal(find(g).length, 0);
});

test('a word painted over a picture is not a label', () => {
  const g = scene();
  let s = 3;
  for (let i = 0; i < g.length; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; g[i] = 60 + (s >> 25); }
  paint(g, label('Ad', 13), 60, 40, 255, 90);
  assert.equal(find(g).length, 0);
});

test('findBlobs separates words and joins letters', () => {
  const g = scene();
  const w = paint(g, glyph('ago'), 40, 43);
  paint(g, label('Ad', 13), 40 + w + 5, 40);
  const blobs = findBlobs(g, W, H, { gap: 3 }).sort((a, b) => a.x - b.x);
  assert.equal(blobs.length, 2);
  assert.ok(Math.abs(blobs[0].w - 1 - w) <= 2, `first blob is the whole word (${blobs[0].w} vs ${w})`);
});

test('a small grey label with a faint circled "i" after it, from a real page', () => {
  // test/fixtures/skroutz-front-ad.json: the label as Chrome drew it on Skroutz's front page.
  const f = JSON.parse(readFileSync(new URL('./fixtures/skroutz-front-ad.json', import.meta.url), 'utf8'));
  const gray = Uint8Array.from(Buffer.from(f.gray, 'base64'));
  const templates = decodeTemplates(f.templates.map((t) => ({ word: 'Ad', size: 11, weight: 500, w: t.w, h: t.h, pad: 2, b64: t.b64 })));
  const hits = look(gray, f.w, f.h, templates);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].word, 'Ad');

  // Without the "i", the ring is a letter like O: then "Ad" is the start of something longer.
  const bg = gray[0];
  const [x, y0, y1] = f.icon.stem;
  for (let y = y0; y <= y1; y++) for (const dx of [-1, 0, 1]) gray[y * f.w + x + dx] = bg;
  assert.equal(look(gray, f.w, f.h, templates).length, 0);
});

test('a white label on a dark ground, from a real page, drawn light on dark', () => {
  // test/fixtures/skroutz-banner-ad.json: the label of a sponsor's banner as Chrome drew it.
  const f = JSON.parse(readFileSync(new URL('./fixtures/skroutz-banner-ad.json', import.meta.url), 'utf8'));
  const gray = Uint8Array.from(Buffer.from(f.gray, 'base64'));
  const templates = decodeTemplates(f.templates.map((t) => ({ word: 'Ad', size: 13, weight: 600, w: t.w, h: t.h, pad: 2, b64: t.b64 })));
  const hits = look(gray, f.w, f.h, templates);
  assert.equal(hits.length, 1);
  assert.ok(hits[0].score >= 0.95, `score ${hits[0].score}`);
});
