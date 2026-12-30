// Bottom-sheet forms: task editor, habit editor.
import { colorSwatch } from './colorPick.js';
import { h, openSheet, segmented, toast, iconBtn, reducedMotion } from './ui.js';
import { icon } from './icons.js';
import { getState, update, uid } from './store.js';
import { ctx } from './ctx.js';
import { saveTask, deleteTask, saveHabit, saveBibleSettings, endBiblePlan } from './actions.js';
import { looksLikeBibleReading } from './bibleLogic.js';
import { openBibleSetup, beginBiblePlan, saveOrBegin } from './biblePlan.js';
import { planById } from './biblePlans.js';
import { habitStart, isTaskDone, taskDefaultReminder, perWeekEnd, lastOccurrence } from './logic.js';
import { openWorkoutForm } from './workoutForm.js';
import { reminderStatus, reminderProblem, ensureReminderPermission } from './reminders.js';
import { closeAllSheets, unsaved } from './ui.js';
import { loadDraft, keepDraft, draftBar } from './drafts.js';
import { dow, weekdayLabels, isValidKey, todayKey, relativeLabel, fmtTime, fmt, fmtDateShort, addDays, weekStartDay } from './dates.js';
import { habitIcon, processIcon, validIcon, blobFromSrc, hasTransparency, ICON_MAX_BYTES, imageSources, firstGrapheme } from './habitIcon.js';
import { openCropper, emojiCanvas, srcToCanvas } from './cropper.js';
import { pushCoversForNotes, onPushChange } from './push.js';
import { assignField, followersField } from './assignUi.js';
import { askField, sendRequest } from './asks.js';
import * as Fam from './family.js';
import { refused } from './freshGate.js';
import { picField } from './taskPicField.js';
import { autoEmoji } from './taskEmoji.js';
import { pastBox } from './pastBox.js';
import { halvesOf, latestHalf, nextOn, splitAt } from './taskEdit.js';
import { COUNT_MAX, daysChanged, goalChanged, whole } from './habitRules.js';

const EVERY_MAX = 365; // "Every N days"

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/**
 * The form saves only what the user changed: a field left as the form showed it when it opened takes the item's current
 * stored value, so a change synced from another device meanwhile survives.
 */
function onlyChanged(data, initial, opened, current) {
  if (!initial || !opened || !current) return data;
  for (const k of Object.keys(data)) {
    if (!(k in initial) || !same(data[k], initial[k])) continue; // changed by the user
    if (!same(initial[k], opened[k])) continue; // the form showed something else than was stored (a default or an older form): keep it
    data[k] = current[k] === undefined ? undefined : JSON.parse(JSON.stringify(current[k]));
  }
  return data;
}

export const HABIT_COLORS = ['#6366f1', '#8b5cf6', '#ec4899', '#ef4444', '#f97316', '#f59e0b', '#10b981', '#14b8a6', '#0ea5e9', '#64748b'];
const CATEGORY_COLORS = ['#3b82f6', '#10b981', '#f43f5e', '#f59e0b', '#8b5cf6', '#14b8a6', '#ec4899', '#64748b'];
export const EMOJIS = ['✅', '💧', '🏃', '🧘', '📚', '✍️', '🥗', '🍎', '😴', '🛏️', '🦷', '💊', '🧠', '🎯', '💪', '🚶', '🚴', '🏊', '🎸', '🎨', '🧹', '🌱', '☀️', '🌙', '📵', '💰', '🙏', '❤️', '📝', '🗣️', '☕', '🚭'];

/** Tasks made before 2.0 are reminded at their time unless this is set (js/familyRemind.js). */
const noRem = (d) => ({ ...d, noRemind: d.reminder == null && !d.reminderAt });
function reminderNotice(hasReminder) {
  const el = h('div.reminder-note', { role: 'status', 'aria-live': 'polite' });
  const refresh = () => {
    if (!hasReminder()) { el.replaceChildren(); el.hidden = true; return; }
    el.hidden = false;
    const status = reminderStatus();
    const problem = reminderProblem(status);
    if (!problem || status === 'default' || status === 'off') {
      // 'default'/'off' are fixed automatically when the reminder is chosen or saved.
      el.className = 'reminder-note ok';
      // Only say something when reminders WON'T arrive while the app is closed.
      if (pushCoversForNotes()) { el.replaceChildren(); el.hidden = true; return; }
      el.replaceChildren(icon('bell', { size: 15 }), h('span', 'You’ll get a notification while ToozDaily is open or was recently used.'));
      return;
    }
    el.className = 'reminder-note warn';
    el.replaceChildren(icon('bellOff', { size: 15 }), h('span', problem,
      status === 'needs-install' ? h('button.link-btn.inline', {
        type: 'button', onclick: () => { closeAllSheets(); ctx.go('settings/general'); setTimeout(() => document.getElementById('set-install')?.scrollIntoView({ block: 'center' }), 350); },
      }, 'How to add it') : null));
  };
  refresh();
  whileShown(el, refresh);
  return { el, refresh };
}

function whileShown(el, fn) {
  let seen = false;
  const off = onPushChange(() => {
    if (el.isConnected) { seen = true; fn(); } else if (seen) off();
  });
  setTimeout(() => { if (el.isConnected) seen = true; }, 0);
}


function field(label, control, hint = null, id = null) {
  const fid = id || 'f-' + Math.random().toString(36).slice(2, 8);
  if (control instanceof HTMLElement && /^(INPUT|SELECT|TEXTAREA)$/.test(control.tagName)) control.id = fid;
  return h('div.field',
    h('label.field-label', { for: fid }, label),
    control,
    hint ? h('p.field-hint', hint) : null);
}

function groupField(label, control, hint = null) {
  return h('div.field', { role: 'group', 'aria-label': label }, h('span.field-label', label), control, hint ? h('p.field-hint', hint) : null);
}

function select(options, value, attrs = {}) {
  return h('select.input', attrs, options.map(([v, l]) => h('option', { value: String(v), selected: String(v) === String(value) }, l)));
}

function orderedDays() {
  const ws = weekStartDay();
  return Array.from({ length: 7 }, (_, i) => (ws + i) % 7);
}

/** The form's one error line. It sits under the box it is about and is scrolled to, since the end of these forms is out of sight. */
function errorLine() {
  const el = h('p.form-error', { role: 'alert' });
  const show = (msg, input = null) => {
    const form = el.closest('form'), box = input ? input.closest('.habit-name-row, .recur-extra, .field') : null;
    if (box?.matches('.field')) box.append(el); else if (box) box.after(el); else form.append(el);
    el.textContent = msg;
    if (input) { input.focus({ preventScroll: true }); input.addEventListener('input', () => { el.textContent = ''; }, { once: true }); }
    const body = form.closest('.sheet-body'), top = (box || el).getBoundingClientRect().top - body.getBoundingClientRect().top;
    body.scrollTop += top - 16;
  };
  return { el, show };
}

