import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  normLabel, canonSite, validate, filterId, merge, addToStore, syncBuiltin, removeSite, applies, filtersForHost, placements, rekey,
} from '../src/filters.js';

const base = { v: 1, site: 'x.com', label: 'Promoted' };
const pack = JSON.parse(readFileSync(new URL('../packs/builtin.json', import.meta.url), 'utf8'));

test('labels that look the same are the same', () => {
  assert.equal(normLabel('  Promoted '), 'promoted');
  assert.equal(normLabel('Paid   partnership'), 'paid partnership');
  assert.equal(normLabel('Ｓｐｏｎｓｏｒｅｄ'), 'sponsored');          // full-width letters
  assert.equal(normLabel('ΧΟΡΗΓΟΎΜΕΝΗ'), normLabel('χορηγούμενη'));
});

test('a site is named without the prefixes that only pick a front end', () => {
  assert.equal(canonSite('www.Facebook.com'), 'facebook.com');
  assert.equal(canonSite('m.facebook.com.'), 'facebook.com');
  assert.equal(canonSite('web.de'), 'web.de');
  assert.equal(canonSite('news.example.co.uk'), 'news.example.co.uk');
  assert.equal(canonSite('localhost'), 'localhost');
  assert.equal(canonSite('grid.localhost'), 'grid.localhost');
});

test('things that are not a site are refused', () => {
  for (const bad of ['', 'com', 'https://x.com', 'x.com/path', 'x.com:8080', 'a..b', '-x.com', 'x_y.com', '*.x.com', null, undefined, 42]) {
    assert.equal(canonSite(bad), '', String(bad));
  }
});

test('a minimal filter gets the usual placement', () => {
  assert.deepEqual(validate(base), { v: 1, site: 'x.com', label: 'Promoted', edge: 'top', reach: 130, scope: 'item' });
});

test('a full filter is kept, tidied, and unknown fields are dropped', () => {
  const f = validate({ v: 1, site: 'WWW.X.com', label: '  Promoted ', edge: 'bottom', reach: 59.6, scope: 'section', sizes: [13, 12.2, 13], lang: 'EN', selector: '.ad', run: 'alert(1)' });
  assert.deepEqual(f, { v: 1, site: 'x.com', label: 'Promoted', edge: 'bottom', reach: 60, scope: 'section', sizes: [12, 13], lang: 'en' });
});

test('invalid filters are refused, not repaired', () => {
  const bad = [
    null, 'x', {}, { ...base, v: 2 }, { ...base, v: undefined },
    { ...base, site: 'com' }, { ...base, site: '' },
    { ...base, label: 'A' }, { ...base, label: 'x'.repeat(41) }, { ...base, label: '12:45' }, { ...base, label: '···' }, { ...base, label: 7 },
    { ...base, label: 'Like' }, { ...base, label: ' reply ' }, { ...base, label: 'Μου αρέσει' },
    { ...base, edge: 'left' }, { ...base, scope: 'page' },
    { ...base, reach: 10 }, { ...base, reach: 401 }, { ...base, reach: '130' }, { ...base, reach: NaN },
    { ...base, sizes: 13 }, { ...base, sizes: [4] }, { ...base, sizes: ['13'] },
    { ...base, lang: 'english' }, { ...base, lang: 5 },
  ];
  for (const raw of bad) assert.equal(validate(raw), null, JSON.stringify(raw));
});

