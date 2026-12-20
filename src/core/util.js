/** Clamp x into [a,b]. */ export const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
/** Linear interpolation. */ export const lerp = (a, b, t) => a + (b - a) * t;
/** Sum of array (optionally mapped). */ export const sum = (arr, f = x => x) => arr.reduce((s, x) => s + f(x), 0);
/** Average of array (optionally mapped). */ export const avg = (arr, f = x => x) => (arr.length ? sum(arr, f) / arr.length : 0);
/** Non-mutating sort by key fn (desc=true for descending). */
export const sortBy = (arr, f, desc = false) => [...arr].sort((a, b) => (desc ? f(b) - f(a) : f(a) - f(b)));
/** Group array into object of arrays by key fn. */
export const groupBy = (arr, f) => arr.reduce((o, x) => { const k = f(x); (o[k] ||= []).push(x); return o; }, {});
/** Format euros: €1.2M / €350K / €900. */
export function fmtMoney(n) {
  const neg = n < 0; n = Math.abs(n);
  const s = n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'K' : String(Math.round(n));
  return (neg ? '-€' : '€') + s;
}
/** Allocate next id of a kind from G.nextIds. */
export function uid(G, kind) { const v = G.nextIds[kind]++; return kind === 'manager' ? 'm' + v : v; }
/** Pick top n by key fn. */ export const topN = (arr, n, f) => sortBy(arr, f, true).slice(0, n);
