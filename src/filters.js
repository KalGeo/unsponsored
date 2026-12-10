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

// Identity: site, label and edge. The other fields are properties measured when the
// filter was made, which is what lets independent users arrive at the same filter.
// The edge is part of it because a site can put the same label at the foot of one
// kind of ad and at the head of another (Skroutz, 2026-12-10), and each placement
// earns its place on its own. The usual edge, the top, is left out of the recipe, so
// filters made before that kept their ids.
const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
export async function filterId(f) {
  const text = `v${VERSION}|${f.site}|${normLabel(f.label)}${f.edge === 'bottom' ? '|bottom' : ''}`;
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
// edge (they share it, within one identity) and scope, the furthest reach, every size seen.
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
// { [id]: { filter, source, state, enabled, created, user?, banners?, further? } }, kept in chrome.storage.local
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

// A filter that shipped or that the user made says where its label goes on its site,
// so what the extension is still only trying for the same label there, at the other
// edge, is dropped (a found filter that has been confirmed stays). Returns the ids dropped.
function settle(store, filter, keep) {
  const dropped = [];
  for (const [id, entry] of Object.entries(store)) {
    if (id === keep || entry.state !== 'probation' || !(entry.source === 'found' || entry.source === 'subscribed')) continue;
    if (entry.filter.site === filter.site && normLabel(entry.filter.label) === normLabel(filter.label)) { delete store[id]; dropped.push(id); }
  }
  return dropped;
}

// Adds a filter or folds it into the one already there. The user's own switch
// (`enabled`) is never touched. Returns { id, changed, dropped }, or null for an
// invalid filter. dropped: ids of filters it took the place of (settle).
export async function addToStore(store, raw, source, now = Date.now()) {
  const filter = validate(raw);
  if (!filter) return null;
  const id = await filterId(filter);
  if (source === 'builtin' || source === 'mine') {
    const dropped = settle(store, filter, id);
    const r = await put(store, id, filter, source, now);
    return { ...r, changed: r.changed || dropped.length > 0, dropped };
  }
  return { ...(await put(store, id, filter, source, now)), dropped: [] };
}

async function put(store, id, filter, source, now) {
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

// Before 1.0.11 a filter's id did not include its edge. Moves the entries whose id is
// not the one their filter has now, with what they matched. Says whether any moved.
export async function rekey(store, evidence) {
  let moved = false;
  for (const [id, entry] of Object.entries(store)) {
    const now = await filterId(entry.filter);
    if (now === id) continue;
    if (!store[now]) {
      store[now] = entry;
      if (evidence[id]) evidence[now] = evidence[id];
    }
    delete store[id];
    delete evidence[id];
    moved = true;
  }
  return moved;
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

// The filters to use on a page: enabled, not rejected, for this host. Each comes with
// its id, its normalised label, where it came from and whether it is still on probation.
export function filtersForHost(store, host) {
  const out = [];
  for (const [id, entry] of Object.entries(store)) {
    if (!entry.enabled || entry.state === 'rejected' || !applies(entry.filter.site, host)) continue;
    out.push({ id, key: normLabel(entry.filter.label), source: entry.source, state: entry.state || 'confirmed', banners: entry.banners, further: entry.further, ...entry.filter });
  }
  return out;
}

// What a host already has for each label, for finding filters: null when there is
// nothing to find now (a filter for it is on trial, was rejected, shipped or made by
// the user, or it has one at both edges), else the edges it has a confirmed found
// filter at and the sizes the label was painted at there. Labels with no filter are
// not in the map.
export function placements(store, host) {
  const out = new Map();
  for (const entry of Object.values(store)) {
    if (!applies(entry.filter.site, host)) continue;
    const key = normLabel(entry.filter.label);
    if (out.get(key) === null) continue;
    if (entry.state !== 'confirmed' || entry.source === 'builtin' || entry.source === 'mine') { out.set(key, null); continue; }
    const p = out.get(key) || { edges: [], sizes: [] };
    if (!p.edges.includes(entry.filter.edge)) p.edges.push(entry.filter.edge);
    for (const size of entry.filter.sizes || []) if (!p.sizes.includes(size)) p.sizes.push(size);
    out.set(key, p.edges.length >= EDGES.length ? null : p);
  }
  return out;
}
