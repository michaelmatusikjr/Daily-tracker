// Swipe actions on task rows and Today's habit rows, a "lift-out" (v1.22): swiping lifts the row out of its slot toward you
// and slides it level to the side; the side's two actions (inner, outer) rise like elevators in the slot, outer first.
// A partial swipe holds them open; swiping all the way through runs the outermost one.
// Which actions each side has is a profile setting (Settings › Swipe actions; settings.swipe).
import { h, haptic, claimSwipe } from './ui.js';
import { icon } from './icons.js';
import { getState } from './store.js';
import { ctx } from './ctx.js';
import { isTaskDone, habitDone, isNoGoal } from './logic.js';
import { todayKey } from './dates.js';
import { toggleTask, toggleHabitDay, setMissed, deleteTask, deleteHabit } from './actions.js';
import { openTaskForm, openHabitForm } from './forms.js';
import { openTaskView } from './taskView.js';

export const SWIPE_LABELS = { details: 'View details', missed: 'Mark missed', complete: 'Complete', edit: 'Edit', delete: 'Delete', off: 'Off' };
const SLOT_W = 74;      // one action well
const GAP = 6;          // between wells
const POP_PX = 28;      // the row has popped out after this much movement
const LIFT = 0.07;      // ...to 1.07x size
const START = 8;        // px before a touch counts as a swipe (or a scroll)
const OPEN_AT = 40;     // px: letting go beyond this keeps the buttons open
let openRow = null;     // { li, close(animate) }

export const closeOpenRow = () => openRow?.close(true);

/** The button for one action on this item/day, or null when it doesn't apply (e.g. "missed" on a done item). */
function actionFor(kind, id, k, name) {
  const st = getState();
  const today = todayKey();
  const item = kind === 'task' ? st.tasks.find((x) => x.id === id) : st.habits.find((x) => x.id === id);
  if (!item) return null;
  const done = kind === 'task' ? isTaskDone(item, k) : habitDone(st, item, k);
  const canAct = kind === 'task' || (k <= today && !item.archived);
  switch (name) {
    case 'details': return { name, label: 'Details', icon: 'list', run: () => (kind === 'task' ? openTaskView(id, k) : ctx.go('habit/' + id)) };
    case 'missed': return canAct && k <= today && !done && !(kind === 'habit' && isNoGoal(item)) ? { name, label: 'Missed', icon: 'skip', run: () => setMissed(kind, id, k, true) } : null;
    case 'complete': if (kind === 'habit' && isNoGoal(item)) return canAct ? { name, label: 'Add one', icon: 'plus', run: () => toggleHabitDay(id, k) } : null;
      return canAct ? { name, label: done ? 'Not done' : 'Complete', icon: done ? 'undo' : 'check', run: () => (kind === 'task' ? toggleTask(id, k) : toggleHabitDay(id, k)) } : null;
    case 'edit': return { name, label: 'Edit', icon: 'edit', run: () => (kind === 'task' ? openTaskForm(item) : openHabitForm(item)) };
    case 'delete': return { name, label: 'Delete', icon: 'trash', run: () => (kind === 'task' ? deleteTask(id, k) : deleteHabit(id)) };
    default: return null;
  }
}

/** [inner, outer] actions that apply for a side ('right' / 'left' swipe), without duplicates or "off". */
export function sideActions(kind, id, k, side) {
  const cfg = getState().settings.swipe?.[side];
  if (!cfg) return [];
  const out = [];
  for (const pos of ['inner', 'outer']) {
    const a = cfg[pos] && cfg[pos] !== 'off' ? actionFor(kind, id, k, cfg[pos]) : null;
    if (a && !out.some((x) => x.name === a.name)) out.push(a);
  }
  return out;
}

/**
 * Make a task/habit row swipeable. `k` is the day the actions apply to (the Habits tab passes today).
 * Touch only: the gesture locks to horizontal after a few pixels (vertical scrolling is left alone), and
 * a swipe toward a side with no actions does nothing here, so the day-swipe of the page still works.
 */
export function attachRowSwipe(li, kind, id, k) {
  return makeSwipeable(li, (side) => sideActions(kind, id, k, side));
}

/**
 * The swipe gesture itself, for any row: actionsFor(side) → [inner, outer] of { name, label, icon, run } for 'right' / 'left'
 * ([] = nothing that way). Also used by the invite list (Settings › Account).
 */
