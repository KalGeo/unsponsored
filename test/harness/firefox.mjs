// Runs the harness pages in Firefox with the extension loaded as a temporary add-on,
// and prints what each page reported: first the grid and the shop with nothing
// installed (the extension has to find the filter by itself), then the feed, the grid,
// the column and the shop with theirs. Needs geckodriver (ships with Firefox's snap).
// Uses its own throwaway profile; a Firefox that is already open is left alone.
//
//   node test/harness/firefox.mjs [outDir] [--show] [--mode=highlight|collapse|hide] [--addon=file.zip]
//
// --show opens a window instead of running headless. --addon tests a built package
// (tools/package.py) instead of this folder.
import { spawn } from 'node:child_process';
import { writeFile, readFile, mkdir } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const args = process.argv.slice(2);
const flag = (name) => args.find((a) => a.startsWith(`--${name}`))?.split('=')[1];
const out = args.find((a) => !a.startsWith('--')) || join(here, 'out', 'firefox');
const mode = flag('mode') || 'highlight';
const PORT = 4477;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const children = [];
const start = (cmd, argv) => { const c = spawn(cmd, argv, { stdio: 'ignore' }); children.push(c); return c; };
const stop = () => children.forEach((c) => c.kill());
process.on('exit', stop);

async function wd(method, path, body) {
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json();
  if (json.value?.error) throw new Error(`${path}: ${json.value.error}: ${json.value.message}`);
  return json.value;
}

await mkdir(out, { recursive: true });
start('node', [join(here, 'server.mjs'), out]);
start('geckodriver', ['--port', String(PORT)]);
for (let i = 0; ; i++) {
  try { await wd('GET', '/status'); break; } catch (e) { if (i > 120) throw new Error('geckodriver did not start'); await sleep(250); }
}

const session = await wd('POST', '/session', {
  capabilities: { alwaysMatch: { browserName: 'firefox', 'moz:firefoxOptions': { args: args.includes('--show') ? [] : ['-headless'] } } },
});
const S = `/session/${session.sessionId}`;
const run = (script, a = []) => wd('POST', `${S}/execute/sync`, { script, args: a });
const dev = (detail) => run(`dispatchEvent(new CustomEvent('unsponsored-dev', { detail: arguments[0] }))`, [JSON.stringify(detail)]);
const shot = async (name) => writeFile(join(out, name), Buffer.from(await wd('GET', `${S}/screenshot`), 'base64'));
const result = () => run(`return document.getElementById('result')?.textContent || ''`);

let failed = false;
try {
  console.log(`Firefox ${session.capabilities.browserVersion}`);
  // Wide enough that the result box in the corner does not cover a label in the feed.
  await wd('POST', `${S}/window/rect`, { width: 1600, height: 900 });
  await wd('POST', `${S}/moz/addon/install`, { path: flag('addon') ? resolve(flag('addon')) : root, temporary: true });

  // Set the mode once, from any page the extension runs on.
  await wd('POST', `${S}/url`, { url: 'http://grid.localhost:8377/?none' });
  await sleep(1500);
  await dev({ cmd: 'set', values: { mode } });
  await sleep(500);

  // With nothing installed, the extension has to find the grid's filter by itself:
  // on probation after the first visit (the eye has seen some labels), confirmed on the second.
  const until = async (test, tries = 60) => {
    let text = '';
    for (let i = 0; i < tries; i++) { await sleep(500); text = await result(); if (test(text)) return [true, text]; }
    return [false, text];
  };
  const touched = (text) => /wrong 0/.test(text) && +(/untouched (\d+)/.exec(text) || [])[1];
  // In remove mode a filter on probation folds to bars; a confirmed one removes.
  const hide = mode === 'hide';
  for (const [name, state, done, before] of [
    ['finds a filter', 'probation', (t) => touched(t) < 4],
    [hide ? 'confirms it and removes' : 'confirms it', 'confirmed', (t) => touched(t) === 0 && (!hide || /bars 0, gone 4/.test(t))],
  ]) {
    if (before) { await before(); await sleep(500); }
    await wd('POST', `${S}/url`, { url: 'http://grid.localhost:8377/?discover' });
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
    await wd('POST', `${S}/url`, { url: 'http://shop.localhost:8377/?discover' });
    const t0 = Date.now();
    const [ok, text] = await until((t) => Date.now() - t0 > 7500 && t.includes(`Ad: ${state}`) && done(t) && !/Διαφήμιση/.test(t) && /footer untouched/.test(t));
    await shot(`discover-${name.split(':')[0]}-${state}.png`);
    failed ||= !ok;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${text}`);
  }

  for (const [name, url] of [['feed', 'http://feed.localhost:8377/'], ['grid', 'http://grid.localhost:8377/'], ['rows', 'http://grid.localhost:8377/?rows'], ['column', 'http://column.localhost:8377/'], ['shop', 'http://shop.localhost:8377/']]) {
    await wd('POST', `${S}/url`, { url });
    let text = '';
    for (let i = 0; i < 60; i++) {
      await sleep(500);
      text = await result();
      if (/extension (OK|FAIL|: not here)/.test(text)) break;
    }
    await shot(`${name}.png`);
    const ok = /reader OK/.test(text) && /extension OK/.test(text);
    failed ||= !ok;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${text}`);
    try {
      const report = JSON.parse(await readFile(join(out, `extension-${name}.json`), 'utf8'));
      if (!ok) console.log(JSON.stringify(report, null, 1));
    } catch { /* the page did not get that far */ }
  }

  // A feed that counts a post at its own height, whatever the extension made of it:
  // the screen must stay still as removed posts scroll by (virtual.html).
  await wd('POST', `${S}/url`, { url: 'http://virtual.localhost:8377/' });
  const [, steady] = await until((t) => /^steady: (ok|FAIL|extension)/.test(t), 180);
  failed ||= !/^steady: ok/.test(steady);
  console.log(`${/^steady: ok/.test(steady) ? 'ok  ' : 'FAIL'} ${steady}`);
} finally {
  await wd('DELETE', S).catch(() => {});
  stop();
}
process.exit(failed ? 1 : 0);
