// The user's own words: posts that have one are hidden like sponsored posts (content.js).
// Asked for by a user on Facebook (2026-12-10): to hide every post that names someone,
// or a topic of the day, by a few key words. Pure, so the service worker, the popup,
// the pages and the tests share it.
//
// A word matches the start of a word in a post, whatever its capitals and accents:
// "τσουνη" finds "Τσούνη", "ΤΣΟΥΝΗ" and "Τσούνης"; "εκλογ" finds "εκλογές" and
// "εκλογών". A Greek word given with its final ς also finds itself without it, so
// "Τσούνης" (the name) finds "του Τσούνη" (its other cases). Several words are a phrase.
(() => {
  const U = (globalThis.Unsponsored ||= {});

  const MAX = 300;           // words kept
  const LONGEST = 60;        // characters in one
  const DAY = 24 * 3600 * 1000;
  const FOR = { week: 7 * DAY, month: 30 * DAY, always: 0 };   // the owner's spans, in this order

  // Lower case, no accents, one kind of sigma, single spaces.
  const norm = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/ς/g, 'σ').replace(/\s+/g, ' ').trim();

  // What a word is looked for as.
  function key(word) {
    const n = norm(word);
    return /ς$/.test(String(word).trim().toLowerCase()) && n.length >= 4 ? n.slice(0, -1) : n;
  }

  // Two letters at least, a letter among them, not too long.
  const valid = (word) => typeof word === 'string' && key(word).length >= 2 && /\p{L}/u.test(word) && word.trim().length <= LONGEST;

  // The words still in force.
  const live = (list, now = Date.now()) => (Array.isArray(list) ? list : [])
    .filter((e) => e && valid(e.word) && (!e.until || e.until > now));

  // The list with `word` added for `span` ('week', 'month' or 'always'), in place of the
  // same word if it was there.
  function add(list, word, span, now = Date.now()) {
    if (!valid(word) || !(span in FOR)) return null;
    const k = key(word);
    const rest = live(list, now).filter((e) => key(e.word) !== k);
    return [{ word: word.trim().replace(/\s+/g, ' '), until: FOR[span] ? now + FOR[span] : 0, added: now }, ...rest].slice(0, MAX);
  }

  const remove = (list, word, now = Date.now()) => live(list, now).filter((e) => key(e.word) !== key(word));

  // When the next word runs out (0: none does).
  function next(list, now = Date.now()) {
    const t = live(list, now).map((e) => e.until).filter(Boolean);
    return t.length ? Math.min(...t) : 0;
  }

  // How long a word has left: { always } or { days } or { hours } (at least 1).
  function left(entry, now = Date.now()) {
    if (!entry.until) return { always: true };
    const ms = entry.until - now;
    return ms >= DAY ? { days: Math.round(ms / DAY) } : { hours: Math.max(1, Math.round(ms / 3600000)) };
  }

  const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // Finds the words in text: returns the word (as the user wrote it) of the first one
  // found, or null. Longer words first, so a phrase wins over its first word.
  function matcher(list) {
    const byKey = new Map();
    for (const e of list) if (!byKey.has(key(e.word))) byKey.set(key(e.word), e.word);
    if (!byKey.size) return null;
    const keys = [...byKey.keys()].sort((a, b) => b.length - a.length).map(escape);
    const re = new RegExp(`(?:^|[^\\p{L}\\p{N}])(${keys.join('|')})`, 'u');
    return {
      keys: new Set(byKey.keys()),
      find(text) {
        const m = re.exec(norm(text));
        return m ? byKey.get(m[1]) : null;
      },
    };
  }

  // What the user selected to hide, without the punctuation around it: a word or a name,
  // no longer than 40 letters and four words. Null for anything else.
  function picked(text) {
    const word = String(text ?? '').replace(/\s+/g, ' ').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
    return word.length <= 40 && word.split(' ').length <= 4 && valid(word) ? word : null;
  }

  U.words = { norm, key, valid, live, add, remove, next, left, matcher, picked, FOR };
})();
