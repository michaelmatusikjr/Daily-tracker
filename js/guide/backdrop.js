// Guide: what moves behind the cards in each look, and the look's big entrance the first time it shows after a launch. Styles: css/guide-motion.css.
import { h } from '../ui.js';
import { still } from './motion.js';

const PARTS = { fields: 3, bento: 3, editorial: 2, talk: 8, orbit: 12 }, COVER = { fields: 7, bento: 6, editorial: 1, talk: 1, orbit: 1 };
const COVER_MS = 1200, ENTER_MS = 2600;
const seen = new Map(); // look -> when its entrance began
const skipped = new Set();

const parts = (cls, n) => h(`div.${cls}`, { 'aria-hidden': 'true' }, Array.from({ length: n }, (_, i) => h('i', { style: { '--i': i } })));

/** A repaint (a sync, a check-off) builds the page again: `--in` lets the entrance go on from where it was. */
export function backdrop(root, look) {
  root.prepend(parts('gd-bg', PARTS[look]));
  if (still()) return;
  const now = performance.now();
  if (!seen.has(look)) seen.set(look, now);
  const gone = now - seen.get(look);
  if (gone >= ENTER_MS) return;
  root.style.setProperty('--in', `${-Math.round(gone)}ms`);
  root.classList.add('bg-in');
  setTimeout(() => root.classList.remove('bg-in'), ENTER_MS - gone);
  if (gone >= COVER_MS || skipped.has(look)) return;
  const cover = parts('gd-enter', COVER[look]);
  // It takes the tap itself, so nothing unseen is pressed.
  cover.addEventListener('click', () => { skipped.add(look); cover.remove(); });
  setTimeout(() => cover.remove(), COVER_MS - gone);
  root.append(cover);
}
