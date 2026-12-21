// Inline SVG stroke icon set (24x24 viewBox). No emoji in the chrome.
const P = {
  home: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v9.5h13V10"/><path d="M10 19.5v-5h4v5"/>',
  shirt: '<path d="M8 4 3 7l2 4 3-1.5V20h8V9.5L19 11l2-4-5-3c-.6 1.4-2 2.2-4 2.2S8.6 5.4 8 4Z"/>',
  clipboard: '<rect x="5" y="4.5" width="14" height="16.5" rx="2"/><path d="M9 4.5V3h6v1.5"/><path d="M8.5 11h7M8.5 14.5h7M8.5 18h4"/>',
  swap: '<path d="M4 8h14l-3-3M20 16H6l3 3"/>',
  inbox: '<path d="M4 13.5 6.5 5h11L20 13.5V19H4Z"/><path d="M4 13.5h4.5l1 2.5h5l1-2.5H20"/>',
  bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15Z"/><path d="M10 21h4"/>',
  trophy: '<path d="M8 4h8v6a4 4 0 0 1-8 0Z"/><path d="M8 6H4.5c0 3 1.5 4.5 3.5 4.5M16 6h3.5c0 3-1.5 4.5-3.5 4.5"/><path d="M12 14v3.5M8.5 20.5h7l-.5-3h-6Z"/>',
  euro: '<path d="M17.5 6.5A7 7 0 1 0 17.5 17.5"/><path d="M4.5 10.5h9M4.5 13.5h9"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M18.4 5.6l-1.8 1.8M7.4 16.6l-1.8 1.8"/>',
  more: '<circle cx="5.5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="18.5" cy="12" r="1.4"/>',
  cross: '<path d="M9 4h6v5h5v6h-5v5H9v-5H4V9h5Z"/>',
  card: '<rect x="7" y="4" width="10" height="16" rx="1.5"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  ball: '<circle cx="12" cy="12" r="8.5"/><path d="m12 8 3.5 2.5-1.3 4h-4.4l-1.3-4Z"/><path d="M12 8V3.5M15.5 10.5l4-1.2M14.2 14.5l2.5 3.2M9.8 14.5l-2.5 3.2M8.5 10.5l-4-1.2"/>',
  star: '<path d="m12 4 2.5 5.2 5.5.8-4 4 1 5.6L12 16.9 7 19.6l1-5.6-4-4 5.5-.8Z"/>',
  starFill: '<path d="m12 4 2.5 5.2 5.5.8-4 4 1 5.6L12 16.9 7 19.6l1-5.6-4-4 5.5-.8Z" fill="currentColor"/>',
  chev: '<path d="m9 5 7 7-7 7"/>',
  back: '<path d="m15 5-7 7 7 7"/>',
  filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
  users: '<circle cx="9" cy="9" r="3.2"/><path d="M3.5 19c0-3 2.5-5 5.5-5s5.5 2 5.5 5"/><path d="M16 6.2a3 3 0 0 1 0 5.6M17.5 14.3c2 .6 3 2.3 3 4.7"/>',
  chart: '<path d="M4 20V4M4 20h16"/><path d="M8 16v-4M12 16V8M16 16v-6"/>',
  compare: '<path d="M8 4v16M16 4v16M4 8h8M12 16h8"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  play: '<path d="m8 5 11 7-11 7Z" fill="currentColor"/>',
  user: '<circle cx="12" cy="8" r="3.6"/><path d="M4.5 20c.6-4 3.6-6 7.5-6s6.9 2 7.5 6"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  whistle: '<circle cx="9" cy="14.5" r="5"/><path d="M14 11h7M9 9.5V5"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8v.1"/>',
};
/** SVG icon element. name from the set above, size in px. */
export function icon(name, size = 20, cls = '') {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', size); s.setAttribute('height', size);
  s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '1.7');
  s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); s.setAttribute('aria-hidden', 'true');
  s.setAttribute('class', 'ico ' + cls);
  s.innerHTML = P[name] || P.info;
  return s;
}
export const ICON_NAMES = Object.keys(P);
