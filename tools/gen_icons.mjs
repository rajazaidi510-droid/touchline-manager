// Generates icons/icon-192.png, icon-512.png, icon-maskable-512.png (no dependencies, zlib only).
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
const out = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'icons');
fs.mkdirSync(out, { recursive: true });
const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc = b => { let c = -1; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
function png(size, maskable) {
  const px = Buffer.alloc(size * size * 4);
  const s = size, pad = maskable ? 0 : s * 0.0, cx = s / 2, cy = s / 2;
  for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
    const i = (y * s + x) * 4;
    // rounded square background (full bleed when maskable)
    const r = maskable ? 0 : s * 0.22, dx = Math.max(Math.abs(x - cx) - (cx - r), 0), dy = Math.max(Math.abs(y - cy) - (cy - r), 0);
    const inside = maskable || Math.hypot(dx, dy) <= r;
    if (!inside) { px[i + 3] = 0; continue; }
    // dark green gradient pitch
    const t = y / s; let R = 16 + 10 * t, Gc = 70 + 40 * t, B = 40 + 14 * t;
    const k = maskable ? 0.7 : 1; // content scale (safe zone)
    const u = (x - cx) / (cx * k), v = (y - cy) / (cy * k);
    const stripe = Math.floor((y / s) * 8) % 2; if (stripe) { R += 6; Gc += 10; B += 4; }
    const line = (d, w) => Math.abs(d) < w;
    const w = 0.035 / 1;
    let white = false;
    if (Math.abs(u) < 0.78 && Math.abs(v) < 0.78) {
      if (line(Math.abs(u) - 0.78, w) && Math.abs(v) <= 0.78 + w || line(Math.abs(v) - 0.78, w) && Math.abs(u) <= 0.78 + w) white = true; // border
      if (line(v, w) && Math.abs(u) < 0.78) white = true; // halfway
      if (line(Math.hypot(u, v) - 0.27, w)) white = true; // centre circle
      if (Math.hypot(u, v) < 0.06) white = true; // spot
    }
    // ball
    const bx = u - 0.0, by = v - 0.0;
    if (white) { R = 235; Gc = 245; B = 238; }
    px[i] = R; px[i + 1] = Gc; px[i + 2] = B; px[i + 3] = 255;
    // accent "T" mark
    const tw = 0.1;
    if ((Math.abs(u) < 0.34 && v > -0.52 && v < -0.52 + tw * 1.6) || (Math.abs(u) < tw * 0.8 && v > -0.52 && v < 0.5)) { px[i] = 46; px[i + 1] = 204; px[i + 2] = 113; }
  }
  const raw = Buffer.alloc((s * 4 + 1) * s);
  for (let y = 0; y < s; y++) { raw[y * (s * 4 + 1)] = 0; px.copy(raw, y * (s * 4 + 1) + 1, y * s * 4, (y + 1) * s * 4); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(s, 0); ihdr.writeUInt32BE(s, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
fs.writeFileSync(path.join(out, 'icon-192.png'), png(192, false));
fs.writeFileSync(path.join(out, 'icon-512.png'), png(512, false));
fs.writeFileSync(path.join(out, 'icon-maskable-512.png'), png(512, true));
fs.writeFileSync(path.join(out, 'icon.svg'), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="#12562c"/><g fill="none" stroke="#ebf5ee" stroke-width="12"><rect x="64" y="64" width="384" height="384" rx="4"/><path d="M64 256h384"/><circle cx="256" cy="256" r="70"/></g><path d="M170 130h172v44h-64v220h-44V174h-64z" fill="#2ecc71"/></svg>`);
console.log('icons written');
