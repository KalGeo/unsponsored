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

  // A list item is an element repeated in a long list: it has siblings of the same
  // width and left edge, and the list is much taller than the item. That covers a
  // single column and each column of a grid. Several ancestors can qualify (rows
  // inside a post do too), so take the one in the tallest list.
  function listItem(el) {
    let best = null, bestH = 0;
    for (let a = el; a && a.parentElement && a !== document.body; a = a.parentElement) {
      const r = a.getBoundingClientRect();
      if (r.width < 160 || r.height < 60) continue;        // too small, or a wrapper with no box
      const p = layoutParent(a);
      if (!p) break;
      const kids = layoutChildren(p);
      if (kids.length < 3) continue;
      const tol = Math.max(4, r.width * 0.03);
      let sibs = 0;
      for (const c of kids) {
        if (c === a) continue;
        const cr = c.getBoundingClientRect();
        if (cr.height > 20 && Math.abs(cr.width - r.width) <= tol && Math.abs(cr.left - r.left) <= 4 && ++sibs >= 2) break;
      }
      if (sibs < 2) continue;
      const ph = p.getBoundingClientRect().height;
      if (r.height > ph * 0.7) continue;
      if (ph > bestH) { bestH = ph; best = a; }
    }
    return best;
  }

  // Is the label within `reach` of the block's `edge`? Rects are { top, bottom } in
  // the same coordinates. Pure, so it can be tested without a page.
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