export function dayChips(selected, onChange) {
  const names = weekdayLabels('short');
  const set = new Set(selected);
  const wrap = h('div.day-chips');
  for (const d of orderedDays()) {
    const b = h('button.day-chip', {
      type: 'button', 'aria-pressed': String(set.has(d)), 'aria-label': weekdayLabels('long')[d],
      onclick: () => {
        if (set.has(d)) { if (set.size > 1) set.delete(d); } else set.add(d);
        b.setAttribute('aria-pressed', String(set.has(d)));
        onChange([...set].sort());
      },
    }, names[d].slice(0, 2));
    wrap.append(b);
  }
  return wrap;
}

function stepper(value, min, max, onChange, label) {
  let v = value;
  const out = h('output.stepper-val', { 'aria-live': 'polite' }, String(v));
  const set = (n) => { v = Math.max(min, Math.min(max, n)); out.textContent = String(v); onChange(v); };
  return h('div.stepper', { role: 'group', 'aria-label': label },
    iconBtn('minus', 'Decrease', () => set(v - 1)), out, iconBtn('plus', 'Increase', () => set(v + 1)));
}

function swatches(colors, value, onChange, label, { custom = false, onPreview = null, onRestore = null } = {}) {
  const wrap = h('div.swatches', { role: 'radiogroup', 'aria-label': label });
  const btns = colors.map((c) => {
    const b = h('button.swatch', {
      type: 'button', role: 'radio', 'aria-checked': String(c === value), 'aria-label': c, style: { '--c': c },
      onclick: () => { all().forEach((x) => x.setAttribute('aria-checked', String(x === b))); if (cus) cus.dataset.checked = 'false'; onChange(c); },
    });
    return b;
  });
  // Stored as a plain #rrggbb.
  const isCustom = custom && !colors.includes(value);
  const cus = custom ? colorSwatch({
    value, checked: isCustom, label: 'Custom color',
    onPreview, onRestore,
    onCommit: (c) => { all().forEach((x) => x.setAttribute('aria-checked', String(x === cus))); cus.dataset.checked = 'true'; onChange(c); },
  }) : null;
  const all = () => (cus ? [...btns, cus] : btns);
  wrap.append(...all());
  return wrap;
}

export function findCategory(name) {
  return getState().categories.find((c) => c.name.toLowerCase() === name.toLowerCase())?.id || null;
}

/** Find a category by name (case-insensitive) or create it. Returns id. */
export function ensureCategory(name) {
  const st = getState();
  const found = st.categories.find((c) => c.name.toLowerCase() === name.toLowerCase());
  if (found) return found.id;
  const id = uid();
  const color = CATEGORY_COLORS[st.categories.length % CATEGORY_COLORS.length];
  const nice = name.charAt(0).toUpperCase() + name.slice(1);
  update((s) => { s.categories.push({ id, name: nice, color }); }, { silent: true });
  return id;
}

