// Yearly and 2nd or last Tuesday repeats.
import { daysInMonth, dow, fmt } from './dates.js';

const dayOf = (k) => Number(k.slice(8));
const monthDays = (k) => daysInMonth(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1);
export const LAST = -1;
/** Which of its weekdays day `k` is that month, 1 to 5. */
export const nthOf = (k) => Math.ceil(dayOf(k) / 7);
export const isLast = (k) => dayOf(k) + 7 > monthDays(k);
/** The `nth` a repeat keeps when its date is `k`: a 5th one exists only some months, so it is the last. */
export const fitNth = (k, nth) => ((nth === LAST && isLast(k)) || nthOf(k) > 4 ? LAST : nthOf(k));
export const nthDayOn = (start, nth, k) => dow(k) === dow(start) && (nth === LAST ? isLast(k) : nthOf(k) === nth);
/** Feb 29 falls on Feb 28 in the other years. */
export const yearlyOn = (start, k) => k.slice(5) === start.slice(5) || (start.slice(5) === '02-29' && k.slice(5) === '02-28' && monthDays(k) === 28);

const ORD = { 1: '1st', 2: '2nd', 3: '3rd', 4: '4th', [LAST]: 'last' };
export const nthText = (k, nth) => `${ORD[nth]} ${fmt(k, { weekday: 'long' })}`;
export const dateText = (k) => fmt(k, { month: 'short', day: 'numeric' });
export const ordinal = (n) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
