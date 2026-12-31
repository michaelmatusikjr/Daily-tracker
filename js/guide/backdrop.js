// Guide: what moves behind the cards in each look, and when its opening animation plays. Styles: css/guide-motion.css.
import { h } from '../ui.js';
import { still } from './motion.js';
import { enter, COVER_MS } from './entrance.js';

const PARTS = { fields: 3, bento: 3, editorial: 2, talk: 8, orbit: 12 };
const ENTER_MS = 2600;
const seen = new Map(); // look -> when its opening began; 0 once it is over

const parts = (cls, n) => h(`div.${cls}`, { 'aria-hidden': 'true' }, Array.from({ length: n }, (_, i) => h('i', { style: { '--i': i } })));
/** A look that was just picked opens again. */
export const replay = (look) => seen.delete(look);

/**
 * The opening plays only on the start screen, once per launch and look. A repaint (a sync, a check-off) builds the page again: it goes on
 * from where it was. Returns what lays it out once the page is on screen (true: it brings in the cards too), or null.
 */
export function backdrop(root, look, start) {
  root.prepend(parts('gd-bg', PARTS[look]));
  if (still()) return null;
  const now = performance.now();
  if (!start) seen.set(look, 0);
  else if (!seen.has(look)) seen.set(look, now);
  const gone = seen.get(look) ? now - seen.get(look) : Infinity;
  if (gone >= ENTER_MS) return null;
  root.style.setProperty('--in', `${-Math.round(gone)}ms`);
  root.classList.add('bg-in');
  setTimeout(() => root.classList.remove('bg-in'), ENTER_MS - gone);
  if (gone >= COVER_MS[look]) return null;
  const cover = parts('gd-enter', 1);
  // It takes the tap itself, so nothing unseen is pressed.
  cover.addEventListener('click', () => { seen.set(look, 0); cover.remove(); for (const a of root.getAnimations({ subtree: true })) if (Number.isFinite(a.effect.getComputedTiming().endTime)) a.finish(); });
  setTimeout(() => cover.remove(), COVER_MS[look] - gone);
  root.append(cover);
  return (scene) => {
    const own = enter(root, scene, look, cover, gone);
    if (!own) { cover.classList.add('plain'); setTimeout(() => cover.remove(), COVER_MS.talk - gone); }
    return own;
  };
}
