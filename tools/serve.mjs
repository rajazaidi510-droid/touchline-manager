// Tiny static server. Usage: node tools/serve.mjs [port] [--base=/sub/]  (default port 8080)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const port = +(process.argv.find(a => /^\d+$/.test(a)) || process.env.PORT || 8080);
const base = (process.argv.find(a => a.startsWith('--base=')) || '').slice(7).replace(/\/$/, '');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
export function serve(p = port) {
  const srv = http.createServer((req, res) => {
    let u = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (base) { if (!u.startsWith(base)) { res.writeHead(404); return res.end('not found'); } u = u.slice(base.length) || '/'; }
    if (u.endsWith('/')) u += 'index.html';
    const f = path.join(root, path.normalize(u));
    if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(f).pipe(res);
  });
  return new Promise(r => srv.listen(p, () => r(srv)));
}
if (import.meta.url === 'file://' + process.argv[1]) serve().then(() => console.log(`Touchline Manager on http://localhost:${port}${base}/`));
