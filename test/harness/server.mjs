// Serves the harness page and saves what it posts back, so the eye can be tested
// against text that a real browser rendered.
//
//   node test/harness/server.mjs [outDir]
//   open http://feed.localhost:8377/  →  the page posts templates.json and scene.json
//   open http://grid.localhost:8377/  →  a second layout: card grid, label at the bottom
//   open http://virtual.localhost:8377/  →  a feed that keeps its own heights (does the screen stay still?)
//   open http://column.localhost:8377/  →  a post's own page, laid out the way Reddit lays one out
//   open http://shop.localhost:8377/  →  a shop's products, laid out the way Skroutz lays them out
//   screenshot that page at 1:1  →  node test/harness/check.mjs <outDir> <screenshot>
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, dirname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = process.argv[2] || join(root, 'test', 'harness', 'out');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };

createServer(async (req, res) => {
  try {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (req.method === 'POST' && /^\/save\/[\w.-]+$/.test(path)) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      await mkdir(out, { recursive: true });
      await writeFile(join(out, path.slice('/save/'.length)), Buffer.concat(chunks));
      res.writeHead(204).end();
      return;
    }
    // One layout per host name, so each gets its own filters:
    //   http://feed.localhost:8377/, http://grid.localhost:8377/, http://virtual.localhost:8377/
    //   http://column.localhost:8377/ and http://shop.localhost:8377/
    const host = req.headers.host || '';
    const home = /^grid\./.test(host) ? '/test/harness/grid.html' : /^virtual\./.test(host) ? '/test/harness/virtual.html'
      : /^column\./.test(host) ? '/test/harness/column.html' : /^shop\./.test(host) ? '/test/harness/shop.html' : '/test/harness/index.html';
    const file = path === '/' ? home : path;
    if (file.includes('..')) throw new Error('bad path');
    const body = await readFile(join(root, file));
    res.writeHead(200, { 'content-type': types[file.slice(file.lastIndexOf('.'))] || 'application/octet-stream', 'cache-control': 'no-store' }).end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
}).listen(8377, '127.0.0.1', () => console.log(`harness on http://feed.localhost:8377/ and http://grid.localhost:8377/  →  ${out}`));
