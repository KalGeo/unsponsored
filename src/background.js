// Service worker: keeps the filters, decides which ones a site has earned, takes the
// screenshot and runs the eye on it.
// Screenshots are processed in memory and discarded; nothing is stored or sent anywhere.
import { rgbaToGray, look, decodeTemplates } from './matcher.js';
import { syncBuiltin, rekey, addToStore, removeSite, filtersForHost, placements, normLabel, canonSite, applies } from './filters.js';
import { wordsFor, candidate, blank, observe, notAnAd, notABanner, answered, reachFurther } from './discovery.js';
import './words.js';

const W = globalThis.Unsponsored.words;

// ---- storage -------------------------------------------------------------------
// filters:  the store of filters.js. Pages reconfigure when it changes.
// evidence: what each filter has matched (discovery.js). Changes often; pages ignore it.
// caught:   { since, sites: { site: posts } }, the count the popup shows. Pages ignore it.
// words:    the user's own words, [{ word, until, added }] (words.js). Every page hides
//           the posts that have one; muteFor is the span chosen last.

const read = () => chrome.storage.local.get({ filters: {}, evidence: {}, offSites: [] });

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

// Once per service-worker life: load the vocabulary, give filters made by an older
// version the ids they have now, and make the built-in filters match the pack this
// version ships.
let vocabulary = { en: [] };
let synced = null;
function ready() {
  synced ||= (async () => {
    const [builtin, vocab] = await Promise.all([pack('builtin'), pack('vocabulary')]);
    vocabulary = vocab.words;
    await update(async (filters, evidence) => {
      const moved = await rekey(filters, evidence);
      const synced = await syncBuiltin(filters, builtin.filters);
      let orphans = false;                          // what filters no longer there had matched
      for (const id of Object.keys(evidence)) if (!filters[id]) { delete evidence[id]; orphans = true; }
      return { filters: moved || synced, evidence: moved || orphans };
    });
  })().catch((e) => {
    synced = null;
    console.warn('[unsponsored] packs not loaded:', e);
  });
  return synced;
}
chrome.runtime.onInstalled.addListener(ready);
chrome.runtime.onStartup.addListener(ready);

// ---- access to the sites -----------------------------------------------------------
// Nothing works without it. Chrome grants it at install; Firefox may leave it out (seen
// 2026-12-05) and then offers it one site at a time. So: a "!" on the toolbar button, the
// popup offers it for all sites at once, and an install or update without it opens a page
// that asks. The page is what most people will see: few open a popup to find out why.
// Updates too, because everyone who installed 1.0.3 from Firefox Add-ons may be without it.
const ALL_SITES = { origins: ['<all_urls>'] };
async function access() {
  const ok = await chrome.permissions.contains(ALL_SITES);
  await chrome.action.setBadgeText({ text: ok ? '' : '!' });
  if (!ok) await chrome.action.setBadgeBackgroundColor({ color: '#d92d20' });
  await chrome.action.setTitle({ title: ok ? 'Unsponsored' : chrome.i18n.getMessage('actionNotWorking') });
  return ok;
}
access();
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (!(await access()) && (reason === 'install' || reason === 'update')) chrome.tabs.create({ url: chrome.runtime.getURL('src/welcome.html') });
});
chrome.permissions.onRemoved.addListener(access);
// Pages already open got no content script; reload the one in front so it starts there.
chrome.permissions.onAdded.addListener(async () => {
  if (!(await access())) return;
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (tab && /^https?:/.test(tab.url || '')) chrome.tabs.reload(tab.id);
  restartForPictures();
});

// Firefox gives a page of the extension tabs.captureVisibleTab only if the page starts
// with access to all sites: a background that started without it has no such function,
// even once access is given, until it starts again (Firefox 162, 2026-12-10: the owner's
// Firefox showed "chrome.tabs.captureVisibleTab is not a function", and nothing was
// hidden). Then the extension restarts itself, at most once in ten minutes in case a
// restart does not bring it. Chrome always has the function.
const canCapture = () => typeof chrome.tabs.captureVisibleTab === 'function';
async function restartForPictures() {
  if (canCapture() || !(await chrome.permissions.contains(ALL_SITES))) return;
  const { restartedForPictures: last = 0 } = await chrome.storage.local.get('restartedForPictures');
  if (Date.now() - last < 10 * 60e3) return;
  await chrome.storage.local.set({ restartedForPictures: Date.now() });
  chrome.runtime.reload();
}

