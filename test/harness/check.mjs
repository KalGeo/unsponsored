// Runs the eye on a screenshot of the harness page and compares with the answers
// the page saved.
//
//   node test/harness/check.mjs <outDir> <screenshot> [--name=grid] [--threshold=0.5] [--offset=x,y] [--scale=1]
//
// --name:   which page's answers to use: none for the feed, "grid" for the card grid.
//
// --offset: where the screenshot's top-left corner is in the viewport (CSS px), when it is a crop.
// --scale:  image pixels per CSS pixel; defaults to image width / viewport width.
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { look, decodeTemplates } from '../../src/matcher.js';

const args = process.argv.slice(2);
const [dir, shot] = args.filter((a) => !a.startsWith('--'));
const opt = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => a.slice(2).split('=')));
if (!dir || !shot) { console.error('usage: check.mjs <outDir> <screenshot> [--threshold=] [--offset=x,y] [--scale=]'); process.exit(2); }
const thr = opt.threshold;
const [offX, offY] = (opt.offset || '0,0').split(',').map(Number);

const suffix = opt.name ? `-${opt.name}` : '';
const scene = JSON.parse(await readFile(join(dir, `scene${suffix}.json`), 'utf8'));
const tpl = JSON.parse(await readFile(join(dir, `templates${suffix}.json`), 'utf8'));
const templates = decodeTemplates(tpl.list);

// Decode with Pillow: 8 bytes of width/height, then one grey byte per pixel.
const raw = execFileSync('python3', ['-I', '-c', `
import sys, struct
from PIL import Image
im = Image.open(sys.argv[1]).convert('L')
sys.stdout.buffer.write(struct.pack('<II', *im.size) + im.tobytes())`, shot], { maxBuffer: 1 << 28 });
const w = raw.readUInt32LE(0), h = raw.readUInt32LE(4);
const gray = new Uint8Array(raw.buffer, raw.byteOffset + 8, w * h);

const scale = opt.scale ? +opt.scale : w / scene.vw;
console.log(`image ${w}x${h}, viewport ${scene.vw}x${scene.vh}, image scale ${scale.toFixed(3)}, templates at ${tpl.scale} (${templates.length})`);

const t0 = performance.now();
const hits = look(gray, w, h, templates, { threshold: thr ? +thr : 0.5, partThreshold: -1, scale, gap: Math.max(2, Math.round(3 * scale)) });
console.log(`look: ${Math.round(performance.now() - t0)} ms, ${hits.length} candidate(s) above ${thr || 0.5}`);

const used = new Set();
let missed = 0;
for (const t of scene.truth) {
  const cx = ((t.rect.left + t.rect.right) / 2 - offX) * scale, cy = ((t.rect.top + t.rect.bottom) / 2 - offY) * scale;
  const hit = hits.filter((m) => m.word === t.word && Math.abs(m.x + m.w / 2 - cx) < 10 * scale && Math.abs(m.y + m.h / 2 - cy) < 8 * scale)
    .sort((a, b) => b.score - a.score)[0];
  if (hit) {
    used.add(hit);
    console.log(`  label  "${t.word}" @${Math.round(cx)},${Math.round(cy)}  score ${hit.score.toFixed(3)}  weakest part ${hit.weak.toFixed(3)}  as ${hit.size}px/${hit.weight}`);
  } else {
    missed++;
    console.log(`  MISSED "${t.word}" @${Math.round(cx)},${Math.round(cy)}`);
  }
}
const others = hits.filter((m) => !used.has(m)).sort((a, b) => b.score - a.score);
for (const m of others.slice(0, 12)) {
  console.log(`  other  "${m.word}" @${m.x},${m.y}  score ${m.score.toFixed(3)}  weakest part ${m.weak.toFixed(3)}  as ${m.size}px/${m.weight}`);
}
const worstLabel = Math.min(...[...used].map((m) => m.score));
const bestOther = others.length ? others[0].score : 0;
console.log(`labels found ${used.size}/${scene.truth.length}; weakest label ${used.size ? worstLabel.toFixed(3) : '-'}; strongest non-label ${bestOther.toFixed(3)}`);
console.log(`reader (in page): ${JSON.stringify(scene.reader)}`);
process.exit(missed ? 1 : 0);
