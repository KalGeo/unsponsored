// How the extension finds a site's filter by itself (docs/DESIGN.md §5.3).
//
// The pages report what they see; this module decides. A word from the ad
// vocabulary that stands alone near the edge of a list item makes a candidate
// filter, on probation. On probation a block is hidden only after the eye has seen
// the label on screen, and only as a bar. Enough of that on separate visits
// confirms the filter; too many matches, or one "not an ad", rejects it.
//
// Pure module: used by the service worker and, in node, by the tests.
import { canonSite } from './filters.js';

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
    else if (!tooMany && ev.hits >= RULES.minHits && ev.loads >= RULES.minLoads) entry.state = 'confirmed';
    return entry.state;
  }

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

// The user said a hidden block was not an ad. A filter the extension found by itself
// is dropped for that site; one the user made or that shipped is only noted.
export function notAnAd(entry, ev) {
  ev.wrong++;
  if (judged(entry)) entry.state = 'rejected';
  return entry.state;
}
