import { canonSite, applies, CHECKED_SITES } from './filters.js';
import { RULES } from './discovery.js';

const DEFAULTS = { mode: 'hide', eye: true, reader: true, extraWords: '', devHooks: true, discover: true, offSites: [], removeSites: [] };
const $ = (id) => document.getElementById(id);
const STATS = ['ads', 'eye', 'reader', 'both', 'looks'];

let site = '';      // the current tab's site, as filters name it ('' when it has none)
let tabId = null;

async function load() {
  const s = await chrome.storage.local.get(DEFAULTS);
  for (const r of document.querySelectorAll('input[name="mode"]')) r.checked = r.value === s.mode;
  for (const id of ['eye', 'reader', 'devHooks', 'discover']) $(id).checked = s[id];
  $('extraWords').value = s.extraWords;
  $('siteOn').checked = !s.offSites.some((x) => applies(x, site));
  // "Removed" only removes on the sites it was checked on; on any other the user can ask for it.
  $('removeHere').checked = s.removeSites.some((x) => applies(x, site));
  $('removeRow').hidden = !site || s.mode !== 'hide' || CHECKED_SITES.some((x) => applies(x, site));
}

for (const r of document.querySelectorAll('input[name="mode"]')) {
  r.addEventListener('change', async () => { await chrome.storage.local.set({ mode: r.value }); load(); });
}
for (const id of ['eye', 'reader', 'devHooks', 'discover']) {
  $(id).addEventListener('change', () => chrome.storage.local.set({ [id]: $(id).checked }));
}
$('extraWords').addEventListener('change', () => chrome.storage.local.set({ extraWords: $('extraWords').value }));

$('siteOn').addEventListener('change', async () => {
  if (!site) return;
  const { offSites } = await chrome.storage.local.get({ offSites: [] });
  const rest = offSites.filter((x) => x !== site);
  await chrome.storage.local.set({ offSites: $('siteOn').checked ? rest : [...rest, site] });
});

$('removeHere').addEventListener('change', async () => {
  if (!site) return;
  const { removeSites } = await chrome.storage.local.get({ removeSites: [] });
  const rest = removeSites.filter((x) => x !== site);
  await chrome.storage.local.set({ removeSites: $('removeHere').checked ? [...rest, site] : rest });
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
    : `trying · seen ${Math.min(ev.hits || 0, RULES.minHits)} of ${RULES.minHits}`),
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
  $('siteFilters').hidden = !entries.length;
  $('forget').hidden = !entries.some(([, e]) => e.source === 'found');
}

async function showStats() {
  const note = $('note');
  try {
    const st = await chrome.tabs.sendMessage(tabId, { type: 'stats' });
    for (const k of STATS) $(`s-${k}`).textContent = st.active ? st[k] : '–';
    note.className = st.active && st.error ? 'error' : '';
    if (!st.active) note.textContent = st.looking ? 'No sponsored posts seen on this site yet.' : 'Nothing to do on this site.';
    else note.textContent = st.error || `Looking for: ${st.labels.join(', ')}${st.lookMs ? ` · last look ${st.lookMs} ms` : ''}`;
  } catch {
    for (const k of STATS) $(`s-${k}`).textContent = '–';
    note.className = '';
    note.textContent = 'Not available on this page.';
  }
}

// Opened as a page with ?url=<match pattern>, the popup describes the tab showing that
// address instead of the tab in front (store/shots.mjs takes its picture that way).
const other = new URLSearchParams(location.search).get('url');
const [tab] = await chrome.tabs.query(other ? { url: other } : { active: true, currentWindow: true });
tabId = tab ? tab.id : null;
try { site = /^https?:$/.test(new URL(tab.url).protocol) ? canonSite(new URL(tab.url).hostname) : ''; } catch { site = ''; }
if (site) {
  $('siteName').textContent = site;
  $('siteRow').hidden = false;
}

load();
// Detector switches and dev hooks are for development: shown only in unpacked builds.
chrome.management.getSelf().then((me) => {
  if (me.installType === 'development') for (const e of document.querySelectorAll('.dev')) e.hidden = false;
});
showStats();
showFilters();
setInterval(() => { showStats(); showFilters(); }, 1000);
