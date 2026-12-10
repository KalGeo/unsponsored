// The "eye": finds painted words in a screenshot.
//
// Pure functions over pixel arrays — no DOM, no extension APIs — so the same
// code runs in the service worker and under `node --test`.
//
// Pipeline:
//   1. edge mask      a pixel is "busy" when it differs from its right/lower neighbour
//   2. word blobs     busy pixels joined across letter-sized gaps, split at word-sized gaps
//   3. template match blobs whose box fits a rendered label word are compared with it
//                     (normalised cross-correlation against |pixel - local background|,
//                     so light and dark themes both work)

export function rgbaToGray(rgba, w, h) {
  const n = w * h;
  const g = new Uint8Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    g[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  }
  return g;
}

// Bounding boxes of word-sized groups of edge pixels.
// Mask geometry: ink spanning columns [l, r] marks columns [l-1, r] (same for rows),
// so a blob's ink starts one pixel right of / below its box origin.
export function findBlobs(gray, w, h, { edge = 24, gap = 3, minW = 4, minH = 5, maxW = 400, maxH = 60 } = {}) {
  let cap = 1 << 14;
  let rx0 = new Int32Array(cap), rx1 = new Int32Array(cap), ry = new Int32Array(cap), parent = new Int32Array(cap);
  let n = 0;
  const grow = () => {
    cap *= 2;
    const g = (a) => { const b = new Int32Array(cap); b.set(a); return b; };
    rx0 = g(rx0); rx1 = g(rx1); ry = g(ry); parent = g(parent);
  };
  const find = (i) => {
    while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; }
    return i;
  };

  let prevStart = 0, prevEnd = 0;
  for (let y = 0; y < h - 1; y++) {
    const rowStart = n;
    const base = y * w;
    let x = 0;
    while (x < w - 1) {
      const i = base + x;
      const c = gray[i];
      const dr = c - gray[i + 1], dd = c - gray[i + w];
      if (dr > edge || dr < -edge || dd > edge || dd < -edge) {
        const x0 = x;
        let last = x;
        x++;
        while (x < w - 1) {
          const k = base + x;
          const ck = gray[k];
          const a = ck - gray[k + 1], b = ck - gray[k + w];
          if (a > edge || a < -edge || b > edge || b < -edge) { last = x; x++; }
          else if (x - last <= gap) x++;
          else break;
        }
        if (n === cap) grow();
        rx0[n] = x0; rx1[n] = last; ry[n] = y; parent[n] = n;
        n++;
      } else {
        x++;
      }
    }
    // Join with the previous row (8-connectivity). Both rows are sorted by x.
    let p = prevStart;
    for (let r = rowStart; r < n; r++) {
      while (p < prevEnd && rx1[p] < rx0[r] - 1) p++;
      for (let q = p; q < prevEnd && rx0[q] <= rx1[r] + 1; q++) {
        const a = find(q), b = find(r);
        if (a !== b) parent[b] = a;
      }
    }
    prevStart = rowStart;
    prevEnd = n;
  }

  const boxes = new Map();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    let b = boxes.get(r);
    if (!b) { b = { x0: rx0[i], y0: ry[i], x1: rx1[i], y1: ry[i] }; boxes.set(r, b); continue; }
    if (rx0[i] < b.x0) b.x0 = rx0[i];
    if (rx1[i] > b.x1) b.x1 = rx1[i];
    if (ry[i] > b.y1) b.y1 = ry[i];
  }
  const out = [];
  for (const b of boxes.values()) {
    const bw = b.x1 - b.x0 + 1, bh = b.y1 - b.y0 + 1;
    if (bw >= minW && bh >= minH && bw <= maxW && bh <= maxH) out.push({ x: b.x0, y: b.y0, w: bw, h: bh });
  }
  return out;
}

// A template is a rendered label word: { word, size, weight, w, h, pad, data }
// where data is ink intensity (0 = background, 255 = full ink), w x h includes
// `pad` blank pixels on every side.
export function prepareTemplate(t) {
  const n = t.w * t.h;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += t.data[i];
  const mean = sum / n;
  const dev = new Float32Array(n);
  let ss = 0;
  for (let i = 0; i < n; i++) { const d = t.data[i] - mean; dev[i] = d; ss += d * d; }
  return { ...t, inkW: t.w - 2 * t.pad, inkH: t.h - 2 * t.pad, dev, norm: Math.sqrt(ss) };
}

const ring = new Uint8Array(4096);

