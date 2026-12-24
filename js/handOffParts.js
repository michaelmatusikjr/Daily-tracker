// Pieces the hand-off forms share: how many days, and picking a person.
import { h, openSheet, iconBtn } from './ui.js';
import { ctx } from './ctx.js';
import { personAvatar } from './assignUi.js';
import { addDays, todayKey, fmt } from './dates.js';
import { COVER_MAX_DAYS } from './askRules.js';
import { taskWeek, weekText } from './logic.js';

/**
 * "How many days" and a first day, for a times-a-week task. value(): { start, end }.
 * task, done (day → done?): for the line that says where the week's count stands.
 */
export function daysField({ first, task, done, self = true, onChange = () => {} }) {
  const today = todayKey(), MAX = Math.min(COVER_MAX_DAYS, 60);
  let n = 1;
  const from = h('input.input', { type: 'date', id: 'handoff-first', value: first, min: today, 'aria-label': 'First day' });
  const out = h('output.stepper-val', { id: 'handoff-n', 'aria-live': 'polite' });
  const step = (d) => { n = Math.max(1, Math.min(MAX, n + d)); sync(); };
  const less = iconBtn('minus', 'One day less', () => step(-1)), more = iconBtn('plus', 'One day more', () => step(1));
  const hint = h('p.field-hint.handoff-week', { 'aria-live': 'polite' });
  const day = (k) => fmt(k, { weekday: 'short', month: 'short', day: 'numeric' });
  const value = () => { const start = from.value && from.value >= today ? from.value : today; return { start, end: addDays(start, n - 1) }; };
  function sync() {
    const { start, end } = value();
    out.textContent = `${n} ${n === 1 ? 'day' : 'days'}`;
    less.disabled = n <= 1; more.disabled = n >= MAX;
    hint.textContent = `${n === 1 ? day(start) : `${day(start)} to ${day(end)}`}. It’s at ${weekText(taskWeek(task, start, done))}. The count goes with it, and what they do still counts when ${self ? 'you get it' : 'it goes'} back.`;
    onChange();
  }
  from.onchange = sync;
  sync();
  return { value, el: h('div.handoff-days', h('div.field', h('span.field-label', 'How many days'), h('div.stepper', { role: 'group', 'aria-label': 'How many days' }, less, out, more)), h('div.field', h('label.field-label', { for: 'handoff-first' }, 'Starting'), from), hint) };
}

/** people: assignees to pick from. said: { aid: note } under a name. onPick(person) closes the sheet unless it throws. */
export function pickPerson({ title, task, hint, people, said = {}, onPick }) {
  const status = h('p.form-error', { role: 'alert' });
  let busy = false;
  const pick = (p) => async () => {
    if (busy) return;
    busy = true; status.textContent = '';
    try { if ((await onPick(p)) !== false) { sheet.close(); ctx.rerender(); } } catch (e) { status.textContent = e?.message || 'That didn’t work. Try again.'; } finally { busy = false; }
  };
  const sheet = openSheet({
    title, cancel: true,
    content: h('div.handoff', h('p', h('strong', task)), h('p.field-hint', hint),
      people.length ? h('div.assign-list', people.map((p) => h('button.task.assign-row.handoff-person', { type: 'button', onclick: pick(p), dataset: { aid: p.aid } }, personAvatar(p, 36), h('span.assign-name', p.me ? `${p.name} (you)` : p.name), said[p.aid] ? h('span.meta', said[p.aid]) : null)))
        : h('p.field-hint', 'Nobody else can take it.'), status),
  });
  return sheet;
}
/** An owner was asked and says no: someone else, or back to the person who asked. */
export function sayNo({ task, name, someoneElse, back }) {
  const go = (fn) => async () => { sheet.close(); await fn(); };
  const sheet = openSheet({
    title: 'You can’t do it', cancel: true,
    content: h('div.handoff', h('p', h('strong', task)),
      h('button.btn.primary.block', { type: 'button', id: 'no-else', onclick: go(someoneElse) }, 'Give it to someone else'),
      h('button.btn.secondary.block', { type: 'button', id: 'no-back', onclick: go(back) }, `Send it back to ${name}`)),
  });
}
