import { canonSite, applies } from './filters.js';
import { RULES } from './discovery.js';

const DEFAULTS = { mode: 'hide', eye: true, reader: true, extraWords: '', devHooks: true, offSites: [], hideAppBanner: true, messengerInBrowser: true, homeScreenInFirefox: true, selectText: true, videoBar: true };
const PHONE_FB = ['hideAppBanner', 'messengerInBrowser', 'homeScreenInFirefox', 'selectText', 'videoBar'];
const $ = (id) => document.getElementById(id);
// How each way of finding did, under "More", in unpacked builds only.
const STATS = ['reader', 'eye', 'both', 'looks', 'lookMs'];
const DONE = { hide: 'removed', collapse: 'folded', highlight: 'outlined' };

let site = '';      // the current tab's site, as filters name it ('' when it has none)
let tabId = null;
let offHere = false; // the user turned it off on this site
let mode = 'hide';
const android = await chrome.runtime.getPlatformInfo().then((i) => i.os === 'android', () => false);

async function load() {
  const s = await chrome.storage.local.get(DEFAULTS);
  mode = s.mode;
  for (const r of document.querySelectorAll('input[name="mode"]')) r.checked = r.value === s.mode;
  for (const id of ['eye', 'reader', 'devHooks']) $(id).checked = s[id];
  offHere = !!site && s.offSites.some((x) => applies(x, site));
  $('siteBox').hidden = !site;
  $('extraWords').value = s.extraWords;
  $('siteOn').checked = !offHere;
  // Facebook's "Open app" bar and its want of the Messenger app are on its mobile site
  // only (content.js, background.js).
  for (const e of document.querySelectorAll('.phoneFb')) e.hidden = !(android && site === 'facebook.com') || offHere;
  for (const id of PHONE_FB) $(id).checked = s[id];
  showFilters();
}

for (const r of document.querySelectorAll('input[name="mode"]')) {
  r.addEventListener('change', async () => { await chrome.storage.local.set({ mode: r.value }); load(); });
}
for (const id of ['eye', 'reader', 'devHooks']) {
  $(id).addEventListener('change', () => chrome.storage.local.set({ [id]: $(id).checked }));
}
$('extraWords').addEventListener('change', () => chrome.storage.local.set({ extraWords: $('extraWords').value }));
for (const id of PHONE_FB) {
  $(id).addEventListener('change', () => chrome.storage.local.set({ [id]: $(id).checked }));
}

$('siteOn').addEventListener('change', async () => {
  if (!site) return;
  const { offSites } = await chrome.storage.local.get({ offSites: [] });
  const rest = offSites.filter((x) => x !== site);
  await chrome.storage.local.set({ offSites: $('siteOn').checked ? rest : [...rest, site] });
  await load();
  showStats();
});

$('forget').addEventListener('click', async () => {
  if (!site) return;
  await chrome.runtime.sendMessage({ type: 'forget-found', site });
  showFilters();
});

// What this site's filters are and how far the found ones have come.
const STATE = {
  builtin: () => 'built in',
  mine: () => 'yours',
  subscribed: (e) => (e.state === 'probation' ? 'from a list · trying' : 'from a list'),
  found: (e, ev) => (e.state === 'confirmed' ? 'found here'
    : e.state === 'rejected' ? 'not ads here'
    : `trying · found ${Math.min(ev.hits || 0, RULES.minHits)} of ${RULES.minHits} times`),
};

async function showFilters() {
  if (!site) return;
  const { filters, evidence } = await chrome.storage.local.get({ filters: {}, evidence: {} });
  // The built-in translations (one per language) would only be clutter here.
  const entries = Object.entries(filters).filter(([, e]) => applies(e.filter.site, site) && !(e.source === 'builtin' && e.filter.lang));
  const list = $('filters');
  list.textContent = '';
  for (const [id, e] of entries) {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.textContent = `“${e.filter.label}”`;
    const state = document.createElement('small');
    state.textContent = ` · ${(STATE[e.source] || (() => ''))(e, evidence[id] || {})}`;
    li.append(name, state);
    list.append(li);
  }
  $('siteFilters').hidden = !entries.length || offHere;
  $('forget').hidden = !entries.some(([, e]) => e.source === 'found');
}

