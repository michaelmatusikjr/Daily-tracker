// The task form's Repeat.
import { h, segmented, iconBtn } from './ui.js';
import { dow, isValidKey, weekStartDay, weekdayLabels } from './dates.js';
import { nextText } from './taskEdit.js';
import { whole } from './habitRules.js';
import { LAST, dateText, fitNth, isLast, nthOf, nthText, ordinal } from './repeats.js';

export const EVERY_MAX = 365; // "Every few days"
const KINDS = [['never', 'Never', ['none']], ['daily', 'Daily', ['daily', 'weekdays', 'interval']], ['weekly', 'Weekly', ['weekly', 'perWeek']], ['monthly', 'Monthly', ['monthly', 'nthDay']], ['yearly', 'Yearly', ['yearly']]];
const kindOf = (type) => KINDS.find((x) => x[2].includes(type))[0];

export function dayChips(selected, onChange) {
  const names = weekdayLabels('short'), ws = weekStartDay();
  const set = new Set(selected);
  return h('div.day-chips', Array.from({ length: 7 }, (_, i) => (ws + i) % 7).map((d) => {
    const b = h('button.day-chip', {
      type: 'button', 'aria-pressed': String(set.has(d)), 'aria-label': weekdayLabels('long')[d],
      onclick: () => {
        if (set.has(d)) { if (set.size > 1) set.delete(d); } else set.add(d);
        b.setAttribute('aria-pressed', String(set.has(d)));
        onChange([...set].sort());
      },
    }, names[d].slice(0, 2));
    return b;
  }));
}
export function stepper(value, min, max, onChange, label) {
  let v = value;
  const out = h('output.stepper-val', { 'aria-live': 'polite' }, String(v));
  const set = (n) => { v = Math.max(min, Math.min(max, n)); out.textContent = String(v); onChange(v); };
  return h('div.stepper', { role: 'group', 'aria-label': label },
    iconBtn('minus', 'Decrease', () => set(v - 1)), out, iconBtn('plus', 'Increase', () => set(v + 1)));
}

/**
 * start: the task's `recur`. date(): the day in the form. anchor(): the day the monthly and yearly choices are named after.
 * onChange(kindChanged). The caller calls sync() when either day changes, refresh() for the end date.
 */
export function repeatField({ start, date, anchor, endsOn = () => null, daysChosen = false, onChange }) {
  const v = { type: 'none', interval: 2, times: 3, ...start, days: start.days?.length ? [...start.days] : [dow(date())] };
  let picked = daysChosen;
  const last = { [kindOf(v.type)]: v.type };
  const every = h('input.input.narrow', { type: 'number', min: 1, max: EVERY_MAX, value: v.interval || 2, inputmode: 'numeric', 'aria-label': 'Repeat every N days', oninput: () => { hint(); onChange(false); } });
  const n = () => whole(every.value, 1, EVERY_MAX) || 2;
  const value = () => ({ type: v.type === 'interval' && n() === 1 ? 'daily' : v.type, days: [...v.days], interval: Math.max(2, n()), ...(v.type === 'perWeek' ? { times: v.times } : {}), ...(v.type === 'nthDay' ? { nth: v.nth } : {}) });
  const more = h('div.recur-more'), next = h('p.field-hint.recur-next', { 'aria-live': 'polite' });
  const set = (type, nth = null) => { v.type = type; if (nth) v.nth = nth; last[kindOf(type)] = type; onChange(true); draw(); };
  const seg = (options, on, label, pick) => segmented(options, on, pick, { label });

  function hint() {
    const names = weekdayLabels('long'), ws = weekStartDay();
    next.textContent = v.type === 'none' || !isValidKey(date()) ? '' : v.type === 'perWeek' ? `Any ${v.times === 1 ? 'day' : `${v.times} days`} you like, ${names[ws]} to ${names[(ws + 6) % 7]}.` : nextText({ date: date(), recur: value(), endsOn: endsOn() });
    next.hidden = !next.textContent;
  }
  function monthly(k) {
    const nths = [...new Set([...(nthOf(k) < 5 ? [nthOf(k)] : []), ...(isLast(k) ? [LAST] : [])])], short = nths.length > 1;
    return seg([{ value: 0, label: `${short ? 'The' : 'On the'} ${ordinal(Number(k.slice(8)))}` }, ...nths.map((x) => ({ value: x, label: short ? nthText(k, x).replace(/^l/, 'L') : `On the ${nthText(k, x)}` }))],
      v.type === 'nthDay' ? v.nth : 0, 'Which day of the month', (x) => set(x ? 'nthDay' : 'monthly', x));
  }
  const parts = {
    never: () => [],
    daily: () => [seg([{ value: 'daily', label: 'Every day' }, { value: 'weekdays', label: 'Weekdays' }, { value: 'interval', label: 'Every few days' }], v.type, 'Which days', set),
      v.type === 'interval' ? h('div.recur-extra.inline', h('span', 'Every'), every, h('span', 'days')) : null],
    weekly: () => [seg([{ value: 'weekly', label: 'On these days' }, { value: 'perWeek', label: 'Times a week' }], v.type, 'Which days', set),
      v.type === 'weekly' ? h('div.recur-extra', dayChips(v.days, (d) => { v.days = d; picked = true; hint(); onChange(false); })) : h('div.recur-extra.inline', stepper(v.times, 1, 6, (x) => { v.times = x; hint(); onChange(false); }, 'Times a week'), h('span', 'times a week'))],
    monthly: () => [monthly(anchor())],
    yearly: () => [h('p.recur-line', `Every year on ${dateText(anchor())}${anchor().slice(5) === '02-29' ? ', or Feb 28 in other years' : ''}`)],
  };
  function draw() {
    more.replaceChildren(...parts[kindOf(v.type)]().filter(Boolean));
    hint();
  }
  /** A day in the form changed. */
  function sync() {
    if (!isValidKey(date()) || !isValidKey(anchor())) return;
    if (!picked) v.days = [dow(date())];
    if (v.type === 'nthDay') v.nth = fitNth(anchor(), v.nth);
    if (!more.contains(document.activeElement)) draw(); else hint();
  }
  const kinds = seg(KINDS.map(([value, label]) => ({ value, label })), kindOf(v.type), 'Repeat', (k) => set(last[k] || KINDS.find((x) => x[0] === k)[2][0]));
  sync();
  draw();
  return { el: h('div.field.recur-field', h('span.field-label', { 'aria-hidden': 'true' }, 'Repeat'), kinds, more, next), get type() { return v.type; }, value, sync, refresh: hint, daysPicked: () => picked, wrong: () => (v.type === 'interval' && !whole(every.value, 1, EVERY_MAX) ? every : null) };
}
