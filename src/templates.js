// Renders the label words the way the page would paint them, so the eye knows
// what to look for. Drawn on a canvas in the page's own document, which means the
// page's fonts — including any web font the site switches to — are used as-is.
(() => {
  const U = (globalThis.Unsponsored ||= {});

  const ANY_SIZE = [11, 12, 13, 14, 15, 16, 17, 18];   // CSS px, for a filter that does not say
  const WEIGHTS = [400, 600, 700];
  const SHIFT_X = [0, 0.25, 0.5, 0.75];        // sub-pixel positions change the anti-aliasing
  const SHIFT_Y = [0, 0.5];
  const RENDERINGS = ['auto', 'geometricPrecision'];
  const PAD = 2;
  const INK = 60;

  function b64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  }

  U.templates = {
    // The font sizes to draw a label at, from the filters that name it: one either
    // side of each size the label was seen at, or the usual range when any of them
    // does not say.
    sizes(filters) {
      if (filters.some((f) => !f.sizes || !f.sizes.length)) return ANY_SIZE;
      const set = new Set();
      for (const f of filters) for (const s of f.sizes) for (const d of [-1, 0, 1]) set.add(s + d);
      return [...set].sort((a, b) => a - b);
    },

    // specs: [{ word, sizes, weights?, family?, italic?, spacing?, light? }]. The
    // optional fields say how the label's own element paints it; without them the
    // page's body font and the usual weights are tried. light: the letters are light
    // on a darker ground, which anti-aliases them otherwise (reader.js, light), so the
    // word is drawn so too; the template is the same either way: how far each pixel
    // is from the ground.
    // scale: device pixels per CSS pixel in the screenshot.
    build(specs, scale, family) {
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const list = [];
      const seen = new Set();

      for (const spec of specs) {
        const { word, sizes } = spec;
        const spacing = `${(spec.spacing || 0) * scale}px`;
        const [ground, ink] = spec.light ? ['#000', '#fff'] : ['#fff', '#000'];
        const away = spec.light ? (v) => v : (v) => 255 - v;   // a pixel's distance from the ground
        for (const size of sizes) {
          for (const weight of spec.weights || WEIGHTS) {
            const px = size * scale;
            const font = `${spec.italic ? 'italic ' : ''}${weight} ${px}px ${spec.family || family}`;
            ctx.font = font;
            if ('letterSpacing' in ctx) ctx.letterSpacing = spacing;
            const cw = Math.ceil(ctx.measureText(word).width) + 16;
            const ch = Math.ceil(px * 2) + 12;
            if (canvas.width < cw || canvas.height < ch) {
              canvas.width = Math.max(canvas.width, cw);
              canvas.height = Math.max(canvas.height, ch);
            }
            const base = Math.round(px * 1.4) + 4;

            for (const rendering of RENDERINGS) {
              for (const fx of SHIFT_X) {
                for (const fy of SHIFT_Y) {
                  ctx.fillStyle = ground;
                  ctx.fillRect(0, 0, cw, ch);
                  ctx.font = font;
                  if ('letterSpacing' in ctx) ctx.letterSpacing = spacing;
                  ctx.textRendering = rendering;
                  ctx.textBaseline = 'alphabetic';
                  ctx.fillStyle = ink;
                  ctx.fillText(word, 8 + fx, base + fy);
                  const img = ctx.getImageData(0, 0, cw, ch).data;

                  let x0 = cw, y0 = ch, x1 = -1, y1 = -1;
                  for (let y = 0; y < ch; y++) {
                    for (let x = 0; x < cw; x++) {
                      if (away(img[(y * cw + x) * 4 + 1]) > INK) {
                        if (x < x0) x0 = x;
                        if (x > x1) x1 = x;
                        if (y < y0) y0 = y;
                        if (y > y1) y1 = y;
                      }
                    }
                  }
                  if (x1 < 0) continue;
                  const w = x1 - x0 + 1 + 2 * PAD, h = y1 - y0 + 1 + 2 * PAD;
                  const data = new Uint8Array(w * h);
                  for (let y = 0; y < h; y++) {
                    for (let x = 0; x < w; x++) {
                      const sx = x0 - PAD + x, sy = y0 - PAD + y;
                      if (sx < 0 || sy < 0 || sx >= cw || sy >= ch) continue;
                      data[y * w + x] = away(img[(sy * cw + sx) * 4 + 1]);
                    }
                  }
                  const enc = b64(data);
                  const id = `${word}|${w}|${h}|${enc}`;
                  if (seen.has(id)) continue;
                  seen.add(id);
                  list.push({ word, size, weight, w, h, pad: PAD, b64: enc });
                }
              }
            }
          }
        }
      }
      return { key: U.templates.key(specs, scale, family), scale, list };
    },

    key(specs, scale, family) {
      const one = (s) => [s.word, s.sizes.join('.'), (s.weights || []).join('.'), s.family || '', s.italic ? 'i' : '', s.spacing || 0, s.light ? 'l' : ''].join(':');
      return `${scale.toFixed(3)}|${family}|${specs.map(one).join(',')}`;
    },
  };
})();
