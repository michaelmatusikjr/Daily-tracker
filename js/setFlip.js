// The workout screen turns over when the set changes.
import { reducedMotion } from './ui.js';

const MS = 1000, CALM_MS = 300;
let stop = null;

/** Ends a flip in progress at once (the screen closes, or the next one starts). */
export function endFlip() { stop?.(); }

/**
 * change() repaints `root` for the new set. A copy of the old screen turns away while the live one comes round;
 * each face turns on its own (no shared 3D parent), so `root` stays where it is in the page and keeps focus and its timers.
 */
export function flipTo(root, change, { back = false } = {}) {
  endFlip();
  const old = root.cloneNode(true);
  old.classList.add('aw-side');
  old.inert = true;
  old.setAttribute('aria-hidden', 'true');
  old.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id')); // the barbell's gradients then resolve to the live drawing
  old.querySelectorAll('[aria-live]').forEach((el) => el.removeAttribute('aria-live'));
  change();
  const calm = reducedMotion();
  const floor = document.createElement('div'); // hides the page behind the screen while it is off its edges
  floor.className = 'aw-floor';
  if (!calm) { root.before(floor); root.classList.add('turning'); old.classList.add('turning'); }
  root.after(old);
  const dir = back ? -1 : 1;
  const at = (scale, deg) => ({ transform: `perspective(1300px) scale(${scale}) rotateY(${deg * dir}deg)` });
  const turn = (from) => [
    { ...at(1, from), easing: 'cubic-bezier(.3, 0, .3, 1)' },
    { ...at(.84, from + 8), offset: .22, easing: 'cubic-bezier(.5, 0, .3, 1)' },
    { ...at(.84, from + 180), offset: .78, easing: 'cubic-bezier(.4, 0, .2, 1)' },
    at(1, from + 180)];
  const runs = calm
    ? [old.animate([{ opacity: 1 }, { opacity: 0 }], { duration: CALM_MS, fill: 'forwards' })]
    : [old.animate(turn(0), { duration: MS, fill: 'forwards' }), root.animate(turn(-180), { duration: MS })];
  const end = () => {
    if (stop !== end) return;
    stop = null;
    runs.forEach((r) => r.cancel());
    old.remove(); floor.remove(); root.classList.remove('turning');
  };
  stop = end;
  runs[0].finished.then(end, () => { /* cancelled by end() */ });
}