test('the id depends on site, label and edge only', async () => {
  const id = await filterId(validate(base));
  assert.match(id, /^[a-z2-7]{16}$/);
  assert.equal(id, '4y2fpozzyiyq4kah');   // pinned: changing the recipe would orphan everyone's filters
  assert.equal(await filterId(validate({ ...base, label: ' promoted', edge: 'top', reach: 60, sizes: [12] })), id);
  assert.equal(await filterId(validate({ ...base, site: 'www.x.com' })), id);
  assert.notEqual(await filterId(validate({ ...base, site: 'y.com' })), id);
  assert.notEqual(await filterId(validate({ ...base, label: 'Sponsored' })), id);

  const low = await filterId(validate({ ...base, edge: 'bottom' }));
  assert.equal(low, 'wmmxy7ix4kxfv3kz');   // pinned too
  assert.notEqual(low, id, 'the same label at the other edge is another filter');
  assert.equal(await filterId(validate({ ...base, edge: 'bottom', reach: 60, scope: 'section', sizes: [13] })), low);
});

test('a filter kept under its id from before 1.0.11 moves to its id now, with what it matched', async () => {
  const top = validate({ ...base, label: 'Sponsored' });
  const bottom = validate({ ...base, edge: 'bottom', reach: 50, sizes: [13] });
  const old = await filterId({ ...bottom, edge: 'top' });          // the recipe without the edge
  const store = {
    [await filterId(top)]: { filter: top, source: 'builtin', state: 'confirmed', enabled: true, created: 1 },
    [old]: { filter: bottom, source: 'found', state: 'confirmed', enabled: false, created: 2 },
  };
  const evidence = { [old]: { hits: 5 } };
  assert.equal(await rekey(store, evidence), true);
  const now = await filterId(bottom);
  assert.deepEqual(Object.keys(store).sort(), [await filterId(top), now].sort(), 'a top filter keeps its id');
  assert.deepEqual(store[now], { filter: bottom, source: 'found', state: 'confirmed', enabled: false, created: 2 }, 'the user\'s switch moves with it');
  assert.deepEqual(evidence, { [now]: { hits: 5 } });
  assert.equal(await rekey(store, evidence), false, 'once');
});

test('a label confirmed at one edge may still be found at the other, painted the same', async () => {
  const store = {};
  const first = await addToStore(store, { ...base, label: 'Ad', edge: 'bottom', reach: 42, sizes: [13] }, 'found');
  assert.equal(placements(store, 'www.x.com').get('ad'), null, 'not while the first is on trial');
  store[first.id].state = 'confirmed';
  assert.deepEqual(placements(store, 'www.x.com').get('ad'), { edges: ['bottom'], sizes: [13] });
  assert.equal(placements(store, 'x.com').get('promoted'), undefined, 'a word with no filter: everything to find');

  const top = await addToStore(store, { ...base, label: 'Ad', edge: 'top', reach: 40, sizes: [13] }, 'found');
  assert.equal(Object.keys(store).length, 2, 'two filters for one label');
  assert.equal(placements(store, 'x.com').get('ad'), null, 'both edges: nothing left to find');

  delete store[top.id];
  store[first.id].state = 'rejected';
  assert.equal(placements(store, 'x.com').get('ad'), null, 'refused at one edge: not tried at the other');
  await addToStore(store, { ...base, label: 'Sponsored', edge: 'bottom' }, 'mine');
  assert.equal(placements(store, 'x.com').get('sponsored'), null, 'the user chose where it goes');
});

test('a filter the user makes takes the place of a trial at the other edge, not of a confirmed one', async () => {
  const store = {};
  const trial = await addToStore(store, { ...base, label: 'Ad', edge: 'bottom' }, 'found');
  const other = await addToStore(store, { ...base, site: 'y.com', label: 'Ad', edge: 'bottom' }, 'found');
  const mine = await addToStore(store, { ...base, label: 'Ad', edge: 'top' }, 'mine');
  assert.deepEqual(mine.dropped, [trial.id]);
  assert.equal(mine.changed, true);
  assert.deepEqual(Object.keys(store).sort(), [mine.id, other.id].sort(), 'another site keeps its own');

  const kept = await addToStore(store, { ...base, label: 'Sponsored', edge: 'bottom' }, 'found');
  store[kept.id].state = 'confirmed';
  assert.deepEqual((await addToStore(store, { ...base, label: 'Sponsored', edge: 'top' }, 'mine')).dropped, []);
  assert.ok(store[kept.id], 'confirmed by its own record, it stays');
});