// What was caught on every site so far (counted by the service worker).
const plural = (n, one, many) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
async function showCaught() {
  const { caught } = await chrome.storage.local.get({ caught: null });
  const counts = Object.values((caught && caught.sites) || {});
  const total = counts.reduce((a, b) => a + b, 0);
  $('soFar').hidden = !total;
  if (!total) return;
  const text = $('caughtText');
  text.textContent = '';
  const b = document.createElement('b');
  b.textContent = plural(total, 'sponsored post', 'sponsored posts');
  text.append(b, ` caught on ${plural(counts.length, 'site', 'sites')}.`);
}
$('seeWhere').addEventListener('click', async () => {
  await chrome.tabs.create({ url: chrome.runtime.getURL('src/caught.html') });
  window.close();
});

async function showStats() {
  const note = $('note');
  try {
    const st = await chrome.tabs.sendMessage(tabId, { type: 'stats' });
    for (const k of STATS) $(`s-${k}`).textContent = st.active ? st[k] : '–';
    // The posts, not the times one was found: a feed may draw the same post afresh.
    const n = st.posts ?? st.ads;
    $('tabCount').hidden = !st.active || offHere;
    $('s-posts').textContent = n.toLocaleString('en');
    $('tabCountText').textContent = `${n === 1 ? 'sponsored post' : 'sponsored posts'} ${DONE[mode] || 'found'} in this tab`;
    note.className = st.active && st.error ? 'error' : '';
    if (!st.active) note.textContent = offHere ? 'Off on this site. Turn it back on above.' : st.looking ? 'No sponsored posts on this site yet.' : 'Nothing to do on this site.';
    else note.textContent = st.error || `Posts labelled ${st.labels.map((l) => `“${l}”`).join(', ')}.`;
  } catch {
    for (const k of STATS) $(`s-${k}`).textContent = '–';
    $('tabCount').hidden = true;
    note.className = '';
    // A page opened before the extension could run there has no content script yet.
    note.textContent = site ? (offHere ? 'Off on this site. Turn it back on above.' : 'Reload this page to start here.') : 'Not available on this page.';
  }
}

// Access to the sites. Chrome grants it at install; Firefox may not (seen 2026-12-05:
// installed from the store, the add-on had no site at all and Firefox offered access one
// site at a time). Without it nothing runs, so the popup says so first.
const ALL_SITES = { origins: ['<all_urls>'] };
async function showAccess() {
  const ok = await chrome.permissions.contains(ALL_SITES);
  $('access').hidden = ok;
  $('thisTab').hidden = !ok;
}
// Asked straight from the click: Firefox only shows its question for a request made by one.
$('allow').addEventListener('click', () => { chrome.permissions.request(ALL_SITES).then(showAccess, showAccess); });

// Opened as a page with ?url=<match pattern>, the popup describes the tab showing that
// address instead of the tab in front (store/shots.mjs takes its picture that way).
const other = new URLSearchParams(location.search).get('url');
const [tab] = await chrome.tabs.query(other ? { url: other } : { active: true, currentWindow: true });
tabId = tab ? tab.id : null;
try { site = /^https?:$/.test(new URL(tab.url).protocol) ? canonSite(new URL(tab.url).hostname) : ''; } catch { site = ''; }
if (site) $('siteName').textContent = site;

load();
showAccess();
// Detector switches and dev hooks are for development: shown only in unpacked builds.
chrome.management.getSelf().then((me) => {
  if (me.installType === 'development') for (const e of document.querySelectorAll('.dev')) e.hidden = false;
});
showStats();
showFilters();
showCaught();
setInterval(() => { showStats(); showFilters(); showCaught(); }, 1000);
