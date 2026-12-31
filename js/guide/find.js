// Guide: find by name.
import { h } from '../ui.js';
import { getExternal, getState } from '../store.js';
import * as F from '../family.js';
import { isRecurring, occursOn } from '../logic.js';
import { todayKey } from '../dates.js';
import { findBox, findRows, nothing, openFound } from '../find.js';
import { dayItems } from './data.js';
import { recordList } from './list.js';

const boxes = new WeakMap(); // the same box on every repaint, so a sync doesn't stop the typing

function stepOf(x) {
  if (x.kind === 'habit') return { id: 'habit', hb: x.id, tab: x.title };
  if (x.kind !== 'task') return null;
  const open = dayItems().mine.find((y) => y.own && y.kind === 'task' && y.id === x.id);
  if (open) return { id: 'open', key: open.key, tab: x.title };
  const t = getState().tasks.find((y) => y.id === x.id);
  return !x.over && x.k > todayKey() && (!isRecurring(t) || occursOn(t, x.k)) ? { id: 'ahead', task: x.id, k: x.k, tab: x.title } : null;
}
/** Whose picture a row gets. Living alone, everything is yours. */
const faceOf = (x) => x.who || (x.kind === 'family' ? 'hh' : getExternal()?.aid || F.model()?.me);
export const FIND_SCREENS = {
  find(step, go) {
    step.q ??= ''; step.shown ??= 20;
    const out = h('div.find-out', { 'aria-live': 'polite' });
    const draw = () => {
      const rows = findRows(step.q);
      out.replaceChildren(rows.length ? recordList(step, rows.map((x) => ({ label: x.title, small: [x.small, x.note].filter(Boolean).join(' · '), group: x.group, who: faceOf(x), run: () => { const to = stepOf(x); if (to) go(to); else openFound(x); } }))) : h('p.gd-none', nothing(step.q)));
    };
    if (!boxes.has(step)) boxes.set(step, findBox({ 'data-fk': 'gd-find' }));
    const box = boxes.get(step);
    box.querySelector('input').oninput = (e) => { step.q = e.target.value; step.shown = 20; draw(); };
    draw();
    return { tab: 'Find', title: 'What are you looking for?', list: h('div.gd-find', box, out) };
  },
};
/** Right in the tap: later, a phone would not open its keyboard. */
export const focusFind = () => document.querySelector('.gd .find-box input')?.focus({ preventScroll: true });
