import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RULES, wordsFor, candidate, blank, observe, notAnAd } from '../src/discovery.js';
import { validate, STOPLIST, normLabel } from '../src/filters.js';

const vocabulary = JSON.parse(readFileSync(new URL('../packs/vocabulary.json', import.meta.url), 'utf8')).words;
const found = () => ({ source: 'found', state: 'probation' });
// One page load's worth of reports.
const visit = (entry, ev, load, seen, hits, items) => observe(entry, ev, { seen, hits, items, load }, 1000);

test('every vocabulary word could be a filter, and none is an interface word', () => {
  for (const [lang, words] of Object.entries(vocabulary)) {
    assert.match(lang, /^[a-z]{2}$/);
    for (const w of words) {
      assert.ok(validate({ v: 1, site: 'example.com', label: w }), `${lang}: ${w}`);
      assert.ok(!STOPLIST.has(normLabel(w)), w);
      assert.ok(!/\s/.test(w), `single words only for now: ${w}`);
    }
  }
});

test('a page is tried in English and in its own languages', () => {
  assert.deepEqual(wordsFor(vocabulary, []), vocabulary.en);
  const el = wordsFor(vocabulary, ['el-GR', 'en-US']);
  assert.ok(el.includes('Sponsored') && el.includes('Χορηγούμενη'));
  assert.ok(!el.includes('Anzeige'));
  assert.deepEqual(wordsFor(vocabulary, ['xx', '', undefined]), vocabulary.en, 'unknown languages add nothing');
  assert.equal(new Set(wordsFor(vocabulary, ['uk', 'bg', 'ru'])).size, wordsFor(vocabulary, ['uk', 'bg', 'ru']).length, 'no word twice');
});

test('a sighting becomes a candidate filter with room around what was measured', () => {
  assert.deepEqual(candidate('www.news.example', 'Promoted', { edge: 'bottom', offset: 12.4, size: 11.6 }),
    { v: 1, site: 'news.example', label: 'Promoted', edge: 'bottom', reach: 40, scope: 'item', sizes: [12] });
  assert.equal(candidate('x.com', 'Ad', { edge: 'top', offset: 60 }).reach, 60 + RULES.reachPad);
  assert.equal(candidate('x.com', 'Ad', { edge: 'top', offset: 60 }).sizes, undefined);
  assert.ok(validate(candidate('x.com', 'Ad', { edge: 'top', offset: RULES.maxOffset, size: 13 })), 'the widest candidate is still a valid filter');
});

test('a sighting far from an edge, or malformed, is not a candidate', () => {
  for (const m of [{ edge: 'top', offset: RULES.maxOffset + 1 }, { edge: 'top', offset: -20 }, { edge: 'left', offset: 10 }, { edge: 'top', offset: NaN }, { edge: 'top', offset: '10' }, { edge: 'top' }]) {
    assert.equal(candidate('x.com', 'Ad', m), null, JSON.stringify(m));
  }
  assert.equal(candidate('com', 'Ad', { edge: 'top', offset: 10 }), null);
});

test('bars on the first visit, the user\'s mode from the second', () => {
  const entry = found(), ev = blank();
  assert.equal(visit(entry, ev, 'a', 4, 2, 15), 'probation', 'one visit is never enough');
  assert.equal(visit(entry, ev, 'a', 0, 2, 0), 'probation', 'however much is seen on it');
  assert.equal(visit(entry, ev, 'b', 4, 1, 15), 'confirmed');
  assert.equal(ev.loads, 2);
});

test('the reader alone confirms nothing: the eye has to have seen the label', () => {
  const entry = found(), ev = blank();
  for (const load of ['a', 'b', 'c', 'd']) visit(entry, ev, load, 4, 0, 15);
  assert.equal(entry.state, 'probation');
  visit(entry, ev, 'e', 0, 2, 0);
  assert.equal(entry.state, 'probation', 'two sightings are one short');
  visit(entry, ev, 'e', 0, 1, 0);
  assert.equal(entry.state, 'confirmed');
});

test('a page reload with nothing on it is not a second visit', () => {
  const entry = found(), ev = blank();
  visit(entry, ev, 'a', 4, 3, 15);
  visit(entry, ev, 'b', 0, 0, 15);
  assert.equal(ev.loads, 1);
  assert.equal(entry.state, 'probation');
});

test('a word on every item is part of the site, not a label', () => {
  const entry = found(), ev = blank();
  assert.equal(visit(entry, ev, 'a', 9, 3, 9), 'probation', 'too few items to be sure');
  assert.equal(visit(entry, ev, 'b', 6, 3, 6), 'rejected');
  assert.equal(visit(entry, ev, 'c', 1, 3, 100), 'rejected', 'and it stays rejected');
});

test('a short list where most items match is neither confirmed nor rejected', () => {
  const entry = found(), ev = blank();
  visit(entry, ev, 'a', 3, 3, 4);
  assert.equal(visit(entry, ev, 'b', 0, 1, 0), 'probation');
});

test('exactly half is still allowed', () => {
  const entry = found(), ev = blank();
  visit(entry, ev, 'a', 5, 2, 10);
  assert.equal(visit(entry, ev, 'b', 5, 1, 10), 'confirmed');
});

test('one "not an ad" drops a filter the extension found', () => {
  const entry = found(), ev = blank();
  visit(entry, ev, 'a', 4, 3, 15);
  assert.equal(notAnAd(entry, ev), 'rejected');
  assert.equal(visit(entry, ev, 'b', 4, 3, 15), 'rejected');
  assert.equal(ev.wrong, 1);
});

test('"not an ad" on a built-in or user filter is noted, not obeyed for the whole site', () => {
  for (const source of ['builtin', 'mine']) {
    const entry = { source, state: 'confirmed' }, ev = blank();
    assert.equal(notAnAd(entry, ev), 'confirmed');
    assert.equal(ev.wrong, 1);
  }
});

test('a confirmed filter that starts matching most of what it sees is tried again', () => {
  const entry = { source: 'found', state: 'confirmed' }, ev = blank();
  for (let i = 0; i < 9; i++) visit(entry, ev, `l${i}`, 2, 0, 10);
  assert.equal(entry.state, 'confirmed', 'not before a full window');
  assert.equal(visit(entry, ev, 'l9', 2, 0, 10), 'confirmed', 'a fifth of the items is fine');

  for (let i = 0; i < 10; i++) visit(entry, ev, `m${i}`, 8, 0, 10);
  assert.equal(entry.state, 'probation');
  assert.deepEqual([ev.seen, ev.hits, ev.items, ev.loads], [0, 0, 0, 0], 'with a clean record');
  assert.equal(visit(entry, ev, 'n', 9, 2, 10), 'rejected');
});

test('built-in and user filters are counted but never judged', () => {
  const entry = { source: 'builtin', state: 'confirmed' }, ev = blank();
  for (let i = 0; i < 30; i++) visit(entry, ev, `l${i}`, 10, 0, 10);
  assert.equal(entry.state, 'confirmed');
  assert.equal(ev.matches, 300);
  assert.equal(ev.lastMatch, 1000);
});
