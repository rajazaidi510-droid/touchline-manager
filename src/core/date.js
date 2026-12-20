// ISO date helpers (UTC based, YYYY-MM-DD strings).
const toD = d => new Date(d + 'T00:00:00Z');
const toS = dt => dt.toISOString().slice(0, 10);
/** Add n days. */ export const addDays = (d, n) => { const x = toD(d); x.setUTCDate(x.getUTCDate() + n); return toS(x); };
/** Days from a to b (b - a). */ export const diffDays = (a, b) => Math.round((toD(b) - toD(a)) / 86400000);
/** Day of week 0=Sun..6=Sat. */ export const dow = d => toD(d).getUTCDay();
/** Compare ISO dates. */ export const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
/** Age in whole years on a date. */
export function age(born, on) {
  const [by, bm, bd] = born.split('-').map(Number), [y, m, d] = on.split('-').map(Number);
  return y - by - ((m < bm || (m === bm && d < bd)) ? 1 : 0);
}
/** Age as a fraction of years. */ export const ageExact = (born, on) => diffDays(born, on) / 365.25;
/** Next date (>= d) that falls on weekday w. */ export const nextDow = (d, w) => addDays(d, (w - dow(d) + 7) % 7);
/** Season start-year for a date (season runs Jul 1 - Jun 30). */ export const seasonOf = d => { const [y, m] = d.split('-').map(Number); return m >= 7 ? y : y - 1; };
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const DAYS = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
/** Pretty date: "Sat 15 Aug 2026". */
export const fmt = d => { const x = toD(d); return `${DAYS[x.getUTCDay()]} ${x.getUTCDate()} ${MONTHS[x.getUTCMonth()]} ${x.getUTCFullYear()}`; };
/** Short date: "15 Aug". */ export const fmtShort = d => { const x = toD(d); return `${x.getUTCDate()} ${MONTHS[x.getUTCMonth()]}`; };
/** Date of month helpers. */ export const dayOfMonth = d => +d.slice(8, 10);
export const month = d => +d.slice(5, 7);
