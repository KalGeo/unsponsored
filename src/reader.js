// The fast reader: reconstructs the text a person would see from layout geometry,
// without taking a screenshot. It is instant and works on posts that are not on
// screen yet, but it trusts what the browser reports — the eye (matcher.js) is the
// check on it.
//
// What it undoes (all seen on the live site, 2026-11-30):
//   - labels drawn as SVG <use> chains nine references deep, with no text in the post
//   - zero-size decoys ("Learn More") planted in every organic post
//   - and, from older versions of the site: letters split across elements, hidden
//     filler characters, text supplied by ::before / ::after
(() => {
  const U = (globalThis.Unsponsored ||= {});

  const SEP = '\\s\\u00a0\\u2060\\u200b-\\u200f\\ufeff·•|';
  const SEP_RUN = new RegExp(`[${SEP}]+`, 'g');
  const SEP_START = new RegExp(`^[${SEP}]`);
  const SEP_END = new RegExp(`[${SEP}]$`);
  const XLINK = 'http://www.w3.org/1999/xlink';
  const SKIP_TEXT = new Set(['title', 'desc', 'style', 'script', 'metadata']);
  const OPAQUE_TAGS = new Set(['IMG', 'VIDEO', 'CANVAS', 'IFRAME', 'svg', 'INPUT', 'TEXTAREA']);

  function useTarget(u) {
    const ref = u.getAttribute('href') || u.getAttributeNS(XLINK, 'href');
    return ref && ref[0] === '#' ? document.getElementById(ref.slice(1)) : null;
  }

  // Text an SVG subtree paints, following <use> references to wherever they lead.
  function svgText(node, seen, budget) {
    if (node.nodeType === 3) return node.nodeValue;
    if (node.nodeType !== 1 || budget.left-- <= 0) return '';
    const tag = node.localName;
    if (SKIP_TEXT.has(tag)) return '';
    if (tag === 'use') {
      const t = useTarget(node);
      if (!t || seen.has(t)) return '';
      seen.add(t);
      return svgText(t, seen, budget);
    }
    if (tag !== 'svg' && tag !== 'g' && tag !== 'symbol' && tag !== 'defs') {
      // Properties that hide an element wherever it is instantiated. (visibility is
      // inherited from the instance, not the definition, so it is not checked here.)
      const cs = getComputedStyle(node);
      if (cs.display === 'none' || parseFloat(cs.opacity) < 0.2 || cs.fill === 'none' ||
          parseFloat(cs.fillOpacity) < 0.2 || parseFloat(cs.fontSize) < 5) return '';
    }
    let s = '';
    for (const c of node.childNodes) s += svgText(c, seen, budget);
    return s;
  }

  // Where a <use> paints. Firefox's client rectangle also covers the empty viewports of
  // the nested <svg>s a reference chain goes through, which makes a 13px label look 31px
  // tall. The bounding box of the painted shapes does not, so keep the part both agree on.
  function useRect(u) {
    const r = u.getBoundingClientRect();
    try {
      const b = u.getBBox(), m = u.getScreenCTM();
      if (m && b.width > 0 && b.height > 0) {
        const xs = [], ys = [];
        for (const [x, y] of [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]]) {
          xs.push(m.a * x + m.c * y + m.e);
          ys.push(m.b * x + m.d * y + m.f);
        }
        const left = Math.max(r.left, Math.min(...xs)), right = Math.min(r.right, Math.max(...xs));
        const top = Math.max(r.top, Math.min(...ys)), bottom = Math.min(r.bottom, Math.max(...ys));
        if (right - left >= 2 && bottom - top >= 4) return { left, top, right, bottom, width: right - left, height: bottom - top };
      }
    } catch { /* not rendered */ }
    return r;
  }

  function parseColor(s) {
    const m = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?/.exec(s || '');
    return m ? { l: 0.3 * m[1] + 0.59 * m[2] + 0.11 * m[3], a: m[4] === undefined ? 1 : +m[4] } : null;
  }

  function seeThrough(e) {
    if (OPAQUE_TAGS.has(e.tagName)) return false;
    const cs = getComputedStyle(e);
    const bg = parseColor(cs.backgroundColor);
    if ((bg && bg.a > 0.1) || cs.backgroundImage !== 'none') return false;
    for (const c of e.childNodes) if (c.nodeType === 3 && c.nodeValue.trim()) return false;
    return true;
  }

  // Is there a picture under the point, before any flat colour, other than what `el`
  // paints itself? Only on screen; off it nobody can tell.
  function overPicture(el, cx, cy) {
    if (cx < 0 || cy < 0 || cx >= innerWidth || cy >= innerHeight) return false;
    for (const e of document.elementsFromPoint(cx, cy)) {
      if (el.contains(e)) continue;
      if (OPAQUE_TAGS.has(e.tagName)) return true;
      const cs = getComputedStyle(e);
      if (cs.backgroundImage !== 'none') return true;
      const b = parseColor(cs.backgroundColor);
      if (b && b.a > 0.6) return false;
    }
    return false;
  }

  // Would a person see something painted by `el` at rect `r`?
  function visible(el, r) {
    const cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
    let ink = null, bg = null;
    for (let a = el, i = 0; a && a.nodeType === 1 && i < 16; a = a.parentElement, i++) {
      const cs = getComputedStyle(a);
      if (cs.display === 'none' || cs.visibility !== 'visible' || parseFloat(cs.opacity) < 0.2) return false;
      if (i === 0) {
        if (parseFloat(cs.fontSize) < 5) return false;
        ink = parseColor(cs.color);
        if (ink && ink.a < 0.2) return false;
      }
      if (cs.clipPath !== 'none' && /inset\(\s*(50|100)%/.test(cs.clipPath)) return false;
      if (cs.position === 'absolute' && /rect\(\s*0(px)?[,\s]+0(px)?[,\s]+0(px)?[,\s]+0(px)?\s*\)/.test(cs.clip)) return false;
      if (a !== el && (cs.overflowX !== 'visible' || cs.overflowY !== 'visible')) {
        const ar = a.getBoundingClientRect();
        if (cx < ar.left - 1 || cx > ar.right + 1 || cy < ar.top - 1 || cy > ar.bottom + 1) return false;
      }
      if (!bg) {
        const b = parseColor(cs.backgroundColor);
        if (b && b.a > 0.6) bg = b;
      }
    }
    // Same colour as what is behind it? Behind it is what the browser paints there,
    // which need not be an ancestor's colour: Skroutz lays its white "Ad" over its
    // sponsor's picture, in a box of its own on a white page, and the reader took the
    // label for white on white (2026-12-10). So on screen, what is under the label is
    // asked for, and a picture there settles it.
    if (ink && bg && Math.abs(ink.l - bg.l) < 22 && !overPicture(el, cx, cy)) return false;

    // Covered by something opaque? Only testable for points inside the viewport.
    if (cx < 0 || cy < 0 || cx >= innerWidth || cy >= innerHeight) return true;
    for (const e of document.elementsFromPoint(cx, cy)) {
      if (e === el || e.contains(el) || el.contains(e)) return true;
      if (!seeThrough(e)) return false;
    }
    return false;
  }

  function cssString(content, el) {
    if (!content || content === 'none' || content === 'normal') return '';
    const attr = /^attr\(\s*([\w-]+)\s*\)$/.exec(content);
    if (attr) return el.getAttribute(attr[1]) || '';
    const str = /^"((?:[^"\\]|\\.)*)"$/.exec(content);
    return str ? str[1].replace(/\\(.)/g, '$1') : '';
  }

  // Every small piece of painted text near the viewport: { text, r, el, node }.
  // node is where the text sits in the document (a text node, or the element that paints it).
  // light: only whole words in ordinary text nodes. That is all a first look at an
  // unknown site needs, and on a page without the words it costs no layout at all.
  function fragments(labels, light) {
    const hay = labels.join('\n');
    const whole = new Set(labels);
    const top = -innerHeight * 0.5, bottom = innerHeight * 2.5;
    const near = (r) => r.bottom > top && r.top < bottom && r.right > 0 && r.left < innerWidth;
    const promising = (text) => {
      if (text.length > 40) return false;
      // A piece of a label counts too, because a label can be split across elements.
      for (const t of text.toLowerCase().split(SEP_RUN)) if (t && (light ? whole.has(t) : hay.includes(t))) return true;
      return false;
    };
    const out = [];
    const add = (text, r, el, node) => {
      if (r.width >= 2 && r.height >= 4 && near(r) && visible(el, r)) out.push({ text, r, el, node });
    };

    for (const u of light ? [] : document.querySelectorAll('use')) {
      const r = useRect(u);
      if (r.width < 2 || r.height < 4 || !near(r)) continue;
      const text = svgText(u, new Set(), { left: 80 });
      if (promising(text)) add(text, r, u, u);
    }

    const range = document.createRange();
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!promising(n.nodeValue)) continue;
      const p = n.parentElement;
      if (!p || p.closest('script,style,noscript,textarea,title,desc')) continue;
      range.selectNodeContents(n);
      add(n.nodeValue, range.getBoundingClientRect(), p, n);
    }

    for (const e of light ? [] : document.querySelectorAll('span:empty,b:empty,i:empty,em:empty,strong:empty,a:empty,div:empty')) {
      const r = e.getBoundingClientRect();
      if (r.width < 2 || r.height < 4 || r.height > 40 || !near(r)) continue;
      for (const pseudo of ['::before', '::after']) {
        const text = cssString(getComputedStyle(e, pseudo).content, e);
        if (text && promising(text)) add(text, r, e, e);
      }
    }
    return out;
  }

  // Join fragments into words by position: same line, touching horizontally.
  function words(frags) {
    const lines = [];
    for (const f of frags) {
      f.cy = (f.r.top + f.r.bottom) / 2;
      const line = lines.find((l) => Math.abs(l.cy - f.cy) <= Math.min(l.h, f.r.height) * 0.4);
      if (line) line.frags.push(f);
      else lines.push({ cy: f.cy, h: f.r.height, frags: [f] });
    }
    const out = [];
    for (const line of lines) {
      line.frags.sort((a, b) => a.r.left - b.r.left);
      let cur = null;
      for (const f of line.frags) {
        const parts = f.text.split(SEP_RUN).filter(Boolean);
        const startsSep = SEP_START.test(f.text), endsSep = SEP_END.test(f.text);
        parts.forEach((t, i) => {
          const gap = cur ? f.r.left - cur.right : Infinity;
          if (i === 0 && cur && !cur.closed && !startsSep && gap <= f.r.height * 0.3 && gap >= -f.r.height * 0.5) {
            cur.text += t;
            cur.last = f.node;
            cur.right = Math.max(cur.right, f.r.right);
            cur.top = Math.min(cur.top, f.r.top);
            cur.bottom = Math.max(cur.bottom, f.r.bottom);
          } else {
            cur = { text: t, el: f.el, first: f.node, last: f.node, left: f.r.left, right: f.r.right, top: f.r.top, bottom: f.r.bottom, phrase: false };
            out.push(cur);
          }
          // A fragment holding several words is a sentence; a label is a word on its own.
          if (parts.length > 1) cur.phrase = true;
          cur.closed = i < parts.length - 1 || endsSep;
        });
        if (!parts.length && cur) cur.closed = true;
      }
    }
    return out;
  }

  // Is there other text right beside this word, on the same line? Then it is part of
  // a sentence spread over several elements ("<b>Ad</b> Center"), not a label.
  const SEP_ONE = new RegExp(`[${SEP}]`);
  const beside = (w) => (w.bottom - w.top) * 0.45;   // reaches the first letter of a following word, past the space

  // The text position under a point: { node, offset }. Chrome and Firefox name it differently.
  const caretAt = document.caretRangeFromPoint
    ? (x, y) => { const c = document.caretRangeFromPoint(x, y); return c && { node: c.startContainer, offset: c.startOffset }; }
    : document.caretPositionFromPoint
      ? (x, y) => { const c = document.caretPositionFromPoint(x, y); return c && { node: c.offsetNode, offset: c.offset }; }
      : null;

  // On screen: ask the browser what is painted at the spot where a next word would start.
  function textBesideOnScreen(w) {
    const cy = (w.top + w.bottom) / 2;
    const range = document.createRange();
    const probe = (x) => {
      if (x < 0 || x >= innerWidth) return false;
      const c = caretAt(x, cy);
      if (!c || !c.node || c.node.nodeType !== 3) return false;
      const node = c.node, text = node.nodeValue;
      for (const i of [c.offset - 1, c.offset]) {
        if (i < 0 || i >= text.length || SEP_ONE.test(text[i])) continue;
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        const r = range.getBoundingClientRect();
        if (r.width > 0 && x >= r.left - 1 && x <= r.right + 1 && cy >= r.top && cy <= r.bottom) return true;
      }
      return false;
    };
    return probe(w.right + beside(w)) || probe(w.left - beside(w));
  }

  // Off screen the browser cannot be asked, so look at the text that comes next and
  // before in the document and see where its nearest letter is laid out.
  function textBesideInDocument(w) {
    const cy = (w.top + w.bottom) / 2, reach = beside(w) + 1, overlap = (w.bottom - w.top) * 0.5;
    const range = document.createRange();
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const nearestLetter = (node, forward) => {
      const text = node.nodeValue;
      for (let k = 0; k < text.length; k++) {
        const i = forward ? k : text.length - 1 - k;
        if (SEP_ONE.test(text[i])) continue;
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        return range.getBoundingClientRect();
      }
      return null;
    };
    const look = (from, forward) => {
      walk.currentNode = from;
      for (let seen = 0; seen < 4;) {
        const n = forward ? walk.nextNode() : walk.previousNode();
        if (!n) return false;
        if (from.nodeType === 1 && from.contains(n)) continue;
        const r = nearestLetter(n, forward);
        if (!r || !r.width || !r.height) continue;            // nothing painted there
        seen++;
        if (cy < r.top || cy > r.bottom) continue;            // another line
        const gap = forward ? r.left - w.right : w.left - r.right;
        if (gap <= reach && gap >= -overlap) return true;
      }
      return false;
    };
    return look(w.last, true) || look(w.first, false);
  }

  function textBeside(w) {
    const cy = (w.top + w.bottom) / 2;
    const onScreen = caretAt && cy >= 0 && cy < innerHeight;
    return onScreen ? textBesideOnScreen(w) : textBesideInDocument(w);
  }

  // How a word in an ordinary text node is painted, so the eye can draw the same
  // thing: the word after text-transform, and its font. Null for labels drawn some
  // other way (SVG, generated content), where the element's font is not the label's.
  // Light letters, which are drawn on something darker. Text is anti-aliased one way
  // light on dark and another dark on light: Skroutz's white "Ad" on its sponsor's
  // banner scored 0.87 against the word drawn dark on white, 0.98 drawn light on
  // dark (2026-12-10). So the eye draws such a label light on dark (templates.js).
  function light(color) {
    const m = /rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)/.exec(color || '');
    return !!m && 0.299 * m[1] + 0.587 * m[2] + 0.114 * m[3] > 160;
  }

  function paintedAs(w) {
    if (w.first !== w.last || w.first.nodeType !== 3) return null;
    const cs = getComputedStyle(w.el);
    const size = parseFloat(cs.fontSize);
    if (!(size >= 5)) return null;
    let text = w.text;
    if (cs.textTransform === 'uppercase') text = text.toUpperCase();
    else if (cs.textTransform === 'lowercase') text = text.toLowerCase();
    else if (cs.textTransform === 'capitalize') text = text.replace(/(^|\s)(\S)/g, (m, a, b) => a + b.toUpperCase());
    const out = {
      text, size, family: cs.fontFamily, weight: +cs.fontWeight || 400,
      italic: cs.fontStyle !== 'normal', spacing: parseFloat(cs.letterSpacing) || 0,
    };
    if (light(cs.color)) out.light = true;
    return out;
  }

  U.reader = {
    // Returns [{ word, el, rect, painted }] for each label word painted near the viewport.
    // light: a cheap pass for words in plain text only (see fragments).
    scan(labelWords, { light = false } = {}) {
      const lower = labelWords.map((w) => w.toLowerCase());
      const set = new Set(lower);
      return words(fragments(lower, light))
        .filter((w) => !w.phrase && set.has(w.text.toLowerCase()) && !textBeside(w))
        .map((w) => ({ word: w.text, el: w.el, rect: { left: w.left, top: w.top, right: w.right, bottom: w.bottom }, painted: paintedAs(w) }));
    },
  };
})();
