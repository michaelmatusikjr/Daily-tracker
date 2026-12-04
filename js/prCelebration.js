// The new-record celebration (#116): "plates slam on the bar" for strength, the finish-line tape for cardio and a flipping rep counter
// for bodyweight and the other implements (#135: dumbbell, kettlebell, machine), with a PR stamp and the record(s) named (old → new). About 3 s, tap anywhere to dismiss; with Reduce Motion it is a
// static card. Shown through takeover() (one at a time, Escape/tap closes it).
import { h, s, reducedMotion } from './ui.js';
import { takeover } from './takeover.js';
import { createBarbell, getBarPref } from './barbellArt.js';
import { recordToast, previousBest, exKind, implementOf } from './workouts.js';

const stamp = (delay) => h('div.pr-stamp', { 'aria-hidden': 'true', style: { '--d': `${delay}ms` } }, h('span', 'PR'));

function strengthArt(weight, bar, unit, still) {
  const bb = createBarbell({ unit });
  bb.set(bar, bar);
  const n = bb.set(weight, bar, { slam: !still, stagger: 300 }).length;
  if (still) bb.el.classList.add('flat');
  else setTimeout(() => bb.el.classList.add('flexed'), 350 + n * 300);
  return h('div.pr-art.pr-bar', { 'aria-hidden': 'true' }, bb.el, stamp(still ? 0 : 500 + n * 300));
}

function bodyweightArt(oldText, newText, still) {
  const flip = h('div.pr-flip', { 'aria-hidden': 'true' },
    h('span.pr-flip-old', oldText ?? '0'), h('span.pr-flip-new', newText));
  if (still) flip.classList.add('flat');
  return h('div.pr-art.pr-count', { 'aria-hidden': 'true' }, flip, stamp(still ? 0 : 1100));
}

function cardioArt(timeText, still) {
  const tape = (side) => {
    const x0 = side === 'l' ? 32 : 150;
    return s('g', { class: `tape tape-${side}` },
      s('rect', { x: x0, y: 62, width: 118, height: 16, class: 'tape-bg' }),
      ...Array.from({ length: 7 }, (_, i) => s('rect', { x: x0 + i * 17, y: i % 2 ? 62 : 70, width: 8.5, height: 8, class: 'tape-sq' })));
  };
  const svg = s('svg', { class: 'pr-tape', viewBox: '0 0 300 140' },
    s('rect', { x: 20, y: 18, width: 10, height: 112, rx: 3, class: 'tape-post' }), s('rect', { x: 270, y: 18, width: 10, height: 112, rx: 3, class: 'tape-post' }),
    tape('l'), tape('r'));
  const art = h('div.pr-art.pr-run', { 'aria-hidden': 'true' }, svg, h('div.pr-time', timeText), stamp(still ? 0 : 1100));
  if (still) art.classList.add('flat');
  return art;
}

/**
 * celebratePR({ ex, labels, before, st, weight, bar }) – `labels` are the records the entry set, `before` the exercise's records summary
 * from before the save (the "old" values), `weight` the weight lifted in the display unit (strength).
 */
export function celebratePR({ ex, labels, before, st, weight = null }) {
  const set = st.settings;
  const still = reducedMotion();
  const message = recordToast(labels, ex.name).replace(/^🏆\s*/, '');
  const prev = labels.map((l) => previousBest(before, l.kind, set));
  let art;
  if (exKind(ex) === 'cardio') art = cardioArt(labels[0].value, still);
  else if (exKind(ex) === 'bodyweight' || implementOf(ex) !== 'barbell') art = bodyweightArt(prev[0], labels[0].value, still);
  else art = strengthArt(weight ?? 0, getBarPref(ex.id, set.weightUnit), set.weightUnit === 'kg' ? 'kg' : 'lb', still);
  const detail = h('ul.pr-list-lines', labels.map((l, i) => h('li', h('b', l.title.replace(/^New /, '')),
    h('span', prev[i] ? [h('s', prev[i]), ' → ', h('strong', l.value)] : h('strong', l.value)))));
  return takeover({
    emoji: '🏆', message, art, detail, cls: `pr-celebration${still ? ' static' : ''}`, duration: still ? 5000 : 6500,
  });
}
