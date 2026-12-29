// Swipe actions on rows.
// A partial swipe holds two actions open; a full swipe runs the outer one.
// With a mouse the same actions show as buttons on the row under the pointer (hoverActions).
// Which actions each side has is settings.swipe.
import { h, haptic, claimSwipe } from './ui.js';
import { icon } from './icons.js';
import { getState } from './store.js';
import { ctx } from './ctx.js';
import { externalOpen } from './extGuard.js';
import { isTaskDone, habitDone, isNoGoal, lapsed, habitOn } from './logic.js';
import { todayKey } from './dates.js';
import { toggleTask, toggleHabitDay, setMissed, deleteTask, deleteHabit } from './actions.js';
import { openTaskForm, openHabitForm } from './forms.js';
import { openTaskView } from './taskView.js';

export const SWIPE_LABELS = { details: 'View details', missed: 'Mark missed', complete: 'Complete', edit: 'Edit', delete: 'Delete', off: 'Off' };
const SLOT_W = 74;
const GAP = 6;
const POP_PX = 28;      // the row has popped out after this much movement
const LIFT = 0.07;
const START = 8;        // px before a touch counts as a swipe (or a scroll)
const OPEN_AT = 40;     // px: letting go beyond this keeps the buttons open
let openRow = null;     // { li, close(animate) }

export const closeOpenRow = () => openRow?.close(true);

function actionFor(kind, id, k, name) {
  const st = getState();
  const today = todayKey();
  const item = kind === 'task' ? st.tasks.find((x) => x.id === id) : st.habits.find((x) => x.id === id);
  if (!item) return null;
  const done = kind === 'task' ? isTaskDone(item, k) : habitDone(st, item, k);
  const canAct = kind === 'task' || (k <= today && habitOn(item, k) && !externalOpen());
  switch (name) {
    case 'details': return { name, label: 'Details', icon: 'list', run: () => (kind === 'task' ? openTaskView(id, k) : ctx.go('habit/' + id)) };
    case 'missed': return canAct && k <= today && !done && !(kind === 'habit' && isNoGoal(item)) && !(kind === 'task' && lapsed(item, k, today)) ? { name, label: 'Missed', icon: 'skip', run: () => setMissed(kind, id, k, true) } : null;
    case 'complete': if (kind === 'habit' && isNoGoal(item)) return canAct ? { name, label: 'Add one', icon: 'plus', run: () => toggleHabitDay(id, k) } : null;
      return canAct ? { name, label: done ? 'Not done' : 'Complete', icon: done ? 'undo' : 'check', run: () => (kind === 'task' ? toggleTask(id, k) : toggleHabitDay(id, k)) } : null;
    case 'edit': return { name, label: 'Edit', icon: 'edit', run: () => (kind === 'task' ? openTaskForm(item) : openHabitForm(item)) };
    case 'delete': return { name, label: 'Delete', icon: 'trash', run: () => (kind === 'task' ? deleteTask(id, k) : deleteHabit(id)) };
    default: return null;
  }
}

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

// Narrow windows keep the phone layout; a short pause keeps a quick click from landing on the bar.
const MOUSE = '(hover: hover) and (pointer: fine) and (min-width: 700px)';
/**
 * Mouse and keyboard: the row's swipe buttons sit at its end while the mouse or keyboard focus is on it (a desktop has no swipe).
 * Built on demand so the actions match the item and the swipe settings at that moment.
 */
export function hoverActions(li, getActions) {
  let bar = null, timer = 0;
  const hide = () => { clearTimeout(timer); bar?.remove(); bar = null; };
  const show = () => {
    if (bar || !li.isConnected || li.classList.contains('swiping') || (document.body.classList.contains('sheet-open') && !li.closest('.sheet'))) return;
    const acts = getActions();
    if (!acts.length) return;
    bar = h('div.row-acts', { role: 'group', 'aria-label': 'Actions' }, acts.map((a) => h(`button.ra-btn.ra-${a.name}`, {
      type: 'button', title: a.label, 'aria-label': a.label,
      onclick: (e) => { e.stopPropagation(); hide(); a.run(); },
    }, icon(a.icon, { size: 18 }))));
    // Sit just left of the row's check button so it stays clickable; rows without one use the row's end.
    const chk = [...li.children].reverse().find((c) => c.matches('.check, .habit-check'));
    const r = li.getBoundingClientRect();
    bar.style.right = chk ? `${Math.max(8, Math.round(r.right - chk.getBoundingClientRect().left + 6))}px` : '8px';
    li.append(bar);
  };
  li.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse' && matchMedia(MOUSE).matches) { clearTimeout(timer); timer = setTimeout(show, 350); } });
  li.addEventListener('pointerdown', (e) => { if (!bar?.contains(e.target)) clearTimeout(timer); });
  li.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && !bar?.contains(document.activeElement)) hide(); });
  li.addEventListener('focusin', (e) => { if (matchMedia(MOUSE).matches && e.target.matches(':focus-visible')) show(); });
  li.addEventListener('focusout', (e) => { if (!li.contains(e.relatedTarget) && !li.matches(':hover')) hide(); });
  return li;
}

