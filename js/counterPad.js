// A − / + / Done pad for a count habit: long-press its counter, or tap a day on its calendar.
import { h, haptic, openSheet } from './ui.js';
import { icon } from './icons.js';
import { getState, subscribe } from './store.js';
import { bumpHabit, setHabitValue } from './actions.js';
import { fmtDateShort, todayKey } from './dates.js';
import { COUNT_MAX, whole } from './habitRules.js';
import { habitAt, habitVal, habitTarget, isNoGoal } from './logic.js';

let open = null; // { el, close }

export function closeCounterPad() { open?.close(); }

/** Goals in the thousands (steps) are typed, not tapped one by one. */
export const TYPED = 999;
export function askCount({ name, n, target, unit = '', k = todayKey() }, save) {
  const box = h('input.input', { type: 'number', min: 0, max: COUNT_MAX, inputmode: 'numeric', autofocus: true, value: n || '', 'aria-label': 'How many' });
  const err = h('p.form-error', { role: 'alert' });
  const done = () => {
    const v = box.value === '' && !box.validity.badInput ? 0 : whole(box.value, 0, COUNT_MAX);
    if (v === null) { err.textContent = `Type a whole number up to ${COUNT_MAX.toLocaleString('en-US')}.`; box.focus(); return; }
    save(v); sheet.close();
  };
  const sheet = openSheet({ title: name, cls: 'count-sheet',
    content: h('form.form', { onsubmit: (e) => { e.preventDefault(); done(); }, novalidate: true }, h('label.field', h('span.field-label', `How many ${k === todayKey() ? 'today' : `on ${fmtDateShort(k)}`}? The goal is ${target.toLocaleString('en-US')}${unit ? ` ${unit}` : ''}.`), box, err)),
    footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel'), h('button.btn.primary', { type: 'button', onclick: done }, 'Save')] });
}

/** `all`: a button that fills the whole goal at once. */
export function openCounterPad(id, k, anchor, { all = false } = {}) {
  closeCounterPad();
  const find = () => { const x = getState().habits.find((y) => y.id === id); return x && habitAt(x, k); };
  const hb = find();
  if (!hb) return;
  const target = habitTarget(hb);
  if (hb.goal.type === 'count' && target > TYPED) { askCount({ name: hb.name, n: habitVal(getState(), hb, k), target, unit: hb.goal.unit, k }, (n) => setHabitValue(id, k, n)); return; }
  const value = h('span.cp-value', { 'aria-live': 'polite' });
  const minus = h('button.cp-btn.cp-minus', { type: 'button', 'aria-label': `Remove one from ${hb.name}`, onclick: () => { if (minus.getAttribute('aria-disabled') === 'true') return; bumpHabit(id, k, -1); } }, icon('minus', { size: 20 }));
  const plus = h('button.cp-btn.cp-plus', { type: 'button', 'aria-label': `Add one to ${hb.name}`, onclick: () => bumpHabit(id, k, 1) }, icon('plus', { size: 20 }));
  const fill = all ? h('button.cp-all', { type: 'button', 'aria-label': `All ${target}`, onclick: () => setHabitValue(id, k, target) }, `All ${target}`) : null;
  const done = h('button.cp-done', { type: 'button', onclick: () => close() }, 'Done');
  const el = h('div.counter-pad', { role: 'group', 'aria-label': `${hb.name}: quick count`, style: { '--c': hb.color } }, minus, value, plus, fill, done);
  const refresh = () => {
    const cur = find();
    if (!cur) { close(); return; }
    const v = habitVal(getState(), cur, k);
    value.textContent = isNoGoal(cur) ? String(v) : `${v}/${target}`;
    if (fill) fill.hidden = v >= target;
    minus.setAttribute('aria-disabled', String(v <= 0)); // does nothing at 0 rather than disabled (a disabled button made people double-tap, which zoomed)
  };
  const place = () => {
    const r = anchor.getBoundingClientRect();
    const w = el.offsetWidth || 220;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2));
    const below = r.bottom + 8 + 52 < window.innerHeight;
    el.style.left = left + 'px';
    el.style.top = (below ? r.bottom + 8 : Math.max(8, r.top - 8 - 52)) + 'px';
  };
  const away = (e) => { if (!el.contains(e.target)) close(); };
  const key = (e) => { if (e.key === 'Escape') close(); };
  const unsub = subscribe(refresh);
  function close() {
    unsub();
    document.removeEventListener('pointerdown', away, true);
    document.removeEventListener('keydown', key, true);
    window.removeEventListener('scroll', close);
    el.remove();
    if (open?.el === el) open = null;
  }
  refresh();
  document.body.append(el);
  place();
  open = { el, close };
  haptic(8);
  setTimeout(() => { if (open?.el === el) { document.addEventListener('pointerdown', away, true); window.addEventListener('scroll', close, { passive: true }); } }, 350);
  document.addEventListener('keydown', key, true);
  plus.focus({ preventScroll: true });
}

/** Long-press opens the pad instead of the row's item menu; `data-lp-own` keeps onItemMenu() out of it. */
export function onCounterHold(btn, id, k, { delay = 500 } = {}) {
  btn.dataset.lpOwn = '1';
  let timer = null, sx = 0, sy = 0, swallow = false;
  const cancel = () => { clearTimeout(timer); timer = null; };
  const fire = () => { swallow = true; setTimeout(() => { swallow = false; }, 700); openCounterPad(id, k, btn); };
  btn.addEventListener('pointerdown', (e) => {
    swallow = false;
    if (e.pointerType === 'mouse' || !e.isPrimary || btn.disabled) return;
    sx = e.clientX; sy = e.clientY; cancel();
    timer = setTimeout(() => { timer = null; fire(); }, delay);
  });
  btn.addEventListener('pointermove', (e) => { if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > 10) cancel(); });
  btn.addEventListener('pointerup', cancel);
  btn.addEventListener('pointercancel', cancel);
  btn.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); cancel(); if (!btn.disabled && !swallow) fire(); });
  // The click that follows a long-press must not also add one.
  btn.addEventListener('click', (e) => { if (swallow) { swallow = false; e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  btn.addEventListener('touchend', (e) => { if (swallow && e.cancelable) e.preventDefault(); });
}
