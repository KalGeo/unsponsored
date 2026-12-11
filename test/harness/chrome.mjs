// Runs the harness pages in a Chrome of its own (throwaway profile, headless) with
// the extension loaded, and prints what each page reported. The same checks as
// firefox.mjs. A Chrome that is already open is left alone.
//
//   node test/harness/chrome.mjs [outDir] [--mode=highlight|collapse|hide] [--addon=file.zip]
//
// --addon tests a built package (tools/package.py) instead of this folder.
// Chrome only loads an unpacked extension for an automated run through its debugging
// pipe, so this talks to it there (DevTools protocol, messages ending in a zero byte).
import { spawn, execFileSync } from 'node:child_process';
import { writeFile, readFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const args = process.argv.slice(2);
const flag = (name) => args.find((a) => a.startsWith(`--${name}`))?.split('=')[1];
const out = args.find((a) => !a.startsWith('--')) || join(here, 'out', 'chrome');
const mode = flag('mode') || 'highlight';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const scratch = await mkdtemp(join(tmpdir(), 'unsponsored-chrome-'));
let extension = root;
if (flag('addon')) {
  extension = join(scratch, 'extension');
  execFileSync('unzip', ['-q', resolve(flag('addon')), '-d', extension]);
}

await mkdir(out, { recursive: true });
const server = spawn('node', [join(here, 'server.mjs'), out], { stdio: 'ignore' });
const chrome = spawn(process.env.CHROME || 'google-chrome', [
  '--headless=new', '--remote-debugging-pipe', '--enable-unsafe-extension-debugging',
  `--user-data-dir=${join(scratch, 'profile')}`, '--no-first-run', '--no-default-browser-check', '--window-size=1600,1000',
], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
const stop = () => { server.kill(); chrome.kill(); };
process.on('exit', stop);

// ---- the protocol ----
let nextId = 1, buffered = '';
const waiting = new Map();
chrome.stdio[4].on('data', (chunk) => {
  buffered += chunk;
  for (let i; (i = buffered.indexOf('\0')) >= 0;) {
    const msg = JSON.parse(buffered.slice(0, i));
    buffered = buffered.slice(i + 1);
    const w = waiting.get(msg.id);
    if (!w) continue;
    waiting.delete(msg.id);
    if (msg.error) w.reject(new Error(`${w.method}: ${msg.error.message}`)); else w.resolve(msg.result);
  }
});
const cdp = (method, params = {}, sessionId) => new Promise((res, rej) => {
  const id = nextId++;
  waiting.set(id, { resolve: res, reject: rej, method });
  chrome.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
});

let failed = false;
try {
  const { product } = await cdp('Browser.getVersion');
  console.log(product);
  await cdp('Extensions.loadUnpacked', { path: extension });
  const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
  const page = (method, params) => cdp(method, params, sessionId);
  await page('Page.enable');
  const go = async (url) => { await page('Page.navigate', { url }); await sleep(600); };
  const run = async (expression) => (await page('Runtime.evaluate', { expression, returnByValue: true })).result.value;
  const dev = (detail) => run(`dispatchEvent(new CustomEvent('unsponsored-dev', { detail: ${JSON.stringify(JSON.stringify(detail))} }))`);
  const shot = async (name) => writeFile(join(out, name), Buffer.from((await page('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  const result = () => run(`document.getElementById('result')?.textContent || ''`);
  const until = async (test, tries = 60) => {
    let text = '';
    for (let i = 0; i < tries; i++) { await sleep(500); text = await result(); if (test(text)) return [true, text]; }
    return [false, text];
  };

  // Set the mode once, from any page the extension runs on.
  await go('http://grid.localhost:8377/?none');
  await sleep(1500);
  await dev({ cmd: 'set', values: { mode } });
  await sleep(500);

  // An answer as a person gives one: a real click on "Yes" or "No" (the extension
  // takes none from the page itself). Measured twice: the first look may scroll.
  const click = async ({ x, y }) => {
    await page('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    for (const type of ['mousePressed', 'mouseReleased']) await page('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  };
  const answer = async (yes) => {
    if (!(await run(`Harness.answerPoint(${yes})`))) return false;
    await sleep(400);
    await click(await run(`Harness.answerPoint(${yes})`));
    await sleep(1500);
    return true;
  };
  // With nothing installed, the extension has to find the grid's filter by itself. It
  // hides nothing on its own: it asks about the cards the eye has seen, and the answer,
  // a real click on "Yes" or "No", holds for the site.
  const touched = (text) => /wrong 0/.test(text) && +(/untouched (\d+)/.exec(text) || [])[1];
  const hide = mode === 'hide';
  const slug = (name) => name.replace(/[^\p{L}\d]+/gu, '-').replace(/^-|-$/g, '');
  const asking = (t) => /asks [1-9]/.test(t) && /wrong 0/.test(t);
  for (const step of [
    { name: 'finds a filter and asks; "No"', query: '?discover', test: (t) => t.includes('Promoted: probation') && asking(t), answer: false },
    { name: 'after "No" leaves them alone', query: '?discover', test: (t) => t.includes('Promoted: rejected') && /asks 0, bars 0, gone 0, untouched 4/.test(t) },
    { name: 'forgotten, finds it and asks again; "Yes"', query: '?discover&fresh', test: (t) => t.includes('Promoted: probation') && asking(t), answer: true },
    { name: hide ? 'after "Yes" removes them' : 'after "Yes" marks them', query: '?discover', test: (t) => t.includes('Promoted: confirmed') && touched(t) === 0 && /asks 0/.test(t) && (!hide || /gone 4/.test(t)) },
  ]) {
    await go(`http://grid.localhost:8377/${step.query}`);
    const [ok, text] = await until(step.test);
    await shot(`discover-${slug(step.name)}.png`);
    failed ||= !ok;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${step.name}: ${text}`);
    if (ok && 'answer' in step) failed ||= !(await answer(step.answer));
  }

  // The shop: "Ad" with an icon after it, at the bottom of the cards and at the top of
  // a shelf, and "Διαφήμιση" in the page's footer, which must not become a label. The
  // first looks for a filter run 2 and 6 seconds in. The top is looked for once the
  // bottom is confirmed. Then a sponsor's banner over the list, and the front page,
  // where the label is further from the bottom than the filter reaches: each is asked
  // about on its own, and "Yes" holds for every one like it.
  const both = ['bottom: confirmed', 'top: confirmed'];
  for (const step of [
    { name: 'shop: finds "Ad" at the bottom and asks, not in the footer; "Yes"', states: ['bottom: probation'], test: (t) => asking(t) && !/Ad top/.test(t), answer: true },
    { name: `shop: after "Yes" ${hide ? 'removes' : 'marks'} the cards; finds the top and asks; "Yes"`, states: ['bottom: confirmed', 'top: probation'], test: (t) => touched(t) === 0 && /asks 1,/.test(t) && (!hide || /gone 4/.test(t)), answer: true },
    { name: `shop: after "Yes" ${hide ? 'removes' : 'marks'} the shelf too`, states: both, test: (t) => touched(t) === 0 && /asks 0/.test(t) && (!hide || /gone 5/.test(t)) },
    { name: 'shop: asks about the banner over the list; "Yes"', states: both, test: (t) => touched(t) === 0 && /asks 1,/.test(t), answer: true, query: '?discover&banner' },
    { name: `shop: after "Yes" ${hide ? 'removes' : 'marks'} the banner`, states: both, test: (t) => touched(t) === 0 && /asks 0/.test(t) && (!hide || /gone 6/.test(t)), query: '?discover&banner' },
    { name: 'shop front page: asks about labels further from the edge; "Yes"', states: ['bottom: confirmed'], test: asking, answer: true, query: '?home&discover' },
    { name: `shop front page: after "Yes" ${hide ? 'removes' : 'marks'} them all`, states: ['bottom: confirmed'], test: (t) => touched(t) === 0 && /asks 0/.test(t) && (!hide || /gone 8/.test(t)), query: '?home&discover' },
  ]) {
    await go(`http://shop.localhost:8377/${step.query || '?discover'}`);
    const t0 = Date.now();
    const [ok, text] = await until((t) => Date.now() - t0 > 7500 && step.states.every((st) => t.includes(`Ad ${st}`)) && step.test(t) && !/Διαφήμιση/.test(t) && /footer untouched/.test(t));
    await shot(`discover-${slug(step.name)}.png`);
    failed ||= !ok;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${step.name}: ${text}`);
    if (ok && 'answer' in step) failed ||= !(await answer(step.answer));
  }
  // The user's own words: a word set hides the cards that have it, not the menu; a word
  // selected in a card offers nothing on a computer, the right-click menu's item hides
  // the cards with it, and a real click on "Undo" in the note shows them again.
  for (const step of [
    { name: hide ? 'words: a word hides the cards with it' : 'words: a word marks the cards with it', query: '?words', test: (t) => /posts 3: marked 3/.test(t) && /wrong 0/.test(t) && (!hide || /gone 3/.test(t)) && (mode !== 'collapse' || /bars 3/.test(t)) },
    { name: 'words: "Shown: Outlined" outlines them, whatever the mode for sponsored posts', query: '?words&outline', test: (t) => /posts 3: marked 3/.test(t) && /gone 0, outlined 3/.test(t) && /wrong 0/.test(t) },
    { name: 'words: "Hide posts with…" in the right-click menu hides the cards with it', query: '?words&menu', test: (t) => /posts 2: marked 2/.test(t) && /wrong 0/.test(t) && /offer closed — note open/.test(t) && (!hide || /gone 2/.test(t)), undo: true },
    { name: 'words: "Undo" in the note shows them again', test: (t) => /posts 2: marked 0/.test(t) && /note closed/.test(t) },
    { name: 'words: none left', query: '?words&clear', test: (t) => /marked 0/.test(t) && /wrong 0/.test(t) },
  ]) {
    if (step.query) await go(`http://grid.localhost:8377/${step.query}`);
    const [ok, text] = await until(step.test);
    await shot(`words-${slug(step.name)}.png`);
    failed ||= !ok;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${step.name}: ${text}`);
    if (ok && step.undo) {
      const at = await run(`(() => { const r = document.querySelector('[data-unsponsored-note]').getBoundingClientRect(); return { x: Math.round(r.right - 92), y: Math.round(r.bottom - 28) }; })()`);
      await click(at);
      await sleep(1500);
    }
  }

  for (const [name, url] of [['feed', 'http://feed.localhost:8377/'], ['grid', 'http://grid.localhost:8377/'], ['rows', 'http://grid.localhost:8377/?rows'], ['column', 'http://column.localhost:8377/'], ['shop', 'http://shop.localhost:8377/']]) {
    await go(url);
    const [, text] = await until((t) => /extension (OK|FAIL|: not here)/.test(t));
    await shot(`${name}.png`);
    const ok = /reader OK/.test(text) && /extension OK/.test(text);
    failed ||= !ok;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${text}`);
    if (!ok) {
      try { console.log(JSON.stringify(JSON.parse(await readFile(join(out, `extension-${name}.json`), 'utf8')), null, 1)); } catch { /* the page did not get that far */ }
    }
  }

  // A feed that counts a post at its own height, whatever the extension made of it:
  // the screen must stay still as removed posts scroll by (virtual.html).
  await go('http://virtual.localhost:8377/');
  const [, steady] = await until((t) => /^steady: (ok|FAIL|extension)/.test(t), 180);
  failed ||= !/^steady: ok/.test(steady);
  console.log(`${/^steady: ok/.test(steady) ? 'ok  ' : 'FAIL'} ${steady}`);
} catch (e) {
  failed = true;
  console.log(`FAIL ${e.message}`);
} finally {
  await cdp('Browser.close').catch(() => {});
  stop();
  await sleep(300);
  await rm(scratch, { recursive: true, force: true }).catch(() => {});
}
process.exit(failed ? 1 : 0);