test('filters with the same identity combine', () => {
  const a = validate({ ...base, edge: 'top', reach: 60, scope: 'item', sizes: [13] });
  const b = validate({ ...base, edge: 'bottom', reach: 90, scope: 'item', sizes: [12] });
  const c = validate({ ...base, edge: 'bottom', reach: 40, scope: 'section', sizes: [13, 15] });
  assert.deepEqual(merge([a, b, c]), { v: 1, site: 'x.com', label: 'Promoted', edge: 'bottom', reach: 90, scope: 'item', sizes: [12, 13, 15] });
  assert.equal(merge([a, validate(base)]).sizes, undefined, 'one without a size hint means any size');
  assert.equal(merge([a, b]).edge, 'top', 'a tie goes to the first');
});

test('the built-in pack is valid, has no duplicates and names facebook.com', async () => {
  const ids = new Set();
  for (const raw of pack.filters) {
    const f = validate(raw);
    assert.ok(f, JSON.stringify(raw));
    assert.deepEqual(f, raw, 'already in clean form');
    ids.add(await filterId(f));
  }
  assert.equal(ids.size, pack.filters.length);
  const en = pack.filters.filter((f) => f.site === 'facebook.com' && !f.lang).map((f) => f.label);
  assert.deepEqual(en, ['Ad', 'Sponsored']);
});

test('built-in filters follow the pack; the user\'s switch survives', async () => {
  const store = {};
  assert.equal(await syncBuiltin(store, pack.filters, 1000), true);
  assert.equal(Object.keys(store).length, pack.filters.length);
  assert.equal(await syncBuiltin(store, pack.filters, 2000), false, 'nothing to write the second time');

  const [id] = Object.keys(store);
  store[id].enabled = false;
  const changedPack = pack.filters.map((f, i) => (i === 0 ? { ...f, reach: 200 } : f)).slice(0, -1);
  assert.equal(await syncBuiltin(store, changedPack, 3000), true);
  assert.equal(store[id].filter.reach, 200);
  assert.equal(store[id].enabled, false);
  assert.equal(store[id].created, 1000);
  assert.equal(Object.keys(store).length, pack.filters.length - 1, 'an entry dropped from the pack is removed');
  assert.equal(await syncBuiltin(store, [{ v: 1, site: 'com', label: 'Ad' }], 4000), true, 'an invalid entry is skipped, the rest go');
  assert.deepEqual(store, {});
});

test('a user filter is added once, merges with itself, and never replaces a built-in one', async () => {
  const store = {};
  const first = await addToStore(store, { ...base, sizes: [12] }, 'mine', 1);
  assert.equal(first.changed, true);
  assert.deepEqual((await addToStore(store, { ...base, sizes: [12] }, 'mine', 2)), { id: first.id, changed: false, dropped: [] });
  assert.equal((await addToStore(store, { ...base, reach: 200, sizes: [14] }, 'mine', 3)).changed, true);
  assert.deepEqual(store[first.id].filter.sizes, [12, 14]);
  assert.equal(store[first.id].filter.reach, 200);
  assert.equal(store[first.id].created, 1);
  assert.equal(await addToStore(store, { ...base, label: 'Share' }, 'mine'), null);

  await syncBuiltin(store, [{ ...base, reach: 50 }]);
  assert.equal(store[first.id].source, 'builtin');
  assert.equal((await addToStore(store, { ...base, reach: 300 }, 'mine')).changed, false);
  assert.equal(store[first.id].filter.reach, 50);
});

