// From a painted label to the thing to hide, using layout geometry only —
// no class names, roles or attributes, which are what a site keeps changing.
(() => {
  const U = (globalThis.Unsponsored ||= {});

  const SLACK = 6;          // px a label may poke out past the edge it belongs to
  const SECTION_REACH = 80; // a section's label is its heading, so it sits closer than a post's

  // Sites wrap list entries in elements that have no box of their own
  // (display: contents), sometimes several deep (seen on LinkedIn, 2026-12-01). In
  // the markup such an entry is an only child; on screen it is one of many. The
  // judge goes by what is on screen, so it looks through those wrappers.
  function boxless(el) {
    const r = el.getBoundingClientRect();
    return r.width === 0 && r.height === 0 && getComputedStyle(el).display === 'contents';
  }
  // The nearest ancestor that has a box.
  function layoutParent(el) {
    let p = el.parentElement;
    while (p && p !== document.body && boxless(p)) p = p.parentElement;
    return p;
  }
  // The elements laid out directly inside `parent`, wrappers looked through.
  function layoutChildren(parent, out = [], depth = 0) {
    for (const c of parent.children) {
      if (out.length >= 500) break;
      if (depth < 6 && c.children.length && boxless(c)) layoutChildren(c, out, depth + 1);
      else out.push(c);
    }
    return out;
  }

  // A list item is an element repeated in a list: it has siblings of the same width,
  // either below one another (same left edge, the list much taller than the item: a
  // feed, each column of a grid) or side by side (same top edge, the list much wider
  // than the item: a row of cards that scrolls sideways).
  // Several ancestors can qualify. Among those stacked in a column, rows inside a post
  // qualify too, so the one in the tallest list is the post. But a row of cards is
  // itself an item of the page's column of rows (seen on Wolt, 2026-12-01): there the
  // label belongs to the card, so a side-by-side item inside the column item wins.
  const ROW_SCAN = 60;      // siblings looked at for a side-by-side match
  function listItem(el) {
    let best = null, bestH = 0, card = null;
    for (let a = el; a && a.parentElement && a !== document.body; a = a.parentElement) {
      const r = a.getBoundingClientRect();
      if (r.width < 160 || r.height < 60) continue;        // too small, or a wrapper with no box
      const p = layoutParent(a);
      if (!p) break;
      const kids = layoutChildren(p);
      if (kids.length < 3) continue;
      const tol = Math.max(4, r.width * 0.03);
      let below = 0, beside = 0, looked = 0;
      for (const c of kids) {
        if (c === a) continue;
        const cr = c.getBoundingClientRect();
        if (cr.height > 20 && Math.abs(cr.width - r.width) <= tol) {
          if (Math.abs(cr.left - r.left) <= 4) below++;
          else if (Math.abs(cr.top - r.top) <= 4) beside++;
        }
        if (below >= 2 && (card || beside >= 2 || ++looked >= ROW_SCAN)) break;
      }
      const pr = p.getBoundingClientRect();
      if (!card && beside >= 2 && r.width <= Math.max(pr.width, p.scrollWidth) * 0.7) card = a;
      if (below < 2 || r.height > pr.height * 0.7) continue;
      if (pr.height > bestH) { bestH = pr.height; best = a; }
    }
    return card && (!best || (best !== card && best.contains(card))) ? card : best;
  }

  // Is the label within `reach` of the block's `edge`? Rects are { top, bottom } in
  // the same coordinates. Pure, so it can be tested without a page.
  // Whether a block has other entries of its list to its left or right. What
  // "removed" can mean for it depends on that (content.css).
  const NEAR = 6;           // entries looked at on either side
  function beside(block) {
    const p = layoutParent(block);
    if (!p) return false;
    const kids = layoutChildren(p);
    const at = kids.indexOf(block);
    if (at < 0) return false;
    const r = block.getBoundingClientRect();
    for (let i = Math.max(0, at - NEAR); i < Math.min(kids.length, at + NEAR + 1); i++) {
      if (i === at) continue;
      const c = kids[i].getBoundingClientRect();
      if (c.width < 1 || c.height < 1) continue;
      if (c.top < r.bottom - 4 && c.bottom > r.top + 4 && (c.left >= r.right - 4 || c.right <= r.left + 4)) return true;
    }
    return false;
  }

  function within(label, block, edge, reach) {
    const off = edge === 'bottom' ? block.bottom - label.bottom : label.top - block.top;
    return off >= -SLACK && off <= reach;
  }

  // A side section (heading + cards): the first sizeable ancestor that still has the
  // label near its edge and that shares its parent with other content.
  function section(el, label, edge, reach) {
    for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
      const r = a.getBoundingClientRect();
      if (r.width < 200 || r.height < 120) continue;
      if (!within(label, r, edge, reach) || r.height > innerHeight * 1.2) return null;
      const p = a.parentElement;
      if (p && p.children.length >= 2) return a;
    }
    return null;
  }

  U.blocks = {
    within,
    // The elements laid out beside a list item, itself included.
    beside,
    siblings(block) {
      const p = layoutParent(block);
      return p ? layoutChildren(p) : [block];
    },
    // For finding a filter: the list item a label sits in and how far the label is
    // from its top and bottom edges. Null when the label is not inside a list.
    measure(el, label) {
      const block = listItem(el);
      if (!block) return null;
      const r = block.getBoundingClientRect();
      return { block, top: label.top - r.top, bottom: r.bottom - label.bottom };
    },
    // el: the element the label was found in. label: its rect in viewport CSS pixels.
    // edge, reach, scope: from the filter. scope "item" hides list items only;
    // "section" also allows a standalone section when the label is not inside a list.
    locate(el, label, { edge = 'top', reach = 130, scope = 'item' } = {}) {
      const item = listItem(el);
      if (item) return within(label, item.getBoundingClientRect(), edge, reach) ? { block: item, kind: 'item' } : null;
      if (scope !== 'section') return null;
      const sec = section(el, label, edge, Math.min(reach, SECTION_REACH));
      return sec ? { block: sec, kind: 'section' } : null;
    },
  };
})();
