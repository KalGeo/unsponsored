// Filters say what to hide the way a person would: "on this site, the block that
// carries this word". No selectors, scripts or URLs (docs/DESIGN.md §1–2).
//
// Pure module: used by the service worker and, in node, by the tests.

export const VERSION = 1;
export const DEFAULT_REACH = 130;
const EDGES = ['top', 'bottom'];
const SCOPES = ['item', 'section'];
const MAX_SIZES = 8;

// What makes two labels the same label.
export function normLabel(s) {
  return String(s).normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

// Interface words that can never be a label, whoever asks. Translations are best-effort.
export const STOPLIST = new Set([
  // en
  'like', 'reply', 'share', 'home', 'follow', 'following', 'followers', 'comment', 'comments', 'more', 'see more',
  'menu', 'search', 'save', 'send', 'post', 'edit', 'delete', 'back', 'next', 'close', 'ok', 'cancel', 'yes', 'no',
  'new', 'login', 'log in', 'sign in', 'sign up', 'subscribe', 'friends', 'message', 'messages', 'notifications',
  'settings', 'help', 'about', 'privacy', 'terms',
  // el
  'μου αρέσει', 'απάντηση', 'κοινοποίηση', 'αρχική', 'ακολούθησε', 'σχόλιο', 'σχόλια', 'περισσότερα',
  // de
  'gefällt mir', 'antworten', 'teilen', 'startseite', 'folgen', 'kommentar', 'kommentare', 'kommentieren', 'mehr',
  // fr
  "j'aime", 'j’aime', 'répondre', 'partager', 'accueil', 'suivre', 'commentaire', 'commentaires', 'commenter', 'plus',
  // es
  'me gusta', 'responder', 'compartir', 'inicio', 'seguir', 'comentario', 'comentarios', 'comentar', 'más',
  // it
  'mi piace', 'rispondi', 'condividi', 'segui', 'commento', 'commenti', 'commenta', 'altro',
  // pt
  'curtir', 'gosto', 'compartilhar', 'partilhar', 'início', 'comentário', 'comentários', 'mais',
  // nl
  'vind ik leuk', 'reageren', 'delen', 'startpagina', 'volgen', 'reactie', 'reacties', 'meer',
  // pl
  'lubię to', 'odpowiedz', 'udostępnij', 'strona główna', 'obserwuj', 'komentarz', 'komentarze', 'więcej',
  // tr
  'beğen', 'yanıtla', 'paylaş', 'ana sayfa', 'takip et', 'yorum', 'yorumlar', 'yorum yap',
  // ru
  'нравится', 'ответить', 'поделиться', 'главная', 'подписаться', 'комментарий', 'комментарии', 'ещё',
].map(normLabel));

// A host as a filter names it: lower case, without the prefixes that only choose a
// front end of the same site. Returns '' for anything that is not a plain host name.
export function canonSite(host) {
  let h = String(host ?? '').trim().toLowerCase().replace(/\.$/, '');
  const m = /^(?:www|m|mobile|touch|web)\.(.+)$/.exec(h);
  if (m && m[1].includes('.')) h = m[1];          // "m.example.com" → "example.com", but "web.de" stays
  if (h.length > 253 || !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(h)) return '';
  // A bare top-level name would cover every site under it.
  return h.includes('.') || h === 'localhost' ? h : '';
}

// A clean copy of a filter from any source, or null if it is not one.
// Unknown fields are dropped; out-of-range values are not repaired.
export function validate(raw) {
  if (!raw || typeof raw !== 'object' || raw.v !== VERSION) return null;
  const site = canonSite(raw.site);
  if (!site || typeof raw.label !== 'string') return null;

  const label = raw.label.normalize('NFKC').replace(/\s+/g, ' ').trim();
  const length = [...label].length;
  if (length < 2 || length > 40 || !/\p{L}/u.test(label) || STOPLIST.has(normLabel(label))) return null;

  const edge = raw.edge ?? 'top';
  const scope = raw.scope ?? 'item';
  const reach = raw.reach ?? DEFAULT_REACH;
  if (!EDGES.includes(edge) || !SCOPES.includes(scope)) return null;
  if (typeof reach !== 'number' || !Number.isFinite(reach) || reach < 20 || reach > 400) return null;

  const out = { v: VERSION, site, label, edge, reach: Math.round(reach), scope };
  if (raw.sizes !== undefined) {
    if (!Array.isArray(raw.sizes) || raw.sizes.some((s) => typeof s !== 'number' || !Number.isFinite(s) || s < 8 || s > 40)) return null;
    const sizes = [...new Set(raw.sizes.map(Math.round))].sort((a, b) => a - b).slice(0, MAX_SIZES);
    if (sizes.length) out.sizes = sizes;
  }
  if (raw.lang !== undefined) {
    if (typeof raw.lang !== 'string' || !/^[a-z]{2,3}$/i.test(raw.lang)) return null;
    out.lang = raw.lang.toLowerCase();
  }
  return out;
}

// Identity: site and label only. The other fields are properties measured when the
// filter was made, which is what lets independent users arrive at the same filter.
const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
export async function filterId(f) {
  const text = `v${VERSION}|${f.site}|${normLabel(f.label)}`;
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  let out = '', acc = 0, bits = 0;
  for (let i = 0; out.length < 16; i++) {
    acc = (acc << 8) | bytes[i];
    bits += 8;
    while (bits >= 5 && out.length < 16) {
      bits -= 5;
      out += B32[(acc >>> bits) & 31];
    }
    acc &= (1 << bits) - 1;
  }
  return out;
}

const mode = (values) => {
  const count = new Map();
  for (const v of values) count.set(v, (count.get(v) || 0) + 1);
  let best = values[0];
  for (const [v, n] of count) if (n > count.get(best)) best = v;
  return best;                                    // ties go to the earliest
};

// Several valid filters with the same identity, combined into one: the most common
// edge and scope, the furthest reach, every size seen.
export function merge(list) {
  const first = list[0];
  const out = {
    v: VERSION, site: first.site, label: first.label,
    edge: mode(list.map((f) => f.edge)),
    reach: Math.max(...list.map((f) => f.reach)),
    scope: mode(list.map((f) => f.scope)),
  };
  const sizes = [...new Set(list.flatMap((f) => f.sizes || []))].sort((a, b) => a - b).slice(0, MAX_SIZES);
  if (sizes.length && list.every((f) => f.sizes)) out.sizes = sizes;   // one without a hint means "any size"
  if (first.lang && list.every((f) => f.lang === first.lang)) out.lang = first.lang;
  return out;
}

// ---- the store ----------------------------------------------------------------
// { [id]: { filter, source, state, enabled, created } }, kept in chrome.storage.local
// by the service worker. These functions change the object they are given and say
// whether anything changed, so the caller writes only when it has to.
//
// source: builtin | found | mine | subscribed       (docs/DESIGN.md §5)
// state:  probation | confirmed | rejected           (§5.3; see discovery.js)
// What a filter has matched so far is kept apart (discovery.js), because it changes
// often and the pages do not need to hear about it.

// Filters nobody vouched for start on probation.
const startState = (source) => (source === 'found' || source === 'subscribed' ? 'probation' : 'confirmed');

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Adds a filter or folds it into the one already there. The user's own switch
// (`enabled`) is never touched. Returns { id, changed }, or null for an invalid filter.
export async function addToStore(store, raw, source, now = Date.now()) {
  const filter = validate(raw);
  if (!filter) return null;
  const id = await filterId(filter);
  const old = store[id];
  if (!old) {
    store[id] = { filter, source, state: startState(source), enabled: true, created: now };
    return { id, changed: true };
  }
  if (source === 'builtin') {                     // the pack is the authority on built-in filters
    const changed = old.source !== 'builtin' || old.state !== 'confirmed' || !same(old.filter, filter);
    old.source = 'builtin';
    old.state = 'confirmed';
    old.filter = filter;
    return { id, changed };
  }
  if (old.source === 'builtin') return { id, changed: false };
  if (source === 'mine' && old.source !== 'mine') {   // the user asking for it outranks whatever was found
    old.source = 'mine';
    old.state = 'confirmed';
    old.filter = merge([filter, old.filter]);
    return { id, changed: true };
  }
  if (old.source === 'mine' && source !== 'mine') return { id, changed: false };
  if (old.state === 'rejected') return { id, changed: false };
  const merged = merge([old.filter, filter]);
  const changed = !same(old.filter, merged);
  old.filter = merged;
  return { id, changed };
}

// Makes the store's built-in filters equal to the pack shipped with this version.
export async function syncBuiltin(store, pack, now = Date.now()) {
  let changed = false;
  const keep = new Set();
  for (const raw of pack) {
    const r = await addToStore(store, raw, 'builtin', now);
    if (!r) continue;
    keep.add(r.id);
    changed ||= r.changed;
  }
  for (const [id, entry] of Object.entries(store)) {
    if (entry.source === 'builtin' && !keep.has(id)) { delete store[id]; changed = true; }
  }
  return changed;
}

// Removes a site's filters from the given sources (by default everything that did
// not ship with the extension). Returns the ids removed.
export function removeSite(store, site, sources = ['found', 'mine', 'subscribed']) {
  const s = canonSite(site);
  const gone = [];
  for (const [id, entry] of Object.entries(store)) {
    if (sources.includes(entry.source) && entry.filter.site === s) { delete store[id]; gone.push(id); }
  }
  return gone;
}

export function applies(site, host) {
  const h = String(host ?? '').toLowerCase().replace(/\.$/, '');
  return h === site || h.endsWith(`.${site}`);
}

// The sites where "Removed" has been checked by hand: posts really were removed there
// and the page went on working (README, known limits). Anywhere else "Removed" folds
// the post to a bar, which a page survives and a person can open, until the user says
// to remove on that site too (the setting removeSites). Taking a post out of a page
// broke three of the first five sites it was tried on.
export const CHECKED_SITES = ['facebook.com', 'instagram.com', 'linkedin.com', 'x.com', 'bbc.com'];
export const removesOn = (host, removeSites = []) => [...CHECKED_SITES, ...removeSites].some((s) => applies(s, host));

// The filters to use on a page: enabled, not rejected, for this host. Each comes with
// its id, its normalised label, where it came from and whether it is still on probation.
export function filtersForHost(store, host) {
  const out = [];
  for (const [id, entry] of Object.entries(store)) {
    if (!entry.enabled || entry.state === 'rejected' || !applies(entry.filter.site, host)) continue;
    out.push({ id, key: normLabel(entry.filter.label), source: entry.source, state: entry.state || 'confirmed', ...entry.filter });
  }
  return out;
}

// The labels this host already has an answer for, in any state: nothing to find again.
export function knownLabels(store, host) {
  const out = new Set();
  for (const entry of Object.values(store)) if (applies(entry.filter.site, host)) out.add(normLabel(entry.filter.label));
  return out;
}