// ---------------- Task form ----------------
/** opts.onClose(result): called after the form closes. opts.family: the family entry being edited (`task` is its fields). opts.assign: who a new one starts with. opts.onSaved(): a new one was added. */
export function openTaskForm(task, defaults = {}, opts = {}) {
  if (refused()) return;
  const st = getState(), shownId = task?.id;
  if (task && !opts.family) { const now = st.tasks.find((x) => x.id === task.id); if (now) { const live = latestHalf(halvesOf(st.tasks, now)); if (live.id !== task.id) task = live; } } // from a past day, too: what it is from now on
  const isNew = !task;
  const d = task ? JSON.parse(JSON.stringify(task)) : {
    title: '', notes: '', date: ctx.ui.date, time: null, duration: null, category: null,
    reminder: null, reminderAt: null, recur: { type: 'none', days: [], interval: 2 }, ...defaults,
  };
  const day0 = d.date;
  const draft = isNew && !defaults.title ? loadDraft('task') : null;
  if (draft) {
    // A date or repeat day that was never chosen follows the day this form was opened for.
    Object.assign(d, draft.data, draft.dateSet ? null : { date: day0 });
    if (!draft.daysSet) d.recur.days = [];
    if (d.category && d.category !== '__new' && !st.categories.some((c) => c.id === d.category)) d.category = null;
  }
  // A new task starts with the profile's default reminder (unless the caller chose one).
  if (isNew && !draft?.remindSet && !('reminder' in defaults) && !('reminderAt' in defaults)) Object.assign(d, taskDefaultReminder(st, d.time));
  if (!d.recur) d.recur = { type: 'none', days: [], interval: 2 };
  // A #tag typed in quick add becomes a category only if the task is actually saved.
  const pendingCat = d.newCategory ? d.newCategory.charAt(0).toUpperCase() + d.newCategory.slice(1, 40) : null;
  delete d.newCategory;
  if (pendingCat) d.category = '__new';

  const title = h('input.input', { type: 'text', value: d.title, placeholder: 'What do you need to do?', maxlength: 200, autofocus: isNew && !d.title, required: true, autocomplete: 'off' });
  if (isNew) title.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submit(); } }); // Return adds, as quick add did
  const notes = h('textarea.input', { rows: 2, placeholder: 'Notes (optional)', maxlength: 2000 }, d.notes || '');
  const pic = picField(d.emoji, title, d.color, { household: !!opts.family, photo: d.icon });
  const date = h('input.input', { type: 'date', value: d.date, required: true });
  const time = h('input.input', { type: 'time', value: d.time || '' });
  const clearTime = h('button.btn.ghost.small', { type: 'button', onclick: () => { time.value = ''; time.dispatchEvent(new Event('input')); } }, 'Clear');
  // An older household task (before 2.0) with a time was reminded at its start: the form shows that, so saving doesn't
  // silently turn it off.
  const legacyRemind = !!opts.family && !!d.time && (opts.family.mode === 'only' || opts.family.mode === 'everyone') && d.reminder == null && !d.reminderAt && !d.noRemind;
  const reminder = select([['', 'No reminder'], [0, 'At the time'], [5, '5 min before'], [10, '10 min before'], [15, '15 min before'], [30, '30 min before'], [60, '1 hour before']], d.reminder ?? (legacyRemind ? 0 : ''));
  const reminderField = field('Reminder', reminder);
  const reminderAt = h('input.input', { type: 'time', value: d.reminderAt || '', 'aria-label': 'Reminder time' });
  const clearAt = h('button.btn.ghost.small', { type: 'button', onclick: () => { reminderAt.value = ''; touched = true; syncTime(); } }, 'None');
  const reminderAtField = h('div.field', h('label.field-label', { for: 'task-remind-at' }, 'Reminder at ', clearAt), reminderAt);
  reminderAt.id = 'task-remind-at';
  // A stored duration is kept. An older Anytime task's "Reminder at" still shows while it has one, so it can be cleared.
  const keepAt = !!d.reminderAt;
  const timeExtras = h('div.grid-2', reminderField, reminderAtField);
  const hasReminder = () => (time.value ? reminder.value !== '' : !!reminderAt.value);
  const taskNotice = reminderNotice(hasReminder);
  // Once the user touches a reminder control, picking a time no longer swaps in the default.
  let touched = !!draft?.remindSet;
  // Choosing a reminder is a user gesture: ask for permission / switch notifications on right away.
  const onRemind = () => {
    touched = true;
    syncTime();
    if (hasReminder()) ensureReminderPermission().then(taskNotice.refresh);
  };
  reminder.addEventListener('change', onRemind);
  reminderAt.addEventListener('change', onRemind);
  function syncTime() {
    const has = !!time.value;
    reminderField.hidden = !has;
    reminderAtField.hidden = has || !keepAt;
    clearAt.hidden = !reminderAt.value;
    taskNotice?.refresh();
    clearTime.hidden = !has;
  }
  time.addEventListener('input', () => {
    if (isNew && !touched && !('reminder' in defaults) && !('reminderAt' in defaults)) {
      const def = taskDefaultReminder(getState(), time.value);
      reminder.value = def.reminder === null ? '' : String(def.reminder);
      reminderAt.value = def.reminderAt || '';
    }
    syncTime();
  });

  // Categories
  let category = d.category;
  const catWrap = h('div.chips', { role: 'radiogroup', 'aria-label': 'Category' });
  function renderCats() {
    const cats = getState().categories;
    const mk = (id, name, color) => h('button.chip', {
      type: 'button', role: 'radio', 'aria-checked': String(category === id), style: color ? { '--c': color } : null,
      onclick: () => { category = id; renderCats(); },
    }, color ? h('span.dot', { style: { background: color } }) : null, name);
    catWrap.replaceChildren(...[mk(null, 'None', null), ...cats.map((c) => mk(c.id, c.name, c.color)),
      pendingCat ? mk('__new', pendingCat + ' (new)', 'var(--accent)') : null,
      h('button.chip.add', { type: 'button', onclick: addCat, 'aria-label': 'New category' }, icon('plus', { size: 14 }), 'New')].filter(Boolean));
  }
  function addCat() {
    const inp = h('input.input.cat-new', { type: 'text', maxlength: 40, placeholder: 'Category name', 'aria-label': 'New category name' });
    let finished = false;
    const commit = () => {
      if (finished) return;
      finished = true;
      const v = inp.value.trim();
      if (v) category = ensureCategory(v);
      renderCats();
    };
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); commit(); }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finished = true; renderCats(); }
    });
    inp.addEventListener('blur', commit);
    catWrap.lastElementChild.replaceWith(inp);
    inp.focus();
  }
  renderCats();

  // Recurrence
  const recur = { ...d.recur, days: d.recur.days?.length ? [...d.recur.days] : [dow(d.date)] };
  let daysTouched = !isNew || !!draft?.daysSet;
  const makeDayChips = () => dayChips(recur.days, (v) => { recur.days = v; daysTouched = true; syncEnd(); });
  date.addEventListener('change', () => {
    if (daysTouched || !isValidKey(date.value)) return;
    recur.days = [dow(date.value)];
    daysRow.replaceChildren(makeDayChips());
  });
  const recurSel = select([['none', 'Does not repeat'], ['daily', 'Every day'], ['weekdays', 'Every weekday (Mon–Fri)'], ['weekly', 'Weekly on…'], ['monthly', 'Monthly (same date)'], ['interval', 'Every N days'], ['perWeek', 'Times a week…']], recur.type);
  const daysRow = h('div.recur-extra', makeDayChips());
  const intervalInput = h('input.input.narrow', { type: 'number', min: 1, max: EVERY_MAX, value: recur.interval || 2, inputmode: 'numeric', 'aria-label': 'Repeat every N days' });
  const everyN = () => whole(intervalInput.value, 1, EVERY_MAX) || 2;
  const intervalRow = h('div.recur-extra.inline', h('span', 'Every'), intervalInput, h('span', 'days'));
  recur.times = recur.times || 3;
  const ws = weekStartDay(), dayName = weekdayLabels();
  const timesRow = h('div.recur-extra.inline', stepper(recur.times, 1, 6, (v) => { recur.times = v; }, 'Times a week'), h('span', 'times a week (' + dayName[ws] + '–' + dayName[(ws + 6) % 7] + ')'));
  // End date: the last day the task can show; blank repeats forever. Times a week runs to the end of its week, so the last one is whole.
  const endsOn = h('input.input', { type: 'date', value: d.recur.type !== 'none' && isValidKey(d.endsOn) ? d.endsOn : '', id: 'task-ends-on' });
  const clearEnd = h('button.btn.ghost.small', { type: 'button', onclick: () => { endsOn.value = ''; syncEnd(); } }, 'Clear');
  const endHint = h('p.field-hint', { 'aria-live': 'polite' });
  const endRow = h('div.field.task-end', h('label.field-label', { for: 'task-ends-on' }, 'End date ', clearEnd), endsOn, endHint);
  const day = (k) => fmt(k, { weekday: 'short', month: 'short', day: 'numeric' });
  function syncEnd(snap = false) {
    const v = isValidKey(endsOn.value) ? endsOn.value : '';
    if (v && snap && recur.type === 'perWeek') endsOn.value = perWeekEnd(v);
    const end = v ? endsOn.value : '';
    endsOn.min = isValidKey(date.value) ? date.value : '';
    clearEnd.hidden = !end;
    if (!end) endHint.textContent = 'Optional. Leave it blank to keep repeating.';
    else if (recur.type === 'perWeek') endHint.textContent = `The last week is ${fmtDateShort(addDays(end, -6))} to ${fmtDateShort(end)}.`;
    else { const last = isValidKey(date.value) ? lastOccurrence({ date: date.value, recur: { ...recur, interval: everyN() } }, end) : null; endHint.textContent = last ? `Last one: ${day(last)}` : 'No repeat day falls between the date and the end date.'; }
  }
  endsOn.addEventListener('change', () => syncEnd(true));
  date.addEventListener('change', () => syncEnd());
  // Made to repeat, an old one-time task starts today: it didn't repeat before. A date he picks stays.
  let dateMine = false;
  date.addEventListener('change', () => { dateMine = true; });
  const startRepeat = () => {
    if (isNew || (d.recur.type || 'none') !== 'none' || dateMine || day0 >= todayKey()) return;
    date.value = recurSel.value === 'none' ? day0 : recurSel.value === 'monthly' ? nextOn({ date: day0, recur: { type: 'monthly' } }, todayKey()) : todayKey();
  };
  const syncRecur = (snap = false) => {
    recur.type = recurSel.value;
    startRepeat();
    endRow.hidden = recur.type === 'none';
    syncEnd(snap);
    daysRow.hidden = recur.type !== 'weekly';
    intervalRow.hidden = recur.type !== 'interval';
    timesRow.hidden = recur.type !== 'perWeek';
    fixedRow.hidden = recur.type !== 'none'; // a repeating task is always done on its own days (user, 2026-12-21)
    assign?.refresh?.(); // "Take turns" needs a repeating task
  };
  recurSel.addEventListener('change', () => syncRecur(true));
  intervalInput.addEventListener('input', () => syncEnd());
  const fixedDay = h('input', { type: 'checkbox', checked: !!d.fixedDay && (d.recur?.type || 'none') === 'none', id: 'task-fixed-day' });
  const fixedRow = h('label.check-row', { for: 'task-fixed-day' }, fixedDay, h('span', 'Must be done on this day'));

  const assign = assignField({ initial: opts.family ? { who: opts.family.who, mode: opts.family.mode, also: opts.family.also, hh: opts.family.hh } : opts.assign || draft?.assign || null, onChange: () => syncAssign(), rotation: () => recur.type !== 'none' && recur.type !== 'perWeek' });
  const follow = assign ? followersField({ initial: opts.family?.followers || draft?.followers || null, mine: !!opts.family }) : null; // #169
  const ask = !assign && isNew ? askField(draft?.ask) : null; // a member asks someone else (docs/sync/households-asks.md)
  function syncAssign() {
    const shared = !!assign && !assign.value().personal;
    if (follow) follow.el.hidden = !shared;
    pic.setHousehold(assign ? shared : !!opts.family);
  }
  const past = pastBox('task-past');
  const syncPast = () => {
    if (isNew || !isValidKey(date.value)) return;
    const today = todayKey(), t = opts.family ? opts.family.item : getState().tasks.find((x) => x.id === task.id) || task;
    const done = opts.family ? Fam.doneDays(opts.family.id).includes(today) : isTaskDone(t, today), { date: d1, recur: r, endsOn: e } = collect(true);
    past.sync(splitAt(t, { ...t, date: d1, recur: r, endsOn: e || undefined }, today, done) ? `Change past ${['weekly', 'perWeek'].includes(t.recur.type) ? 'weeks' : 'days'}, too` : '');
  };
  const err = errorLine();
  const form = h('form.form', {
    onsubmit: (e) => { e.preventDefault(); submit(); }, novalidate: true, oninput: () => syncPast(), onchange: () => syncPast(), onclick: () => syncPast(),
  },
    draft ? draftBar(() => keep.fresh(() => sheet.close(), () => openTaskForm(null, defaults, opts))) : null,
    field('Title', title),
    pic.el,
    field('Notes', notes),
    h('div.grid-2', field('Date', date), h('div.field', h('label.field-label', { for: 'task-time' }, 'Time ', clearTime), time)),
    timeExtras,
    taskNotice.el,
    groupField('Category', catWrap),
    field('Repeat', recurSel),
    daysRow, intervalRow, timesRow, past.el,
    endRow,
    fixedRow,
    assign?.el || null,
    ask?.el || null,
    follow?.el || null,
    err.el);
  time.id = 'task-time';
  syncTime(); syncRecur(); syncAssign();

  // The task fields as the form shows them (`dry`: no new category is made).
  function collect(dry = false) {
    const hasTime = /^\d{2}:\d{2}$/.test(time.value);
    const data = {
      title: title.value.trim(), notes: notes.value.trim(), date: date.value,
      time: hasTime ? time.value : null,
      duration: d.duration || null, // no Duration field since 2.4.0: a stored one is kept
      reminder: hasTime && reminder.value !== '' ? Number(reminder.value) : null,
      reminderAt: !hasTime && /^\d{2}:\d{2}$/.test(reminderAt.value) ? reminderAt.value : null,
      category: category === '__new' ? (dry ? '__new' : pendingCat ? ensureCategory(pendingCat) : null) : category,
      recur: { type: recur.type === 'interval' && everyN() === 1 ? 'daily' : recur.type, days: [...recur.days], interval: Math.max(2, everyN()), ...(recur.type === 'perWeek' ? { times: recur.times } : {}) },
    };
    data.endsOn = recur.type !== 'none' && isValidKey(endsOn.value) ? endsOn.value : null;
    data.fixedDay = recur.type === 'none' && fixedDay.checked;
    data.emoji = pic.value();
    data.color = pic.color();
    data.icon = pic.photo();
    return data;
  }
  const initial = isNew ? null : collect(true); // what the form showed when it opened (#172 item 17)
  const opened = isNew ? null : JSON.parse(JSON.stringify(opts.family ? opts.family.item : task));
  let famBusy = false, saveBtn = null; // a family save in flight (it may sync first, up to 5 s): one Save only (2.1 QA)
  function submit() {
    if (famBusy) return;
    const t = title.value.trim();
    if (!t) { err.show('Please give the task a title.', title); return; }
    if (!isValidKey(date.value)) { err.show('Please pick a valid date.', date); return; }
    if (recur.type === 'interval' && !whole(intervalInput.value, 1, EVERY_MAX)) { err.show(`“Every N days” takes a whole number from 1 to ${EVERY_MAX}.`, intervalInput); return; }
    const data = collect();
    if (data.endsOn && (data.endsOn < data.date || !lastOccurrence(data, data.endsOn))) { err.show(data.endsOn < data.date ? 'The end date can’t be before the date.' : 'No repeat day falls between the date and the end date.', endsOn); return; }
    const fam = opts.family || null;
    const a = assign ? assign.value() : (fam ? { who: fam.who, mode: fam.mode, also: fam.also || null, hh: !!fam.hh, personal: false } : null);
    if (fam || (a && !a.personal)) {
      if (fam) onlyChanged(data, initial, opened, Fam.itemById(fam.id)?.item);
      famBusy = true; if (saveBtn) saveBtn.disabled = true;
      (async () => {
        let ok;
        try {
          if (fam && a.personal && Fam.assignChanged(fam, a)) ok = await Fam.moveToPersonal({ entry: fam, data });
          else if (fam) ok = !!(await Fam.saveItem({ entry: fam, past: past.value(), kind: 'task', data: noRem(data), who: a.who, mode: a.mode, also: a.also, hh: a.hh, followers: follow?.value() }));
          else if (isNew) ok = await Fam.saveItem({ entry: null, kind: 'task', data: noRem(data), who: a.who, mode: a.mode, also: a.also, hh: a.hh, followers: follow?.value() });
          else ok = await Fam.moveToFamily({ kind: 'task', personalId: task.id, data, who: a.who, mode: a.mode, also: a.also, hh: a.hh, followers: follow?.value() });
        } catch (e) { err.show(e.message || 'That couldn’t be saved.'); return; } finally { famBusy = false; if (saveBtn) saveBtn.disabled = false; }
        if (ok) { keep?.done(ok); sheet.close(); }
      })();
      return;
    }
    const askTo = ask?.value();
    if (askTo) {
      famBusy = true;
      sendRequest({ to: askTo, task: data }).then(() => { keep?.done(); sheet.close(); toast(askTo === '*' ? 'Up for grabs. It goes on the list of whoever takes it.' : 'Request sent. It goes on their list once they accept.'); },
        (e) => { err.show(e.message || 'That couldn’t be sent.'); }).finally(() => { famBusy = false; });
      return;
    }
    if (!isNew) {
      // Deleted in another window while this form was open: don't bring it back.
      if (!getState().tasks.some((x) => x.id === task.id)) { sheet.close(); toast('This task was deleted in another window, so the changes weren’t saved.'); return; }
      data.id = task.id;
      onlyChanged(data, initial, opened, getState().tasks.find((x) => x.id === task.id));
    }
    if ((data.reminder !== null || data.reminderAt) && ['default', 'off'].includes(reminderStatus())) ensureReminderPermission();
    const savedId = saveTask(data, { past: past.value() });
    keep?.done(savedId);
    sheet.close();
    if (isNew && data.date !== ctx.ui.date) {
      toast(`Added to ${relativeLabel(data.date)}${data.time ? ' at ' + fmtTime(data.time, getState().settings.timeFormat) : ''}`,
        { action: 'View', onAction: () => ctx.go('today/' + data.date) });
    }
  }

  const footer = [
    !isNew ? h('button.btn.danger-ghost', {
      type: 'button',
      onclick: async () => { const ok = opts.family ? await (await import('./repeatDelete.js')).deleteFamily({ ...opts.family, date: opts.family.date || ctx.ui.date }) : await deleteTask(shownId, ctx.ui.date); if (ok) sheet.close(); },
    }, icon('trash', { size: 18 }), 'Delete') : h('span'),
    (saveBtn = h('button.btn.primary', { type: 'button', onclick: submit }, isNew ? 'Add task' : 'Save')),
  ];
  const sheet = openSheet({
    title: isNew ? 'New task' : 'Edit task', content: form, footer, cancel: true, changed: isNew ? null : unsaved(() => [collect(true), assign?.value(), follow?.value(), past.value()]), // a new one is kept as a draft
    onClose: (r) => {
      keep?.closed();
      opts.onClose?.(r);
    },
  });
  const keep = isNew ? keepDraft('task', sheet.panel, () => {
    if (!title.value.trim() && !notes.value.trim()) return null;
    const a = assign?.value();
    return {
      data: { ...collect(true), newCategory: category === '__new' ? pendingCat : undefined }, dateSet: !!draft?.dateSet || date.value !== day0, daysSet: daysTouched, remindSet: touched,
      ...(a && !a.personal ? { assign: a, followers: follow?.value() } : {}), ask: ask?.value() || undefined,
    };
  }, { restored: !!draft, saved: opts.onSaved }) : null;
}

