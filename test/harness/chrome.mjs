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

  // With nothing installed, the extension has to find the grid's filter by itself.
  const touched = (text) => /wrong 0/.test(text) && +(/untouched (\d+)/.exec(text) || [])[1];
  // In remove mode a filter on probation folds to bars; a confirmed one removes.
  const hide = mode === 'hide';
  for (const [name, state, done, before] of [
    ['finds a filter', 'probation', (t) => touched(t) < 4],
    [hide ? 'confirms it and removes' : 'confirms it', 'confirmed', (t) => touched(t) === 0 && (!hide || /bars 0, gone 4/.test(t))],
  ]) {
    if (before) { await before(); await sleep(500); }
    await go('http://grid.localhost:8377/?discover');
    const [ok, text] = await until((t) => t.includes(`Promoted: ${state}`) && done(t));
    await shot(`discover-${name.split(',')[0].replace(/ /g, '-')}.png`);
    failed ||= !ok;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${text}`);
  }

  // The shop: "Ad" with an icon after it, and "Διαφήμιση" in the page's footer, which
  // must not become a label. The first looks for a filter run 2 and 6 seconds in.
  for (const [name, state, done] of [
    ['shop: finds a filter, not in the footer', 'probation', (t) => touched(t) < 4],
    [hide ? 'shop: confirms it and removes' : 'shop: confirms it', 'confirmed', (t) => touched(t) === 0 && (!hide || /bars 0, gone 4/.test(t))],
  ]) {
    await go('http://shop.localhost:8377/?discover');
    const t0 = Date.now();
    const [ok, text] = await until((t) => Date.now() - t0 > 7500 && t.includes(`Ad: ${state}`) && done(t) && !/Διαφήμιση/.test(t) && /footer untouched/.test(t));
    await shot(`discover-${name.split(':')[0]}-${state}.png`);
    failed ||= !ok;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${text}`);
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