// Correlation of the template with the image patch whose top-left corner is (px, py).
// Returns -1 when the patch is off-image or sits on a textured background.
function scoreAt(gray, w, h, t, px, py) {
  const tw = t.w, th = t.h;
  if (px < 0 || py < 0 || px + tw > w || py + th > h) return -1;

  // Local background = median of the patch perimeter.
  let m = 0;
  const top = py * w + px, bot = (py + th - 1) * w + px;
  for (let x = 0; x < tw && m < ring.length; x++) { ring[m++] = gray[top + x]; ring[m++] = gray[bot + x]; }
  for (let y = 1; y < th - 1 && m < ring.length; y++) { ring[m++] = gray[(py + y) * w + px]; ring[m++] = gray[(py + y) * w + px + tw - 1]; }
  const per = ring.subarray(0, m).slice().sort();
  const bg = per[m >> 1];
  // A word sits on a flat surface: most of the perimeter must be background.
  if (per[(m * 0.85) | 0] - per[(m * 0.15) | 0] > 40) return -1;

  let sv = 0, svv = 0, svt = 0;
  for (let y = 0; y < th; y++) {
    const row = (py + y) * w + px, trow = y * tw;
    for (let x = 0; x < tw; x++) {
      let v = gray[row + x] - bg;
      if (v < 0) v = -v;
      sv += v; svv += v * v; svt += v * t.dev[trow + x];
    }
  }
  const n = tw * th;
  const varV = svv - (sv * sv) / n;
  if (varV < 1e-6 || t.norm < 1e-6) return -1;
  // sum(dev) is 0, so sum(v * dev) is already the centred cross term.
  return svt / (Math.sqrt(varV) * t.norm);
}

// The weakest-matching part of the word. Whole-word correlation forgives one wrong
// letter when the rest agree ("Ab" scores 0.90 against "Ad"); cutting the word into
// vertical slices and taking the worst one does not.
function weakestPart(gray, w, t, px, py) {
  const tw = t.w, th = t.h;
  const top = py * w + px;
  let m = 0;
  for (let x = 0; x < tw && m < ring.length; x++) ring[m++] = gray[top + x];
  for (let x = 0; x < tw && m < ring.length; x++) ring[m++] = gray[top + (th - 1) * w + x];
  const bg = ring.subarray(0, m).slice().sort()[m >> 1];

  const parts = Math.max(2, Math.round(t.inkW / (t.inkH * 0.6)));
  let worst = 1;
  for (let k = 0; k < parts; k++) {
    const x0 = t.pad + Math.round((k * t.inkW) / parts), x1 = t.pad + Math.round(((k + 1) * t.inkW) / parts);
    let n = 0, sv = 0, st = 0, svv = 0, stt = 0, svt = 0;
    for (let y = 0; y < th; y++) {
      const row = (py + y) * w + px, trow = y * tw;
      for (let x = x0; x < x1; x++) {
        let v = gray[row + x] - bg;
        if (v < 0) v = -v;
        const u = t.data[trow + x];
        n++; sv += v; st += u; svv += v * v; stt += u * u; svt += v * u;
      }
    }
    const varV = svv - (sv * sv) / n, varT = stt - (st * st) / n;
    if (varT < n * 4) continue;                       // a blank slice of the template says nothing
    const s = varV < 1e-6 ? 0 : (svt - (sv * st) / n) / Math.sqrt(varV * varT);
    if (s < worst) worst = s;
  }
  return worst;
}

const INK = 40;   // a pixel this far from the background is ink

// Background under a blob: median of the pixel row just above it.
function blobBackground(gray, w, b) {
  const row = Math.max(0, b.y - 1) * w;
  const n = Math.min(b.w + 2, ring.length);
  for (let i = 0; i < n; i++) ring[i] = gray[row + Math.min(w - 1, b.x + i)];
  return ring.subarray(0, n).slice().sort()[n >> 1];
}

// Bounding box of ink inside a rectangle (inclusive bounds), or null if it is blank.
function inkBox(gray, w, h, bg, x0, x1, y0, y1) {
  if (x0 < 0) x0 = 0;
  if (y0 < 0) y0 = 0;
  if (x1 >= w) x1 = w - 1;
  if (y1 >= h) y1 = h - 1;
  let l = x1 + 1, r = -1, t = y1 + 1, b = -1;
  for (let y = y0; y <= y1; y++) {
    const row = y * w;
    for (let x = x0; x <= x1; x++) {
      const d = gray[row + x] - bg;
      if (d > INK || d < -INK) {
        if (x < l) l = x;
        if (x > r) r = x;
        if (y < t) t = y;
        if (y > b) b = y;
      }
    }
  }
  return r < 0 ? null : { l, r, t, b };
}