// ---------------- Habit form ----------------
/** "30 min", "1 hour", "2 hours" for the warning choices. */
const fmtWarnShort = (m) => (m % 60 === 0 ? `${m / 60} hour${m === 60 ? '' : 's'}` : `${m} min`);

function scheduleFor(orig, ui) {
  const out = { ...(orig || {}), type: ui.type };
  if (ui.type === 'days') out.days = [...ui.days];
  if (ui.type === 'perWeek') out.times = ui.times || 3;
  if (!orig && ui.type !== 'days') delete out.days;
  return out;
}

/** opts.family: the family entry being edited (`habit` is its fields). */
function categoryChips(initial) {
  let category = initial && getState().categories.some((c) => c.id === initial) ? initial : null;
  const wrap = h('div.chips.habit-cats', { role: 'radiogroup', 'aria-label': 'Category' });
  function render() {
    const mk = (id, name, color) => h('button.chip', {
      type: 'button', role: 'radio', 'aria-checked': String(category === id), style: color ? { '--c': color } : null,
      onclick: () => { category = id; render(); },
    }, color ? h('span.dot', { style: { background: color } }) : null, name);
    wrap.replaceChildren(mk(null, 'None', null), ...getState().categories.map((c) => mk(c.id, c.name, c.color)),
      h('button.chip.add', { type: 'button', onclick: add, 'aria-label': 'New category' }, icon('plus', { size: 14 }), 'New'));
  }
  function add() {
    const inp = h('input.input.cat-new', { type: 'text', maxlength: 40, placeholder: 'Category name', 'aria-label': 'New category name' });
    let finished = false;
    const commit = () => { if (finished) return; finished = true; const v = inp.value.trim(); if (v) category = ensureCategory(v); render(); };
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); commit(); }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finished = true; render(); }
    });
    inp.addEventListener('blur', commit);
    wrap.lastElementChild.replaceWith(inp);
    inp.focus();
  }
  render();
  return { el: wrap, value: () => category };
}