// ---- the toolbar button, per tab -----------------------------------------------------
// Grey on a site where the user turned the extension off (the popup's "Works on …"),
// in colour everywhere else. Drawn from the icon files, so there are no extra images.
const ICON_SIZES = [16, 32];
const icons = {};
async function iconSet(grey) {
  const key = grey ? 'grey' : 'colour';
  if (icons[key]) return icons[key];
  const set = {};
  for (const size of ICON_SIZES) {
    const bitmap = await createImageBitmap(await (await fetch(chrome.runtime.getURL(`icons/icon-${size}.png`))).blob());
    const ctx = new OffscreenCanvas(size, size).getContext('2d');
    ctx.drawImage(bitmap, 0, 0, size, size);
    bitmap.close();
    const img = ctx.getImageData(0, 0, size, size);
    if (grey) {
      const d = img.data;
      for (let i = 0; i < d.length; i += 4) {
        d[i] = d[i + 1] = d[i + 2] = Math.round(0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]);
        d[i + 3] = Math.round(d[i + 3] * 0.45);
      }
    }
    set[size] = img;
  }
  return (icons[key] = set);
}
async function paint(tab) {
  if (!tab || tab.id == null || tab.id < 0) return;
  let host = '';
  try { const u = new URL(tab.url || ''); if (/^https?:$/.test(u.protocol)) host = u.hostname; } catch { /* no address */ }
  const { offSites } = await chrome.storage.local.get({ offSites: [] });
  const off = !!host && offSites.some((s) => applies(s, host));
  try {
    await chrome.action.setIcon({ tabId: tab.id, imageData: await iconSet(off) });
  } catch { /* the tab is gone */ }
}
const paintAll = () => chrome.tabs.query({}).then((tabs) => tabs.forEach(paint), () => {});
// A tab's own icon is forgotten when it moves to another page, so paint it again then.
chrome.tabs.onUpdated.addListener((id, info, tab) => { if (info.url || info.status) paint(tab); });
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes.offSites) paintAll(); });
paintAll();

// 1.0.4 dropped the "every site" switch (it works everywhere, off only where the user
// says) and the per-site "remove here too" (Removed removes on every site).
chrome.storage.local.remove(['discover', 'removeSites']);

// ---- what a page should do -------------------------------------------------------

// vocab: the words to look for. have: those the site has a found filter for at one
// edge, which may also be a label at the other ({ key: { edges, sizes } }).
async function filtersFor(host, langs) {
  await ready();
  const { filters: store, offSites } = await read();
  if (offSites.some((s) => applies(s, host))) return { filters: [], vocab: [], have: {}, off: true };
  if (!canonSite(host)) return { filters: [], vocab: [], have: {} };
  const known = placements(store, host);
  const vocab = [], have = {};
  for (const w of wordsFor(vocabulary, langs || [])) {
    const p = known.get(normLabel(w));
    if (p === null) continue;
    vocab.push(w);
    if (p) have[normLabel(w)] = p;
  }
  return { filters: filtersForHost(store, host), vocab, have };
}

// The user's own words: added from the popup or from a word selected on a page (a
// click the browser says the user made: content.js), taken out from the popup or a bar.
let wordQueue = Promise.resolve();
function words(change) {
  const run = wordQueue.then(async () => {
    const { words: list } = await chrome.storage.local.get({ words: [] });
    const next = change(list);
    if (next) await chrome.storage.local.set(next);
  });
  wordQueue = run.catch(() => {});
  return run;
}
const mute = ({ word, span }) => words((list) => {
  const next = W.add(list, word, span);
  return next && { words: next, muteFor: span };
});
// Undo puts back what the word was before, if it was there.
const unmute = ({ word, prev }) => words((list) => {
  if (typeof word !== 'string') return null;
  const next = W.remove(list, word);
  const back = prev && W.valid(prev.word) && W.key(prev.word) === W.key(word) && W.live([prev]).length ? [{ word: prev.word, until: +prev.until || 0, added: +prev.added || Date.now() }] : [];
  return { words: back.concat(next) };
});

