import { canonSite, applies, normLabel } from './filters.js';
import './words.js';

const W = globalThis.Unsponsored.words;
const t = globalThis.t;               // i18n.js: the browser's language, Greek or English
const num = (n) => n.toLocaleString(globalThis.LANG);

const DEFAULTS = { mode: 'hide', eye: true, reader: true, extraWords: '', devHooks: true, offSites: [], hideAppBanner: true, messengerInBrowser: true, homeScreenInFirefox: true, selectText: true, videoBar: true, words: [], muteFor: 'week', wordsMode: 'same' };
const PHONE_FB = ['hideAppBanner', 'messengerInBrowser', 'homeScreenInFirefox', 'selectText', 'videoBar'];
const $ = (id) => document.getElementById(id);
// How each way of finding did, under "More", in unpacked builds only.
const STATS = ['reader', 'eye', 'both', 'looks', 'lookMs'];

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
  showWords(s);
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

// ---- the user's own words (words.js) ----
// Posts with one are hidden like sponsored posts, on every site. Each word is kept for
// a day, a week or always; the span chosen last is the one offered next (a week at first).

const WORD_MODES = ['same', 'hide', 'collapse', 'highlight'];
function showWords(s) {
  const how = WORD_MODES.includes(s.wordsMode) ? s.wordsMode : 'same';
  $('wordsMode').value = how;
  $('wordsLeftAlone').hidden = !(how === 'same' && s.mode === 'off');
  for (const b of document.querySelectorAll('.spans button')) b.setAttribute('aria-pressed', String(b.dataset.span === (s.muteFor in W.FOR ? s.muteFor : 'week')));
  const list = $('words');
  list.textContent = '';
  const now = Date.now();
  for (const e of W.live(s.words, now)) {
    const li = document.createElement('li');
    const word = document.createElement('b');
    word.textContent = e.word;
    const left = W.left(e, now);
    const small = document.createElement('small');
    small.textContent = left.always ? t('leftAlways') : left.days ? (left.days === 1 ? t('leftDay') : t('leftDays', left.days)) : (left.hours === 1 ? t('leftHour') : t('leftHours', left.hours));
    const x = document.createElement('button');
    x.type = 'button';
    x.textContent = '×';
    x.title = t('wordRemove', e.word);
    x.setAttribute('aria-label', x.title);
    x.addEventListener('click', () => chrome.runtime.sendMessage({ type: 'unmute', word: e.word }));
    li.append(word, small, x);
    list.append(li);
  }
}

$('wordsMode').addEventListener('change', async () => { await chrome.storage.local.set({ wordsMode: $('wordsMode').value }); load(); });

$('wordForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const word = $('wordInput').value.trim();
  if (!W.valid(word)) { $('wordInput').select(); return; }
  const { muteFor } = await chrome.storage.local.get({ muteFor: 'week' });
  await chrome.runtime.sendMessage({ type: 'mute', word, span: muteFor in W.FOR ? muteFor : 'week' });
  $('wordInput').value = '';
});
for (const b of document.querySelectorAll('.spans button')) {
  b.addEventListener('click', () => chrome.storage.local.set({ muteFor: b.dataset.span }));
}
// From a page: the right-click menu (background.js), or on a phone, which has none, the box by a selection (content.js).
$('wordsHow').textContent = android ? t('wordsHowPhone') : t('wordsHowMenu');
// Added on a page, or run out, while the popup is open.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.words || changes.muteFor)) chrome.storage.local.get(DEFAULTS).then(showWords);
});

// What this site's filters are, and what the user said about the found ones.
const SAID = (e) => t(e.state === 'confirmed' ? 'saidConfirmed' : e.state === 'rejected' ? 'saidRejected' : 'saidAsking');
const STATE = {
  builtin: () => t('srcBuiltin'),
  mine: () => t('srcMine'),
  subscribed: (e) => t('srcList', SAID(e)),
  found: (e) => t('srcFound', SAID(e)),
};
const BANNERS = { true: t('bannersToo'), false: t('bannersNot') };