const habitEmoji = (n) => autoEmoji(n) || (/\b(water|hydrat)/i.test(n) ? '💧' : '✅');
export function openHabitForm(habit, opts = {}) {
  // From a past day's list the habit comes with that day's goal: the form edits today's.
  if (habit && !opts.family) habit = getState().habits.find((x) => x.id === habit.id) || habit;
  if (refused()) return;
  const isNew = !habit;
  const d = habit ? JSON.parse(JSON.stringify(habit)) : {
    name: '', emoji: '✅', color: HABIT_COLORS[Math.floor(Math.random() * HABIT_COLORS.length)],
    schedule: { type: 'daily', days: [1, 2, 3, 4, 5], times: 3 },
    goal: { type: 'check', target: 8, unit: '' }, target: null, reminder: null,
  };
  const draft = isNew ? loadDraft('habit') : null;
  if (draft) Object.assign(d, draft.data);
  if (d.goal.type !== 'count') d.goal.target = d.goal.target > 1 ? d.goal.target : 8;

  const name = h('input.input', { type: 'text', value: d.name, placeholder: 'e.g. Drink water, Read, Meditate', maxlength: 100, autofocus: isNew && !draft, autocomplete: 'off' });

  if (!validIcon(d.icon)) delete d.icon;
  const preview = h('span.emoji-preview', { style: { '--c': d.color }, 'aria-hidden': 'true' });
  const emojiGrid = h('div.emoji-grid', { role: 'radiogroup', 'aria-label': 'Icon' });
  const custom = h('input.input.narrow', { type: 'text', maxlength: 8, placeholder: '🙂', 'aria-label': 'Custom emoji', value: EMOJIS.includes(d.emoji) ? '' : d.emoji });
  let picked = !isNew || !!draft; // until an icon is chosen, the name picks one
  const setEmoji = (e) => { picked = true; d.emoji = e; delete d.icon; renderEmojis(); };
  name.addEventListener('input', () => { if (!picked && !d.icon) { d.emoji = habitEmoji(name.value); renderEmojis(); } });
  function renderEmojis() {
    preview.replaceChildren(habitIcon(d));
    emojiGrid.replaceChildren(...EMOJIS.map((e) => h('button.emoji-btn', {
      type: 'button', role: 'radio', 'aria-checked': String(!d.icon && e === d.emoji), 'aria-label': e,
      onclick: () => { custom.value = ''; setEmoji(e); },
    }, e)));
    imgRow.hidden = !d.icon;
    imgThumb.replaceChildren(d.icon ? h('img.habit-img', { src: d.icon.data, alt: '' }) : '');
  }
  custom.addEventListener('input', () => {
    const v = firstGrapheme(custom.value.trim());
    if (v) setEmoji(v);
  });
  const imgThumb = h('span.emoji-bubble.small', { 'aria-hidden': 'true' });
  const imgRow = h('div.icon-image-row', imgThumb, h('span', 'Image icon'),
    h('button.link-btn', { type: 'button', onclick: () => { delete d.icon; renderEmojis(); iconStatus.textContent = 'Image removed – using the emoji.'; } }, 'Remove image'));
  const iconStatus = h('p.field-hint.icon-status', { role: 'status', 'aria-live': 'polite' });
  const useImage = async (src, label = 'Image') => {
    iconStatus.textContent = 'Processing…';
    try {
      const blob = typeof src === 'string' ? await blobFromSrc(src) : src;
      if (await hasTransparency(blob)) {
        // Genmoji / sticker: keep it fully visible (trimmed to its shape, never cropped).
        d.icon = { type: 'image', data: await processIcon(blob) };
      } else {
        // A photo: position it with the crop step; it then fills the whole icon.
        const data = await openCropper(blob, { size: 160, quality: 0.85, title: 'Adjust icon', shape: 'square', maxBytes: ICON_MAX_BYTES });
        if (!data) { iconStatus.textContent = 'No image chosen.'; return; }
        d.icon = { type: 'image', data };
      }
      renderEmojis();
      iconStatus.textContent = `${label} set as the icon.`;
    } catch (e) {
      iconStatus.textContent = e.message || 'That image couldn’t be used.';
    }
  };
  // Adjust: an emoji becomes a small transparent image icon (its emoji text stays as the fallback).
  const adjustIcon = async () => {
    iconStatus.textContent = '';
    try {
      const photo = !!d.icon && d.icon.data.startsWith('data:image/jpeg');
      const src = d.icon ? await srcToCanvas(d.icon.data) : emojiCanvas(d.emoji || '✅');
      const data = await openCropper(src, photo
        ? { size: 160, quality: 0.85, title: 'Adjust icon', shape: 'square', maxBytes: ICON_MAX_BYTES }
        : { size: 128, title: 'Adjust icon', shape: 'square', maxBytes: ICON_MAX_BYTES, transparent: true });
      if (!data) return;
      d.icon = { type: 'image', data };
      renderEmojis();
      iconStatus.textContent = 'Icon adjusted.';
    } catch (e) { iconStatus.textContent = e.message || 'That image couldn’t be used.'; }
  };
  const adjustBtn = h('button.btn.secondary.small.icon-adjust', { type: 'button', onclick: adjustIcon }, icon('rotate', { size: 16 }), 'Scale / rotate');
  // 1) Paste / Genmoji target + 2) file picker (shared with the avatar editor)
  const { pasteBox, fileInput } = imageSources({
    onImage: (src, label) => useImage(src, label),
    onEmoji: (v) => { custom.value = v; setEmoji(v); iconStatus.textContent = `${v} set as the icon.`; },
    onMessage: (m) => { iconStatus.textContent = m; },
  });
  const imagePanel = h('div.icon-image-panel', { hidden: !d.icon },
    pasteBox,
    h('div.recur-extra.inline', h('button.btn.secondary.small', { type: 'button', onclick: () => fileInput.click() }, icon('upload', { size: 16 }), 'Choose image…'), fileInput),
    iconStatus);
  const imageToggle = h('button.link-btn', {
    type: 'button', 'aria-expanded': String(!!d.icon),
    onclick: () => { imagePanel.hidden = !imagePanel.hidden; imageToggle.setAttribute('aria-expanded', String(!imagePanel.hidden)); if (!imagePanel.hidden) pasteBox.focus(); },
  }, 'Use image / Genmoji');
  renderEmojis();

  const colors = swatches(HABIT_COLORS, d.color, (c) => { d.color = c; preview.style.setProperty('--c', c); }, 'Color', { custom: true, onPreview: (c) => preview.style.setProperty('--c', c), onRestore: () => preview.style.setProperty('--c', d.color) });

  // Schedule
  const daysRow = h('div.recur-extra', dayChips(d.schedule.days?.length ? d.schedule.days : [1, 2, 3, 4, 5], (v) => { d.schedule.days = v; }));
  if (!d.schedule.days?.length) d.schedule.days = [1, 2, 3, 4, 5];
  const timesRow = h('div.recur-extra.inline', stepper(d.schedule.times || 3, 1, 6, (v) => { d.schedule.times = v; }, 'Times per week'), h('span', 'times per week'));
  const syncSched = () => { daysRow.hidden = d.schedule.type !== 'days'; timesRow.hidden = d.schedule.type !== 'perWeek'; };
  const sched = segmented([
    { value: 'daily', label: 'Every day' }, { value: 'days', label: 'Some days' }, { value: 'perWeek', label: 'Times a week' },
  ], d.schedule.type, (v) => { d.schedule.type = v; syncSched(); }, { label: 'How often' });

  // Goal
  const target = h('input.input.narrow', { type: 'number', min: 1, max: COUNT_MAX, value: d.goal.target, inputmode: 'numeric', 'aria-label': 'Daily target' });
  const unit = h('input.input', { type: 'text', value: d.goal.unit || '', placeholder: 'unit (glasses, pages…)', maxlength: 24, 'aria-label': 'Unit' });
  const countRow = h('div.recur-extra.inline', h('span', 'Goal'), target, unit);
  const noGoalOnly = []; // sections that don't apply to a "no goal" habit (every day, no time); filled below
  const syncGoal = () => {
    countRow.hidden = d.goal.type !== 'count';
    const none = d.goal.type === 'none';
    for (const el of noGoalOnly) el.hidden = none;
    syncEach(); syncBy();
  };
  const goal = segmented([
    { value: 'check', label: 'Just do it' }, { value: 'count', label: 'Count it' }, { value: 'none', label: 'No goal' },
  ], d.goal.type, (v) => { d.goal.type = v; syncGoal(); }, { label: 'How much' });

  const byTime = h('input.input', { type: 'time', value: d.target || '', 'aria-label': 'Complete by' });
  const byLabel = h('span', 'Complete by');
  const byRow = h('div.recur-extra.inline', byLabel, byTime);
  const eachBox = h('input', { type: 'checkbox', checked: Array.isArray(d.targets) && d.targets.length > 1, 'aria-label': 'Complete each by a time' });
  const eachFields = h('div.each-times');
  const eachRow = h('div.recur-extra', h('label.check-row', eachBox, h('span', 'Complete each by a time')), eachFields);
  const countN = () => (d.goal.type === 'count' || d.goal.type === 'none' ? whole(target.value, 1, COUNT_MAX) || 1 : 1);
  const syncEach = () => {
    const n = countN();
    const can = !!d.target && n > 1 && n <= 999;
    eachRow.hidden = !can;
    byLabel.textContent = d.goal.type === 'count' && n > 1 ? 'Complete all by' : 'Complete by';
    const on = can && eachBox.checked;
    byRow.hidden = !d.target || on;
    // Hiding the fields keeps the times; only saving drops the extras.
    if (!on) { eachFields.replaceChildren(); return; }
    const ts = d.targets || (d.targets = []);
    while (ts.length < n) ts.push(ts[ts.length - 1] || (/^\d{2}:\d{2}$/.test(byTime.value) ? byTime.value : '09:00'));
    eachFields.replaceChildren(...ts.slice(0, n).map((t, i) => h('div.recur-extra.inline', h('span', 'Complete by', h('small', ` ${i + 1} of ${n}`)),
      h('input.input', { type: 'time', value: t, 'aria-label': `Complete by, ${i + 1} of ${n}`, onchange: (e) => { if (/^\d{2}:\d{2}$/.test(e.target.value)) d.targets[i] = e.target.value; habitNotice.refresh(); }, oninput: (e) => { if (/^\d{2}:\d{2}$/.test(e.target.value)) d.targets[i] = e.target.value; } }))));
  };
  eachBox.addEventListener('change', () => { syncEach(); habitNotice.refresh(); });
  const defWarn = getState().settings.habitWarnDefault;
  const WARNS = [5, 10, 15, 30, 60, 120];
  const warnOptions = [['default', defWarn > 0 ? `Default (${fmtWarnShort(defWarn)})` : 'Default (none)'],
    ...[...new Set([...WARNS, ...(Number.isInteger(d.warn) && d.warn > 0 ? [d.warn] : [])])].sort((a, b) => a - b).map((m) => [String(m), fmtWarnShort(m) + ' before']),
    ['none', 'None']];
  // Stored: warn undefined = follow the default; a number of minutes; 0 = explicitly none.
  const warn = select(warnOptions, Number.isInteger(d.warn) ? (d.warn > 0 ? String(d.warn) : 'none') : 'default');
  const warnField = field('Warn me before', warn, 'Alerts you “N minutes left” if it isn’t done yet.');
  const syncBy = () => { warnField.hidden = !d.target || d.goal.type === 'none'; syncEach(); };
  const by = segmented([{ value: 'anytime', label: 'Anytime' }, { value: 'by', label: 'By a time' }],
    d.target ? 'by' : 'anytime', (v) => {
      if (v === 'by') { if (!/^\d{2}:\d{2}$/.test(byTime.value)) byTime.value = '09:00'; d.target = byTime.value; } else d.target = null;
      syncBy(); habitNotice.refresh();
    }, { label: 'Complete by', small: true });
  byTime.addEventListener('input', () => { if (/^\d{2}:\d{2}$/.test(byTime.value)) d.target = byTime.value; habitNotice.refresh(); });
  target.addEventListener('input', () => syncEach());
  const warnActive = () => d.target && d.goal.type !== 'none' && warn.value !== 'none' && (warn.value !== 'default' || defWarn > 0);

  const habitNotice = reminderNotice(() => !!warnActive());
  warn.addEventListener('change', () => {
    habitNotice.refresh();
    if (warnActive()) ensureReminderPermission().then(habitNotice.refresh);
  });
  const past = pastBox('habit-past');
  const syncPast = () => {
    if (isNew || !initial) return;
    const now = collect(), goalNew = !keepBible && goalChanged(initial, now), daysNew = !(now.goal.type === 'none' && initial.goal.type === 'none') && daysChanged(initial, now);
    const had = opts.family ? Fam.doneDays(opts.family.id, null, true)[0] || habit.createdAt : habitStart(getState(), habit);
    past.sync(had < todayKey() && (goalNew || daysNew) ? `Use the new ${goalNew ? (daysNew && now.goal.type !== 'none' && initial.goal.type !== 'none' ? 'goal and days' : 'goal') : 'days'} for past days, too` : '');
    const under = goalNew ? countRow : timesRow;
    if (under.nextSibling !== past.el) under.after(past.el); // moved mid-tap it would miss its own tick
  };
  const err = errorLine();
  // A plan habit is always check-off: the Goal field is hidden while a plan is attached (F2).
  const goalField = groupField('How much', h('div', goal, countRow), 'Count it: tap to add one, tap − to remove one. No goal: just records when it happens (a plus on Today adds one).');
  let keepBible = !!habit?.bible;
  // The plan is only added when the form is saved (Cancel leaves the habit alone).
  let pendingPlan = null;
  const liveBible = () => (habit ? getState().habits.find((x) => x.id === habit.id)?.bible || null : null);
  const bibleField = habit && !opts.family && (habit.bible || (!habit.archived && (looksLikeBibleReading(habit.name) || habit.bibleHistory?.length))) ? (() => {
    const box = h('div.bible-form-row');
    const drawBox = () => {
      const cur = liveBible();
      if (!cur && !keepBible && !habit.bible) {
        box.replaceChildren(h('div.set-row', h('div.set-text', h('span.set-label', 'No reading plan'), h('span.set-desc', 'Follow a plan like Bible in a year. Your past check-offs are kept.')),
          h('div.set-actions', h('button.btn.secondary.small', { type: 'button', id: 'bible-form-add', onclick: () => openBibleSetup({ name: habit.name, hid: habit.id, onSave: (b) => { pendingPlan = b; keepBible = true; draw(); } }) }, 'Add a reading plan'))));
        return;
      }
      box.replaceChildren(keepBible
        ? h('div.set-row', h('div.set-text', h('span.set-label', planById(pendingPlan?.plan || cur?.plan || habit.bible?.plan)?.name || 'Reading plan'), h('span.set-desc', pendingPlan ? 'The plan is added when you save. The habit then has a plan button instead of a circle.' : 'This habit has a plan button instead of a circle.')),
          h('div.set-actions', h('button.btn.secondary.small', { type: 'button', id: 'bible-form-settings', onclick: () => openBibleSetup({ name: habit.name, hid: habit.id, initial: pendingPlan || liveBible() || habit.bible, onSave: (b) => { if (pendingPlan) { pendingPlan = b; draw(); } else saveOrBegin(habit.id, b); } }) }, 'Plan settings'),
            h('button.btn.danger-ghost.small', { type: 'button', id: 'bible-form-remove', onclick: () => { keepBible = false; pendingPlan = null; draw(); } }, 'Remove plan')))
        : h('p.set-desc', 'The plan ends when you save; the habit becomes a plain check-off habit. The days you read stay in your history and in Past plans.',
          h('button.link-btn', { type: 'button', onclick: () => { keepBible = true; draw(); } }, ' Keep it')));
    };
    function draw() { drawBox(); goalField.hidden = keepBible; }
    draw();
    return groupField('Reading plan', box);
  })() : null;
  const schedField = groupField('How often', h('div', sched, daysRow, timesRow));
  const completeByField = groupField('Complete by', h('div', by, byRow, eachRow));

  const assign = assignField({ initial: opts.family ? { who: opts.family.who, mode: opts.family.mode, also: opts.family.also, hh: opts.family.hh } : opts.assign || draft?.assign || null, kind: 'habit', onChange: () => syncFollow() });
  const follow = assign ? followersField({ initial: opts.family?.followers || draft?.followers || null, mine: !!opts.family }) : null;
  function syncFollow() { if (follow) follow.el.hidden = !assign || assign.value().personal; }
  const cats = opts.family ? null : categoryChips(d.category || null); // family items carry no category
  const looks = h('div.form', { id: 'habit-looks-panel', hidden: true },
    groupField('Icon', h('div', emojiGrid, h('div.recur-extra.inline', h('span', 'Or type your own'), custom), h('div.icon-adjust-row', adjustBtn, imageToggle), imgRow, imagePanel)),
    groupField('Color', colors),
    cats ? groupField('Category', cats.el) : null);
  const looksRow = h('button.looks-row', { type: 'button', id: 'habit-looks', 'aria-expanded': 'false', 'aria-controls': 'habit-looks-panel', onclick: () => {
    looks.hidden = !looks.hidden; looksRow.setAttribute('aria-expanded', String(!looks.hidden));
    if (!looks.hidden) looksRow.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
  } }, preview, h('b', cats ? 'Icon, color and category' : 'Icon and color'), h('span', 'Change'), icon('chevronDown', { size: 18 }));
  const form = h('form.form', { onsubmit: (e) => { e.preventDefault(); submit(); }, oninput: () => syncPast(), onchange: () => syncPast(), onclick: () => syncPast(), novalidate: true },
    draft ? draftBar(() => keep.fresh(() => sheet.close(), () => openHabitForm(null, opts))) : null,
    h('div.habit-name-row', field('Name', name)),
    bibleField,
    schedField,
    goalField,
    completeByField,
    warnField,
    habitNotice.el,
    looksRow, looks,
    assign?.el || null,
    follow?.el || null,
    err.el);
  syncFollow();
  noGoalOnly.push(schedField, completeByField);
  syncSched(); syncGoal(); syncBy();

  // The habit fields as the form shows them.
  function collect() {
    const n = name.value.trim();
    const data = {
      name: n, emoji: d.emoji || '✅', icon: d.icon ? { type: 'image', data: d.icon.data } : undefined, color: d.color,
      schedule: scheduleFor(habit?.schedule, d.schedule), // kept (and ignored) for a no-goal habit
      goal: { type: d.goal.type, target: countN(), unit: unit.value.trim() },
      target: d.target || null,
      targets: undefined,
      // undefined = follow the profile default, 0 = none, else minutes (only with a target).
      warn: d.target && warn.value !== 'default' ? (warn.value === 'none' ? 0 : Number(warn.value)) : undefined,
      reminder: null, // habits no longer have a time-of-day reminder (only the "N minutes left" warning)
      category: cats ? cats.value() || undefined : undefined,
    };
    if (d.target && (d.goal.type === 'count' || d.goal.type === 'none') && countN() > 1 && countN() <= 999 && eachBox.checked && d.targets?.length) {
      const ts = d.targets.slice(0, countN()); // the target went down: the extra times are dropped now
      while (ts.length < countN()) ts.push(ts[ts.length - 1]);
      data.targets = ts.sort(); data.target = data.targets[0]; // `target` = the earliest time
    }
    return data;
  }
  const initial = isNew ? null : collect(); // what the form showed when it opened (#172 item 17)
  const opened = isNew ? null : JSON.parse(JSON.stringify(opts.family ? opts.family.item : habit));
  let famBusy = false, saveBtn = null; // a family save in flight (it may sync first, up to 5 s): one Save only (2.1 QA)
  function submit() {
    if (famBusy) return;
    const n = name.value.trim();
    if (!n) { err.show('Please name your habit.', name); return; }
    if (d.goal.type === 'count' && !keepBible && !whole(target.value, 1, COUNT_MAX)) { err.show(`The goal takes a whole number from 1 to ${COUNT_MAX.toLocaleString('en-US')}.`, target); return; }
    const data = collect();
    const fam = opts.family || null;
    const a = assign ? assign.value() : (fam ? { who: fam.who, mode: fam.mode, also: fam.also || null, hh: !!fam.hh, personal: false } : null);
    if (fam || (a && !a.personal)) {
      if (fam) onlyChanged(data, initial, opened, Fam.itemById(fam.id)?.item);
      famBusy = true; if (saveBtn) saveBtn.disabled = true;
      (async () => {
        let ok;
        try {
          if (fam && a.personal && Fam.assignChanged(fam, a)) ok = await Fam.moveToPersonal({ entry: fam, data, past: past.value() });
          else if (fam) ok = !!(await Fam.saveItem({ entry: fam, past: past.value(), kind: 'habit', data, who: a.who, mode: a.mode, also: a.also, hh: a.hh, followers: follow?.value() }));
          else if (isNew) ok = await Fam.saveItem({ entry: null, kind: 'habit', data, who: a.who, mode: a.mode, also: a.also, hh: a.hh, followers: follow?.value() });
          else ok = await Fam.moveToFamily({ kind: 'habit', personalId: habit.id, past: past.value(), data, who: a.who, mode: a.mode, also: a.also, hh: a.hh, followers: follow?.value() });
        } catch (e) { err.show(e.message || 'That couldn’t be saved.'); return; } finally { famBusy = false; if (saveBtn) saveBtn.disabled = false; }
        if (ok) { keep?.done(ok); sheet.close(); }
      })();
      return;
    }
    if ((data.target && warnActive()) && ['default', 'off'].includes(reminderStatus())) ensureReminderPermission();
    if (!isNew) { data.id = habit.id; onlyChanged(data, initial, opened, getState().habits.find((x) => x.id === habit.id)); }
    // A new Bible-reading habit: the plan is offered the first time it is completed (#124), not now.
    if (isNew && looksLikeBibleReading(n)) data.planOffer = true;
    const curBible = isNew ? null : getState().habits.find((x) => x.id === habit.id)?.bible;
    if (keepBible && curBible) { data.bible = curBible; data.goal = { type: 'check', target: 1, unit: '' }; data.targets = undefined; }
    // Remove plan: the plan ends (kept in Past plans with its ticks, with Undo).
    if (!isNew && !keepBible && curBible) endBiblePlan(habit.id);
    const savedId = saveHabit(data, { past: past.value() === true });
    if (!isNew && keepBible && pendingPlan && !curBible) beginBiblePlan(habit.id, pendingPlan);
    keep?.done(savedId);
    sheet.close();
  }

  const footer = [h('span'), (saveBtn = h('button.btn.primary', { type: 'button', onclick: submit }, isNew ? 'Create habit' : 'Save'))];
  const sheet = openSheet({ title: isNew ? 'New habit' : 'Edit habit', content: form, footer, cancel: true, changed: isNew ? null : unsaved(() => [collect(), assign?.value(), follow?.value(), past.value()]), onClose: () => keep?.closed() });
  const keep = isNew ? keepDraft('habit', sheet.panel, () => {
    if (!name.value.trim()) return null;
    const a = assign?.value();
    return { data: { ...collect(), schedule: { ...d.schedule } }, ...(a && !a.personal ? { assign: a, followers: follow?.value() } : {}) };
  }, { restored: !!draft, saved: opts.onSaved }) : null;
}

export { todayKey };
