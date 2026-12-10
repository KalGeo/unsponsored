// How the extension finds a site's filter by itself (docs/DESIGN.md §5.3).
//
// The pages report what they see; this module keeps the record. A word from the ad
// vocabulary that stands alone near the edge of a list item makes a candidate
// filter, on probation. On probation nothing is hidden: a block whose label the eye
// has seen on screen asks the user whether it is an ad, and the answer settles the
// filter for the site, either way, until the user changes it (answered). Only too
// many matches (the word on most of a list's items) drops a filter without asking.
// Until 1.0.11 three sightings on two visits confirmed a filter by itself; the owner
// wanted to be the one who says when the extension is not sure (2026-12-10).
//
// Pure module: used by the service worker and, in node, by the tests.
import { canonSite, validate } from './filters.js';

export const RULES = {
  maxOffset: 130,       // px from the block's edge within which a word can be its label
  reachPad: 24,         // slack added to the measured offset to make the filter's reach
  minHits: 3,           // labels the eye must have seen …
  minLoads: 2,          // … on this many page loads
  maxShare: 0.5,        // matches may be at most this share of a list's items
  minItems: 10,         // items to see before "too many matches" can reject
  window: 100,          // a confirmed filter is re-examined every this many items
};

// The vocabulary words to try on a page, given its languages (most specific first).
export function wordsFor(vocabulary, langs) {
  const out = new Set(vocabulary.en || []);
  for (const lang of langs) {
    const code = String(lang || '').slice(0, 2).toLowerCase();
    for (const w of vocabulary[code] || []) out.add(w);
  }
  return [...out];
}

// A candidate filter from one sighting: `word` seen `offset` px from the `edge` of a
// list item, painted at `size` px. Null if the sighting does not qualify.
export function candidate(host, word, { edge, offset, size }) {
  const site = canonSite(host);
  if (!site || (edge !== 'top' && edge !== 'bottom')) return null;
  if (typeof offset !== 'number' || !Number.isFinite(offset) || offset < -6 || offset > RULES.maxOffset) return null;
  const filter = { v: 1, site, label: word, edge, reach: Math.max(40, Math.ceil(offset) + RULES.reachPad), scope: 'item' };
  if (typeof size === 'number' && size >= 8 && size <= 40) filter.sizes = [Math.round(size)];
  return filter;
}

// What a filter has matched so far.
//   seen:  list items where the reader found the label
//   hits:  of those, the ones the eye confirmed on screen (probation only)
//   items: list items looked at
export const blank = () => ({ seen: 0, hits: 0, items: 0, loads: 0, lastLoad: '', recentSeen: 0, recentItems: 0, matches: 0, lastMatch: 0, wrong: 0 });

const judged = (entry) => entry.source === 'found' || entry.source === 'subscribed';

// Adds one report from a page to a filter's record and moves the filter between
// states when the record says so. Returns the state afterwards.
export function observe(entry, ev, { seen = 0, hits = 0, items = 0, load = '' }, now = Date.now()) {
  if (seen) { ev.matches += seen; ev.lastMatch = now; }
  if (!judged(entry) || entry.state === 'rejected') return entry.state;

  if (entry.state === 'probation') {
    ev.seen += seen;
    ev.hits += hits;
    ev.items += items;
    if (load && load !== ev.lastLoad && (seen || hits)) { ev.loads++; ev.lastLoad = load; }
    const tooMany = ev.seen > ev.items * RULES.maxShare;
    if (tooMany && ev.items >= RULES.minItems) entry.state = 'rejected';
    return entry.state;
  }

  // What the user said stands, whatever the filter goes on to match.
  if (entry.user) return entry.state;
  // Confirmed: keep it honest. If it starts matching most of what it sees, try it again.
  ev.recentSeen += seen;
  ev.recentItems += items;
  if (ev.recentItems >= RULES.window) {
    if (ev.recentSeen > ev.recentItems * RULES.maxShare) {
      entry.state = 'probation';
      Object.assign(ev, { seen: 0, hits: 0, items: 0, loads: 0, lastLoad: '' });   // a fresh trial
    }
    ev.recentSeen = 0;
    ev.recentItems = 0;
  }
  return entry.state;
}

// A page's eye saw a found filter's label, standing alone, further from the filter's
// edge than the filter reaches, in two blocks of a list (content.js, farther): `offset`
// px at most, painted at `size` px. A filter on trial, which asks about everything it
// takes, is made to reach that far, with the usual room, up to maxOffset, and the size
// is added to its hints. A confirmed one asks first: `further` is how far it would
// reach, until the user answers (answered); once they said no, it stays where it is.
// Says whether anything changed.
export function reachFurther(entry, offset, size) {
  if (!judged(entry) || entry.state === 'rejected' || entry.further === false) return false;
  if (typeof offset !== 'number' || !Number.isFinite(offset) || offset < 0 || offset > RULES.maxOffset) return false;
  const f = entry.filter;
  const reach = Math.ceil(offset) + RULES.reachPad;
  if (reach <= f.reach) return false;
  if (entry.state === 'confirmed') {
    if (reach <= (entry.further || 0)) return false;
    entry.further = reach;
    return true;
  }
  const raw = { ...f, reach };
  if (f.sizes && typeof size === 'number' && size >= 8 && size <= 40) raw.sizes = [...f.sizes, Math.round(size)];
  const next = validate(raw);
  if (!next || JSON.stringify(next) === JSON.stringify(f)) return false;
  entry.filter = next;
  return true;
}

// The user said a hidden block was not an ad. A filter the extension found by itself
// is dropped for that site; one the user made or that shipped is only noted.
export function notAnAd(entry, ev) {
  ev.wrong++;
  if (judged(entry)) entry.state = 'rejected';
  return entry.state;
}

// The user answered a question on a page, or changed an answer in the popup: whether
// what a filter takes there is an ad. kind: 'item' (what it takes in lists: the filter
// itself), 'banner' (banners with its label), 'further' (blocks a little further from
// its edge than it reaches). Holds for the whole site, until the user changes it.
// Says whether anything changed.
export function answered(entry, kind, yes, ev) {
  if (!yes) ev.wrong++;
  const before = JSON.stringify(entry);
  if (kind === 'banner') entry.banners = !!yes;
  else if (kind === 'further') {
    if (!yes) entry.further = false;
    else if (typeof entry.further === 'number') {
      const next = validate({ ...entry.filter, reach: Math.max(entry.filter.reach, entry.further) });
      if (next) entry.filter = next;
      delete entry.further;
    }
  } else {
    entry.state = yes ? 'confirmed' : 'rejected';
    entry.user = true;
  }
  return JSON.stringify(entry) !== before;
}

// The user said a banner a filter hid was not an ad (content.js, bannerFor). The
// filter keeps what it takes in lists, where it was judged; it takes no banners on
// that site again. Says whether that changed.
export function notABanner(entry, ev) {
  ev.wrong++;
  if (entry.banners === false) return false;
  entry.banners = false;
  return true;
}
