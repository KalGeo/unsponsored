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
// the site is handled like any other, except that a filter on probation hides
// nothing: it asks. A block whose label the eye has seen gets a question across its
// top, and the user's answer holds for every block like it on the site, until the
// user changes it. So do a banner and a label further from its edge than usual.
//
// Posts with one of the user's own words (words.js) are hidden the same way, on every
// site; a word selected and right-clicked is added (background.js), and on a phone a
// word selected in a post is offered.
(() => {
  const U = (globalThis.Unsponsored ||= {});

  const A = 'data-unsponsored';
  const DEFAULTS = { mode: 'hide', eye: true, reader: true, extraWords: '', devHooks: true, offSites: [], hideAppBanner: true, messengerInBrowser: true, homeScreenInFirefox: true, selectText: true, videoBar: true, words: [], muteFor: 'week', wordsMode: 'same' };
  // What the page is told in the browser's language: Greek in a Greek browser, English
  // everywhere else (_locales).
  const T = (key, ...subs) => chrome.i18n.getMessage(key, subs.map(String));
  const CAPTURE_GAP = 600;       // ms; the browser allows two captures a second
  const MUTATION_GAP = 2000;     // ms between looks triggered by page changes alone
  const SCROLL_SETTLE = 160;     // ms without scrolling before the eye looks
  const ZONE = +T('barZone') || 96;   // px: the right end of a bar, wide enough for its words (content.css)
  const NOT_AD_ZONE = ZONE + 8;  // px at the right end of a bar that mean "not an ad" (or "stop hiding" a word)
  const ANSWER = { right: 6, width: 44, gap: 6 };   // px: the two answers at the right end of a question, "Yes" then "No" (content.css)
  const MAX_OFFSET = 130;        // px from a list item's edge within which a word can be its label (RULES.maxOffset)
  const EYE_TRIES = 3;           // looks at a label on probation before giving up on that block
  const LOAD = Math.random().toString(36).slice(2);   // names this page load in what is reported

  let S = { ...DEFAULTS };
  let filters = [];              // the filters active on this page
  let byKey = new Map();         // normalised label -> its filters
  let labels = [];               // the words to look for, as written
  let vocab = [];                // vocabulary words this site has no answer for yet
  let have = {};                 // of those, the ones it has a found filter for: { key: { edges, sizes } }
  let specs = [];                // what the eye should draw (templates.js)
  let active = false;
  let wired = false;
  let templates = null;
  let alive = true;
  const stats = { ads: 0, reader: 0, eye: 0, both: 0, looks: 0, lookMs: 0, rejected: 0, unplaced: 0, passes: 0, kept: 0, error: '' };
  const marked = new WeakMap();   // block -> Set of detectors that found it
  const markedList = new Set();   // the same blocks, listable, so marks can be taken back
  const spared = new WeakSet();   // blocks the user said are not ads
  const proposed = new WeakSet(); // banners the reader found a label in, for the eye to confirm
  const how = new WeakMap();      // marked block -> what it is to its filter: 'item', 'banner' or 'further'
  const rows = new WeakSet();     // marked blocks the site lays out as a row of a flex box
  const counted = new WeakSet();  // blocks in the user's count of what was caught
  const styles = new Map();       // normalised label -> Map(signature -> how it is painted)
  const kinds = new Map();        // normalised label -> widths of the blocks marked for it here

  const root = document.documentElement;
  const log = (...a) => console.debug('[unsponsored]', ...a);
  const publish = () => { if (active) root.dataset.unsponsoredStats = JSON.stringify(stats); };
  // Same normalisation as normLabel in filters.js, which this script cannot import.
  const keyOf = (s) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

  // What content.css writes on a page is English, with a property on <html> for each
  // phrase; in a browser in another language they are set to its words, the first time
  // something on the page is marked. "Yes" and "No" are a picture, drawn here.
  let localized = false;
  function localize() {
    if (localized) return;
    localized = true;
    const lang = T('lang');
    if (!lang || lang === 'en') return;
    const str = (s) => `"${s.replace(/[\\"]/g, '\\$&').replace(/\n/g, '\\A ')}"`;
    const xml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const set = (name, value) => root.style.setProperty(`--unsponsored-${name}`, value);
    for (const [name, key] of [['q1', 'qOpen'], ['q2', 'qClose'], ['bar', 'barHidden'], ['not-ad', 'barNotAd'], ['stop', 'barStop'], ['ask-a', 'askItemA'],
      ['ask-b', 'askItemB'], ['ask-banner-a', 'askBannerA'], ['ask-banner-b', 'askBannerB'], ['ask-further-b', 'askFurtherB']]) set(name, str(T(key)));
    set('zone', `${ZONE}px`);
    const pill = (x, fill, word) => `<rect x="${x}" width="44" height="26" rx="7" fill="${fill}"/><text x="${x + 22}" y="17.5" font-family="system-ui, sans-serif" font-size="13" font-weight="600" fill="#fff" text-anchor="middle">${xml(word)}</text>`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="94" height="26" viewBox="0 0 94 26">${pill(0, '#1D4ED8', T('yes'))}${pill(50, '#4B5563', T('no'))}</svg>`;
    set('answers', `url("data:image/svg+xml,${encodeURIComponent(svg)}")`);
  }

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
    const fs = byKey.get(keyOf(word)) || [];
    for (const f of fs) {
      if (f.source === 'found' && inPageFooter(el)) continue;
      const loc = U.blocks.locate(el, rect, f);
      if (loc) return spared.has(loc.block) ? null : { block: loc.block, filter: f, kind: 'item' };
    }
    // Further from its edge than the filter reaches, as far as the eye has seen its
    // label before (farther): the user is asked about those.
    for (const f of fs) {
      if (!(f.further > f.reach) || inPageFooter(el)) continue;
      const loc = U.blocks.locate(el, rect, { ...f, reach: f.further });
      if (loc) return spared.has(loc.block) ? null : { block: loc.block, filter: f, kind: 'further' };
    }
    stats.rejected++;
    return null;
  }

  // Does the user have to say whether this is an ad? A filter on trial asks about every
  // block it takes. A confirmed one asks about a banner, until the user has said that
  // banners with its label are ads, and about a block further than it reaches.
  function asks({ filter: f, kind }) {
    if (f.state === 'probation') return true;
    if (kind === 'banner') return f.banners !== true;
    return kind === 'further';
  }

  // A label a little further from its edge than its filter reaches. A filter found by
  // itself reaches 24px past where its label was seen most often, and a site can draw
  // the same label further from the same edge on another kind of card: on Skroutz's
  // front page "Ad" sits above the product's name, smaller, 66-115px from the bottom of
  // the card, and the filter its lists taught reached 40px (2026-12-10). Such a label
  // (in a list item, nearer that edge than the other, within MAX_OFFSET of it) is
  // pointed out to the eye, which learns how it is painted from the reader; when the eye
  // has seen it so, standing alone, in two blocks of the page, the filter is asked to
  // reach that far (farther; discovery.js, reachFurther). Found filters only.
  function nearMiss(el, rect, word) {
    const fs = (byKey.get(keyOf(word)) || []).filter((f) => f.source === 'found' && f.state !== 'rejected' && f.further !== false);
    if (!fs.length || inPageFooter(el)) return null;
    const m = U.blocks.measure(el, rect);
    if (!m || spared.has(m.block)) return null;
    for (const f of fs) {
      const off = m[f.edge];
      if (off > Math.max(f.reach, f.further || 0) && off <= MAX_OFFSET && off <= m[f.edge === 'top' ? 'bottom' : 'top']) return { filter: f, block: m.block, offset: off };
    }
    return null;
  }

  // A banner: an ad that is no entry of a list (blocks.js, banner). Only a filter the
  // extension found and has confirmed on this site takes one, unless the user said a
  // banner it took was not an ad; and only when the reader and the eye both see the
  // label standing alone there: the reader in the page's text (read), then the eye in
  // the picture (look). The eye alone took a box of text in which "Ad" was the first
  // word of a line for a banner (the harness's own result line, 2026-12-10).
  function bannerFor(el, rect, word) {
    if (inPageFooter(el)) return null;
    for (const f of byKey.get(keyOf(word)) || []) {
      if (f.source !== 'found' || f.state !== 'confirmed' || f.banners === false) continue;
      const block = U.blocks.banner(el, rect, f.edge, f.reach);
      if (block) return spared.has(block) ? null : { block, filter: f, kind: 'banner' };
    }
    return null;
  }

  const far = new Map();   // filter id -> Map(block -> offset) where the eye saw its label beyond its reach
  function farther(n, size) {
    let seen = far.get(n.filter.id);
    if (!seen) far.set(n.filter.id, seen = new Map());
    seen.set(n.block, n.offset);
    if (seen.size < 2) return;
    send({ type: 'farther', id: n.filter.id, offset: Math.max(...seen.values()), size }).catch(() => {});
    seen.clear();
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
    return filter ? { block, filter, kind: how.get(block) || 'item' } : null;
  }

  function mark(p, via, detail) {
    const { block, filter } = p;
    let by = marked.get(block);
    if (!by) {
      localize();
      if (worded.delete(block)) block.removeAttribute(`${A}-word`);   // an ad first, whatever words it has
      by = new Set();
      marked.set(block, by);
      how.set(block, p.kind || 'item');
      // How the site lays it out, measured before any mode changes that.
      const cs = getComputedStyle(block);
      if (/flex/.test(cs.display) && !cs.flexDirection.startsWith('column')) rows.add(block);
      markedList.add(block);
      stats.ads++;
      count(block, 1);
      log('ad', via, detail, block);
      // Measured now, while the block is still as the site drew it.
      if (U.blocks.beside(block)) block.setAttribute(`${A}-beside`, '');
      if (!kinds.has(filter.key)) kinds.set(filter.key, new Set());
      kinds.get(filter.key).add(block.getBoundingClientRect().width);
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
    settle(block, { filter, kind: how.get(block) });
  }

  // What a marked block shows: the question, or what the mode does with an ad.
  function settle(block, p) {
    if (asks(p)) {
      // In a row of a flex box the question needs a row of its own (content.css).
      if (rows.has(block)) block.setAttribute(`${A}-row`, '');
      block.setAttribute(`${A}-state`, 'ask');
      block.setAttribute(`${A}-ask`, p.kind);
    } else {
      block.setAttribute(`${A}-state`, 'confirmed');
      block.removeAttribute(`${A}-ask`);
    }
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
    for (const name of ['', '-via', '-detail', '-filter', '-label', '-state', '-ask', '-row', '-open', '-beside', '-shadow', '-word']) block.removeAttribute(A + name);
    marked.delete(block);
    how.delete(block);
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

  // How posts with the user's words are shown: as sponsored posts are, unless the user
  // chose another way for them in the popup (a user's request, 2026-12-11: sponsored posts
  // removed, posts with his words outlined).
  const wordMode = () => (['hide', 'collapse', 'highlight'].includes(S.wordsMode) ? S.wordsMode : S.mode);
  const modeOf = (block) => (block.hasAttribute(`${A}-word`) ? wordMode() : S.mode);

  // Does a mode draw a marked block other than the site did? (content.css)
  const altering = () => S.mode !== 'off' || wordMode() !== 'off';

  // Both modes go on <html>, where content.css reads them, once anything here can be marked.
  function paintModes() {
    if (active || finder) {
      root.setAttribute(`${A}-mode`, S.mode);
      root.setAttribute(`${A}-words`, wordMode());
    } else {
      root.removeAttribute(`${A}-mode`);
      root.removeAttribute(`${A}-words`);
    }
  }

  // Is this block drawn other than the site drew it right now: removed, folded to a
  // bar, or outlined? (Not once the user has opened it.)
  function altered(block) {
    return block.getAttribute(A) === 'ad' && modeOf(block) !== 'off' && !block.hasAttribute(`${A}-open`);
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
      for (const c of U.blocks.entries(block)) {
        if (!t.items.has(c)) { t.items.add(c); d.items++; }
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
    const onScreen = (r) => r.top >= 0 && r.bottom <= innerHeight;
    for (const hit of U.reader.scan(labels)) {
      const p = place(hit.el, hit.rect, hit.word);
      if (!p) {
        // A banner, which only the eye may take (see bannerFor).
        const b = S.eye && onScreen(hit.rect) ? bannerFor(hit.el, hit.rect, hit.word) : null;
        if (b) {
          proposed.add(b.block);
          learn(b.filter, hit.painted);
          if (!marked.has(b.block) && (tries.get(b.block) || 0) < EYE_TRIES) awaited.push(b.block);
          continue;
        }
        // A little further than its filter reaches: the eye should look (see nearMiss).
        const n = S.eye && onScreen(hit.rect) ? nearMiss(hit.el, hit.rect, hit.word) : null;
        if (n && hit.painted) {
          learn(n.filter, hit.painted);
          if ((tries.get(n.block) || 0) < EYE_TRIES) awaited.push(n.block);
        }
        continue;
      }
      learn(p.filter, hit.painted);
      note(p.filter, p.block, 'seen');
      if (!asks(p)) { placed.push([p, hit.word]); continue; }
      // The user is asked only about a label the eye has seen: the reader's word is not enough.
      if (onScreen(hit.rect) && !marked.has(p.block) && (tries.get(p.block) || 0) < EYE_TRIES) awaited.push(p.block);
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
      for (const p of learned) specs.push({ word: p.text, sizes: [p.size], weights: [p.weight], family: p.family, italic: p.italic, spacing: p.spacing, light: p.light });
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
        const detail = `${h.word} ${h.size}px/${h.weight} ${h.score.toFixed(2)}`;
        if (!p) {
          const b = bannerFor(el, rect, h.word);
          if (b && proposed.has(b.block)) {
            placed.push([b, `${detail} banner`]);
            continue;
          }
          const n = nearMiss(el, rect, h.word);
          if (n) farther(n, h.size);
          continue;
        }
        // What a filter takes in lists is what decides whether it stays; a banner is not that.
        if (p.kind !== 'banner') {
          note(p.filter, p.block, 'seen');
          note(p.filter, p.block, 'hits');
        }
        placed.push([p, detail]);
      }
      markAll(placed, 'eye');
      // A label to ask about that was on screen and still was not seen: count the miss.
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
  const reported = new Set();     // "word edge" already reported from this page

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
    const here = new Map();         // word -> widths of the blocks it is seen in where it is known
    for (const hit of U.reader.scan(vocab, { light: true })) {
      const key = keyOf(hit.word);
      if (inPageFooter(hit.el)) continue;
      const m = U.blocks.measure(hit.el, hit.rect);
      if (!m) continue;
      const edge = m.top <= m.bottom ? 'top' : 'bottom';
      if (m[edge] < -6 || m[edge] > MAX_OFFSET) continue;
      if (have[key] && have[key].edges.includes(edge)) {
        if (!here.has(key)) here.set(key, []);
        here.get(key).push(m.width);
        continue;
      }
      if (reported.has(`${key} ${edge}`)) continue;
      if (!sightings.has(key)) sightings.set(key, []);
      sightings.get(key).push({ edge, offset: m[edge], size: hit.painted ? hit.painted.size : undefined, width: m.width });
    }
    // A label sits in the same place in every ad; the same word elsewhere (a headline,
    // a section name) does not. So report the placement seen most often.
    // A word with a confirmed filter at one edge is looked for at the other, because a
    // site can put its label at the foot of its cards and at the head of a shelf of
    // other ads, as Skroutz does (2026-12-10). There it is the same pill on another
    // kind of block. So it counts painted at the size the label has, and only in a block
    // of another width than those the label is known in on this page: at the foot of
    // a post like the ones it heads, the word is a comment, not a label.
    for (const [key, all] of sightings) {
      const known = have[key];
      const widths = known ? [...(kinds.get(key) || []), ...(here.get(key) || [])] : [];
      const list = !known ? all : all.filter((s) => known.sizes.some((z) => Math.abs(z - s.size) <= 1)
        && !widths.some((w) => Math.abs(w - s.width) <= Math.max(4, w * 0.03)));
      if (!list.length) continue;
      const groups = new Map();
      for (const s of list) {
        const g = `${s.edge}:${Math.round(s.offset / 8)}`;
        groups.set(g, [...(groups.get(g) || []), s]);
      }
      const best = [...groups.values()].sort((x, y) => y.length - x.length || x[0].offset - y[0].offset)[0];
      const offset = Math.max(...best.map((s) => s.offset));
      reported.add(`${key} ${best[0].edge}`);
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

  // ---- the user's own words (words.js) ------------------------------------
  // Asked for by a user on Facebook (2026-12-10). A post with one of the user's words is
  // marked like a sponsored post, so the user's mode applies to it, on every site the
  // extension is on. The post is the list item the word is in (blocks.js), as for a
  // label; a word in no list hides nothing. Text is read as the page adds or changes it,
  // the whole page once when the words change. A word the page's own address has (the
  // user searched for it, or opened its page) is left alone on that page.

  const W = U.words;
  const worded = new WeakMap();     // block -> the word it is hidden for
  let checked = new WeakMap();      // text node -> its text when it was last read
  let pending = new Set();          // text nodes with a word, in no list yet (maybe not laid out)
  const tried = new WeakMap();      // text node -> times it was placed in vain
  let wordQueue = [];               // nodes added or changed since the last read
  let finder = null;                // words.matcher of the words in force on this page, or null
  let finderHref = '', finderSig = '';
  let wordList = [];
  let siteOff = false;              // the user switched the extension off on this site
  let wordTimer = 0, expiryTimer = 0, wordsWired = false;
  // Not in what the user is typing, nor in code, nor in the offer below.
  const NOT_TEXT = 'script, style, noscript, textarea, input, select, code, pre, [contenteditable]:not([contenteditable="false"]), [role="textbox"]';

  const wordsOn = () => alive && !siteOff && wordMode() !== 'off';

  function configureWords() {
    clearTimeout(expiryTimer);
    const now = Date.now();
    wordList = wordsOn() ? W.live(S.words, now) : [];
    finder = makeFinder();
    for (const block of [...markedList]) {
      const w = worded.get(block);
      if (w !== undefined && !(finder && finder.keys.has(W.key(w)))) { worded.delete(block); unmark(block); }
    }
    // The whole page is read again only when the words in force change.
    const sig = finder ? [...finder.keys].join('\n') : '';
    if (finder) wireWords();
    if (finder && sig !== finderSig) rescan();
    finderSig = sig;
    const next = W.next(S.words, now);   // a word that runs out goes then
    if (next) expiryTimer = setTimeout(configureWords, Math.min(next - now + 1000, 2 ** 31 - 1));
    if (wordsOn()) askMenus();
    if (wordsOn() && noMenu) wireOffer(); else closeOffer();
    paintModes();
  }

  function makeFinder() {
    finderHref = location.href;
    let here = location.href;
    try { here = decodeURIComponent(here.replace(/\+/g, ' ')); } catch { /* as it is */ }
    here = ` ${W.norm(here).replace(/[^\p{L}\p{N}]+/gu, ' ')}`;
    const list = wordList.filter((e) => !here.includes(` ${W.key(e.word)}`));
    return list.length ? W.matcher(list) : null;
  }

  function rescan() {
    checked = new WeakMap();
    wordQueue = [document.body || root];
    scheduleWords(0);
  }

  function scheduleWords(delay = 250) {
    if (!wordTimer) wordTimer = setTimeout(readWords, delay);
  }

  function readWords() {
    wordTimer = 0;
    if (finder && location.href !== finderHref) {         // the page moved on without loading
      const before = [...finder.keys].join('\n');
      finder = makeFinder();
      if (finder && [...finder.keys].join('\n') !== before) { checked = new WeakMap(); wordQueue = [document.body || root]; }
    }
    if (!finder || !alive) { wordQueue = []; pending.clear(); return; }
    const look = (node) => {
      if (checked.get(node) === node.data) return;
      checked.set(node, node.data);
      if (node.data.length >= 2 && finder.find(node.data)) pending.add(node);
    };
    for (const n of wordQueue.splice(0)) {
      if (!n.isConnected) continue;
      if (n.nodeType === 3) { look(n); continue; }
      if (n.nodeType !== 1) continue;
      const walk = document.createTreeWalker(n, NodeFilter.SHOW_TEXT);
      for (let t = walk.nextNode(); t; t = walk.nextNode()) look(t);
    }
    // Placed in two steps, like labels: marking moves the page.
    const hits = [];
    for (const node of [...pending]) {
      const el = node.parentElement;
      const word = node.isConnected && el && !el.closest(NOT_TEXT) && !el.closest(`[${A}="ad"]`) ? finder.find(node.data) : null;
      if (!word) { pending.delete(node); continue; }
      const block = U.blocks.item(el);
      if (!block) {                                       // in no list, or not laid out yet: a few more tries
        const n = (tried.get(node) || 0) + 1;
        tried.set(node, n);
        if (n >= 4) pending.delete(node);
        continue;
      }
      pending.delete(node);
      // A post, not a column of them.
      if (block.getAttribute(A) === 'ad' || block.getBoundingClientRect().height > Math.max(1500, innerHeight * 2.5)) continue;
      if (!hits.some(([b]) => b === block)) hits.push([block, word]);
    }
    if (!hits.length) return;
    const above = altering() && hits.some(([b]) => b.getBoundingClientRect().top < 0);
    if (above) hold(hits.map(([b]) => b));
    for (const [block, word] of hits) markWord(block, word);
    if (above) keep();
  }

  function markWord(block, word) {
    localize();
    // Measured now, while the block is still as the site drew it.
    if (U.blocks.beside(block)) block.setAttribute(`${A}-beside`, '');
    if (hasShadow(block)) block.setAttribute(`${A}-shadow`, '');
    worded.set(block, word);
    markedList.add(block);
    keeper.observe(block);
    block.setAttribute(A, 'ad');
    block.setAttribute(`${A}-via`, 'word');
    block.setAttribute(`${A}-word`, word);
    block.setAttribute(`${A}-label`, word);
    block.setAttribute(`${A}-state`, 'confirmed');
    log('word', word, block);
  }

  function wireWords() {
    if (wordsWired) return;
    wordsWired = true;
    new MutationObserver((records) => {
      if (!finder) return;
      for (const r of records) {
        if (r.type === 'characterData') wordQueue.push(r.target);
        else for (const n of r.addedNodes) wordQueue.push(n);
      }
      if (wordQueue.length > 5000) wordQueue = [document.body || root];
      scheduleWords();
    }).observe(root, { childList: true, subtree: true, characterData: true });
    addEventListener('scroll', () => {
      if (altering() && markedList.size) hold();   // before the page reacts to the scroll
      if (pending.size) scheduleWords(300);
    }, { passive: true, capture: true });
    wireClicks();
  }

  // ---- a word the user selected ---------------------------------------------
  // On a computer, the browser's right-click menu has "Hide posts with “…” for a week"
  // (background.js); after it the page shows a note at the bottom with the span, to
  // change it, and Undo (the owner's choice C, 2026-12-10). Firefox for Android has no
  // such menu, so there a word selected in a post is offered in a small box by the
  // selection, the way the owner first chose. Both are in a closed shadow root that
  // neither the page's styles nor its scripts reach, and act only on a click the browser
  // says the user made.

  let offer = null, offerTimer = 0, offerWired = false, shown = null, noteTimer = 0, keysWired = false;
  let noMenu = false, envAsked = false;
  const SPANS = [['week', 'forWeek'], ['month', 'forMonth'], ['always', 'forAlways']];   // the owner's order
  const SPAN_TEXT = { week: 'spanWeek', month: 'spanMonth', always: 'spanAlways' };

  // Whether this browser has the menu; only the background can tell.
  function askMenus() {
    if (envAsked) return;
    envAsked = true;
    send({ type: 'env' }).then((env) => {
      noMenu = !!env && env.menus === false;
      if (noMenu) configureWords();
    }).catch(() => {});
  }

  function wireKeys() {
    if (keysWired) return;
    keysWired = true;
    addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      closeOffer();
      closeNote();
    }, true);
  }

  const make = (tag, css, text) => {
    const e = document.createElement(tag);
    e.style.cssText = css;
    if (text) e.textContent = text;
    return e;
  };
  const button = (text, css) => {
    const b = make('button', `all: initial; box-sizing: border-box; min-height: 34px; padding: 0 12px; border-radius: 8px; font: 13px/18px system-ui, sans-serif; text-align: center; cursor: pointer; ${css}`, text);
    b.type = 'button';
    return b;
  };
  function logo() {
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('viewBox', '0 0 128 128');
    icon.setAttribute('width', '18');
    icon.setAttribute('height', '18');
    icon.setAttribute('aria-hidden', 'true');
    icon.style.cssText = 'flex: none;';
    for (const [tag, attrs] of [['rect', { width: 128, height: 128, rx: 28, fill: '#2b2d33' }], ['rect', { x: 12, y: 38, width: 104, height: 52, rx: 26, fill: '#F4F5F7' }],
      ['path', { d: 'M27 101 L101 27', stroke: '#2b2d33', 'stroke-width': 36, 'stroke-linecap': 'round' }], ['path', { d: 'M26.5 101.5 L101.5 26.5', stroke: '#FFD43B', 'stroke-width': 18, 'stroke-linecap': 'round' }]]) {
      const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
      icon.append(n);
    }
    return icon;
  }
  // A dark box of the extension's own, fixed on the screen beside the page's body. The
  // page does not hear a press in it, and a press in it keeps the selection.
  function shadowBox(name, width, role, label) {
    const host = make('div', `all: initial !important; position: fixed !important; z-index: 2147483647 !important; left: 0; top: 0; width: ${width}px !important; display: block !important;`);
    host.setAttribute(`${A}-${name}`, '');
    const shadow = host.attachShadow({ mode: 'closed' });
    const box = make('div', `box-sizing: border-box; width: ${width}px; padding: 12px; border: 1px solid rgba(255,255,255,.24); border-radius: 12px; background: #16181d; color: #fff; box-shadow: 0 10px 28px rgba(0,0,0,.3); font: 13px/18px system-ui, sans-serif; text-align: left; display: flex; flex-direction: column; gap: 8px;`);
    box.setAttribute('role', role);
    box.setAttribute('aria-label', label);
    shadow.append(box);
    for (const type of ['pointerdown', 'mousedown', 'touchstart', 'pointerup', 'mouseup', 'click']) {
      host.addEventListener(type, (e) => {
        if (type === 'pointerdown' || type === 'mousedown') e.preventDefault();
        e.stopPropagation();
      });
    }
    return { host, box };
  }
  // The three spans, the one in force in yellow.
  function spanButtons(o, pick, css) {
    const list = SPANS.map(([span, key]) => {
      const b = button(T(key), `white-space: nowrap; ${css}`);
      b.dataset.span = span;
      b.addEventListener('click', (e) => {
        if (!e.isTrusted) return;
        pick(span);
        paint();
      });
      return b;
    });
    const paint = () => {
      for (const b of list) {
        const on = b.dataset.span === o.span;
        b.setAttribute('aria-pressed', String(on));
        b.style.background = on ? '#ffd43b' : '#2b2d33';
        b.style.color = on ? '#16181d' : '#fff';
        b.style.fontWeight = on ? '600' : '400';
      }
    };
    paint();
    return list;
  }
  const spanOf = (span) => (span in SPAN_TEXT ? span : 'week');

  // After the menu: what was hidden and for how long, how many on this page (or why
  // none), the span to change, and Undo. It goes by itself after a while, though not
  // while the pointer is on it.
  function openNote(msg) {
    closeNote();
    const width = Math.min(460, innerWidth - 16);
    const o = { word: msg.word, span: spanOf(msg.span), prev: msg.prev || null };
    const say = () => (msg.bad ? T('noteBad') : T('noteHidden', o.word, T(SPAN_TEXT[o.span])));
    const { host, box } = shadowBox('note', width, 'status', say());
    const head = make('div', 'display: flex; gap: 8px; align-items: center;');
    const text = make('span', 'flex: 1 1 auto; overflow-wrap: anywhere;', say());
    const close = button('×', 'flex: none; width: 32px; min-height: 32px; padding: 0; background: transparent; color: #c9cdd4; font-size: 18px;');
    close.setAttribute('aria-label', T('close'));
    close.addEventListener('click', (e) => { if (e.isTrusted) closeNote(); });
    head.append(logo(), text);
    box.append(head);
    if (msg.bad) head.append(close);
    else {
      getSelection()?.removeAllRanges();
      const here = make('div', 'font-size: 12px; line-height: 16px; color: #c9cdd4;');
      box.append(here);
      if (!wordsOn()) here.textContent = T(siteOff ? 'noteOffHere' : 'noteLeftAlone');
      else {
        // Counted as the page is read again, which takes a moment.
        const k = W.key(o.word), since = Date.now();
        const count = () => {
          if (!shown || shown.host !== host) return;
          const n = [...markedList].filter((b) => b.isConnected && worded.has(b) && W.key(worded.get(b)) === k).length;
          if (n) here.textContent = n === 1 ? T('noteHereOne') : T('noteHereMany', n);
          else if (Date.now() - since > 2000) here.textContent = wordList.some((e) => W.key(e.word) === k) && !(finder && finder.keys.has(k)) ? T('noteAddress') : T('noteNoneHere');
          setTimeout(count, 500);
        };
        setTimeout(count, 300);
      }
      const row = make('div', 'display: flex; gap: 6px; align-items: center;');
      const spans = spanButtons(o, (span) => {
        o.span = span;
        text.textContent = say();
        send({ type: 'mute', word: o.word, span }).catch(() => {});
      }, 'min-height: 32px; padding: 0 10px; font-size: 12px;');
      const undo = button(T('undo'), 'flex: none; width: 84px; min-height: 32px; padding: 0; margin-left: auto; background: transparent; color: #ffd43b; font-weight: 600;');
      undo.addEventListener('click', (e) => {
        if (!e.isTrusted) return;
        send({ type: 'unmute', word: o.word, prev: o.prev }).catch(() => {});
        closeNote();
      });
      row.append(...spans, undo, close);
      box.append(row);
    }
    host.style.setProperty('left', `${Math.round((innerWidth - width) / 2)}px`, 'important');
    host.style.setProperty('top', 'auto', 'important');
    host.style.setProperty('bottom', '24px', 'important');
    const later = (ms) => { clearTimeout(noteTimer); noteTimer = setTimeout(closeNote, ms); };
    host.addEventListener('pointerenter', () => clearTimeout(noteTimer));
    host.addEventListener('pointerleave', () => later(4000));
    root.append(host);   // beside the page's body, not in it
    shown = { host };
    wireKeys();
    later(msg.bad ? 5000 : 10000);
  }

  function closeNote() {
    clearTimeout(noteTimer);
    if (shown) shown.host.remove();
    shown = null;
  }

  // Firefox for Android: selecting a word or a few in a post offers to hide every post with it.
  function wireOffer() {
    if (offerWired) return;
    offerWired = true;
    const later = () => { clearTimeout(offerTimer); offerTimer = setTimeout(considerOffer, 350); };
    document.addEventListener('selectionchange', later);
    addEventListener('pointerup', later, true);
    addEventListener('scroll', placeOffer, { passive: true, capture: true });
    addEventListener('resize', placeOffer);
    globalThis.visualViewport?.addEventListener('resize', placeOffer);   // zoom, the keyboard
    globalThis.visualViewport?.addEventListener('scroll', placeOffer);
    wireKeys();
  }

  function considerOffer() {
    const sel = getSelection();
    if (!wordsOn() || !noMenu || !sel || sel.rangeCount !== 1 || sel.isCollapsed) return closeOffer();
    const word = W.picked(sel.toString());
    if (offer && offer.word === word) return;
    const range = sel.getRangeAt(0);
    let el = range.commonAncestorContainer;
    if (el.nodeType !== 1) el = el.parentElement;
    if (!el || !word || el.closest(NOT_TEXT)) return closeOffer();
    if (W.live(S.words).some((e) => W.key(e.word) === W.key(word))) return closeOffer();
    const block = U.blocks.item(el);
    if (!block || block.getAttribute(A) === 'ad') return closeOffer();
    openOffer(word, range);
  }

  function closeOffer() {
    if (offer) offer.host.remove();
    offer = null;
  }

  function openOffer(word, range) {
    closeOffer();
    const { host, box } = shadowBox('offer', 320, 'dialog', T('bubbleTitle', word));
    const o = { host, range, word, span: spanOf(S.muteFor) };
    const title = make('div', 'display: flex; gap: 8px; align-items: center; font-weight: 600; font-size: 14px; line-height: 19px;');
    title.append(logo(), make('span', 'overflow-wrap: anywhere;', T('bubbleTitle', word)));
    const spans = make('div', 'display: flex; gap: 6px;');
    spans.append(...spanButtons(o, (span) => {
      o.span = span;
      chrome.storage.local.set({ muteFor: span });
    }, 'flex: 1 1 auto; padding: 0 8px;'));
    const actions = make('div', 'display: flex; gap: 8px; justify-content: flex-end;');
    const later = button(T('bubbleNotNow'), 'background: transparent; color: #c9cdd4;');
    later.addEventListener('click', (e) => { if (e.isTrusted) closeOffer(); });
    const hide = button(T('bubbleHide'), 'min-width: 72px; background: #ffd43b; color: #16181d; font-weight: 600;');
    hide.addEventListener('click', (e) => {
      if (!e.isTrusted) return;
      send({ type: 'mute', word, span: o.span }).catch(() => {});
      getSelection()?.removeAllRanges();
      closeOffer();
    });
    actions.append(later, hide);
    box.append(title, make('div', 'font-size: 12px; line-height: 16px; color: #c9cdd4;', T('bubbleNote')), spans, actions);
    root.append(host);
    offer = o;
    placeOffer();
  }

  // In the half of the screen the selection is not in: Firefox puts its own bar (Copy,
  // Search, Select all) right by the selection, and next to it that bar covered the
  // box's buttons (the owner's phone, 2026-12-10).
  function placeOffer() {
    if (!offer) return;
    const r = offer.range.getBoundingClientRect();
    if (!r.width && !r.height) return closeOffer();
    const v = globalThis.visualViewport;
    const vw = v ? v.width : innerWidth, vh = v ? v.height : innerHeight, vx = v ? v.offsetLeft : 0, vy = v ? v.offsetTop : 0;
    const h = offer.host.offsetHeight || 150;
    const below = (r.top + r.bottom) / 2 - vy < vh / 2;
    const top = below ? vy + vh - h - 16 : vy + 16;
    const left = vx + Math.max(8, (vw - 320) / 2);
    offer.host.style.setProperty('left', `${Math.round(left)}px`, 'important');
    offer.host.style.setProperty('top', `${Math.round(top)}px`, 'important');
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

  // Which answer a click on a block's question is: true (an ad), false (not one), or null
  // when it is on neither. The question is the block's ::before, a strip across the top
  // of its content box (across the top of its box, laid over it, on a block with a
  // shadow root) with the two answers at its right end (content.css).
  function answerAt(block, x, y) {
    const r = block.getBoundingClientRect(), cs = getComputedStyle(block);
    const over = block.hasAttribute(`${A}-shadow`);
    const px = (v) => (over ? 0 : parseFloat(v) || 0);
    const top = r.top + px(cs.borderTopWidth) + px(cs.paddingTop);
    const right = r.right - px(cs.borderRightWidth) - px(cs.paddingRight);
    const height = parseFloat(getComputedStyle(block, '::before').height) || 40;
    if (y < top || y > top + Math.max(height, 40)) return null;
    const no = right - ANSWER.right, yes = no - ANSWER.width - ANSWER.gap;
    if (x <= no && x >= no - ANSWER.width) return false;
    if (x <= yes && x >= yes - ANSWER.width) return true;
    return null;
  }

  // The user's answer holds for every block like this one on the site: those marked
  // here change at once, and the service worker keeps it (discovery.js, answered),
  // which reaches the other pages through their filters.
  function answer(block, yes) {
    const id = block.getAttribute(`${A}-filter`), kind = block.getAttribute(`${A}-ask`) || 'item';
    const f = filters.find((x) => x.id === id);
    if (f) {
      if (kind === 'banner') f.banners = yes;
      else if (kind === 'further') {
        if (yes) f.reach = Math.max(f.reach, f.further || 0);
        f.further = yes ? undefined : false;
      } else if (yes) f.state = 'confirmed';
      else for (const [k, fs] of byKey) byKey.set(k, fs.filter((x) => x !== f));   // no longer used here
    }
    for (const b of [...markedList]) {
      if (b.getAttribute(`${A}-filter`) !== id || b.getAttribute(`${A}-ask`) !== kind) continue;
      if (yes) {
        if (kind === 'further') how.set(b, 'item');
        settle(b, { filter: f || { state: 'confirmed', banners: true }, kind: how.get(b) });
      } else {
        spared.add(b);
        count(b, -1);
        unmark(b);
      }
    }
    log('answer', kind, yes, id);
    send({ type: 'answer', id, kind, yes }).catch(() => {});
    publish();
  }

  // Is this marked block shown as a bar right now? (Mirrors content.css.)
  function isBar(block) {
    if (block.hasAttribute(`${A}-open`)) return false;
    return modeOf(block) === 'collapse' && block.getAttribute(`${A}-state`) !== 'ask';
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

    wireClicks();
  }

  // A bar is the block's own ::before and ::after, so a click on it lands on the block
  // itself. The right end says "not an ad" (for a post with one of the user's words:
  // stop hiding that word); anywhere else shows the block. A question is answered at
  // its right end.
  let clicksWired = false;
  function wireClicks() {
    if (clicksWired) return;
    clicksWired = true;
    addEventListener('click', (e) => {
      const t = e.target;
      if (!(t instanceof Element) || t.getAttribute(A) !== 'ad' || !markedList.has(t)) return;
      if (t.getAttribute(`${A}-state`) === 'ask') {
        const yes = answerAt(t, e.clientX, e.clientY);
        if (yes === null) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.isTrusted) answer(t, yes);      // the user answers, never the page
        return;
      }
      if (!isBar(t)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.clientX >= t.getBoundingClientRect().right - NOT_AD_ZONE) {
        if (!e.isTrusted) return;
        if (worded.has(t)) {
          send({ type: 'unmute', word: worded.get(t) }).catch(() => {});
          return;
        }
        const id = t.getAttribute(`${A}-filter`);
        spared.add(t);
        count(t, -1);
        unmark(t);
        send({ type: 'wrong', id, banner: how.get(t) === 'banner' }).catch(() => {});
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

    siteOff = !!(res && res.off);
    const lang = (root.lang || navigator.language || 'en').slice(0, 2).toLowerCase();
    const list = ((res && res.filters) || []).filter((f) => !f.lang || f.lang === lang);
    if (list.length) list.push(...extraFilters(new Set(list.map((f) => f.key))));

    filters = list;
    vocab = (res && res.vocab) || [];
    have = (res && res.have) || {};
    byKey = new Map();
    for (const f of list) byKey.set(f.key, [...(byKey.get(f.key) || []), f]);
    // A label can have a filter at each edge. Where both could take a block, the one
    // already confirmed does, so the one on trial is judged on the blocks only it takes.
    for (const fs of byKey.values()) fs.sort((a, b) => (a.state === 'probation') - (b.state === 'probation'));
    labels = [...new Set(list.map((f) => f.label))];
    buildSpecs();

    // Marks follow their filters: gone with a filter that left, updated when its state
    // changed or the user answered. A banner or a further block the user said was not
    // an ad stays as the site drew it.
    const now = new Map(list.map((f) => [f.id, f]));
    for (const block of [...markedList]) {
      if (worded.has(block)) continue;             // the user's words follow their own list (configureWords)
      const f = now.get(block.getAttribute(`${A}-filter`));
      let kind = how.get(block) || 'item';
      const refused = f && ((kind === 'banner' && f.banners === false) || (kind === 'further' && f.further === false));
      if (refused) spared.add(block);
      if (!f || !block.isConnected || refused) { unmark(block); continue; }
      if (kind === 'further' && !(f.further > f.reach)) how.set(block, kind = 'item');   // the filter reaches it now
      settle(block, { filter: f, kind });
    }

    const was = active;
    active = list.length > 0;
    if (active) {
      paintModes();
      wire();
      scheduleRead();
      scheduleLook(300);
      if (ON_FACEBOOK) for (const delay of [0, 1500, 5000]) setTimeout(appBanner, delay);
      if (!was) log('ready', S.mode, labels);
    } else if (was) {
      paintModes();
    }
    if (ON_FACEBOOK && !active) appBanner();
    if (SELECT_HERE) selectable();
    if (vocab.length) {
      // What the site still has no answer for may be reported again (it was forgotten, or refused).
      reported.clear();
      wireDiscovery();
      schedulePass(0);
    }
    configureWords();
  }

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg.type === 'stats') {
      const words = [...markedList].filter((b) => worded.has(b) && b.isConnected).length;
      reply({ ...stats, posts: countedText.size, words, active, labels, host: location.hostname, looking: vocab.length, filters: filters.map((f) => ({ label: f.label, state: f.state, source: f.source })) });
    }
    // The right-click menu (background.js): is this page there to show the note, and the note.
    else if (msg.type === 'word-ping') reply(true);
    else if (msg.type === 'word-note') openNote(msg);
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    let relevant = 'filters' in changes, mine = false;
    for (const k of Object.keys(changes)) {
      if (!(k in DEFAULTS)) continue;
      S[k] = changes[k].newValue ?? DEFAULTS[k];
      if (['words', 'muteFor'].includes(k)) mine = true; else relevant = true;
    }
    if (relevant) configure();                      // which ends with the words
    else if (mine) configureWords();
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
    else if (d.cmd === 'menu') send({ type: 'dev-menu', text: d.text, ...('frameId' in d ? { frameId: d.frameId } : {}) }).catch(() => {});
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
