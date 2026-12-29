// Going back with a sheet open closes that sheet and leaves the page under it (docs/logic-rules.md › Going back).
import { topSheet } from './ui.js';

// Every history entry carries its place in the row, so a step back is told from a new page.
let at = 0, shown = '', away = '', returning = false, swallow = false;
const note = () => { shown = location.hash; };

/** The page being shown: during the step back and forth it is still the one under the sheet. */
export const hashNow = () => (returning ? shown : location.hash);

/** Changes the address of this page without a new entry. */
export function swapHash(url) {
  try { history.replaceState({ ...history.state, i: at }, '', url); note(); return true; } catch { return false; }
}

export function initBack() {
  if (Number.isInteger(history.state?.i)) at = history.state.i;
  swapHash(location.href);
  window.addEventListener('popstate', (e) => {
    const i = e.state?.i;
    if (!Number.isInteger(i)) return; // a new page: hashStep takes it
    if (returning && i === at) {
      returning = false;
      swallow = away !== location.hash;
      topSheet()?.leave();
      return;
    }
    if (returning || (i < at && topSheet())) {
      returning = true; away = location.hash;
      history.go(at - i); // to the page again, then the sheet closes
      return;
    }
    at = i; note();
  });
}

/** For each hashchange: true when it is part of a step back that only closes a sheet. */
export function hashStep() {
  if (returning) return true;
  if (swallow) { swallow = false; return true; }
  if (!Number.isInteger(history.state?.i)) { at++; swapHash(location.href); }
  note();
  return false;
}
