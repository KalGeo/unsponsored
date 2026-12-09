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

  // Two boxes of the same width (within tol) are in the same column when they share
  // their left edge or their centre. The centre is for an entry drawn a little wider
  // than the column on both sides: on Reddit the post reaches 8px past the ad and the
  // comments below it, to leave room for its hover background (2026-12-09).
  const COLUMN = 4;         // px
  function stacked(c, r, tol) {
    if (Math.abs(c.width - r.width) > tol) return false;
    return Math.abs(c.left - r.left) <= COLUMN || Math.abs(c.left + c.width / 2 - (r.left + r.width / 2)) <= COLUMN;
  }

  // A list item is an element repeated in a list: it has siblings of the same width,
  // either below one another (same column, the list much taller than the item: a
  // feed, each column of a grid) or side by side (same top edge, the list much wider
  // than the item: a row of cards that scrolls sideways).
  // Several ancestors can qualify. Among those stacked in a column, rows inside a post
  // qualify too, so the one in the tallest list is the post. But a row of cards is
  // itself an item of the page's column of rows (seen on Wolt, 2026-12-01): there the
  // label belongs to the card, so a side-by-side item inside the column item wins.
  // Returns { column: [{ item, list }] from the innermost out (list: the height of
  // the list it is in), card }.
  const ROW_SCAN = 60;      // siblings looked at for a side-by-side match
  function listItems(el) {
    const column = [];
    let card = null;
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
        if (cr.height > 20) {
          if (stacked(cr, r, tol)) below++;
          else if (Math.abs(cr.width - r.width) <= tol && Math.abs(cr.top - r.top) <= 4) beside++;
        }
        if (below >= 2 && (card || beside >= 2 || ++looked >= ROW_SCAN)) break;
      }
      const pr = p.getBoundingClientRect();
      if (!card && beside >= 2 && r.width <= Math.max(pr.width, p.scrollWidth) * 0.7) card = a;
      if (below < 2 || r.height > pr.height * 0.7) continue;
      column.push({ item: a, list: pr.height });
    }
    return { column, card };
  }

  function choose({ column, card }) {
    let best = null, bestH = 0;
    for (const { item, list } of column) if (list > bestH) { bestH = list; best = item; }
    return card && (!best || (best !== card && best.contains(card))) ? card : best;
  }

  function listItem(el) {
    return choose(listItems(el));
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
    stacked,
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
    // The label belongs to the item whose edge it sits by. That is usually the item
    // chosen above, but a list can sit inside an item of a taller one: Reddit puts the
    // comments, with ads among them, in the page's column next to the post. Then the
    // label is by the edge of an item of the inner list only, and that item is the block.
    locate(el, label, { edge = 'top', reach = 130, scope = 'item' } = {}) {
      const found = listItems(el);
      const item = choose(found);
      if (item) {
        const inner = found.column.filter((c) => c.item !== item && item.contains(c.item)).sort((x, y) => y.list - x.list);
        for (const b of [item, ...inner.map((c) => c.item)]) {
          if (within(label, b.getBoundingClientRect(), edge, reach)) return { block: b, kind: 'item' };
        }
        return null;
      }
      if (scope !== 'section') return null;
      const sec = section(el, label, edge, Math.min(reach, SECTION_REACH));
      return sec ? { block: sec, kind: 'section' } : null;
    },
  };
})();
