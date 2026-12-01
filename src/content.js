// Runs in the page. Two detectors feed one judge:
//   reader — instant, from layout geometry (reader.js)
//   eye    — from a screenshot of what is actually on screen (matcher.js, in the service worker)
// What they look for, and how a label maps to a block, comes from the filters for
// this site (filters.js). A label found by either marks its block; what marking
// does is the mode's business (content.css).
//
// On a site with no filter the script only looks, now and then, for a word from the
// ad vocabulary standing alone in a list item (docs/DESIGN.md §5.3). That look reads
// text nodes and nothing else: no observer, no screenshot. A word found there is
// reported to the service worker, which puts a filter on probation; from then on
// the site is handled like any other, except that a filter on probation hides a
// block only after the eye has seen its label, and only as a bar.
(() => {
  const U = (globalThis.Unsponsored ||= {});

  const A = 'data-unsponsored';
  const DEFAULTS = { mode: 'hide', eye: true, reader: true, extraWords: '', devHooks: true, discover: true, offSites: [], removeSites: [] };
  const CAPTURE_GAP = 600;       // ms; the browser allows two captures a second
  const MUTATION_GAP = 2000;     // ms between looks triggered by page changes alone
  const SCROLL_SETTLE = 160;     // ms without scrolling before the eye looks
  const NOT_AD_ZONE = 104;       // px at the right end of a bar that mean "not an ad" (content.css)
  const MAX_OFFSET = 130;        // px from a list item's edge within which a word can be its label (RULES.maxOffset)
  const EYE_TRIES = 3;           // looks at a label on probation before giving up on that block
  const LOAD = Math.random().toString(36).slice(2);   // names this page load in what is reported

  let S = { ...DEFAULTS };
  let filters = [];              // the filters active on this page
  let byKey = new Map();         // normalised label -> its filters
  let labels = [];               // the words to look for, as written
  let vocab = [];                // vocabulary words this site has no answer for yet
  let specs = [];                // what the eye should draw (templates.js)
  let removes = false;           // may posts be taken out of this site, or only folded (filters.js, CHECKED_SITES)
  let active = false;
  let wired = false;
  let templates = null;
  let alive = true;
  const stats = { ads: 0, reader: 0, eye: 0, both: 0, looks: 0, lookMs: 0, rejected: 0, unplaced: 0, passes: 0, error: '' };
  const marked = new WeakMap();   // block -> Set of detectors that found it
  const markedList = new Set();   // the same blocks, listable, so marks can be taken back
  const spared = new WeakSet();   // blocks the user said are not ads
  const styles = new Map();       // normalised label -> Map(signature -> how it is painted)

  const root = document.documentElement;
  const log = (...a) => console.debug('[unsponsored]', ...a);
  const publish = () => { if (active) root.dataset.unsponsoredStats = JSON.stringify(stats); };
  // Same normalisation as normLabel in filters.js, which this script cannot import.
  const keyOf = (s) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

  function send(msg) {
    return chrome.runtime.sendMessage(msg).catch((e) => {
      if (/context invalidated/i.test(String(e))) alive = false;   // the extension was reloaded under us
      throw e;
    });
  }

  // ---- judge -------------------------------------------------------------

  // Marking a block can move the page (a badge appears, or the block goes), which
  // makes every other position measured in the same pass stale. So a pass is two
  // steps: place all the labels first, then mark.
  function place(el, rect, word) {
    for (const f of byKey.get(keyOf(word)) || []) {
      const loc = U.blocks.locate(el, rect, f);
      if (loc) return spared.has(loc.block) ? null : { block: loc.block, filter: f };
    }
    stats.rejected++;
    return null;
  }

  function mark({ block, filter }, via, detail) {
    let by = marked.get(block);
    if (!by) {
      by = new Set();
      marked.set(block, by);
      markedList.add(block);
      stats.ads++;
      log('ad', via, detail, block);
      // Measured now, while the block is still as the site drew it.
      if (U.blocks.beside(block)) block.setAttribute(`${A}-beside`, '');
    }
    if (by.has(via)) return;
    by.add(via);
    stats[via]++;
    if (by.size === 2) stats.both++;
    block.setAttribute(A, 'ad');
    block.setAttribute(`${A}-via`, [...by].sort().join('+'));
    block.setAttribute(`${A}-detail`, detail);
    block.setAttribute(`${A}-filter`, filter.id);
    block.setAttribute(`${A}-label`, filter.label);
    block.setAttribute(`${A}-state`, filter.state || 'confirmed');
  }

  function unmark(block) {
    for (const name of ['', '-via', '-detail', '-filter', '-label', '-state', '-open', '-beside']) block.removeAttribute(A + name);
    marked.delete(block);
    markedList.delete(block);
  }

  // ---- what a found filter matches ----------------------------------------
  // Reported to the service worker, which decides whether the filter stays
  // (discovery.js). Each block is counted once per page load.

  const tally = new Map();        // filter id -> { seen, hits, items }: WeakSets of blocks already counted
  const delta = new Map();        // filter id -> { seen, hits, items }: not yet reported
  let flushTimer = 0;

  function note(filter, block, kind) {
    if (filter.source !== 'found') return;
    let t = tally.get(filter.id);
    if (!t) tally.set(filter.id, t = { seen: new WeakSet(), hits: new WeakSet(), items: new WeakSet() });
    if (t[kind].has(block)) return;
    t[kind].add(block);
    let d = delta.get(filter.id);
    if (!d) delta.set(filter.id, d = { seen: 0, hits: 0, items: 0 });
    d[kind]++;
    if (kind === 'seen') {                              // and the list it is an item of
      const w = block.getBoundingClientRect().width, tol = Math.max(4, w * 0.03);
      for (const c of U.blocks.siblings(block)) {
        if (t.items.has(c)) continue;
        const r = c.getBoundingClientRect();
        if (r.height > 20 && Math.abs(r.width - w) <= tol) { t.items.add(c); d.items++; }
      }
    }
    flushTimer ||= setTimeout(flush, 800);
  }

  function flush() {
    flushTimer = 0;
    if (!delta.size) return;
    const list = [...delta].map(([id, d]) => ({ id, ...d }));
    delta.clear();
    send({ type: 'evidence', load: LOAD, list }).catch(() => {});
  }

  // ---- reader ------------------------------------------------------------

  let readTimer = 0;
  let awaited = [];              // blocks on probation the eye has been asked to look at
  const tries = new WeakMap();   // block -> looks that did not find its label

  function scheduleRead() {
    if (!readTimer) readTimer = setTimeout(read, 200);
  }

  // Remembers how a label is painted (the reader knows; the eye has to draw it).
  function learn(filter, painted) {
    if (!painted) return;
    let known = styles.get(filter.key);
    if (!known) styles.set(filter.key, known = new Map());
    const sig = JSON.stringify(painted);
    if (known.has(sig) || known.size >= 4) return;
    known.set(sig, painted);
    buildSpecs();
  }

  function read() {
    readTimer = 0;
    if (!alive || !active || !S.reader || S.mode === 'off') return;
    const placed = [];
    awaited = [];
    for (const hit of U.reader.scan(labels)) {
      const p = place(hit.el, hit.rect, hit.word);
      if (!p) continue;
      learn(p.filter, hit.painted);
      note(p.filter, p.block, 'seen');
      if (p.filter.state !== 'probation') { placed.push([p, hit.word]); continue; }
      // On probation the reader's word is not enough: the eye has to see the label.
      const onScreen = hit.rect.top >= 0 && hit.rect.bottom <= innerHeight;
      if (onScreen && !marked.has(p.block) && (tries.get(p.block) || 0) < EYE_TRIES) awaited.push(p.block);
    }
    for (const [p, detail] of placed) mark(p, 'reader', detail);
    if (awaited.length) scheduleLook(150);
    publish();
  }

  // ---- eye ---------------------------------------------------------------

  let lookTimer = 0, looking = false, lastLook = 0, lastScroll = 0, lastMutationLook = 0;

  function scheduleLook(delay) {
    clearTimeout(lookTimer);
    lookTimer = setTimeout(look, delay);
  }

  // What to draw for each label. A filter the extension found by itself was found
  // in plain text, so the reader knows exactly how it is painted. Other filters may
  // name labels drawn in ways the reader cannot describe (Facebook's SVG chain), so
  // they also keep the general guess: the body font, the sizes the filter names.
  function buildSpecs() {
    specs = [];
    for (const [key, list] of byKey) {
      const learned = [...(styles.get(key) || new Map()).values()];
      for (const p of learned) specs.push({ word: p.text, sizes: [p.size], weights: [p.weight], family: p.family, italic: p.italic, spacing: p.spacing });
      if (learned.length && list.every((f) => f.source === 'found')) continue;
      for (const label of new Set(list.map((f) => f.label))) {
        specs.push({ word: label, sizes: U.templates.sizes(list.filter((f) => f.label === label)) });
      }
    }
  }

  function ensureTemplates(scale) {
    const family = getComputedStyle(document.body).fontFamily;
    const key = U.templates.key(specs, scale, family);
    if (!templates || templates.key !== key) {
      const t0 = performance.now();
      templates = U.templates.build(specs, scale, family);
      templates.sent = false;
      log('templates', templates.list.length, `${Math.round(performance.now() - t0)}ms`, key);
    }
  }

  async function look() {
    if (!alive || !active || !S.eye || S.mode === 'off' || document.visibilityState !== 'visible') return;
    const now = performance.now();
    if (looking) return scheduleLook(200);
    if (now - lastScroll < SCROLL_SETTLE) return scheduleLook(SCROLL_SETTLE);
    if (now - lastLook < CAPTURE_GAP) return scheduleLook(CAPTURE_GAP - (now - lastLook) + 10);

    looking = true;
    lastLook = now;
    const sx = scrollX, sy = scrollY;
    const asked = awaited;
    try {
      ensureTemplates(templates ? templates.scale : devicePixelRatio);
      const ask = () => send({ type: 'look', key: templates.key, vw: innerWidth, templates: templates.sent ? undefined : templates.list });
      let res = await ask();
      if (res && res.needTemplates) { templates.sent = false; res = await ask(); }
      if (!res) { stats.error = 'eye: no reply from the service worker'; return; }
      if (res.skipped) {
        if (res.skipped === 'rate') scheduleLook(CAPTURE_GAP);
        else stats.error = `eye: skipped (${res.skipped})`;
        return;
      }
      if (res.error) { stats.error = res.error; return; }
      templates.sent = true;
      stats.error = '';

      // The screenshot's real scale can differ from devicePixelRatio; if so, redraw the words to match.
      if (Math.abs(res.scale - templates.scale) > 0.02) {
        ensureTemplates(res.scale);
        return scheduleLook(CAPTURE_GAP);
      }
      // The picture is of where the page was; if it has moved since, the positions are stale.
      if (Math.abs(scrollY - sy) > 1 || Math.abs(scrollX - sx) > 1) return scheduleLook(SCROLL_SETTLE);

      stats.looks++;
      stats.lookMs = res.ms;
      const placed = [];
      for (const h of res.hits) {
        const rect = { left: h.x, top: h.y, right: h.x + h.w, bottom: h.y + h.h };
        const el = document.elementFromPoint((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2);
        if (!el) { stats.unplaced++; continue; }
        // Words inside a photo or video are part of the picture, not the page's own label.
        if (/^(IMG|VIDEO|CANVAS)$/.test(el.tagName)) {
          const r = el.getBoundingClientRect();
          if (r.width > 120 && r.height > 60) { stats.rejected++; continue; }
        }
        const p = place(el, rect, h.word);
        if (!p) continue;
        note(p.filter, p.block, 'seen');
        note(p.filter, p.block, 'hits');
        placed.push([p, `${h.word} ${h.size}px/${h.weight} ${h.score.toFixed(2)}`]);
      }
      for (const [p, detail] of placed) mark(p, 'eye', detail);
      // A label on probation that was on screen and still was not seen: count the miss.
      for (const b of asked) if (!marked.has(b)) tries.set(b, (tries.get(b) || 0) + 1);
    } catch (e) {
      stats.error = String(e);
    } finally {
      looking = false;
      publish();
    }
  }

  // ---- finding a filter ----------------------------------------------------

  let passTimer = 0, lastPass = 0, emptyPasses = 0, discoveryWired = false;
  const reported = new Set();     // words already reported from this page

  function schedulePass(delay) {
    if (!passTimer) passTimer = setTimeout(pass, delay);
  }

  function pass() {
    passTimer = 0;
    if (!alive || !vocab.length || S.mode === 'off' || document.visibilityState !== 'visible') return;
    lastPass = performance.now();
    stats.passes++;
    // Every place each word stands alone in a list item, near one of the item's edges.
    const sightings = new Map();
    for (const hit of U.reader.scan(vocab, { light: true })) {
      const key = keyOf(hit.word);
      if (reported.has(key)) continue;
      const m = U.blocks.measure(hit.el, hit.rect);
      if (!m) continue;
      const edge = m.top <= m.bottom ? 'top' : 'bottom';
      if (m[edge] < -6 || m[edge] > MAX_OFFSET) continue;
      if (!sightings.has(key)) sightings.set(key, []);
      sightings.get(key).push({ edge, offset: m[edge], size: hit.painted ? hit.painted.size : undefined });
    }
    // A label sits in the same place in every ad; the same word elsewhere (a headline,
    // a section name) does not. So report the placement seen most often.
    for (const [key, list] of sightings) {
      const groups = new Map();
      for (const s of list) {
        const g = `${s.edge}:${Math.round(s.offset / 8)}`;
        groups.set(g, [...(groups.get(g) || []), s]);
      }
      const best = [...groups.values()].sort((x, y) => y.length - x.length || x[0].offset - y[0].offset)[0];
      const offset = Math.max(...best.map((s) => s.offset));
      reported.add(key);
      send({ type: 'found', host: location.hostname, word: vocab.find((v) => keyOf(v) === key), edge: best[0].edge, offset, size: best[0].size }).catch(() => {});
    }
    const any = sightings.size > 0;
    emptyPasses = any ? 0 : emptyPasses + 1;
  }

  // No observer here: a few timed looks while the page settles, then one after scrolling.
  function wireDiscovery() {
    if (discoveryWired) return;
    discoveryWired = true;
    for (const delay of [2000, 6000]) setTimeout(() => schedulePass(0), delay);
    addEventListener('scroll', () => {
      if (!vocab.length) return;
      const gap = Math.min(1500 + 500 * emptyPasses, 6000);
      if (performance.now() - lastPass > gap) schedulePass(400);
    }, { passive: true, capture: true });
  }

  // ---- wiring ------------------------------------------------------------

  // What the chosen mode comes to on this site: "Removed" is a bar where removing has
  // not been checked and the user has not asked for it.
  const shownMode = () => (S.mode === 'hide' && !removes ? 'collapse' : S.mode);

  // Is this marked block shown as a bar right now? (Mirrors content.css.)
  function isBar(block) {
    if (block.hasAttribute(`${A}-open`)) return false;
    const mode = shownMode();
    return mode === 'collapse' || (mode === 'hide' && block.getAttribute(`${A}-state`) === 'probation');
  }

  // Listeners and the observer are installed the first time this site has a filter.
  function wire() {
    if (wired) return;
    wired = true;

    addEventListener('scroll', () => {
      lastScroll = performance.now();
      scheduleRead();
      scheduleLook(SCROLL_SETTLE);
    }, { passive: true, capture: true });

    addEventListener('resize', () => scheduleLook(300));
    document.addEventListener('visibilitychange', () => scheduleLook(300));
    addEventListener('pagehide', flush);

    new MutationObserver(() => {
      if (!active) return;
      scheduleRead();
      const now = performance.now();
      if (now - lastMutationLook > MUTATION_GAP) {
        lastMutationLook = now;
        scheduleLook(500);
      }
    }).observe(root, { childList: true, subtree: true });

    // A bar is the block's own ::before and ::after, so a click on it lands on the
    // block itself. The right end says "not an ad"; anywhere else shows the block.
    addEventListener('click', (e) => {
      const t = e.target;
      if (!active || !(t instanceof Element) || t.getAttribute(A) !== 'ad' || !isBar(t)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.clientX >= t.getBoundingClientRect().right - NOT_AD_ZONE) {
        const id = t.getAttribute(`${A}-filter`);
        spared.add(t);
        unmark(t);
        send({ type: 'wrong', id }).catch(() => {});
      } else {
        t.setAttribute(`${A}-open`, '');
      }
    }, true);
  }

  // Words typed in the popup: tried with the usual placement, on sites that already have a filter.
  function extraFilters(have) {
    const out = [];
    for (const word of S.extraWords.split(',').map((s) => s.trim()).filter(Boolean)) {
      const key = keyOf(word);
      if (!have.has(key)) { have.add(key); out.push({ id: `extra:${key}`, key, label: word, source: 'mine', state: 'confirmed', edge: 'top', reach: 130, scope: 'section' }); }
    }
    return out;
  }

  let turn = 0;
  async function configure() {
    const mine = ++turn;
    const res = await send({ type: 'filters', host: location.hostname, langs: [root.lang, navigator.language] }).catch(() => null);
    if (mine !== turn) return;                    // a newer call is on its way

    const lang = (root.lang || navigator.language || 'en').slice(0, 2).toLowerCase();
    const list = ((res && res.filters) || []).filter((f) => !f.lang || f.lang === lang);
    if (list.length) list.push(...extraFilters(new Set(list.map((f) => f.key))));

    filters = list;
    removes = !!(res && res.removes);
    vocab = (res && res.vocab) || [];
    byKey = new Map();
    for (const f of list) byKey.set(f.key, [...(byKey.get(f.key) || []), f]);
    labels = [...new Set(list.map((f) => f.label))];
    buildSpecs();

    // Marks follow their filters: gone with a filter that left, updated when its state changed.
    const now = new Map(list.map((f) => [f.id, f]));
    for (const block of [...markedList]) {
      const f = now.get(block.getAttribute(`${A}-filter`));
      if (!f || !block.isConnected) unmark(block);
      else block.setAttribute(`${A}-state`, f.state || 'confirmed');
    }

    const was = active;
    active = list.length > 0;
    if (active) {
      root.setAttribute(`${A}-mode`, shownMode());
      wire();
      scheduleRead();
      scheduleLook(300);
      if (!was) log('ready', S.mode, labels);
    } else if (was) {
      root.removeAttribute(`${A}-mode`);
    }
    if (vocab.length) {
      // A word the site still has no answer for may be reported again (it was forgotten, or refused).
      for (const v of vocab) reported.delete(keyOf(v));
      wireDiscovery();
      schedulePass(0);
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg.type === 'stats') {
      reply({ ...stats, active, labels, host: location.hostname, looking: vocab.length, filters: filters.map((f) => ({ label: f.label, state: f.state, source: f.source })) });
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    let relevant = 'filters' in changes;
    for (const k of Object.keys(changes)) {
      if (k in DEFAULTS) { S[k] = changes[k].newValue ?? DEFAULTS[k]; relevant = true; }
    }
    if (relevant) configure();
  });

  // Development hooks, so the page (and whoever drives it) can poke an unpacked build:
  //   dispatchEvent(new CustomEvent('unsponsored-dev', { detail: '{"cmd":"reload"}' }))
  // Ignored unless this is an unpacked install with hooks enabled.
  addEventListener('unsponsored-dev', async (e) => {
    if (!S.devHooks) return;
    const env = await send({ type: 'env' }).catch(() => null);
    if (!env || !env.dev) return;
    let d;
    try { d = JSON.parse(e.detail); } catch { return; }
    if (d.cmd === 'reload') send({ type: 'reload' }).catch(() => {});
    else if (d.cmd === 'set') chrome.storage.local.set(d.values);
    else if (d.cmd === 'look') { lastLook = 0; scheduleLook(0); }
    else if (d.cmd === 'filters') send({ type: 'dev-filters', list: d.list }).catch(() => {});
    else if (d.cmd === 'forget') send({ type: 'dev-forget', site: d.site }).catch(() => {});
    else if (d.cmd === 'front' || d.cmd === 'back') send({ type: `dev-${d.cmd}` }).catch(() => {});
    else if (d.cmd === 'state') {
      // What the extension knows about this site, written where the page can read it.
      const known = await send({ type: 'dev-state', host: location.hostname }).catch(() => null);
      root.dataset.unsponsoredDev = JSON.stringify({ ...known, page: { ...stats, active, wired, discoveryWired, vocab: vocab.length, labels, mode: S.mode, shown: shownMode() } });
    }
  });

  chrome.storage.local.get(DEFAULTS).then((v) => {
    S = { ...DEFAULTS, ...v };
    configure();
  });
})();