// The answers a page asks for, here too, so the user can change their mind: for the
// filter (what it takes in lists) and for banners with its label (discovery.js, answered).
function answers(id, e) {
  if (e.source !== 'found' && e.source !== 'subscribed') return [];
  const out = [];
  const add = (text, kind, yes) => {
    const b = document.createElement('button');
    b.className = 'link';
    b.textContent = text;
    b.addEventListener('click', async () => {
      await chrome.runtime.sendMessage({ type: 'answer', id, kind, yes });
      showFilters();
    });
    out.push(b);
  };
  if (e.state !== 'confirmed') add(t('ansHide'), 'item', true);
  if (e.state !== 'rejected') add(t('ansNotAds'), 'item', false);
  if (e.state === 'confirmed' && e.banners === true) add(t('ansLeaveBanners'), 'banner', false);
  if (e.state === 'confirmed' && e.banners === false) add(t('ansHideBanners'), 'banner', true);
  return out;
}

async function showFilters() {
  if (!site) return;
  const { filters, evidence } = await chrome.storage.local.get({ filters: {}, evidence: {} });
  // The built-in translations (one per language) would only be clutter here.
  const entries = Object.entries(filters).filter(([, e]) => applies(e.filter.site, site) && !(e.source === 'builtin' && e.filter.lang));
  const list = $('filters');
  list.textContent = '';
  // A label with a filter at each edge (at the foot of the cards, at the head of a shelf) is named with its place.
  const labels = entries.map(([, e]) => normLabel(e.filter.label));
  for (const [id, e] of entries) {
    const li = document.createElement('li');
    const name = document.createElement('span');
    const twice = labels.filter((l) => l === normLabel(e.filter.label)).length > 1;
    name.textContent = t(twice ? (e.filter.edge === 'bottom' ? 'labelAtBottom' : 'labelAtTop') : 'labelPlain', e.filter.label);
    const state = document.createElement('small');
    const banners = e.state === 'confirmed' && e.banners !== undefined ? ` · ${BANNERS[e.banners]}` : '';
    state.textContent = ` · ${(STATE[e.source] || (() => ''))(e, evidence[id] || {})}${banners}`;
    li.append(name, state);
    for (const b of answers(id, e)) li.append(' ', b);
    list.append(li);
  }
  $('siteFilters').hidden = !entries.length || offHere;
  $('forget').hidden = !entries.some(([, e]) => e.source === 'found');
}

// What was caught on every site so far (counted by the service worker).
const plural = (n, one, many) => (n === 1 ? t(one) : t(many, num(n)));
async function showCaught() {
  const { caught } = await chrome.storage.local.get({ caught: null });
  const counts = Object.values((caught && caught.sites) || {});
  const total = counts.reduce((a, b) => a + b, 0);
  $('soFar').hidden = !total;
  if (!total) return;
  const text = $('caughtText');
  text.textContent = '';
  const b = document.createElement('b');
  b.textContent = plural(total, 'postsOne', 'postsMany');
  text.append(b, ` ${t('caughtOn', plural(counts.length, 'sitesOne', 'sitesMany'))}`);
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
    $('s-posts').textContent = num(n);
    const done = ['hide', 'collapse', 'highlight'].includes(mode) ? mode : 'found';
    $('tabCountText').textContent = t(`${n === 1 ? 'tabOne' : 'tabMany'}_${done}`);
    // Posts with the user's own words, on any site.
    const w = st.words || 0;
    $('tabWords').hidden = !w || offHere;
    $('s-words').textContent = num(w);
    $('tabWordsText').textContent = t(w === 1 ? 'tabWordsOne' : 'tabWordsMany');
    note.className = st.active && st.error ? 'error' : '';
    if (!st.active) note.textContent = offHere ? t('noteOff') : w ? '' : st.looking ? t('noteNone') : t('noteNothing');
    else note.textContent = st.error || t('noteLabels', st.labels.map((l) => t('labelPlain', l)).join(', '));
  } catch {
    for (const k of STATS) $(`s-${k}`).textContent = '–';
    $('tabCount').hidden = true;
    $('tabWords').hidden = true;
    note.className = '';
    // A page opened before the extension could run there has no content script yet.
    note.textContent = site ? (offHere ? t('noteOff') : t('noteReload')) : t('noteNA');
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
