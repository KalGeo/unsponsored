// The settings page (options.html). The same keys as the popup, with the same defaults.
const DEFAULTS = { mode: 'hide', hideAppBanner: true, messengerInBrowser: true, homeScreenInFirefox: true, selectText: true, videoBar: true };
const SWITCHES = ['hideAppBanner', 'messengerInBrowser', 'homeScreenInFirefox', 'selectText', 'videoBar'];
const $ = (id) => document.getElementById(id);

async function load() {
  const s = await chrome.storage.local.get(DEFAULTS);
  for (const r of document.querySelectorAll('input[name="mode"]')) r.checked = r.value === s.mode;
  for (const id of SWITCHES) $(id).checked = s[id];
}

for (const r of document.querySelectorAll('input[name="mode"]')) {
  r.addEventListener('change', () => chrome.storage.local.set({ mode: r.value }));
}
for (const id of SWITCHES) $(id).addEventListener('change', () => chrome.storage.local.set({ [id]: $(id).checked }));

// Facebook's "Open app" banner and its want of the Messenger app are on its mobile site,
// so these switches are shown on a phone.
chrome.runtime.getPlatformInfo().then((i) => { $('facebook').hidden = i.os !== 'android'; }, () => {});

// Changed in the popup while this page is open: show it here too.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.mode || SWITCHES.some((k) => changes[k]))) load();
});
load();
