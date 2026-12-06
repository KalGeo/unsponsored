// Opened at install when the browser did not grant access to the sites (background.js).
const ALL_SITES = { origins: ['<all_urls>'] };
const show = (ok) => {
  document.getElementById('ask').hidden = ok;
  document.getElementById('done').hidden = !ok;
  document.getElementById('title').textContent = document.title = ok ? 'Unsponsored is on' : 'Unsponsored is not working yet';
};
chrome.permissions.contains(ALL_SITES).then(show);
// Asked straight from the click: Firefox only shows its question for a request made by one.
document.getElementById('allow').addEventListener('click', () => {
  chrome.permissions.request(ALL_SITES).then(show, () => {});
});

// The end of the page: close this tab and go back to what the user was doing.
document.getElementById('close').addEventListener('click', async () => {
  const tab = await chrome.tabs.getCurrent();
  if (tab) chrome.tabs.remove(tab.id); else window.close();
});