// The shape whose ink was found in `e`: the ink connected to it (8-neighbours, faint
// edge pixels included so a thin ring stays whole), followed within the columns
// x0..x1 and a line's height above and below the word. Returns its box, how many
// pixels it has, and how many ink pixels inside its box belong to something else
// (the "i" inside a circled i).
let shapeSeen = new Uint8Array(4096), shapeCore = new Uint8Array(4096);
function shapeFrom(gray, w, h, bg, e, x0, x1, y0, y1) {
  if (x0 < 0) x0 = 0;
  if (y0 < 0) y0 = 0;
  if (x1 >= w) x1 = w - 1;
  if (y1 >= h) y1 = h - 1;
  const ww = x1 - x0 + 1, wh = y1 - y0 + 1;
  if (ww < 1 || wh < 1) return null;
  if (ww * wh > shapeSeen.length) { shapeSeen = new Uint8Array(ww * wh); shapeCore = new Uint8Array(ww * wh); }
  const seen = shapeSeen.fill(0, 0, ww * wh);
  const isInk = (x, y) => { const d = gray[y * w + x] - bg; return d > INK / 2 || d < -INK / 2; };
  const stack = [];
  for (let y = e.t; y <= e.b; y++) {
    for (let x = e.l; x <= e.r; x++) {
      if (x < x0 || x > x1 || y < y0 || y > y1 || !isInk(x, y)) continue;
      seen[(y - y0) * ww + (x - x0)] = 1;
      stack.push(x, y);
    }
  }
  let l = x1 + 1, r = -1, t = y1 + 1, b = -1, n = 0;
  while (stack.length) {
    const y = stack.pop(), x = stack.pop();
    n++;
    if (x < l) l = x;
    if (x > r) r = x;
    if (y < t) t = y;
    if (y > b) b = y;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < x0 || nx > x1 || ny < y0 || ny > y1) continue;
        const k = (ny - y0) * ww + (nx - x0);
        if (seen[k] || !isInk(nx, ny)) continue;
        seen[k] = 1;
        stack.push(nx, ny);
      }
    }
  }
  if (r < 0) return null;
  const isCore = (x, y) => { const d = gray[y * w + x] - bg; return d > INK || d < -INK; };
  let inner = 0;
  for (let y = t + 1; y < b; y++) {
    for (let x = l + 1; x < r; x++) {
      if (isCore(x, y) && !seen[(y - y0) * ww + (x - x0)]) inner++;
    }
  }
  // Small and light, what is inside can touch the outline through a pixel or two of
  // anti-aliasing: Skroutz's front page draws its "Ad ⓘ" at 11px in grey, and the dot
  // of the "i", 25 levels from the background, touches the ring (2026-12-10). So the
  // outline is also followed through ink only, from where it meets the edges of the
  // shape, and what it does not reach, 2px or more inside those edges, is inside too.
  const core = shapeCore.fill(0, 0, ww * wh);
  for (let y = t; y <= b; y++) {
    for (let x = l; x <= r; x++) {
      if (x > l + 1 && x < r - 1 && y > t + 1 && y < b - 1) continue;
      if (!seen[(y - y0) * ww + (x - x0)] || !isCore(x, y)) continue;
      core[(y - y0) * ww + (x - x0)] = 1;
      stack.push(x, y);
    }
  }
  while (stack.length) {
    const y = stack.pop(), x = stack.pop();
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < l || nx > r || ny < t || ny > b) continue;
        const k = (ny - y0) * ww + (nx - x0);
        if (core[k] || !isCore(nx, ny)) continue;
        core[k] = 1;
        stack.push(nx, ny);
      }
    }
  }
  let held = 0;
  for (let y = t + 2; y <= b - 2; y++) {
    for (let x = l + 2; x <= r - 2; x++) {
      if (isCore(x, y) && !core[(y - y0) * ww + (x - x0)]) held++;
    }
  }
  return { l, r, t, b, n, inner: Math.max(inner, held) };
}

// Does the word stand alone on its line? A label does ("Ad · ◔", "Ad ⓘ"); "Ad astra"
// and "this Ad" are sentences, "Ads" and "Add" are other words.
//   - the columns right after it must be blank (a letter gap is narrower than a space)
//   - within half an em on either side there may be a dot, a symbol or a picture, but
//     not a word
// A symbol is a shape at least as tall as the word, about as wide as it is tall, and
// either holding something else inside (the circled "i" Skroutz draws 4px after its
// "Ad", 2026-12-10; ©) or solid and taller than the word (an emoji, a filled icon).
// Letters that tall and that wide are outlines with nothing inside (O, Q, D, @);
// bold capitals that dense (M, H) are no taller than the word; letters reaching
// above and below the line (parentheses, β, φ) are much narrower than they are tall.
function standsAlone(gray, w, h, bg, hit, em) {
  const minGap = Math.max(2, Math.round(em * 0.2));
  const reach = Math.round(em * 0.5);
  const y0 = hit.y, y1 = hit.y + hit.h - 1;
  const right = hit.x + hit.w;                       // first column after the word's ink
  if (inkBox(gray, w, h, bg, right + 1, right + minGap - 1, y0, y1)) return false;

  const far = Math.round(em * 2);
  // Each zone with the columns its shape may be followed in, the word's own left out.
  const zones = [[right + minGap, right + reach, right + 1, right + far], [hit.x - reach, hit.x - 2, hit.x - far, hit.x - 2]];
  for (const [x0, x1, s0, s1] of zones) {
    const e = inkBox(gray, w, h, bg, x0, x1, y0, y1);
    if (!e) continue;
    if (e.b - e.t + 1 < hit.h * 0.5 && e.r - e.l + 1 < em * 0.3) continue;      // a separator dot
    // Something taller than the line of text — an avatar, an icon, a border — is not a word.
    const over = Math.round(hit.h * 0.6);
    if (inkBox(gray, w, h, bg, e.l, e.r, y0 - over, y0 - 2) && inkBox(gray, w, h, bg, e.l, e.r, y1 + 2, y1 + over)) continue;
    const s = shapeFrom(gray, w, h, bg, e, s0, s1, y0 - hit.h, y1 + hit.h);
    if (s) {
      const sw = s.r - s.l + 1, sh = s.b - s.t + 1;
      const solid = sh > hit.h && s.n >= sw * sh * 0.65, holds = s.inner >= 2;
      if (sh >= hit.h && sw >= sh * 0.8 && sw <= sh * 1.25 && (solid || holds)) continue;   // a symbol
    }
    return false;
  }
  return true;
}

