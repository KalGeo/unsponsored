// Service worker: keeps the filters, decides which ones a site has earned, takes the
// screenshot and runs the eye on it.
// Screenshots are processed in memory and discarded; nothing is stored or sent anywhere.
import { rgbaToGray, look, decodeTemplates } from './matcher.js';
import { syncBuiltin, addToStore, removeSite, filtersForHost, knownLabels, normLabel, canonSite, applies, removesOn } from './filters.js';
import { wordsFor, candidate, blank, observe, notAnAd } from './discovery.js';

// ---- storage -------------------------------------------------------------------
// filters:  the store of filters.js. Pages reconfigure when it changes.
// evidence: what each filter has matched (discovery.js). Changes often; pages ignore it.

const read = () => chrome.storage.local.get({ filters: {}, evidence: {}, discover: true, offSites: [], removeSites: [] });

// Storage is the truth; changes go through one queue so two of them cannot interleave.
// `change(filters, evidence)` edits what it is given and says which of the two it
// changed: { filters: bool, evidence: bool }.
let queue = Promise.resolve();
function update(change) {
  const run = queue.then(async () => {
    const { filters, evidence } = await read();
    const changed = (await change(filters, evidence)) || {};
    const out = {};
    if (changed.filters) out.filters = filters;
    if (changed.evidence) out.evidence = evidence;
    if (Object.keys(out).length) await chrome.storage.local.set(out);
  });
  queue = run.catch(() => {});
  return run;
}

const pack = async (name) => (await fetch(chrome.runtime.getURL(`packs/${name}.json`))).json();

// Once per service-worker life: load the vocabulary and make the built-in filters
// match the pack this version ships.
let vocabulary = { en: [] };
let synced = null;
function ready() {
  synced ||= (async () => {
    const [builtin, vocab] = await Promise.all([pack('builtin'), pack('vocabulary')]);
    vocabulary = vocab.words;
    await update(async (filters) => ({ filters: await syncBuiltin(filters, builtin.filters) }));
  })().catch((e) => {
    synced = null;
    console.warn('[unsponsored] packs not loaded:', e);
  });
  return synced;
}
chrome.runtime.onInstalled.addListener(ready);
chrome.runtime.onStartup.addListener(ready);

// ---- what a page should do -------------------------------------------------------

async function filtersFor(host, langs) {
  await ready();
  const { filters: store, discover, offSites, removeSites } = await read();
  if (!canonSite(host) || offSites.some((s) => applies(s, host))) return { filters: [], vocab: [] };
  const known = knownLabels(store, host);
  const vocab = discover ? wordsFor(vocabulary, langs || []).filter((w) => !known.has(normLabel(w))) : [];
  return { filters: filtersForHost(store, host), vocab, removes: removesOn(host, removeSites) };
}

// A page saw a vocabulary word standing alone in a list item: put a filter on probation.
async function found(msg) {
  await ready();
  const { discover } = await read();
  const word = wordsFor(vocabulary, Object.keys(vocabulary)).find((w) => w === msg.word);   // only words we ship
  const raw = discover && word ? candidate(msg.host, word, msg) : null;
  if (raw) await update(async (filters) => ({ filters: (await addToStore(filters, raw, 'found'))?.changed }));
}

const count = (n) => (Number.isFinite(n) && n > 0 ? Math.min(Math.round(n), 1000) : 0);

// A page reports what a found filter matched; discovery.js decides what follows.
function evidence(msg) {
  if (!Array.isArray(msg.list)) return;
  return update((filters, evid) => {
    const changed = { filters: false, evidence: false };
    for (const r of msg.list) {
      const entry = filters[r.id];
      if (!entry) continue;
      const before = entry.state;
      observe(entry, evid[r.id] ||= blank(), { seen: count(r.seen), hits: count(r.hits), items: count(r.items), load: String(msg.load || '') });
      changed.evidence = true;
      changed.filters ||= entry.state !== before;
    }
    return changed;
  });
}

function wrong(id) {
  return update((filters, evid) => {
    const entry = filters[id];
    if (!entry) return null;
    const before = entry.state;
    notAnAd(entry, evid[id] ||= blank());
    return { evidence: true, filters: entry.state !== before };
  });
}

// Forget what was found on a site (not what the user made, not what shipped).
function forget(site, sources) {
  return update((filters, evid) => {
    const gone = removeSite(filters, site, sources);
    for (const id of gone) delete evid[id];
    return { filters: gone.length > 0, evidence: gone.length > 0 };
  });
}

// ---- the eye -------------------------------------------------------------------

