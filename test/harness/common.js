// Shared by the harness pages. Each page builds a layout, lists where its labels
// really are (`truth`), and says which filters describe them. Two checks follow:
//   readerCheck    — reader + block finder, loaded straight into the page
//   extensionCheck — what an unpacked build of the extension marked by itself,
//                    eye included (the page's tab must be in front for the eye)
window.Harness = (() => {
  const A = 'data-unsponsored';
  const key = (s) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const rectOf = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; };
  const inView = (r, margin = 0) => r.top >= 0 && r.bottom <= innerHeight - margin && r.left >= 0 && r.right <= innerWidth;
  const nearView = (r) => r.bottom > -innerHeight * 0.5 && r.top < innerHeight * 2.5;   // what the reader covers
  const centre = (r) => [(r.left + r.right) / 2, (r.top + r.bottom) / 2];

  // A noisy picture with a word painted in it. Words inside a picture are not labels.
  function picture(el, seed, word = 'Ad') {
    const c = el.getContext('2d');
    const w = el.width, h = el.height;
    let s = seed * 9301 + 49297;
    const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    const g = c.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, `hsl(${rnd() * 360} 60% 45%)`);
    g.addColorStop(1, `hsl(${rnd() * 360} 60% 25%)`);
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    for (let i = 0; i < 400; i++) {
      c.fillStyle = `hsla(${rnd() * 360} 70% ${20 + rnd() * 60}% / 0.8)`;
      c.fillRect(rnd() * w, rnd() * h, 2 + rnd() * 30, 2 + rnd() * 14);
    }
    c.fillStyle = '#fff';
    c.font = `13px ${getComputedStyle(document.body).fontFamily}`;
    c.fillText(word, 20 + rnd() * 40, 30);
  }

  // truth: [{ el, word, block }] (el: element or Range of the painted label).
  // ambiguous: blocks a person could not judge either; reported, not failed.
  function readerCheck(truth, filters, ambiguous = []) {
    const U = globalThis.Unsponsored;
    const labels = [...new Set(filters.map((f) => f.label))];
    const locate = (hit) => {
      for (const f of filters.filter((x) => key(x.label) === key(hit.word))) {
        const loc = U.blocks.locate(hit.el, hit.rect, f);
        if (loc) return loc;
      }
      return null;
    };
    const found = U.reader.scan(labels);
    const report = { found: found.length, missed: [], wrongBlock: [], extra: [], ambiguous: 0 };
    const claimed = new Set();
    for (const t of truth) {
      const tr = rectOf(t.el);
      if (!nearView(tr)) continue;
      const [tx, ty] = centre(tr);
      const hit = found.find((f) => { const [x, y] = centre(f.rect); return Math.abs(x - tx) < 12 && Math.abs(y - ty) < 10; });
      if (!hit) { report.missed.push(t.word); continue; }
      claimed.add(hit);
      const loc = locate(hit);
      if (!loc || loc.block !== t.block) report.wrongBlock.push(`${t.word}: ${loc ? `${loc.kind} ${loc.block.className}` : 'none'}`);
    }
    for (const f of found) {
      if (claimed.has(f)) continue;
      const loc = locate(f);
      if (loc && ambiguous.includes(loc.block)) report.ambiguous++;
      else if (loc) report.extra.push(`${f.word} in "${loc.block.textContent.trim().replace(/\s+/g, ' ').slice(0, 30)}"`);
    }
    report.ok = !report.missed.length && !report.wrongBlock.length && !report.extra.length;
    return report;
  }

  // Hands this page's filters to the extension through its development hook, waits,
  // and reports what the extension marked. With no extension, `present` stays false.
  // removed: what a removed block must be in "hide" mode. "placed": a box one pixel high
  // where the block was (a column). "gone": no box at all (beside other cards).
  async function extensionCheck(truth, filters, ambiguous = [], removed = 'placed', wait = 9000) {
    const root = document.documentElement;
    const expected = truth.filter((t) => nearView(rectOf(t.el))).map((t) => t.block);
    const visible = truth.filter((t) => inView(rectOf(t.el), 60)).map((t) => t.block);   // where they are before anything moves
    const via = (b) => b.getAttribute(`${A}-via`) || '';
    const t0 = performance.now();
    let report;
    for (let round = 0; ; round++) {
      // Keep offering the filters for a while: the extension's script may not be listening yet,
      // and it may have started finding a filter of its own, which these replace.
      if (round < 4 || !root.hasAttribute(`${A}-mode`)) dispatchEvent(new CustomEvent('unsponsored-dev', { detail: JSON.stringify({ cmd: 'filters', list: filters }) }));
      await sleep(400);
      const marked = [...document.querySelectorAll(`[${A}="ad"]`)];
      const mode = root.getAttribute(`${A}-mode`);
      report = {
        present: mode !== null, mode,
        expected: expected.length,
        marked: expected.filter((b) => marked.includes(b)).length,
        reader: expected.filter((b) => via(b).includes('reader')).length,
        inView: visible.length,
        eye: visible.filter((b) => via(b).includes('eye')).length,
        wrong: marked.filter((b) => !expected.includes(b) && !ambiguous.includes(b)).map((b) => b.textContent.trim().replace(/\s+/g, ' ').slice(0, 30)),
        noFilterId: marked.filter((b) => !b.getAttribute(`${A}-filter`)).length,
      };
      // Removed or folded to a bar, a marked block's label is out of sight before the eye
      // can look, so only the reader is expected.
      const eyeDone = mode === 'hide' || mode === 'collapse' || report.eye === report.inView;
      if (mode === 'hide') {
        const mine = expected.filter((b) => marked.includes(b));
        report.room = mine.filter((b) => b.getBoundingClientRect().height > 1).length;
        report.placed = mine.filter((b) => b.getClientRects().length > 0).length;
        report.removed = !report.room && report.placed === (removed === 'placed' ? mine.length : 0);
      }
      report.ok = report.present && report.marked === report.expected && eyeDone && !report.wrong.length && !report.noFilterId && report.removed !== false;
      if (report.ok || performance.now() - t0 > wait) break;
    }
    try { report.stats = JSON.parse(root.dataset.unsponsoredStats || 'null'); } catch { report.stats = null; }
    return report;
  }

  const dev = (detail) => dispatchEvent(new CustomEvent('unsponsored-dev', { detail: JSON.stringify(detail) }));

  // For pages that install nothing: what the extension has done to the page so far,
  // and what it knows about this site (through the development hook).
  async function watch(truth) {
    const root = document.documentElement;
    delete root.dataset.unsponsoredDev;
    dev({ cmd: 'state' });
    for (let i = 0; i < 20 && !root.dataset.unsponsoredDev; i++) await sleep(50);
    let known = {};
    try { known = JSON.parse(root.dataset.unsponsoredDev || '{}'); } catch { /* not there */ }
    const blocks = truth.map((t) => t.block);
    const look = (b) => ({
      marked: b.getAttribute(A) === 'ad', state: b.getAttribute(`${A}-state`), via: b.getAttribute(`${A}-via`), ask: b.getAttribute(`${A}-state`) === 'ask',
      shown: getComputedStyle(b).display !== 'none', bar: b.getAttribute(A) === 'ad' && /not an ad/i.test(getComputedStyle(b, '::after').content),
      height: Math.round(b.getBoundingClientRect().height),
    });
    const ads = blocks.map(look);
    return {
      mode: root.getAttribute(`${A}-mode`),
      entries: known.entries || [], page: known.page || null,
      ads,
      asks: ads.filter((a) => a.ask).length,
      bars: ads.filter((a) => a.bar).length,
      // Takes no room: no box beside other cards, a pixel high elsewhere (content.css).
      gone: ads.filter((a) => a.marked && (!a.shown || a.height <= 1)).length,
      untouched: ads.filter((a) => !a.marked).length,
      wrong: [...document.querySelectorAll(`[${A}="ad"]`)].filter((b) => !blocks.includes(b)).map((b) => b.textContent.trim().replace(/\s+/g, ' ').slice(0, 30)),
    };
  }

  const save = (name, data) => fetch(`/save/${name}`, { method: 'POST', body: JSON.stringify(data) });

  function show(reader, ext, extra = '') {
    const r = `reader ${reader.ok ? 'OK' : 'FAIL'} · found ${reader.found} · missed ${reader.missed.length} · wrong block ${reader.wrongBlock.length} · extra ${reader.extra.length}`;
    const e = !ext ? 'extension …' : !ext.present ? 'extension: not here'
      : `extension ${ext.ok ? 'OK' : 'FAIL'} (${ext.mode}) · marked ${ext.marked}/${ext.expected} · eye ${ext.eye}/${ext.inView} · wrong ${ext.wrong.length}`
        + (ext.mode === 'hide' ? ` · removed ${ext.removed ? 'right' : `wrong (taking room ${ext.room}, still placed ${ext.placed})`}` : '');
    document.getElementById('result').textContent = [r, e, extra].filter(Boolean).join(' — ');
  }

  // Where a person would click to answer the question on a block: "Yes" or "No" at the
  // right end of the strip across its top (content.css; answerAt in content.js). The
  // first block that asks, brought on screen. Null when nothing asks.
  function answerPoint(yes) {
    const b = document.querySelector(`[${A}-state="ask"]`);
    if (!b) return null;
    let r = b.getBoundingClientRect();
    if (r.top < 0 || r.top > innerHeight - 60) { b.scrollIntoView({ block: 'center' }); r = b.getBoundingClientRect(); }
    const cs = getComputedStyle(b), over = b.hasAttribute(`${A}-shadow`);
    const px = (v) => (over ? 0 : parseFloat(v) || 0);
    const top = r.top + px(cs.borderTopWidth) + px(cs.paddingTop);
    const right = r.right - px(cs.borderRightWidth) - px(cs.paddingRight);
    return { x: Math.round(right - 6 - 22 - (yes ? 50 : 0)), y: Math.round(top + 20), kind: b.getAttribute(`${A}-ask`) };
  }

  return { rectOf, inView, picture, readerCheck, extensionCheck, watch, dev, save, show, sleep, answerPoint };
})();
