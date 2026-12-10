// The extension's pages speak the browser's language: Greek where the browser is in
// Greek, English everywhere else (_locales; the owner, 2026-12-10: nobody who is not
// Greek should ever see Greek). An element names its text with data-i18n, and its
// placeholder, title or aria-label with data-i18n-placeholder and so on. t() is for
// what a script writes. Loaded before the page's own script.
(() => {
  const t = (key, ...subs) => chrome.i18n.getMessage(key, subs.map(String)) || key;
  globalThis.t = t;
  globalThis.LANG = t('lang');
  document.documentElement.lang = LANG;
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const attr of ['placeholder', 'title', 'aria-label']) {
    for (const el of document.querySelectorAll(`[data-i18n-${attr}]`)) el.setAttribute(attr, t(el.getAttribute(`data-i18n-${attr}`)));
  }
})();
