// The workout screen moves to another set: announced the first time, a flip after.
import { h, reducedMotion } from './ui.js';

const MS = 1000, CALM_MS = 300;
let stop = null;

export function endFlip() { stop?.(); }

function copyOf(root) {
  const old = root.cloneNode(true);
  old.classList.add('aw-side');
  old.inert = true;
  old.setAttribute('aria-hidden', 'true');
  old.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
  old.querySelectorAll('[aria-live]').forEach((el) => el.removeAttribute('aria-live'));
  return old;
}

// change() repaints `root`. A copy of the old screen turns away, so `root` itself never moves in the page and keeps focus.
export function flipTo(root, change, { back = false } = {}) {
  endFlip();
  const old = copyOf(root);
  change();
  const calm = reducedMotion();
  const floor = document.createElement('div');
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
  runs[0].finished.then(end, () => { });
}

const LEAVE = 1750, TOTAL = 2300;
// Every part has the same start (delays, no chaining), so a tap can move all of it to the way out. The live region reads the set out.
export function announceSet(root, change, { warm, title, reps, weight, first = false }) {
  endFlip();
  const old = first ? null : copyOf(root);
  change();
  const calm = reducedMotion();
  const say = [h('p.hero-set', title), h(`p.hero-num${reps > 99 ? '.long' : ''}`, String(reps)), h('p.hero-reps', reps === 1 ? 'rep' : 'reps'), h('p.hero-weight', weight)];
  const hero = h(`div.aw-hero${warm ? '.warm' : ''}`, { 'aria-hidden': 'true' }, say);
  root.after(hero);
  if (old) hero.after(old);
  const floor = h('div.aw-floor');
  if (!calm) root.before(floor);
  const runs = [];
  const go = (el, frames, from, to, easing = 'ease') => { runs.push(el.animate(frames, { delay: from, duration: to - from, easing, fill: 'both' })); };
  if (calm) {
    if (old) go(old, [{ opacity: 1 }, { opacity: 0 }], 0, 300);
    go(hero, [{ opacity: 1 }, { opacity: 0 }], LEAVE, TOTAL - 250);
  } else {
    const out = 'cubic-bezier(.5, 0, .75, 0)', land = 'cubic-bezier(.2, .9, .25, 1)';
    if (old) go(old, [{ transform: 'none', opacity: 1, borderRadius: '0' }, { transform: 'scale(.72)', opacity: 0, borderRadius: '60px' }], 0, 340, 'cubic-bezier(.4, 0, .7, .4)');
    const enter = [
      [{ transform: 'translateY(-70px)', opacity: 0 }, { transform: 'none', opacity: 1 }],
      [{ transform: 'scale(2.6)', opacity: 0 }, { transform: 'scale(.93)', opacity: 1, offset: .62 }, { transform: 'none', opacity: 1 }],
      [{ transform: 'translateY(70px)', opacity: 0 }, { transform: 'none', opacity: 1 }],
      [{ transform: 'translateY(50px)', opacity: 0 }, { transform: 'none', opacity: 1 }]];
    const at = [180, 330, 560, 680];
    say.forEach((el, i) => go(el, enter[i], at[i], at[i] + 420, land));
    go(root, [{ transform: 'scale(.86)' }, { transform: 'none' }], LEAVE, TOTAL, land);
    go(hero, [{ transform: 'none', borderRadius: '0' }, { transform: 'translateY(-101%)', borderRadius: '0 0 60px 60px' }], LEAVE, TOTAL, out);
  }
  const born = Date.now();
  hero.addEventListener('click', () => { if (Date.now() - born > 350) runs.forEach((r) => { r.currentTime = Math.max(Number(r.currentTime) || 0, LEAVE); }); });
  const end = () => {
    if (stop !== end) return;
    stop = null;
    runs.forEach((r) => r.cancel());
    old?.remove(); hero.remove(); floor.remove();
  };
  stop = end;
  runs.at(-1).finished.then(end, () => { });
}
