// Seeded RNG (mulberry32). All game randomness goes through R so saves are reproducible.
let s = 0x9e3779b9 >>> 0;
let spare = null;
/** Core 32-bit generator step, returns [0,1). */
function next() {
  s = (s + 0x6D2B79F5) >>> 0;
  let t = s;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export const R = {
  /** Seed the generator. */
  seed(n) { s = (n >>> 0) || 1; spare = null; },
  next,
  /** Integer in [a,b] inclusive. */
  int(a, b) { return a + Math.floor(next() * (b - a + 1)); },
  /** Float in [a,b). */
  float(a, b) { return a + next() * (b - a); },
  /** Normal distribution sample. */
  normal(mean = 0, sd = 1) {
    if (spare !== null) { const v = spare; spare = null; return mean + sd * v; }
    let u = 0, v = 0; while (u === 0) u = next(); v = next();
    const m = Math.sqrt(-2 * Math.log(u)); spare = m * Math.sin(2 * Math.PI * v);
    return mean + sd * m * Math.cos(2 * Math.PI * v);
  },
  /** True with probability p. */
  chance(p) { return next() < p; },
  /** Random element. */
  pick(arr) { return arr[Math.floor(next() * arr.length)]; },
  /** Weighted pick; weightFn(item) >= 0. */
  weighted(items, weightFn) {
    let tot = 0; const w = items.map(i => { const x = Math.max(0, weightFn(i)); tot += x; return x; });
    if (tot <= 0) return items[Math.floor(next() * items.length)];
    let r = next() * tot; for (let i = 0; i < items.length; i++) { r -= w[i]; if (r <= 0) return items[i]; }
    return items[items.length - 1];
  },
  /** In-place Fisher-Yates shuffle, returns arr. */
  shuffle(arr) { for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; } return arr; },
  /** Poisson sample. */
  poisson(lambda) { const L = Math.exp(-lambda); let k = 0, p = 1; do { k++; p *= next(); } while (p > L); return k - 1; },
  getState() { return s; },
  setState(v) { s = v >>> 0; spare = null; },
};
/** Deterministic hash -> [0,1) for stable per-entity randomness (e.g. hidden potential). */
export function hash01(...parts) {
  let h = 2166136261 >>> 0;
  const str = parts.join('|');
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  h ^= h >>> 13; h = Math.imul(h, 0x5bd1e995); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}
