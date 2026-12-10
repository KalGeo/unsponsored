// The extension speaks the browser's language: Greek in a Greek browser, English
// everywhere else (_locales). The owner's one rule for it (2026-12-10): nobody who is not
// Greek may see Greek. So English is the default and has no Greek in it, every text has
// both, and what the pages and the page styles write before a translation arrives is English.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const en = JSON.parse(read('_locales/en/messages.json'));
const el = JSON.parse(read('_locales/el/messages.json'));
const GREEK = /\p{Script=Greek}/u;
const src = readdirSync(new URL('src/', root));

test('English is the default, and every text is in both languages', () => {
  assert.equal(JSON.parse(read('manifest.json')).default_locale, 'en');
  assert.deepEqual(Object.keys(el).sort(), Object.keys(en).sort());
  for (const [k, v] of Object.entries(en)) {
    assert.ok(v.message.length && el[k].message.length, k);
    const subs = (m) => (m.match(/\$\d/g) || []).sort().join();
    assert.equal(subs(el[k].message), subs(v.message), `${k}: the same $1, $2… in both`);
  }
  assert.equal(en.lang.message, 'en');
  assert.equal(el.lang.message, 'el');
});

test('nothing in English is Greek', () => {
  for (const [k, v] of Object.entries(en)) assert.ok(!GREEK.test(v.message), `${k}: ${v.message}`);
});

test('every text a page or script asks for is there', () => {
  const asked = new Set();
  for (const f of src.filter((f) => f.endsWith('.html'))) {
    for (const m of read(`src/${f}`).matchAll(/data-i18n(?:-[a-z-]+)?="([A-Za-z_]+)"/g)) asked.add(m[1]);
  }
  for (const f of src.filter((f) => f.endsWith('.js'))) {
    for (const m of read(`src/${f}`).matchAll(/\b[tT]\('([A-Za-z_]+)'/g)) asked.add(m[1]);
  }
  for (const mode of ['hide', 'collapse', 'highlight', 'found']) asked.add(`tabOne_${mode}`).add(`tabMany_${mode}`);
  asked.add('actionNotWorking');
  for (const k of asked) assert.ok(k in en, `missing: ${k}`);
});

test('what shows before a translation arrives is English', () => {
  // The words in the pages' markup, and the page styles' own (the fallbacks of their properties).
  for (const f of src.filter((f) => f.endsWith('.html'))) {
    const text = read(`src/${f}`).replace(/<!--[\s\S]*?-->/g, '').replace(/<style>[\s\S]*?<\/style>/g, '');
    assert.ok(!GREEK.test(text), f);
  }
  const css = read('src/content.css').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of css.matchAll(/"([^"]*)"/g)) assert.ok(!GREEK.test(m[1]), m[1]);
});
