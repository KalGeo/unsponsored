// The count of sponsored posts caught, site by site (kept by the service worker).
const $ = (id) => document.getElementById(id);
const num = (n) => n.toLocaleString(LANG);   // i18n.js
const plural = (n, one, many) => (n === 1 ? t(one) : t(many, num(n)));

async function show() {
  const { caught } = await chrome.storage.local.get({ caught: null });
  const sites = Object.entries((caught && caught.sites) || {}).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const total = sites.reduce((a, [, n]) => a + n, 0);
  const since = caught && caught.since ? new Date(caught.since).toLocaleDateString(LANG === 'en' ? 'en-GB' : LANG, { day: 'numeric', month: 'long', year: 'numeric' }) : '';
  $('summary').textContent = total
    ? t('caughtSummary', plural(total, 'postsOne', 'postsMany'), plural(sites.length, 'sitesOne', 'sitesMany'), since)
    : t('caughtNothing');
  const body = $('sites').tBodies[0];
  body.textContent = '';
  const top = sites.length ? sites[0][1] : 1;
  for (const [site, n] of sites) {
    const tr = body.insertRow();
    tr.insertCell().textContent = site;
    tr.cells[0].className = 'site';
    const bar = tr.insertCell();
    bar.className = 'bar';
    bar.append(document.createElement('span'));
    bar.firstChild.style.width = `${(100 * n) / top}%`;
    tr.insertCell().textContent = num(n);
    tr.cells[2].className = 'n';
  }
  $('sites').hidden = !total;
  $('clear').hidden = !total;
}

// Two clicks, so a slip does not wipe it.
let armed = 0;
$('clear').addEventListener('click', async () => {
  const button = $('clear');
  if (!armed) {
    button.textContent = t('clearSure');
    button.className = 'sure';
    armed = setTimeout(() => { armed = 0; button.textContent = t('clearCount'); button.className = ''; }, 4000);
    return;
  }
  clearTimeout(armed);
  armed = 0;
  button.textContent = t('clearCount');
  button.className = '';
  await chrome.runtime.sendMessage({ type: 'clear-caught' });
  show();
});

chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && 'caught' in changes) show(); });
show();
