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
  const DEFAULTS = { mode: 'hide', eye: true, reader: true, extraWords: '', devHooks: true, offSites: [], hideAppBanner: true, messengerInBrowser: true, homeScreenInFirefox: true, selectText: true, videoBar: true };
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
  let active = false;
  let wired = false;
  let templates = null;
  let alive = true;
  const stats = { ads: 0, reader: 0, eye: 0, both: 0, looks: 0, lookMs: 0, rejected: 0, unplaced: 0, passes: 0, kept: 0, error: '' };
  const marked = new WeakMap();   // block -> Set of detectors that found it
  const markedList = new Set();   // the same blocks, listable, so marks can be taken back
  const spared = new WeakSet();   // blocks the user said are not ads
  const counted = new WeakSet();  // blocks in the user's count of what was caught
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

  // The page's own footer holds no ads, but it can hold a vocabulary word standing
  // alone in a column of links: Skroutz's footer has "Διαφήμιση" (advertise with us)
  // under "Συνεργάτες", and the extension learned it as a label there (2026-12-10).
  // So a filter the extension finds by itself is neither found nor used in it. The
  // page's footer is a <footer> that belongs to no article, aside, main, nav or
  // section (the rule browsers use for the footer landmark), or role="contentinfo".
  // Skroutz also has a <footer> inside its <main>; that one is not the page's.
  function inPageFooter(el) {
    const f = el.closest('footer, [role="contentinfo"]');
    if (!f) return false;
    if (f.getAttribute('role') === 'contentinfo') return true;
    return !f.parentElement || !f.parentElement.closest('article, aside, main, nav, section');
  }

  // Marking a block can move the page (a badge appears, or the block goes), which
  // makes every other position measured in the same pass stale. So a pass is two
  // steps: place all the labels first, then mark.
  function place(el, rect, word) {
    for (const f of byKey.get(keyOf(word)) || []) {
      if (f.source === 'found' && inPageFooter(el)) continue;
      const loc = U.blocks.locate(el, rect, f);
      if (loc) return spared.has(loc.block) ? null : { block: loc.block, filter: f };
    }
    stats.rejected++;
    return null;
  }

  // A label the eye sees inside a block already marked for that label is that block's.
  // It is not measured again: marking may have moved it (an outline's caption pushes
  // the block's content down past a found filter's reach, which is 24px beyond where
  // the label was).
  function placedBefore(el, word) {
    const block = el.closest(`[${A}="ad"]`);
    if (!block || !marked.has(block)) return null;
    const id = block.getAttribute(`${A}-filter`);
    const filter = (byKey.get(keyOf(word)) || []).find((f) => f.id === id);
    return filter ? { block, filter } : null;
  }

  function mark({ block, filter }, via, detail) {
    let by = marked.get(block);
    if (!by) {
      by = new Set();
      marked.set(block, by);
      markedList.add(block);
      stats.ads++;
      count(block, 1);
      log('ad', via, detail, block);
      // Measured now, while the block is still as the site drew it.
      if (U.blocks.beside(block)) block.setAttribute(`${A}-beside`, '');
      if (hasShadow(block)) block.setAttribute(`${A}-shadow`, '');
      keeper.observe(block);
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

  // A block with a shadow root draws an inside of its own, which the page's styles cannot
  // hide; its bar is laid over it instead (content.css). Reddit's posts are such blocks.
  // Firefox and Chrome each have their own way to see a closed one.
  function hasShadow(el) {
    try {
      return !!(el.shadowRoot || el.openOrClosedShadowRoot || globalThis.chrome?.dom?.openOrClosedShadowRoot?.(el));
    } catch { return false; }
  }

  function unmark(block) {
    for (const name of ['', '-via', '-detail', '-filter', '-label', '-state', '-open', '-beside', '-shadow']) block.removeAttribute(A + name);
    marked.delete(block);
    markedList.delete(block);
    keeper.unobserve(block);
  }

  // Marks what a pass placed. A block marked above the top of the screen changes size
  // (removed, folded, or outlined with a caption) and would move everything below it,
  // so then the screen is kept still.
  function markAll(placed, via) {
    const above = altering() && placed.some(([p]) => !marked.has(p.block) && p.block.getBoundingClientRect().top < 0);
    if (above) hold(placed.map(([p]) => p.block));
    for (const [p, detail] of placed) mark(p, via, detail);
    if (above) keep();
  }

  // ---- keeping the screen still -------------------------------------------
  // A removed post is a pixel high (a folded one, a bar; an outlined one has a caption
  // on top), but a feed that draws only the posts near the screen may still count it at
  // the height it had. m.facebook.com swaps a post that has scrolled far up for a
  // spacer as high as it laid the post out, or draws the post afresh at full height, so
  // for each removed post scrolled past, the page above the screen grew by a whole post
  // and the screen jumped (Firefox for Android, 2026-12-06; the browser's own scroll
  // anchoring did not step in there).
  //
  // So a note is kept of where something on screen is, and when a marked block changes
  // size it is put back there before the browser paints. The note is taken as each
  // scroll begins, before the page reacts to it, and is never taken while a marked
  // block has changed and the observer has not said so yet: then it would already
  // include the jump. Where the browser keeps the page still itself, nothing on screen
  // has moved and nothing is done. A post the user opens grows where they tapped,
  // which is theirs to see, so an open block is left out.

  let held = null;                // { el, top, sy }: something on screen, where it was, and the scroll then
  const heights = new WeakMap();  // marked block -> its height (border box) when the observer last reported it

  // Does the mode draw a marked block other than the site did? (content.css)
  const altering = () => S.mode !== 'off';

  // Is this block drawn other than the site drew it right now: removed, folded to a
  // bar, or outlined? (Not once the user has opened it.)
  function altered(block) {
    return altering() && block.getAttribute(A) === 'ad' && !block.hasAttribute(`${A}-open`);
  }

  // Has a marked block changed size since the observer last reported it?
  function changing() {
    for (const block of markedList) {
      const was = heights.get(block);
      if (was !== undefined && altered(block) && block.offsetHeight !== was) return true;
    }
    return false;
  }

  // Takes the note, on something in none of the marked blocks, nor in the blocks about
  // to be marked: what is in those changes size with them.
  function hold(toMark = []) {
    if (changing()) return;
    held = null;
    for (const f of [0.5, 0.25, 0.75, 0.9]) {
      const el = document.elementFromPoint(innerWidth / 2, innerHeight * f);
      if (el && el !== root && el !== document.body && !el.closest(`[${A}="ad"]`) && !toMark.some((b) => b.contains(el))) {
        held = { el, top: el.getBoundingClientRect().top, sy: scrollY };
        return;
      }
    }
  }

  // The note may be a frame old, and the page may have been scrolled since, by the user
  // or by the browser's own anchoring making up for the change. Which of the two cannot
  // be told apart, so it is taken to be whichever leaves the user less to have scrolled.
  // Only the change in the page is undone: the user's own scroll stays.
  function keep() {
    const h = held;
    if (h && h.el.isConnected) {
      const r = h.el.getBoundingClientRect();
      const scrolled = scrollY - h.sy;
      const shift = r.top - h.top + scrolled;      // how much the page above it grew (or shrank)
      const anchored = Math.abs(scrolled - shift) < Math.abs(scrolled);
      if ((r.width || r.height) && Math.abs(shift) >= 2 && !anchored) {
        scrollBy({ top: shift, behavior: 'instant' });
        stats.kept++;
        log('kept the screen still', Math.round(shift));
      }
    }
    hold();
  }

  const keeper = new ResizeObserver((entries) => {
    let moved = false;
    for (const { target } of entries) {
      const h = target.offsetHeight, was = heights.get(target);
      heights.set(target, h);
      if (was !== undefined && was !== h && altered(target)) moved = true;
    }
    if (moved) keep();
  });

  // ---- the user's count ---------------------------------------------------
  // How many sponsored posts were caught on each site, kept by the service worker and
  // shown in the popup. A post counts once per page load; one the user says is not an
  // ad is taken off again.

  let unsent = 0;                 // counted here, not yet told to the service worker
  let countTimer = 0;
  // What each counted post says. A feed may draw a post afresh as a new node
  // (m.facebook.com does, while scrolling); the same words are the same post.
  const countedText = new Set();

  function count(block, n) {
    if (counted.has(block) === n > 0) return;
    const text = block.textContent.replace(/\s+/g, ' ').trim().slice(0, 300);
    if (n > 0) {
      counted.add(block);
      if (text && countedText.has(text)) return;
      countedText.add(text);
    } else {
      counted.delete(block);
      countedText.delete(text);
    }
    unsent += n;
    countTimer ||= setTimeout(sendCount, 1500);
  }

  function sendCount() {
    clearTimeout(countTimer);
    countTimer = 0;
    if (!unsent || !alive) return;
    const n = unsent;
    unsent = 0;
    send({ type: 'caught', host: location.hostname, n }).catch(() => {});
  }
  addEventListener('pagehide', sendCount);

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
    markAll(placed, 'reader');
    if (awaited.length) scheduleLook(150);
    if (altering() && markedList.size) hold();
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
      const ask = () => send({ type: 'look', key: templates.key, vw: innerWidth, dpr: devicePixelRatio, templates: templates.sent ? undefined : templates.list });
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
        const p = placedBefore(el, h.word) || place(el, rect, h.word);
        if (!p) continue;
        note(p.filter, p.block, 'seen');
        note(p.filter, p.block, 'hits');
        placed.push([p, `${h.word} ${h.size}px/${h.weight} ${h.score.toFixed(2)}`]);
      }
      markAll(placed, 'eye');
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
      if (reported.has(key) || inPageFooter(hit.el)) continue;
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

  // ---- Facebook's "Open app" banner ----------------------------------------
  // m.facebook.com keeps a bar at the bottom of the screen that asks to open the app
  // (Firefox for Android, 2026-12-06). The owner asked for it to go, by default, with a
  // switch in the popup and the settings page. The bar is a container fixed to the
  // bottom with data-comp-id="22222", the same after a reload and in English, Greek,
  // Arabic, Japanese and Hindi (checked 2026-12-06). That id is not the bar's own,
  // though, but any container fixed to the bottom (found 2026-12-08, after 1.0.4 hid
  // them all): the menu a post's "..." opens (Save post, Report post...) is one too,
  // inside a role="dialog", 338 px high with 6 buttons; so is the comment box under a
  // post on its own page, with 6 buttons and 5 places to type. The bar is the one with
  // a single button, nothing to type in, a few words and a bar's height (67 px), outside
  // any dialog. On the feed, notifications, friends, groups, Marketplace and an item
  // there, a profile, a Page and search, it was the only container like that
  // (2026-12-08). The numbers of its button (data-action-id) change at every load.
  // In case the id changes, the bar is also found by where it sits and what it says:
  // fixed to the bottom of the screen, a few lines high, saying little more than one of
  // the two phrases below. Not by its width: held sideways, the page kept it as wide as
  // the upright screen. It goes with the rest of the extension when it is off on the site.

  const ON_FACEBOOK = /(^|\.)facebook\.com$/.test(location.hostname);
  const BOTTOM = '.fixed-container.bottom[data-comp-id="22222"]';
  const OPEN_APP = /\bopen app\b|άνοιγμα εφαρμογής/i;
  const isAppBar = (el) => {
    if (el.closest('[role="dialog"]') || el.querySelector('input, textarea, [contenteditable], [role="textbox"]')) return false;
    if (el.querySelectorAll('[role="button"], button, a[href]').length !== 1) return false;
    // Its own height, which the page writes down: the box is empty once hidden.
    const height = parseFloat(el.dataset.actualHeight || el.style.height);
    const text = el.textContent.trim();
    return !(height > 120) && text.length <= 40 && /\p{L}/u.test(text);
  };
  let bannerTimer = 0;

  function scheduleBanner() {
    if (ON_FACEBOOK && !bannerTimer) bannerTimer = setTimeout(appBanner, 300);
  }
  addEventListener('resize', scheduleBanner, { passive: true });   // turned sideways or back

  function appBanner() {
    clearTimeout(bannerTimer);
    bannerTimer = 0;
    const hide = active && S.hideAppBanner;
    if (!hide) {
      for (const el of document.querySelectorAll(`[${A}-banner]`)) el.removeAttribute(`${A}-banner`);
      return;
    }
    // Asked again each time: the page may put something else in a container it had.
    for (const el of document.querySelectorAll(BOTTOM)) el.toggleAttribute(`${A}-banner`, isAppBar(el));
    // The innermost fixed element at the bottom of the screen is the bar, or there is none
    // there. Looked for at a few places along the bottom.
    for (const f of [0.5, 0.2, 0.8]) {
      for (const el of document.elementsFromPoint(innerWidth * f, innerHeight - 4)) {
        if (getComputedStyle(el).position !== 'fixed') continue;
        const r = el.getBoundingClientRect(), text = el.textContent.trim();
        if (r.bottom >= innerHeight - 2 && r.height <= 160 && text.length <= 60 && OPEN_APP.test(text) && !el.closest('[role="dialog"]')) {
          el.setAttribute(`${A}-banner`, '');
        }
        break;
      }
    }
  }

  // The messages tab of m.facebook.com shows "Get Messenger" in the page, without leaving
  // it. On a phone with the switch on, it goes to Messenger in the browser instead
  // (background.js makes that page work there). Found by the site's own key for its
  // counter, "messages.jewel...", the same in English, Greek, Arabic, Japanese and Hindi;
  // its label ("messages, 1 new, 3 of 6") stayed in English in all of them, and is the
  // fallback.
  const isMessagesTab = (tab) => !!tab.querySelector('[data-hidden-ref-key^="messages.jewel"], [data-markup-text-ref-key^="messages.jewel"]')
    || /^\W*messages\b/i.test(tab.getAttribute('aria-label') || '');   // Arabic puts a direction mark first
  if (ON_FACEBOOK && location.hostname === 'm.facebook.com' && /Android/.test(navigator.userAgent)) {
    addEventListener('click', (e) => {
      const tab = e.target instanceof Element && e.target.closest('[role="tab"]');
      if (!tab || !active || !S.messengerInBrowser || !isMessagesTab(tab)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      location.assign('https://www.facebook.com/messages/');
    }, true);
  }

  // Out of Messenger, back to the mobile site. On a phone Messenger is www.facebook.com as
  // a computer gets it (background.js), and Facebook moves inside that page without
  // loading another: from a chat to a reel, or by its logo to the feed. The tab then stayed
  // the computer's site, where a reel played at 168x299 on a screen 384 wide (the owner's
  // phone, 2026-12-09). Leaving Messenger, the tab goes to the same address on
  // m.facebook.com, in place of the entry it left, so Back returns to the chat. Messenger's
  // own addresses stay: the chats, and a photo or video opened from one. Only a page that
  // began in Messenger: one a phone opened with Firefox's own "Desktop site" is left alone.
  const MESSENGER = /^\/(messages|messenger_media)(\/|$)/;
  if (location.hostname === 'www.facebook.com' && MESSENGER.test(location.pathname)) {
    send({ type: 'env' }).then((env) => {
      if (!env || !env.phone) return;
      const watch = setInterval(() => {
        if (!active || !S.messengerInBrowser || MESSENGER.test(location.pathname)) return;
        clearInterval(watch);
        location.replace(`https://m.facebook.com${location.pathname}${location.search}${location.hash}`);
      }, 400);
    }, () => {});
  }

  // ---- Text you can select, on m.facebook.com -------------------------------
  // The owner asked to select and copy the text of posts and comments (2026-12-09). The
  // mobile site forbids it twice over: <html class="unselectable"> makes the whole page
  // user-select: none, and the text itself (span.native-text and the spans in it) has
  // pointer-events: none, so a long press lands on the box around it, where there is no
  // word to select. Both undone on that text alone, a long press on a post on the owner's
  // phone selected a word, with Firefox's handles and its Copy menu; a tap on the text
  // still opened the post (the page handles taps on the box, which the tap reaches through
  // the text). The names over posts are the same kind of text, and selectable too. A long
  // press on a comment opens Facebook's own menu instead (Reply, Copy, Hide, Report...),
  // whose Copy gives the whole comment as one line of text; that is left as it is.
  //
  // The page also sends a post already broken into lines, a line break at the end of each,
  // so a post copied as it is would come out in lines of a few words. On copying, a break
  // is taken for the end of a line when the next word would not have fitted on that line,
  // in the post's own font and width, with a few pixels' slack (on the owner's phone the
  // page broke two lines whose next word measured 1 and 3 px short of the edge, and the
  // lines it ended by choice were far shorter). Other breaks stay. A word too long for any
  // line, such as an address, was cut inside, and is joined without a space.
  const SELECT_HERE = location.hostname === 'm.facebook.com';
  const WRAP_SLACK = 16;
  let measure = null;

  function selectable() {
    root.toggleAttribute(`${A}-select`, SELECT_HERE && active && S.selectText);
  }

  // Where in a box's text a line break only ends a line: position -> what goes there instead.
  function wrapBreaks(box) {
    // The font of the span with the most text: a post may begin with an emoji or an icon.
    const main = [...box.querySelectorAll('span')].sort((a, b) => b.textContent.length - a.textContent.length)[0] || box;
    const cs = getComputedStyle(main);
    measure ||= document.createElement('canvas').getContext('2d');
    measure.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const width = box.getBoundingClientRect().width;
    const lines = box.textContent.split('\n');
    const joins = new Map();
    for (let i = 0, at = 0; i < lines.length - 1; at += lines[i].length + 1, i++) {
      const line = lines[i], word = lines[i + 1].match(/^\S*/)[0];
      if (!line.trim() || !word || measure.measureText(`${line} ${word}`).width <= width - WRAP_SLACK) continue;
      const cut = measure.measureText(line.match(/\S*$/)[0] + word).width > width;
      joins.set(at + line.length, cut ? '' : ' ');
    }
    return joins;
  }

  if (SELECT_HERE) {
    addEventListener('copy', (e) => {
      const sel = getSelection();
      if (!root.hasAttribute(`${A}-select`) || !sel.rangeCount || sel.isCollapsed) return;
      const range = sel.getRangeAt(0);
      const boxes = [...document.querySelectorAll('.native-text')]
        .filter((b) => range.intersectsNode(b) && !b.parentElement.closest('.native-text'));
      if (!boxes.length) return;
      const parts = [];
      for (const box of boxes) {
        const joins = wrapBreaks(box);
        const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
        let part = '';
        for (let node, pos = 0; (node = walk.nextNode()); pos += node.length) {
          if (!range.intersectsNode(node)) continue;
          const from = node === range.startContainer ? range.startOffset : 0;
          const to = node === range.endContainer ? range.endOffset : node.length;
          for (let i = from; i < to; i++) {
            const c = node.data[i];
            part += c === '\n' && joins.has(pos + i) ? joins.get(pos + i) : c;
          }
        }
        if (part) parts.push(part);
      }
      if (!parts.length) return;
      e.clipboardData.setData('text/plain', parts.join('\n'));
      e.preventDefault();
    }, true);
  }

  // ---- A seek bar on reels, on m.facebook.com --------------------------------
  // The owner asked for a bar under a reel that shows how long it is and moves it back and
  // forth (2026-12-09). A reel on the mobile site is a <video> without controls, the height
  // of the screen, one per reel in a scroller that snaps; a tap pauses it, a swipe up leaves
  // it. The site has a bar of its own (.seekbar-container, with a range input), but while
  // the reel plays it is a faint line 2 px high, and only a paused reel shows it whole, with
  // the time, which one of the site's reel pages wrote "0:00 / 0:00" (the owner's phone,
  // 2026-12-09); the owner had not noticed it was there. So the extension puts a bar of its
  // own, in a shadow root, along the bottom of the video that fills the screen (a reel, or
  // a video opened from the feed, which opens the same way; not one in the feed), always
  // visible, and hides the site's bar for that video, so there are not two. A finger
  // anywhere on its strip moves the video there; while it is held the bar thickens and the
  // time shows above it ("0:05 / 0:13"), high enough to clear the site's own line of time
  // and buttons. The video keeps playing (a pause would bring up the site's paused screen).
  // Its touches stop at the bar, so the page does not take them for a tap or a swipe.
  const VIDEO_HERE = location.hostname === 'm.facebook.com';
  const SEEK_STRIP = 28;          // px: the height a finger can take, along the bottom of the video
  let seek = null;

  const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

  // The video that fills the screen, if one does.
  function screenVideo() {
    for (const v of document.querySelectorAll('video')) {
      const r = v.getBoundingClientRect();
      const seen = Math.min(r.bottom, innerHeight) - Math.max(r.top, 0);
      if (seen > innerHeight * 0.85 && r.width > innerWidth * 0.8 && v.duration > 0 && Number.isFinite(v.duration)) return v;
    }
    return null;
  }

  function makeSeek() {
    const host = document.createElement('unsponsored-seek');
    const shadow = host.attachShadow({ mode: 'closed' });
    // Built from elements, not markup: nothing here is the page's.
    const style = document.createElement('style');
    style.textContent = `
      :host { all: initial; position: fixed; z-index: 2147483647; height: ${SEEK_STRIP}px; touch-action: none; user-select: none; -webkit-user-select: none; }
      :host([hidden]) { display: none; }
      .track { position: absolute; left: 12px; right: 12px; bottom: 12px; height: 3px; border-radius: 2px; background: rgba(255, 255, 255, 0.35); box-shadow: 0 0 2px rgba(0, 0, 0, 0.4); transition: height 0.1s; }
      .fill { height: 100%; width: 0; border-radius: 2px; background: #fff; }
      .knob { position: absolute; top: 50%; width: 8px; height: 8px; margin: -4px 0 0 -4px; border-radius: 50%; background: #fff; transition: transform 0.1s; }
      .time { position: absolute; bottom: 56px; transform: translateX(-50%); padding: 2px 7px; border-radius: 6px; background: rgba(0, 0, 0, 0.7); color: #fff; font: 600 13px/1.5 system-ui, sans-serif; white-space: nowrap; display: none; }
      :host(.held) .track { height: 5px; }
      :host(.held) .knob { transform: scale(1.75); }
      :host(.held) .time { display: block; }
    `;
    const part = (name, ...kids) => { const el = document.createElement('div'); el.className = name; el.append(...kids); return el; };
    shadow.append(style, part('track', part('fill'), part('knob')), part('time'));
    const s = { host, video: null, track: shadow.querySelector('.track'), fill: shadow.querySelector('.fill'), knob: shadow.querySelector('.knob'), time: shadow.querySelector('.time') };
    const to = (x) => {
      const r = s.track.getBoundingClientRect(), v = s.video;
      if (!v || !(v.duration > 0)) return;
      v.currentTime = Math.min(1, Math.max(0, (x - r.left) / r.width)) * v.duration;
      drawSeek();
    };
    const hold = (e) => { e.stopPropagation(); if (e.cancelable) e.preventDefault(); };
    host.addEventListener('touchstart', (e) => {
      hold(e);
      if (!s.video) return;
      host.classList.add('held');
      to(e.touches[0].clientX);
    }, { passive: false });
    host.addEventListener('touchmove', (e) => { hold(e); to(e.touches[0].clientX); }, { passive: false });
    const letGo = (e) => {
      hold(e);
      host.classList.remove('held');
    };
    host.addEventListener('touchend', letGo);
    host.addEventListener('touchcancel', letGo);
    for (const t of ['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup']) host.addEventListener(t, (e) => e.stopPropagation());
    return s;
  }

  function drawSeek() {
    const v = seek.video, p = v.duration > 0 ? Math.min(1, v.currentTime / v.duration) : 0;
    const width = seek.host.getBoundingClientRect().width;
    seek.fill.style.width = `${p * 100}%`;
    seek.knob.style.left = `${p * 100}%`;
    seek.time.textContent = `${clock(v.currentTime)} / ${clock(v.duration)}`;
    seek.time.style.left = `${Math.min(width - 50, Math.max(50, 12 + p * (width - 24)))}px`;
  }

  // The site's own bar for a video: in the same reel, the nearest box around the video that
  // holds one, as long as it holds no other video.
  function siteBar(v) {
    for (let e = v.parentElement, i = 0; e && i < 8; e = e.parentElement, i++) {
      if (e.querySelectorAll('video').length > 1) return null;
      const bar = e.querySelector('.seekbar-container');
      if (bar) return bar;
    }
    return null;
  }

  function placeSeek() {
    const v = !document.hidden && active && S.videoBar ? screenVideo() : null;
    const bar = v && siteBar(v);
    for (const el of document.querySelectorAll(`[${A}-sitebar]`)) if (el !== bar) el.removeAttribute(`${A}-sitebar`);
    if (bar) bar.setAttribute(`${A}-sitebar`, '');
    if (!v) {
      if (seek && !seek.host.classList.contains('held')) seek.host.hidden = true;
      return;
    }
    seek ||= makeSeek();
    if (!seek.host.isConnected) document.documentElement.append(seek.host);
    seek.video = v;
    const r = v.getBoundingClientRect();
    const left = Math.max(r.left, 0), right = Math.min(r.right, innerWidth), bottom = Math.min(r.bottom, innerHeight);
    seek.host.style.left = `${left}px`;
    seek.host.style.width = `${right - left}px`;
    seek.host.style.top = `${bottom - SEEK_STRIP}px`;
    seek.host.hidden = false;
    drawSeek();
  }

  if (VIDEO_HERE) setInterval(placeSeek, 250);

  // ---- wiring ------------------------------------------------------------

  // What the chosen mode comes to on this site: "Removed" is a bar where removing has
  // not been checked and the user has not asked for it.

  // Is this marked block shown as a bar right now? (Mirrors content.css.)
  function isBar(block) {
    if (block.hasAttribute(`${A}-open`)) return false;
    const mode = S.mode;
    return mode === 'collapse' || (mode === 'hide' && block.getAttribute(`${A}-state`) === 'probation');
  }

  const MARK_SEL = `[${A}="ad"]`;
  const holdsMark = (n) => n.nodeType === 1 && (n.matches(MARK_SEL) || !!n.querySelector(MARK_SEL));

  // Listeners and the observer are installed the first time this site has a filter.
  function wire() {
    if (wired) return;
    wired = true;

    addEventListener('scroll', () => {
      lastScroll = performance.now();
      if (altering() && markedList.size) hold();   // before the page reacts to the scroll
      scheduleRead();
      scheduleBanner();
      scheduleLook(SCROLL_SETTLE);
    }, { passive: true, capture: true });

    addEventListener('resize', () => scheduleLook(300));
    document.addEventListener('visibilitychange', () => scheduleLook(300));
    addEventListener('pagehide', flush);

    new MutationObserver((records) => {
      if (!active) return;
      // A feed that draws a post afresh drops the mark with the old node: then the new
      // one is read at once, so it is marked before it is painted.
      if (records.some((r) => r.removedNodes.length && [...r.removedNodes].some(holdsMark))) {
        clearTimeout(readTimer);
        read();
      } else {
        scheduleRead();
      }
      scheduleBanner();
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
        count(t, -1);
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
      root.setAttribute(`${A}-mode`, S.mode);
      wire();
      scheduleRead();
      scheduleLook(300);
      if (ON_FACEBOOK) for (const delay of [0, 1500, 5000]) setTimeout(appBanner, delay);
      if (!was) log('ready', S.mode, labels);
    } else if (was) {
      root.removeAttribute(`${A}-mode`);
    }
    if (ON_FACEBOOK && !active) appBanner();
    if (SELECT_HERE) selectable();
    if (vocab.length) {
      // A word the site still has no answer for may be reported again (it was forgotten, or refused).
      for (const v of vocab) reported.delete(keyOf(v));
      wireDiscovery();
      schedulePass(0);
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg.type === 'stats') {
      reply({ ...stats, posts: countedText.size, active, labels, host: location.hostname, looking: vocab.length, filters: filters.map((f) => ({ label: f.label, state: f.state, source: f.source })) });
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
      root.dataset.unsponsoredDev = JSON.stringify({ ...known, page: { ...stats, active, wired, discoveryWired, vocab: vocab.length, labels, mode: S.mode, shown: S.mode } });
    }
  });

  chrome.storage.local.get(DEFAULTS).then((v) => {
    S = { ...DEFAULTS, ...v };
    configure();
  });
})();
