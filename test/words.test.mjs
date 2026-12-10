// The user's own words (src/words.js): what a word finds, and how long it lasts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../src/words.js';

const { words } = globalThis.Unsponsored;
const now = Date.UTC(2026, 11, 10, 12);
const DAY = 24 * 3600 * 1000;
const find = (list, text) => words.matcher(list.map((word) => ({ word }))).find(text);

test('a word is found whatever its capitals and accents', () => {
  assert.equal(find(['Τσούνη'], 'Όλα όσα είπε ο ΤΣΟΥΝΗ σήμερα'), 'Τσούνη');
  assert.equal(find(['τσουνη'], 'για τον Τσούνη και τι ακολουθεί'), 'τσουνη');
  assert.equal(find(['Café'], 'a new CAFE opened'), 'Café');
});

test('a word finds the words it starts, not the ones it is inside', () => {
  assert.equal(find(['εκλογ'], 'Οι εκλογές έρχονται'), 'εκλογ');
  assert.equal(find(['εκλογ'], 'μετά τις εκλογών'), 'εκλογ');
  assert.equal(find(['ship'], 'Ferry operator orders four electric ships'), 'ship');
  assert.equal(find(['ship'], 'a friendship of years'), null, 'not inside another word');
  assert.equal(find(['ship'], '"Ships" sail'), 'ship', 'after a quote is a word\'s start');
});

test('a Greek word with its final ς also finds its other cases', () => {
  assert.equal(words.key('Τσούνης'), 'τσουνη');
  assert.equal(find(['Τσούνης'], 'δήλωση του Τσούνη'), 'Τσούνης');
  assert.equal(find(['ΤΣΟΥΝΗΣ'], 'ο Τσούνης είπε'), 'ΤΣΟΥΝΗΣ');
  assert.equal(words.key('news'), 'news', 'an English s stays: "new" would find too much');
  assert.equal(words.key('ως'), 'ωσ', 'too short to lose a letter');
});

test('several words are a phrase, and a longer one wins', () => {
  assert.equal(find(['κόκκινο χαλί'], 'στο κόκκινο   χαλί χθες'), 'κόκκινο χαλί');
  assert.equal(find(['κόκκινο χαλί'], 'κόκκινο φόρεμα'), null);
  assert.equal(find(['κόκκινο', 'κόκκινο χαλί'], 'το κόκκινο χαλί'), 'κόκκινο χαλί');
});

test('a word lasts a week, a month or always, and goes when it runs out', () => {
  let list = words.add([], 'Τσούνη', 'month', now);
  list = words.add(list, 'εκλογ', 'week', now);
  list = words.add(list, 'ακρίβεια', 'always', now);
  assert.deepEqual(list.map((e) => e.word), ['ακρίβεια', 'εκλογ', 'Τσούνη']);
  assert.equal(words.next(list, now), now + 7 * DAY);
  assert.deepEqual(words.left(list[1], now), { days: 7 });
  assert.deepEqual(words.left(list[1], now + 6 * DAY), { days: 1 });
  assert.deepEqual(words.left(list[1], now + 7 * DAY - 5 * 3600 * 1000), { hours: 5 });
  assert.deepEqual(words.left(list[1], now + 7 * DAY - 60 * 1000), { hours: 1 }, 'never less than an hour');
  assert.deepEqual(words.left(list[2], now), { days: 30 });
  assert.deepEqual(words.left(list[0], now), { always: true });
  assert.deepEqual(words.live(list, now + 8 * DAY).map((e) => e.word), ['ακρίβεια', 'Τσούνη']);
  assert.deepEqual(words.live(list, now + 31 * DAY).map((e) => e.word), ['ακρίβεια']);
});

test('the same word again takes the place of the first, with its new time', () => {
  let list = words.add([], 'Τσούνη', 'week', now);
  list = words.add(list, 'ΤΣΟΥΝΗ', 'always', now + 1000);
  assert.equal(list.length, 1);
  assert.deepEqual(list[0], { word: 'ΤΣΟΥΝΗ', until: 0, added: now + 1000 });
  assert.deepEqual(words.remove(list, 'τσουνη', now), []);
});

test('what is not a word is refused', () => {
  for (const w of ['', ' ', 'a', '12', '!!', 'x'.repeat(61)]) assert.equal(words.add([], w, 'week', now), null, JSON.stringify(w));
  assert.equal(words.add([], 'word', 'day', now), null, 'no such span');
  assert.equal(words.matcher([]), null);
  assert.deepEqual(words.live([{ word: 'ok', until: 0 }, null, { word: 1 }, { word: 'x' }], now), [{ word: 'ok', until: 0 }]);
});

test('signs in a word are taken as written', () => {
  assert.equal(find(['C++'], 'learning c++ today'), 'C++');
  assert.equal(find(['(Ad)'], 'a (ad) here'), '(Ad)');
});

test('a selection is what it says, without its punctuation, and no longer than a name', () => {
  assert.equal(words.picked('  «Τσούνη», '), 'Τσούνη');
  assert.equal(words.picked('"Kostas  Tsounis"\n'), 'Kostas Tsounis');
  assert.equal(words.picked('the cost of living'), 'the cost of living');
  assert.equal(words.picked('one two three four five'), null, 'more than four words');
  assert.equal(words.picked('x'.repeat(41)), null, 'more than 40 letters');
  assert.equal(words.picked('...'), null);
  assert.equal(words.picked('2024'), null, 'no letter');
  assert.equal(words.picked(undefined), null);
});