/** Touch only. A swipe toward a side with no actions does nothing here, so the page's day-swipe still works. */
export function attachRowSwipe(li, kind, id, k) {
  return makeSwipeable(li, (side) => sideActions(kind, id, k, side));
}

export function makeSwipeable(li, actionsFor) {
  li.classList.add('swipe-row');
  hoverActions(li, () => {
    const out = [];
    for (const a of [...actionsFor('right').reverse(), ...actionsFor('left')]) if (!out.some((x) => x.name === a.name)) out.push(a);
    return out;
  });
  let sx = 0, sy = 0, base = 0, active = false, lock = null, dx = 0, side = null, acts = [], layer = null, dragged = false, wasOpen = false, lastMx = 0, raf = 0;
  const reduced = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  const back = (t) => { const c = 1.9; t -= 1; return 1 + t * t * ((c + 1) * t + c); };
  const openW = () => acts.length * SLOT_W + (acts.length - 1) * GAP + 4;

  const rise = (w, e, x, wd) => {
    if (!w) return;
    w.shaft.style.left = x + 'px'; w.shaft.style.width = wd + 'px';
    w.shaft.style.opacity = e > 0 ? clamp01(e * 4).toFixed(3) : '0';
    w.shaft.style.pointerEvents = e >= 0.9 ? 'auto' : 'none';
    const k = e <= 0 ? 0 : back(clamp01(e));
    w.cell.style.transform = `scale(${(0.5 + 0.5 * k).toFixed(3)})`;
    w.dim.style.opacity = (0.55 * (1 - clamp01(k))).toFixed(3);
  };
  /** THE reveal animation (re-skin it here): v = signed offset of the row. Reduced motion: a plain slide. */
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
    layer.el.style.transform = v ? `${pop ? `scale(${(1 / scale).toFixed(4)}) ` : ''}translateX(${(-v).toFixed(1)}px)` : '';
    layer.lift.style.transform = `translateX(${v.toFixed(1)}px) scale(${scale.toFixed(3)})`;
    layer.lift.style.opacity = pop.toFixed(3);
    layer.slot.style.opacity = calm ? '1' : pop.toFixed(3);
    for (const w of layer.wells) rise(w, 0, 0, 0);
    if (calm) {
      rise(innerW, commit ? 0 : 1, pos(1), SLOT_W);
      if (commit) rise(outerW, 1, dir === 1 ? W - r : 0, r); else rise(outerW, 1, pos(0), SLOT_W);
      return;
    }
    const eOut = (r - 14) / (SLOT_W * 0.9), eIn = (r - SLOT_W - GAP - 8) / (SLOT_W * 0.9);
    rise(innerW, commit ? 0 : eIn, pos(1), SLOT_W);
    if (commit) rise(outerW, 1, dir === 1 ? W - r : 0, r); else rise(outerW, eOut, pos(0), SLOT_W);
  };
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
    const el = h(`div.swipe-under.side-${s}`, slot, lift, (s === 'left' ? wells : [...wells].reverse()).map((w) => w.shaft));
    layer = { el, slot, lift, wells };
    li.classList.add('swiping');
    li.append(el);
    return true;
  };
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
    render(Math.max(-max, Math.min(max, want)));
  }, { passive: false });

  const end = () => {
    if (!active || lock !== 'h' || !dragged || !layer) { active = false; return; }
    active = false;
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
  // The click after a swipe must not open the row's item; while open, a tap only closes it.
  let swipedAt = 0;
  li.addEventListener('touchend', () => { if (dragged) swipedAt = Date.now(); });
  li.addEventListener('click', (e) => {
    if (e.target.closest('.swipe-under, .row-acts')) return;
    if (Date.now() - swipedAt < 350) { e.preventDefault(); e.stopPropagation(); return; }
    if (openRow?.li === li) { e.preventDefault(); e.stopPropagation(); close(true); }
  }, true);
  return li;
}