const CAPTURE_GAP = 520;   // ms; chrome.tabs.captureVisibleTab is limited to two calls a second
const templates = new Map();
let lastCapture = 0;

async function handleLook(msg, sender) {
  const tab = sender.tab;
  if (!tab) return { skipped: 'no tab' };
  // captureVisibleTab shows whatever tab is in front of the window, so make sure that is this one.
  const [front] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
  if (!front || front.id !== tab.id) return { skipped: `inactive (front tab ${front ? front.id : 'none'}, this ${tab.id})` };
  if (msg.templates) templates.set(msg.key, decodeTemplates(msg.templates));
  const tpl = templates.get(msg.key);
  if (!tpl) return { needTemplates: true };

  const now = Date.now();
  if (now - lastCapture < CAPTURE_GAP) return { skipped: 'rate' };
  lastCapture = now;

  const t0 = performance.now();
  const url = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  const bitmap = await createImageBitmap(await (await fetch(url)).blob());
  const { width: w, height: h } = bitmap;
  const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const gray = rgbaToGray(ctx.getImageData(0, 0, w, h).data, w, h);

  const scale = w / msg.vw;
  const hits = look(gray, w, h, tpl, { scale, gap: Math.max(2, Math.round(3 * scale)) });
  return {
    scale,
    ms: Math.round(performance.now() - t0),
    hits: hits.map((m) => ({ ...m, x: m.x / scale, y: m.y / scale, w: m.w / scale, h: m.h / scale })),
  };
}

// ---- development only ------------------------------------------------------------
// For test pages driving an unpacked build. Every one of these checks isDev().

const isDev = async () => (await chrome.management.getSelf()).installType === 'development';

async function devFilters(list) {
  if (!(await isDev()) || !Array.isArray(list)) return;
  await ready();
  await update(async (filters) => {
    let changed = false;
    for (const raw of list) changed = (await addToStore(filters, raw, 'mine'))?.changed || changed;
    return { filters: changed };
  });
}

async function devState(host) {
  if (!(await isDev())) return null;
  const { filters, evidence: evid, discover, offSites } = await read();
  const entries = Object.entries(filters).filter(([, e]) => applies(e.filter.site, host))
    .map(([id, e]) => ({ id, label: e.filter.label, edge: e.filter.edge, reach: e.filter.reach, source: e.source, state: e.state, enabled: e.enabled, evidence: evid[id] || null }));
  return { entries, discover, offSites, extension: chrome.runtime.id, home: chrome.runtime.getURL('') };
}

// The eye only sees the tab in front. A test page can ask to be put there, and to
// give the place back afterwards.
async function devFront(sender, back) {
  if (!(await isDev()) || !sender.tab) return;
  const { windowId, id } = sender.tab;
  const key = `devFront:${windowId}`;            // the tab that was in front, kept across worker restarts
  const prev = (await chrome.storage.session.get(key))[key];
  if (back) {
    await chrome.storage.session.remove(key);
    if (prev) await chrome.tabs.update(prev, { active: true }).catch(() => {});
    return;
  }
  const [front] = await chrome.tabs.query({ active: true, windowId });
  if (front && front.id !== id) {
    if (!prev) await chrome.storage.session.set({ [key]: front.id });
    await chrome.tabs.update(id, { active: true });
  }
}

// ---- messages ------------------------------------------------------------------

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const answer = (promise, fallback) => { promise.then(reply, () => reply(fallback)); return true; };
  switch (msg.type) {
    case 'look': return answer(handleLook(msg, sender).catch((e) => ({ error: String(e) })), { error: 'look failed' });
    case 'filters': return answer(filtersFor(msg.host, msg.langs), { filters: [], vocab: [] });
    // Nothing is remembered from a private window: what a site showed there leaves no trace.
    case 'found': if (!sender.tab?.incognito) found(msg); return;
    case 'evidence': if (!sender.tab?.incognito) evidence(msg); return;
    case 'wrong': if (!sender.tab?.incognito) wrong(msg.id); return;
    case 'forget-found': return answer(forget(msg.site, ['found']).then(() => true), false);   // from the popup
    case 'env': return answer(isDev().then((dev) => ({ dev })), { dev: false });
    case 'reload': isDev().then((dev) => { if (dev) chrome.runtime.reload(); }); return;
    case 'dev-filters': devFilters(msg.list); return;
    case 'dev-forget': isDev().then((dev) => { if (dev) forget(msg.site); }); return;
    case 'dev-state': return answer(devState(msg.host), null);
    case 'dev-front': devFront(sender, false); return;
    case 'dev-back': devFront(sender, true); return;
  }
});