// ---- the right-click menu ----
// The owner's choice (C in the mock-up, 2026-12-10): a word selected in a page, then
// right-clicked, has "Hide posts with “…” for a week" (the span chosen last). One click
// hides them, and the page shows a note that changes the span or undoes it. Firefox for
// Android has no such menu: there the page offers a selected word itself (content.js).
const MENU = 'hide-word';
const SPAN_TEXT = { week: 'spanWeek', month: 'spanMonth', always: 'spanAlways' };
const spanOf = (span) => (span in W.FOR ? span : 'week');
async function setMenu() {
  if (!chrome.contextMenus) return;
  const { muteFor } = await chrome.storage.local.get({ muteFor: 'week' });
  const title = chrome.i18n.getMessage('menuHide', [chrome.i18n.getMessage(SPAN_TEXT[spanOf(muteFor)])]);
  await new Promise((done) => chrome.contextMenus.removeAll(done));
  chrome.contextMenus.create({ id: MENU, title, contexts: ['selection'], documentUrlPatterns: ['http://*/*', 'https://*/*'] }, () => void chrome.runtime.lastError);
}
chrome.runtime.onInstalled.addListener(setMenu);
chrome.runtime.onStartup.addListener(setMenu);
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes.muteFor) setMenu(); });

async function menuClicked(info, tab) {
  if (info.menuItemId !== MENU || !tab || !(tab.id >= 0)) return;
  // The note goes to the frame the selection is in, or to the page's own when the
  // extension does not run in that frame (a frame from another site, such as a map:
  // a click there once did nothing at all, on del.dhl.com in Firefox, 2026-12-10).
  // The word is added either way: the user asked for it.
  const ping = (frameId) => chrome.tabs.sendMessage(tab.id, { type: 'word-ping' }, { frameId }).then((ok) => (ok ? frameId : null), () => null);
  let frame = await ping(info.frameId || 0);
  if (frame === null && info.frameId) frame = await ping(0);
  const to = (msg) => (frame === null ? null : chrome.tabs.sendMessage(tab.id, msg, { frameId: frame }).catch(() => null));
  const word = W.picked(info.selectionText);
  if (!word) return to({ type: 'word-note', bad: true });
  const { words: before, muteFor } = await chrome.storage.local.get({ words: [], muteFor: 'week' });
  const prev = W.live(before).find((e) => W.key(e.word) === W.key(word)) || null;
  const span = spanOf(muteFor);
  await mute({ word, span });
  to({ type: 'word-note', word, span, prev });
}
if (chrome.contextMenus) chrome.contextMenus.onClicked.addListener(menuClicked);

// A page saw a vocabulary word standing alone in a list item: put a filter on probation.
async function found(msg) {
  await ready();
  const { offSites } = await read();
  const word = wordsFor(vocabulary, Object.keys(vocabulary)).find((w) => w === msg.word);   // only words we ship
  const raw = word && !offSites.some((s) => applies(s, msg.host)) ? candidate(msg.host, word, msg) : null;
  if (!raw) return;
  await update(async (filters) => {
    // Only what the site has no answer for yet: a page may report what it saw before it heard of a newer filter.
    const known = placements(filters, msg.host).get(normLabel(word));
    if (known === null || (known && known.edges.includes(raw.edge))) return null;
    return { filters: (await addToStore(filters, raw, 'found'))?.changed };
  });
}

