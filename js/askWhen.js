// When was a late task done?
import { h, openSheet } from './ui.js';
import { pickSheet } from './pickSheet.js';
import { getState } from './store.js';
import { fromKey, todayKey } from './dates.js';
import { clockFits, clockOf, nowWhen, whenChoices } from './finish.js';

const format = () => getState().settings.timeFormat;
export const choicesFor = (due) => whenChoices(due, Date.now(), format());
/** The moment of the answer, not of the question. */
export const valueOf = (c, title) => (c.id === 'now' ? nowWhen() : c.value || pickWhen(title));

/** The date and time to pick, from `start` ({ day, at }). Null when closed. */
export const pickWhen = (title, start = nowWhen()) => new Promise((resolve) => {
  const max = todayKey();
  const date = h('input.input', { type: 'date', id: 'when-date', value: start.day, max }), time = h('input.input', { type: 'time', id: 'when-time', value: clockFits(start) ? clockOf(start.at) : '' }), had = time.value;
  const err = h('p.form-error', { role: 'alert' });
  let out = null;
  const save = () => {
    if (!date.value || date.value > max) { err.textContent = 'Pick today or an earlier day.'; return; }
    if (start.at && date.value === start.day && time.value === had) { out = start; sheet.close(); return; }
    const at = time.value ? fromKey(date.value) : null;
    if (at) { const [hh, mm] = time.value.split(':').map(Number); at.setHours(hh, mm, 0, 0); }
    if (at && at.getTime() > Date.now()) { err.textContent = 'That time hasn’t come yet.'; return; }
    out = { day: date.value, at: at ? at.getTime() : null };
    sheet.close();
  };
  const sheet = openSheet({
    title: `${title}: when was it done?`, cls: 'dialog', onClose: () => resolve(out),
    content: h('form.form', { onsubmit: (e) => { e.preventDefault(); save(); }, novalidate: true },
      h('div.grid-2', h('div.field', h('label.field-label', { for: 'when-date' }, 'Date'), date), h('div.field', h('label.field-label', { for: 'when-time' }, 'Time'), time)), h('p.field-hint', 'Leave the time empty if you don’t know it.'), err),
    footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel'), h('button.btn.primary', { type: 'button', id: 'when-save', onclick: save }, 'Save')],
  });
});

/** Asks when something due on `due` was done: { day, at }, or null when closed. */
export async function askWhen(title, due) {
  const pick = await pickSheet(`${title}: when was it done?`, choicesFor(due));
  return pick && valueOf(pick, title);
}
