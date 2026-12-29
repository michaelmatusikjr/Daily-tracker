// The sheet that finishes a workout: were all reps done?
import { h, openSheet } from './ui.js';
import { icon } from './icons.js';
import { tapLastRep } from './workouts.js';

/**
 * "Did you finish all reps?"; only on No, one dot per rep: tap the last rep finished (user, 2026-12-21).
 * sets × reps dots; `openSets` = how many last sets start empty (the workout ended before them).
 * onSave(repsDone | null) saves; closing the sheet any other way calls onCancel and the workout carries on.
 */
export function openFinishSheet({ summary, sets, reps, openSets = 0, onSave, onCancel }) {
  let saved = false;
  const total = sets * reps;
  let done = (sets - openSets) * reps; // reps kept, counted from the first; the rest are missed
  const count = h('div.fin-count', { 'aria-live': 'polite' });
  const dots = [];
  const paint = () => {
    dots.forEach((b, k) => { const on = k < done; b.classList.toggle('missed', !on); b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', `Set ${Math.floor(k / reps) + 1}, rep ${(k % reps) + 1}${on ? '' : ', missed'}`); });
    count.replaceChildren(h('b', String(done)), ` of ${total} reps`);
  };
  const dot = (si, ri) => {
    const k = si * reps + ri;
    const b = h('button.fin-dot', { type: 'button', onclick: () => { done = tapLastRep(done, k); paint(); } });
    dots[k] = b;
    return b;
  };
  const save = (repsDone) => { saved = true; sheet.close(); onSave(repsDone); };
  const ask = h('div.fin-ask',
    h('p.fin-sum', summary),
    h('p.fin-q', `Did you finish all ${total} reps?`),
    h('div.fin-yn',
      h('button.btn.primary.fin-yes', { type: 'button', id: 'fin-yes', onclick: () => save(null) }, icon('check', { size: 22 }), 'Yes'),
      h('button.btn.secondary.fin-no', { type: 'button', id: 'fin-no', onclick: () => showDots() }, 'No')));
  function showDots() {
    body.replaceChildren(
      h('p.fin-sum', summary),
      h('p.fin-q', 'Tap the last rep you finished.'),
      h('div.fin-grid', Array.from({ length: sets }, (_, si) => h('div.fin-row', h('span.fin-set', `Set ${si + 1}`), h('div.fin-dots', Array.from({ length: reps }, (__, ri) => dot(si, ri)))))),
      count,
      h('button.btn.primary.block.fin-save', { type: 'button', id: 'fin-save', onclick: () => save(done >= total ? null : done) }, 'Save workout'));
    paint();
  }
  const body = h('div.fin', ask);
  const sheet = openSheet({ title: 'Finish workout', content: body, onClose: () => { if (!saved) onCancel?.(); } });
  return sheet;
}
