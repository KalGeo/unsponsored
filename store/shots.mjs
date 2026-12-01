// Takes the store images: the extension, loaded in a Firefox of its own, working on
// the made-up feed in store/stage/feed.html. Needs geckodriver (ships with Firefox's
// snap) and, for the headline typeface, a connection to Google Fonts.
//
//   node store/shots.mjs
//
// Writes store/screenshot-1.png … -3.png (1280x800), store/tile-440x280.png and
// store/marquee-1400x560.png, as 24-bit PNG (needs Pillow for that last step).
// The raw captures they are made from land in store/raw/.
import { spawn, execFileSync } from 'node:child_process';
import { writeFile, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const raw = join(here, 'raw');
const PORT = 4481;
const SITE = 'http://townsquare.localhost:8377';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const children = [
  spawn('node', [join(root, 'test', 'harness', 'server.mjs'), raw], { stdio: 'ignore' }),
  // Opening the extension's own popup page needs the driver's privileged mode.
  spawn('geckodriver', ['--allow-system-access', '--port', String(PORT)], { stdio: 'ignore' }),
];
const stop = () => children.forEach((c) => c.kill());
process.on('exit', stop);

async function wd(method, path, body) {
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json();
  if (json.value?.error) throw new Error(`${path}: ${json.value.error}: ${json.value.message}`);
  return json.value;
}

await mkdir(raw, { recursive: true });
for (let i = 0; ; i++) {
  try { await wd('GET', '/status'); break; } catch (e) { if (i > 120) throw new Error('geckodriver did not start'); await sleep(250); }
}
const session = await wd('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'firefox', 'moz:firefoxOptions': { args: ['-headless'] } } } });
const S = `/session/${session.sessionId}`;
const run = (script, args = []) => wd('POST', `${S}/execute/sync`, { script, args });
const go = (url) => wd('POST', `${S}/url`, { url });
const dev = (detail) => run(`dispatchEvent(new CustomEvent('unsponsored-dev', { detail: arguments[0] }))`, [JSON.stringify(detail)]);
// The made-up site is not a checked one, so removal is asked for there, as a user would.
const mode = async (m, wait = 1500) => { await dev({ cmd: 'set', values: { mode: m, removeSites: ['localhost'] } }); await sleep(wait); };
// A picture of one element, at its own size.
async function shot(selector, file) {
  const el = Object.values(await wd('POST', `${S}/element`, { using: 'css selector', value: selector }))[0];
  await writeFile(file, Buffer.from(await wd('GET', `${S}/element/${el}/screenshot`), 'base64'));
}

try {
  await wd('POST', `${S}/window/rect`, { width: 1440, height: 1000 });
  await wd('POST', `${S}/moz/addon/install`, { path: root, temporary: true });

  // The feed, with the filter a person pointing at a sponsored post would make.
  await go(`${SITE}/store/stage/feed.html`);
  await sleep(1500);
  await dev({ cmd: 'filters', list: [{ v: 1, site: 'townsquare.localhost', label: 'Sponsored', edge: 'top', reach: 130, scope: 'item' }] });
  await mode('off');
  await shot('#col', join(raw, 'before.png'));
  await mode('highlight', 5000);                    // long enough for the eye to see the labels
  await mode('collapse');
  await shot('#stage', join(here, 'screenshot-2.png'));
  await shot('#col', join(raw, 'bars.png'));
  await mode('hide');
  await shot('#col', join(raw, 'after.png'));
  await shot('#stage', join(raw, 'after-full.png'));
  const stats = JSON.parse(await run(`return document.documentElement.dataset.unsponsoredStats || '{}'`));
  await run(`delete document.documentElement.dataset.unsponsoredDev; dispatchEvent(new CustomEvent('unsponsored-dev', { detail: '{"cmd":"state"}' }))`);
  await sleep(800);
  const { home } = JSON.parse(await run(`return document.documentElement.dataset.unsponsoredDev || '{}'`));

  // The popup, in a tab of its own, describing the feed's tab.
  const tab = await wd('POST', `${S}/window/new`, { type: 'tab' });
  await wd('POST', `${S}/window`, { handle: tab.handle });
  await go(`${home}src/popup.html?url=${encodeURIComponent('*://townsquare.localhost/*')}`);
  await sleep(2000);
  await shot('body', join(raw, 'popup.png'));

  for (const [name, file] of [['1', 'screenshot-1.png'], ['3', 'screenshot-3.png'], ['tile', 'tile-440x280.png'], ['marquee', 'marquee-1400x560.png']]) {
    await go(`${SITE}/store/stage/compose.html?shot=${name}`);
    await run(`return document.fonts.ready.then(() => 1)`).catch(() => {});
    await sleep(1500);
    await shot('#out', join(here, file));
  }
  // The stores want 24-bit PNG, no alpha; a browser's screenshot has an alpha channel.
  execFileSync('python3', ['-c', `
import sys
from PIL import Image
for f in sys.argv[1:]:
    Image.open(f).convert('RGB').save(f)
`, ...['screenshot-1.png', 'screenshot-2.png', 'screenshot-3.png', 'tile-440x280.png', 'marquee-1400x560.png'].map((f) => join(here, f))]);
  console.log(`wrote store/screenshot-1.png, -2.png, -3.png, tile-440x280.png and marquee-1400x560.png (the feed's tab: ${JSON.stringify(stats)})`);
} finally {
  await wd('DELETE', S).catch(() => {});
  stop();
}
process.exit(0);