// A page's eye saw a found filter's label a little further from its edge than it reaches.
function farther(msg) {
  return update((filters) => {
    const entry = filters[msg.id];
    return entry && reachFurther(entry, msg.offset, msg.size) ? { filters: true } : null;
  });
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

// The user's answer to a question on a page, or a change of mind in the popup.
function takeAnswer({ id, kind, yes }) {
  if (!['item', 'banner', 'further'].includes(kind) || typeof yes !== 'boolean') return Promise.resolve(null);
  return update((filters, evid) => {
    const entry = filters[id];
    if (!entry || !(entry.source === 'found' || entry.source === 'subscribed')) return null;
    return { evidence: !yes, filters: answered(entry, kind, yes, evid[id] ||= blank()) };
  });
}

function wrong(id, banner) {
  return update((filters, evid) => {
    const entry = filters[id];
    if (!entry) return null;
    if (banner) return { evidence: true, filters: notABanner(entry, evid[id] ||= blank()) };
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
// ---- Messenger in the browser (Firefox for Android) -------------------------------
// m.facebook.com has no messages: it asks for the Messenger app, and facebook.com/messages
// says "This browser isn't supported" to a phone. Asked for the way a desktop asks, the
// same page is Messenger, and works (Firefox 161 for Android, 2026-12-06, with Firefox's
// own "Desktop site" switch). So, on a phone and while the switch is on, facebook.com's
// messages are asked for as this Firefox would ask on a desktop, and the ways in to them
// (m.facebook.com/messages, messenger.com) lead there. Nothing else changes: the feed
// stays the mobile site.
// Firefox for Android has no declarativeNetRequest (161 drops the permission), so this
// is webRequest, which Firefox keeps blocking in Manifest V3. Chrome has none of it and
// runs on no phone, so its package leaves the permissions out (tools/package.py). The
// listeners are added on a phone only, and at once: a listener added later would miss the
// request that wakes the background. A desktop Firefox then has nothing in the way of
// its requests.
const PHONE = /Android/.test(navigator.userAgent);
let fbSwitches = null;    // a promise of the phone's Facebook switches
const fbWanted = (key) => (fbSwitches ||= chrome.storage.local.get({ messengerInBrowser: true, homeScreenInFirefox: true, offSites: [] }))
  .then((s) => s[key] && !s.offSites.some((x) => applies(x, 'facebook.com')));   // and not switched off on Facebook
const messengerWanted = () => fbWanted('messengerInBrowser');
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.messengerInBrowser || changes.homeScreenInFirefox || changes.offSites)) fbSwitches = null;
});

const desktopAgent = () => {
  const rv = (navigator.userAgent.match(/rv:([\d.]+)/) || [])[1] || '140.0';
  return `Mozilla/5.0 (X11; Linux x86_64; rv:${rv}) Gecko/20100101 Firefox/${rv}`;
};
const ON_MESSAGES = /^https:\/\/www\.facebook\.com\/messages(\/|\?|$)/;
const FROM_FACEBOOK = /^https:\/\/www\.facebook\.com\//;

if (PHONE && chrome.webRequest && chrome.webRequest.onBeforeSendHeaders) {
  // The page itself, and what it asks facebook.com for once it runs (from www, which a
  // phone otherwise only ever sees redirected to m.facebook.com).
  chrome.webRequest.onBeforeSendHeaders.addListener(async (d) => {
    const ours = d.type === 'main_frame' ? ON_MESSAGES.test(d.url) : FROM_FACEBOOK.test(d.documentUrl || d.originUrl || '');
    if (!ours || !(await messengerWanted())) return {};
    const agent = desktopAgent();
    for (const h of d.requestHeaders) if (h.name.toLowerCase() === 'user-agent') h.value = agent;
    return { requestHeaders: d.requestHeaders };
  }, { urls: ['https://*.facebook.com/*'] }, ['blocking', 'requestHeaders']);

  // The ways in: m.facebook.com/messages/... and messenger.com/t/<chat>.
  chrome.webRequest.onBeforeRequest.addListener(async (d) => {
    if (!(await messengerWanted())) return {};
    const u = new URL(d.url);
    const rest = u.hostname.endsWith('messenger.com') ? u.pathname : u.pathname.replace(/^\/messages/, '');
    return { redirectUrl: `https://www.facebook.com/messages${rest === '/' ? '/' : rest}${u.search}` };
  }, { urls: ['https://m.facebook.com/messages*', 'https://www.messenger.com/*', 'https://messenger.com/*'], types: ['main_frame'] }, ['blocking']);

  // Facebook's icon on the home screen, opening in Firefox. Facebook's web-app manifest asks
  // for a window of its own ("display": "minimal-ui"), so Firefox's menu offers only "Add
  // app to Home screen", whose icon opens Facebook with no tabs, no add-ons and a blue bar,
  // and only "Open in Firefox" to leave (the owner's phone, 2026-12-09). Without the
  // manifest the menu offers "Add to Home screen", whose icon opens a Firefox tab. The
  // manifest is only for that; Firefox asks for it as the page loads.
  chrome.webRequest.onBeforeRequest.addListener(async () => ((await fbWanted('homeScreenInFirefox')) ? { cancel: true } : {}),
    { urls: ['https://*.facebook.com/*'], types: ['web_manifest'] }, ['blocking']);
}

const templates = new Map();
let lastCapture = 0;