// Finds label words. Returns [{ x, y, w, h, word, size, weight, score, weak }] in image
// pixels, where the box is the word's ink, score is the whole-word match and weak
// the match of its worst part. `scale` is image pixels per CSS pixel.
export function look(gray, w, h, templates, { threshold = 0.92, partThreshold = 0.85, edge = 24, gap = 3, slack = 3, scale = 1 } = {}) {
  if (!templates.length) return [];
  let maxH = 0;
  for (const t of templates) if (t.inkH > maxH) maxH = t.inkH;
  const blobs = findBlobs(gray, w, h, { edge, gap, minW: 4, minH: 4, maxW: w, maxH: maxH + slack + 4 });

  // Variants of one word/size/weight differ only in anti-aliasing, so they score
  // alike: if the first is nowhere near, the rest are skipped.
  const groups = new Map();
  for (const t of templates) {
    const k = `${t.word}|${t.size}|${t.weight}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }

  const hits = [];
  for (const b of blobs) {
    // A word's blob is its ink plus one pixel of edge halo. It may run on to the
    // right (a separator dot or icon closer than the gap), so only the left edge
    // and the height are trusted here; standsAlone() checks what follows.
    const inkW = b.w - 1, inkH = b.h - 1;
    let bg = -1, best = null;
    const gapOk = new Map();     // template ink width -> is there a gap right after that width?
    for (const group of groups.values()) {
      let tried = false, groupBest = -1;
      for (const t of group) {
        if (inkW < t.inkW - slack || inkH < t.inkH - slack || inkH > t.inkH + slack + 2) continue;
        if (tried && groupBest < 0.4) break;
        if (bg < 0) bg = blobBackground(gray, w, b);
        let ok = gapOk.get(t.inkW);
        if (ok === undefined) {
          // Cheap test first: most wider blobs are simply longer words, with ink where a label would end.
          const x = b.x + 1 + t.inkW;
          ok = inkW <= t.inkW + slack || !inkBox(gray, w, h, bg, x + 1, x + 2, b.y + 1, b.y + b.h - 1);
          gapOk.set(t.inkW, ok);
        }
        if (!ok) continue;
        tried = true;
        const ox = b.x + 1 - t.pad, oy = b.y + 1 - t.pad;
        // If the blob is taller than the word it has merged with something taller; the word's top is then lower.
        const dyMax = inkH > t.inkH + 1 ? 4 : 1;
        for (let dy = -1; dy <= dyMax; dy++) {
          for (let dx = -1; dx <= 2; dx++) {
            const s = scoreAt(gray, w, h, t, ox + dx, oy + dy);
            if (s > groupBest) groupBest = s;
            if (s > (best ? best.score : threshold)) {
              best = { x: ox + dx + t.pad, y: oy + dy + t.pad, w: t.inkW, h: t.inkH, word: t.word, size: t.size, weight: t.weight, score: s, t };
            }
          }
        }
      }
    }
    if (!best) continue;
    const { t, ...hit } = best;
    hit.weak = weakestPart(gray, w, t, hit.x - t.pad, hit.y - t.pad);
    if (hit.weak >= partThreshold && standsAlone(gray, w, h, bg, hit, hit.size * scale)) hits.push(hit);
  }
  return hits;
}

export function decodeTemplates(list) {
  return list.map((t) => {
    const bin = atob(t.b64);
    const data = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
    return prepareTemplate({ word: t.word, size: t.size, weight: t.weight, w: t.w, h: t.h, pad: t.pad, data });
  });
}