test('removing a site keeps its built-in filters', async () => {
  const store = {};
  await syncBuiltin(store, [{ v: 1, site: 'x.com', label: 'Ad' }]);
  await addToStore(store, base, 'mine');
  await addToStore(store, { ...base, site: 'y.com' }, 'mine');
  await addToStore(store, { ...base, label: 'Sponsored' }, 'found');
  assert.equal(removeSite(store, 'x.com', ['found']).length, 1, 'only what was found');
  assert.equal(removeSite(store, 'www.x.com').length, 1);
  assert.deepEqual(Object.values(store).map((e) => `${e.source} ${e.filter.site} ${e.filter.label}`).sort(), ['builtin x.com Ad', 'mine y.com Promoted']);
  assert.deepEqual(removeSite(store, 'x.com'), []);
});

test('a filter applies to its site and the hosts under it, and to nothing else', async () => {
  assert.ok(applies('facebook.com', 'facebook.com'));
  assert.ok(applies('facebook.com', 'www.facebook.com'));
  assert.ok(applies('facebook.com', 'M.Facebook.com.'));
  assert.ok(!applies('facebook.com', 'notfacebook.com'));
  assert.ok(!applies('facebook.com', 'facebook.com.evil.example'));
  assert.ok(!applies('www.example.com', 'example.com'));

  const store = {};
  await syncBuiltin(store, pack.filters);
  await addToStore(store, base, 'mine');
  const fb = filtersForHost(store, 'www.facebook.com');
  assert.equal(fb.length, pack.filters.length);
  assert.ok(fb.every((f) => f.id && f.key === normLabel(f.label) && f.site === 'facebook.com'));
  assert.deepEqual(filtersForHost(store, 'x.com').map((f) => f.label), ['Promoted']);
  assert.deepEqual(filtersForHost(store, 'example.org'), []);

  for (const e of Object.values(store)) if (e.filter.label === 'Ad') e.enabled = false;
  assert.ok(!filtersForHost(store, 'facebook.com').some((f) => f.label === 'Ad'), 'a filter the user switched off is not used');
});

test('who vouches for a filter decides how it starts, and who outranks whom', async () => {
  const store = {};
  const { id } = await addToStore(store, base, 'found', 1);
  assert.equal(store[id].state, 'probation');
  assert.deepEqual(filtersForHost(store, 'x.com').map((f) => [f.source, f.state]), [['found', 'probation']]);

  store[id].state = 'rejected';
  assert.deepEqual(filtersForHost(store, 'x.com'), [], 'a rejected filter is not used');
  assert.equal(placements(store, 'www.x.com').get('promoted'), null, 'but the site still has its answer');
  assert.equal((await addToStore(store, { ...base, reach: 300 }, 'found')).changed, false, 'finding it again changes nothing');
  assert.equal(store[id].state, 'rejected');

  assert.equal((await addToStore(store, base, 'mine')).changed, true, 'the user asking for it brings it back');
  assert.deepEqual([store[id].source, store[id].state, store[id].created], ['mine', 'confirmed', 1]);
  assert.equal((await addToStore(store, { ...base, reach: 300 }, 'found')).changed, false, 'what is found never edits what the user made');

  const other = await addToStore(store, { ...base, label: 'Sponsored' }, 'mine');
  assert.equal(store[other.id].state, 'confirmed');
  await addToStore(store, { ...base, label: 'Advertisement' }, 'found');
  await syncBuiltin(store, [{ ...base, label: 'Advertisement' }]);
  assert.deepEqual(Object.values(store).filter((e) => e.filter.label === 'Advertisement').map((e) => [e.source, e.state]), [['builtin', 'confirmed']]);
});


test('the pages hear what the user said about banners and blocks further away', async () => {
  const store = {};
  const { id } = await addToStore(store, base, 'found', 1);
  assert.deepEqual([filtersForHost(store, 'x.com')[0].banners, filtersForHost(store, 'x.com')[0].further], [undefined, undefined], 'not asked yet');
  Object.assign(store[id], { banners: false, further: 120 });
  assert.deepEqual([filtersForHost(store, 'x.com')[0].banners, filtersForHost(store, 'x.com')[0].further], [false, 120]);
});