// Firefox for Android draws the picture at devicePixelRatio, from the top left corner of
// the page, whatever the zoom. On a page with no mobile layout, which it shows zoomed out,
// the picture's width then says nothing about its scale (Firefox 161, 2026-12-05: a page
// 980 px wide gave a picture 1080 px wide at a ratio of 2.6). Elsewhere the width is the
// truth, because the real scale can differ a little from devicePixelRatio.
let android = null;
const onAndroid = () => (android ||= chrome.runtime.getPlatformInfo().then((i) => i.os === 'android', () => false));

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

  if (!canCapture()) { restartForPictures(); return { skipped: 'no pictures until the extension restarts' }; }
  const t0 = performance.now();
  const url = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  const bitmap = await createImageBitmap(await (await fetch(url)).blob());
  const { width: w, height: h } = bitmap;
  const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const gray = rgbaToGray(ctx.getImageData(0, 0, w, h).data, w, h);

  const scale = (await onAndroid()) && msg.dpr > 0 ? msg.dpr : w / msg.vw;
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
  await update(async (filters, evid) => {
    let changed = false, dropped = false;
    for (const raw of list) {
      const r = await addToStore(filters, raw, 'mine');
      changed ||= !!r?.changed;
      for (const id of r?.dropped || []) { delete evid[id]; dropped = true; }
    }
    return { filters: changed, evidence: dropped };
  });
}

async function devState(host) {
  if (!(await isDev())) return null;
  const { filters, evidence: evid, offSites } = await read();
  const entries = Object.entries(filters).filter(([, e]) => applies(e.filter.site, host))
    .map(([id, e]) => ({ id, label: e.filter.label, edge: e.filter.edge, reach: e.filter.reach, source: e.source, state: e.state, enabled: e.enabled, user: !!e.user, banners: e.banners, further: e.further, evidence: evid[id] || null }));
  return { entries, offSites, extension: chrome.runtime.id, home: chrome.runtime.getURL('') };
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

// ---- what was caught -------------------------------------------------------------
// Posts caught on each site, for the user to see. Kept on this computer only, and
// nothing from a private window. A post the user calls "not an ad" comes off again.

let tallyQueue = Promise.resolve();
function tally(change) {
  tallyQueue = tallyQueue.then(async () => {
    const { caught } = await chrome.storage.local.get({ caught: null });
    const next = change(caught && caught.sites ? caught : { since: Date.now(), sites: {} });
    if (next) await chrome.storage.local.set({ caught: next });
    else await chrome.storage.local.remove('caught');
  }).catch(() => {});
  return tallyQueue;
}
function addCaught(host, n) {
  const site = canonSite(host);
  if (!site || !Number.isInteger(n) || !n) return;
  tally((c) => {
    const v = Math.max(0, (c.sites[site] || 0) + n);
    if (v) c.sites[site] = v; else delete c.sites[site];
    return c;
  });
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
    case 'farther': if (!sender.tab?.incognito) farther(msg); return;
    case 'wrong': if (!sender.tab?.incognito) wrong(msg.id, msg.banner === true); return;
    case 'answer': return sender.tab?.incognito ? undefined : answer(takeAnswer(msg).then(() => true), false);
    case 'caught': if (!sender.tab?.incognito) addCaught(msg.host, msg.n); return;
    case 'mute': return answer(mute(msg).then(() => true), false);
    case 'unmute': return answer(unmute(msg).then(() => true), false);
    case 'clear-caught': return answer(tally(() => null).then(() => true), false);   // from the count's page
    case 'forget-found': return answer(forget(msg.site, ['found']).then(() => true), false);   // from the popup
    case 'env': return answer(isDev().then((dev) => ({ dev, phone: PHONE, menus: !!chrome.contextMenus })), { dev: false, phone: PHONE, menus: !!chrome.contextMenus });
    case 'reload': isDev().then((dev) => { if (dev) chrome.runtime.reload(); }); return;
    case 'dev-filters': devFilters(msg.list); return;
    case 'dev-forget': isDev().then((dev) => { if (dev) forget(msg.site); }); return;
    case 'dev-state': return answer(devState(msg.host), null);
    case 'dev-front': devFront(sender, false); return;
    case 'dev-back': devFront(sender, true); return;
    // As if the user right-clicked the text and chose the menu's item.
    case 'dev-menu': isDev().then((dev) => { if (dev && sender.tab) menuClicked({ menuItemId: MENU, selectionText: msg.text, frameId: 'frameId' in msg ? msg.frameId : sender.frameId }, sender.tab); }); return;
  }
});
