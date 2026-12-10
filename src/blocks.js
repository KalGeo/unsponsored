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

  // A grid can hold an entry as wide as its rows, between them: Skroutz puts a shelf
  // of sponsored products, with "Ad" by its heading, between the rows of its product
  // cards, and a brand's shelf with "Ad" at its foot (2026-12-10). Nothing beside it
  // is as wide, so it is an entry when at least two rows of narrower siblings, two or
  // more side by side, start and end where it does. Returns those siblings, or null.
  // r: the block's rect. kids: its parent's layout children.
  function rowsSpanned(r, kids, self) {
    const rows = new Map();
    for (const c of kids) {
      if (c === self) continue;
      const cr = c.getBoundingClientRect();
      if (cr.height <= 20 || cr.width > r.width * 0.6) continue;
      const k = Math.round(cr.top);
      let row = rows.get(k);
      if (!row) rows.set(k, row = { left: cr.left, right: cr.right, list: [] });
      row.left = Math.min(row.left, cr.left);
      row.right = Math.max(row.right, cr.right);
      row.list.push(c);
    }
    const full = [...rows.values()].filter((w) => w.list.length >= 2 && Math.abs(w.left - r.left) <= COLUMN && Math.abs(w.right - r.right) <= COLUMN);
    return full.length >= 2 ? full.flatMap((w) => w.list) : null;
  }

  // A list item is an element repeated in a list: it has siblings of the same width,
  // either below one another (same column, the list much taller than the item: a
  // feed, each column of a grid) or side by side (same top edge, the list much wider
  // than the item: a row of cards that scrolls sideways). Or it is as wide as the rows
  // of a grid it sits in (rowsSpanned), which makes it one of the grid's column of rows.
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
      if (below < 2 && rowsSpanned(r, kids, a)) below = 2;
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
  // Whether a block has other entries of its list to its left or right, or is a row
  // of a grid. What "removed" can mean for it depends on that (content.css): in a
  // grid, a box left behind still takes a row and its gaps.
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
    return !!rowsSpanned(r, kids, block);
  }

  function within(label, block, edge, reach) {
    const off = edge === 'bottom' ? block.bottom - label.bottom : label.top - block.top;
    return off >= -SLACK && off <= reach;
  }

  // Where what is drawn in a block ends. A grid makes the cards of a row as tall as the
  // tallest, so a card's box can end well below its content: on Skroutz a label sat 4px
  // above the end of one card's text and 74px above the end of its box (2026-12-10).
  // The bottom of the lowest child laid out in the flow, not one placed over the card.
  function contentBottom(block, r) {
    let b = -Infinity;
    for (const c of layoutChildren(block)) {
      const cr = c.getBoundingClientRect();
      if (cr.width < 1 || cr.height < 1) continue;
      const pos = getComputedStyle(c).position;
      if (pos !== 'absolute' && pos !== 'fixed') b = Math.max(b, cr.bottom);
    }
    return b > r.top && b < r.bottom ? b : r.bottom;
  }

  // How far a label is from a block's edge. From the bottom, that is from where the
  // block's content ends, unless the label is below that (drawn over the card's foot).
  function offset(label, block, edge) {
    const r = block.getBoundingClientRect();
    if (edge !== 'bottom') return label.top - r.top;
    const end = r.bottom - label.bottom <= SLACK ? r.bottom : contentBottom(block, r);
    return label.bottom <= end + SLACK ? end - label.bottom : r.bottom - label.bottom;
  }
  const reaches = (label, block, edge, reach) => {
    const off = offset(label, block, edge);
    return off >= -SLACK && off <= reach;
  };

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

  // ---- banners ----
  // An ad that is no entry of a list: a sponsor's picture across the top of a shop's
  // list, with "Ad ⓘ" in its corner (Skroutz, 2026-12-10). It stands alone, so nothing
  // about the page says it is one of a kind, and a box that is not one can be large:
  // so a banner is low (40% of the window at most), wide enough to be one, and has the
  // label right by its edge (80px at most, and no further than the filter reaches).
  // Only a filter the extension found and confirmed on the site takes one, and only
  // when the eye sees the label (content.js, bannerFor).
  const BANNER = { reach: 80, low: 0.4, width: 250, height: 50 };

  function isBanner(r, label, edge, reach, windowHeight) {
    return r.width >= BANNER.width && r.height >= BANNER.height && r.height <= windowHeight * BANNER.low
      && within(label, r, edge, Math.min(reach, BANNER.reach));
  }

  // The banner a label is in: the smallest box around it big enough to be one, if that
  // is one, with the wrappers about it that are as wide (the same banner, drawn in
  // layers). Nothing when the label is in a list item: then it belongs to the item.
  function banner(el, label, edge, reach) {
    if (listItem(el)) return null;
    let a = el;
    for (; a && a !== document.body; a = a.parentElement) {
      const r = a.getBoundingClientRect();
      if (r.width >= BANNER.width && r.height >= BANNER.height) break;
    }
    if (!a || a === document.body || !isBanner(a.getBoundingClientRect(), label, edge, reach, innerHeight)) return null;
    for (let p = layoutParent(a); p && p !== document.body; p = layoutParent(p)) {
      const r = a.getBoundingClientRect(), pr = p.getBoundingClientRect();
      if (Math.abs(pr.width - r.width) > Math.max(4, r.width * 0.03) || !isBanner(pr, label, edge, reach, innerHeight)) break;
      a = p;
    }
    return a;
  }

  U.blocks = {
    // The list item an element is in (a post, a card), or null. For the user's own words.
    item: listItem,
    within,
    stacked,
    rowsSpanned,
    beside,
    isBanner,
    banner,
    // The entries of the list a block is an entry of, itself included: its siblings of
    // its width, and when it is a row of a grid, the grid's entries.
    entries(block) {
      const p = layoutParent(block);
      if (!p) return [block];
      const kids = layoutChildren(p);
      const r = block.getBoundingClientRect(), tol = Math.max(4, r.width * 0.03);
      const same = kids.filter((c) => {
        const cr = c.getBoundingClientRect();
        return cr.height > 20 && Math.abs(cr.width - r.width) <= tol;
      });
      return same.concat(rowsSpanned(r, kids, block) || []);
    },
    // For finding a filter: the list item a label sits in, its width, and how far the
    // label is from its top and bottom edges. Null when the label is not inside a list.
    measure(el, label) {
      const block = listItem(el);
      if (!block) return null;
      const r = block.getBoundingClientRect();
      return { block, width: r.width, top: label.top - r.top, bottom: offset(label, block, 'bottom') };
    },
    // el: the element the label was found in. label: its rect in viewport CSS pixels.
    // edge, reach, scope: from the filter. scope "item" hides list items only;
    // "section" also allows a standalone section when the label is not inside a list.
    // The label belongs to the item whose edge it sits by. That is usually the item
    // chosen above, but a list can sit inside an item of a taller one: Reddit puts the
    // comments, with ads among them, in the page's column next to the post. Then the
    // label is by the edge of an item of the inner list only, and that item is the block.
    // Not inside a card of a grid or a row, though: there the parts of the card stack
    // like a list (picture, text, button), and hiding the part with the label left
    // Skroutz's promoted products as a picture and a cart button (2026-12-10).
    locate(el, label, { edge = 'top', reach = 130, scope = 'item' } = {}) {
      const found = listItems(el);
      const item = choose(found);
      if (item) {
        if (reaches(label, item, edge, reach)) return { block: item, kind: 'item' };
        if (beside(item)) return null;
        const inner = found.column.filter((c) => c.item !== item && item.contains(c.item)).sort((x, y) => y.list - x.list);
        for (const { item: b } of inner) {
          if (reaches(label, b, edge, reach)) return { block: b, kind: 'item' };
        }
        return null;
      }
      if (scope !== 'section') return null;
      const sec = section(el, label, edge, Math.min(reach, SECTION_REACH));
      return sec ? { block: sec, kind: 'section' } : null;
    },
  };
})();