export function makeSwipeable(li, actionsFor) {
  li.classList.add('swipe-row');
  let sx = 0, sy = 0, base = 0, active = false, lock = null, dx = 0, side = null, acts = [], layer = null, dragged = false, wasOpen = false, lastMx = 0, raf = 0;
  const reduced = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const back = (t) => { const c = 1.9; t -= 1; return 1 + t * t * ((c + 1) * t + c); }; // ease out with a small overshoot: the elevator settles
  const openW = () => acts.length * SLOT_W + (acts.length - 1) * GAP + 4;

  /** One elevator: its well rises (e 0 -> 1) from small and dark to full size, with a small overshoot. */
  const rise = (w, e, x, wd) => {
    if (!w) return;
    w.shaft.style.left = x + 'px'; w.shaft.style.width = wd + 'px';
    w.shaft.style.opacity = e > 0 ? clamp01(e * 4).toFixed(3) : '0';
    w.shaft.style.pointerEvents = e >= 0.9 ? 'auto' : 'none';
    const k = e <= 0 ? 0 : back(clamp01(e));
    w.cell.style.transform = `scale(${(0.5 + 0.5 * k).toFixed(3)})`;
    w.dim.style.opacity = (0.55 * (1 - clamp01(k))).toFixed(3);
  };
  /**
   * THE reveal animation (re-skin it here): v = signed offset of the row (negative = moved left).
   * Lift-out: the row pops out in the first POP_PX (scale up, deep shadow), slides level; a recessed slot shows behind it
   * and the wells rise outer first, then inner. Reduced motion: a plain slide with the wells already in place.
   */
  const render = (v) => {
    dx = v;
    if (!layer) return;
    const W = li.offsetWidth, r = Math.abs(v), dir = v < 0 ? 1 : -1;
    const calm = reduced();
    const outerW = layer.wells[layer.wells.length - 1], innerW = layer.wells.length > 1 ? layer.wells[0] : null;
    const commit = r > W * 0.55;
    const pos = (i) => (dir === 1 ? W - (i + 1) * SLOT_W - i * GAP : i * (SLOT_W + GAP));
    const pop = calm ? 0 : clamp01(r / POP_PX);
    const scale = 1 + LIFT * pop;
    li.style.transform = v ? `translateX(${v.toFixed(1)}px)${pop ? ` scale(${scale.toFixed(3)})` : ''}` : '';
    // The slot and wells live inside the row but are counter-transformed so they stay put while it moves.
    layer.el.style.transform = v ? `${pop ? `scale(${(1 / scale).toFixed(4)}) ` : ''}translateX(${(-v).toFixed(1)}px)` : '';
    layer.lift.style.transform = `translateX(${v.toFixed(1)}px) scale(${scale.toFixed(3)})`;
    layer.lift.style.opacity = pop.toFixed(3);
    layer.slot.style.opacity = calm ? '1' : pop.toFixed(3);
    for (const w of layer.wells) rise(w, 0, 0, 0);
    if (calm) { // plain slide: wells in place at full size
      rise(innerW, commit ? 0 : 1, pos(1), SLOT_W);
      if (commit) rise(outerW, 1, dir === 1 ? W - r : 0, r); else rise(outerW, 1, pos(0), SLOT_W);
      return;
    }
    const eOut = (r - 14) / (SLOT_W * 0.9), eIn = (r - SLOT_W - GAP - 8) / (SLOT_W * 0.9);
    rise(innerW, commit ? 0 : eIn, pos(1), SLOT_W);
    if (commit) rise(outerW, 1, dir === 1 ? W - r : 0, r); else rise(outerW, eOut, pos(0), SLOT_W);
  };
  /** Move to `to` (signed px) with an eased tween; `done` runs at the end. */
  const tweenTo = (to, ms, done) => {
    cancelAnimationFrame(raf);
    const from = dx, t0 = performance.now();
    if (!li.isConnected || from === to) { render(to); done?.(); return; }
    const step = (now) => {
      const k = Math.min(1, (now - t0) / ms), e = 1 - (1 - k) ** 3;
      render(from + (to - from) * e);
      if (k < 1) raf = requestAnimationFrame(step); else done?.();
    };
    raf = requestAnimationFrame(step);
  };
  const dropLayer = () => {
    cancelAnimationFrame(raf);
    layer?.el.remove(); layer = null;
    li.classList.remove('swiping');
    li.style.transform = '';
    for (const p of ['--sw-bg', '--sw-bg-img', '--sw-border', '--sw-bw', '--sw-radius', '--sw-shadow']) li.style.removeProperty(p);
  };
  const buildLayer = (s) => {
    dropLayer();
    side = s; acts = actionsFor(s);
    if (!acts.length) return false;
    // The row's own card look moves to li::after while swiping (css), so the slot can sit behind it.
    const cs = getComputedStyle(li);
    li.style.setProperty('--sw-bg', cs.backgroundColor); li.style.setProperty('--sw-bg-img', cs.backgroundImage);
    li.style.setProperty('--sw-border', `${cs.borderTopWidth} ${cs.borderTopStyle} ${cs.borderTopColor}`); li.style.setProperty('--sw-bw', cs.borderTopWidth);
    li.style.setProperty('--sw-radius', cs.borderRadius); li.style.setProperty('--sw-shadow', cs.boxShadow);
    const slot = h('div.sw-slot'), lift = h('div.sw-lift');
    const wells = acts.map((a) => {
      const dim = h('span.sw-dim');
      const cell = h(`button.sw-btn.sw-${a.name}${a === acts[acts.length - 1] ? '.sw-outer' : ''}`, {
        type: 'button', 'aria-label': `${a.label}`,
        onclick: (e) => { e.stopPropagation(); finish(a); },
      }, icon(a.icon, { size: 22 }), h('span', a.label), dim);
      return { shaft: h('div.sw-shaft', cell), cell, dim, act: a };
    });
    // DOM order = left-to-right order on screen (outermost at the row's far edge)
    const el = h(`div.swipe-under.side-${s}`, slot, lift, (s === 'left' ? wells : [...wells].reverse()).map((w) => w.shaft));
    layer = { el, slot, lift, wells };
    li.classList.add('swiping');
    li.append(el);
    return true;
  };
  /** Run an action and put the row back. */
  const finish = (a) => {
    close(false);
    a.run();
  };
  function close(animate) {
    if (openRow?.li === li) openRow = null;
    document.removeEventListener('touchstart', outside, true);
    window.removeEventListener('scroll', onScroll);
    base = 0;
    if (!li.isConnected || !animate || !layer) { cancelAnimationFrame(raf); dx = 0; dropLayer(); return; }
    tweenTo(0, 240, () => { if (dx === 0) dropLayer(); });
  }
  const outside = (e) => { if (!li.contains(e.target)) close(true); };
  const onScroll = () => close(true);
  const settleOpen = () => {
    const w = openW() * (dx < 0 ? -1 : 1);
    tweenTo(w, 240); base = w;
    openRow = { li, close };
    document.addEventListener('touchstart', outside, { capture: true, passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
  };

  li.addEventListener('touchstart', (e) => {
    active = false; lock = null; dragged = false;
    if (e.touches.length !== 1 || (document.body.classList.contains('sheet-open') && !li.closest('.sheet'))) return;
    if (e.target.closest('.drag-handle, input, textarea, select, .swipe-under')) return;
    if (openRow && openRow.li !== li) openRow.close(true);
    wasOpen = openRow?.li === li; lastMx = 0;
    sx = e.touches[0].clientX; sy = e.touches[0].clientY; active = true;
    if (!(openRow?.li === li)) base = 0;
    cancelAnimationFrame(raf);
  }, { passive: true });

  li.addEventListener('touchmove', (e) => {
    if (!active) return;
    const t = e.touches[0];
    const mx = t.clientX - sx, my = t.clientY - sy;
    lastMx = mx;
    if (lock === null) {
      if (Math.abs(mx) < START && Math.abs(my) < START) return;
      if (Math.abs(mx) > Math.abs(my) * 1.3) lock = 'h'; else { lock = 'v'; active = false; return; }
    }
    const want = base + mx;
    const s = want > 0 ? 'right' : want < 0 ? 'left' : side;
    if (s !== side || !layer) {
      if (!s || !buildLayer(s)) { dx = 0; dropLayer(); side = null; return; } // no actions that way: leave the gesture to the page
    }
    claimSwipe();
    dragged = true;
    if (e.cancelable) e.preventDefault();
    const max = li.offsetWidth - 4;
    // Dragging back across the middle switches sides (or none).
    render(Math.max(-max, Math.min(max, want)));
  }, { passive: false });

  const end = () => {
    if (!active || lock !== 'h' || !dragged || !layer) { active = false; return; }
    active = false;
    // Row was open and the finger moved back toward the closed side (any distance past the swipe threshold): just close it.
    if (wasOpen && ((side === 'right' && lastMx < -START) || (side === 'left' && lastMx > START))) { close(true); return; }
    const abs = Math.abs(dx);
    const w = li.offsetWidth;
    const full = abs >= Math.max(openW() + 24, w * 0.5);
    if (full) {
      const a = acts[acts.length - 1]; // the outermost action
      haptic(12);
      tweenTo(dx < 0 ? -w : w, 220, () => finish(a));
    } else if (abs >= OPEN_AT) settleOpen();
    else close(true);
  };
  li.addEventListener('touchend', end);
  li.addEventListener('touchcancel', () => { if (active && lock === 'h') { active = false; close(true); } else active = false; });
  // The click that can follow a swipe must not open the row's item; while open, a tap on the row only closes it.
  let swipedAt = 0;
  li.addEventListener('touchend', () => { if (dragged) swipedAt = Date.now(); });
  li.addEventListener('click', (e) => {
    if (e.target.closest('.swipe-under')) return;
    if (Date.now() - swipedAt < 350) { e.preventDefault(); e.stopPropagation(); return; }
    if (openRow?.li === li) { e.preventDefault(); e.stopPropagation(); close(true); }
  }, true);
  return li;
}
