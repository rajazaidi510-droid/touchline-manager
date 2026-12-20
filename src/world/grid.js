// Week grid shared by calendar/cups/europe (leaf module, no imports besides date helpers). Owner: WORLD
import { addDays, nextDow } from '../core/date.js';

/** Weeks (k) whose Monday starts an international window (Sep, Oct, Nov, Mar). */
export const INTL_WEEKS = [0, 5, 10, 28];
/** Weeks (k) used by UEFA competitions (UCL Tue/Wed, UEL/UECL Thu). */
export const EURO_WEEKS = [1, 3, 6, 8, 11, 13, 19, 20, 23, 24, 26, 27, 30, 31, 33, 34];
/** Last week of the domestic league season (final weekend). */
export const LAST_LEAGUE_WEEK = 35;
/** Base Monday for a season: first Monday on/after 7 Sep. */
export const base = season => nextDow(`${season}-09-07`, 1);
/** Date of weekday offset d (0=Mon..6=Sun) in week k of a season. */
export const wk = (season, k, d = 0) => addDays(base(season), 7 * k + d);
