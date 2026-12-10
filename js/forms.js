// Bottom-sheet forms: quick add, task editor, habit editor.
import { colorSwatch } from './colorPick.js';
import { openJournalForm } from './journalForm.js';
import { h, openSheet, segmented, toast, iconBtn } from './ui.js';
import { icon } from './icons.js';
import { getState, update, uid, getExternal } from './store.js';
import { ctx } from './ctx.js';
import { parseQuick } from './parse.js';
import { saveTask, deleteTask, saveHabit, saveBibleSettings, endBiblePlan } from './actions.js';
import { looksLikeBibleReading } from './bibleLogic.js';
import { openBibleSetup, beginBiblePlan, saveOrBegin } from './biblePlan.js';
import { planById } from './biblePlans.js';
import { taskDefaultReminder } from './logic.js';
import { openWorkoutForm } from './workoutForm.js';
import { openStartOrLog } from './activeWorkout.js';
import { reminderStatus, reminderProblem, ensureReminderPermission } from './reminders.js';
import { closeAllSheets } from './ui.js';
import { dow, fmtTime, fmtDuration, relativeLabel, weekdayLabels, isValidKey, todayKey } from './dates.js';
import { habitIcon, processIcon, validIcon, blobFromSrc, hasTransparency, ICON_MAX_BYTES, imageSources, firstGrapheme } from './habitIcon.js';
import { openCropper, emojiCanvas, srcToCanvas } from './cropper.js';
import { pushCoversForNotes, onPushChange } from './push.js';
import { getActiveProfile } from './store.js';
import { addPhoto, fileUrl, deleteFiles, assignFiles, MAX_PER_TASK } from './attachments.js';
import { photoStatus as syncedPhotoStatus } from './fileSync.js';
import { assignField, followersField } from './assignUi.js';
import * as Fam from './family.js';
import { hold, goneToast } from './freshGate.js';

// 2.1 (#172 item 17): while the app is updating after an open / resume, opening a task / habit form waits for the sync and then
// opens with the latest copy of the item (gone → a short toast). Returns true when the open was held.
function heldOpen(kind, item, opts, open) {
  const fam = opts.family || null;
  const id = fam ? fam.id : item?.id;
  return !!hold(`form:${kind}:${id || 'new'}`, () => {
    if (!id) return open(item, opts);
    if (fam) {
      const live = Fam.itemById(id);
      if (!live) return goneToast('This');
      const full = { ...fam, ...live };
      return open(full.item, { ...opts, family: full });
    }
    const cur = getState()[kind === 'task' ? 'tasks' : 'habits'].find((x) => x.id === id);
    if (!cur) return goneToast(kind === 'task' ? 'This task' : 'This habit');
    return open(cur, opts);
  });
}
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/**
 * The form saves only what the user changed (#172 item 17): a field the user left as the form showed it when it opened (= the item as
 * stored then, `opened`) takes the item's current stored value instead, so a change synced from another device meanwhile survives.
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

/** A household task whose form says "No reminder" (2.0): tasks made before 2.0 are reminded at their time unless this is set (js/familyRemind.js). */
const noRem = (d) => ({ ...d, noRemind: d.reminder == null && !d.reminderAt });
/** Live note under a reminder field: explains if the reminder can't fire and how to fix it. */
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
      el.replaceChildren(icon('bell', { size: 15 }), h('span', 'You’ll get a notification while Daily Tracker is open or was recently used.'));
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

/** Run fn on push-state changes while el is in the page; stop listening once it has been removed. */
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
  const ws = getState().settings.weekStart;
  return Array.from({ length: 7 }, (_, i) => (ws + i) % 7);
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
  // A custom colour (#82): the same picker as the accent colour (preview live, saved on Done). Stored as a plain #rrggbb.
  const isCustom = custom && !colors.includes(value);
  const cus = custom ? colorSwatch({
    value, checked: isCustom, label: 'Custom colour',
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

// ---------------- Quick add ----------------
export function openQuickAdd() {
  const st = getState();
  const input = h('input.input.qa-input', {
    type: 'text', placeholder: 'Try “Gym 6pm” or “Call mom tomorrow 14:30”', autofocus: true,
    'aria-label': 'New task', enterkeyhint: 'done', autocomplete: 'off', maxlength: 200, spellcheck: 'true',
  });
  const preview = h('div.qa-preview');
  const ignore = { date: false, time: false, duration: false }; // guesses the user tapped away
  const parsed = () => {
    const p = parseQuick(input.value, todayKey(), { noDate: ignore.date, noTime: ignore.time, noDuration: ignore.duration });
    p.date = p.date || ctx.ui.date;
    return p;
  };
  const NAMES = { date: 'date', time: 'time', duration: 'duration' };
  function renderPreview() {
    if (!input.value.trim()) Object.keys(ignore).forEach((k) => { ignore[k] = false; });
    const p = parsed();
    const full = parseQuick(input.value, todayKey());
    const chip = (ic, text, cls = '') => h(`span.pchip${cls ? '.' + cls : ''}`, icon(ic, { size: 14 }), text);
    // A recognised guess is a button: tapping it drops the guess and keeps the words in the title.
    const guess = (key, ic, text) => h('button.pchip.guess', {
      type: 'button', title: `Keep “${p.parts[key]}” in the title`,
      'aria-label': `${NAMES[key]}: ${text}. Tap to keep “${p.parts[key]}” in the title instead`,
      onclick: () => { ignore[key] = true; renderPreview(); input.focus(); },
    }, icon(ic, { size: 14 }), text, icon('x', { size: 12, cls: 'pchip-x' }));
    const restore = (key) => h('button.pchip.muted.restore', {
      type: 'button', 'aria-label': `Use “${full.parts[key]}” as the ${NAMES[key]} again`,
      onclick: () => { Object.keys(ignore).forEach((k) => { if (k === key || !full.parts[k]) ignore[k] = false; }); renderPreview(); input.focus(); },
    }, icon('refresh', { size: 12 }), `“${full.parts[key]}” as ${NAMES[key]}`);
    const fmt = st.settings.timeFormat;
    const chips = [];
    chips.push(p.parts.date ? guess('date', 'calendar', relativeLabel(p.date)) : chip('calendar', relativeLabel(p.date)));
    if (p.time) chips.push(p.parts.time ? guess('time', 'clock', fmtTime(p.time, fmt)) : chip('clock', fmtTime(p.time, fmt)));
    if (p.duration) chips.push(guess('duration', 'clock', fmtDuration(p.duration)));
    if (!p.time && !p.duration) chips.push(chip('list', 'Anytime', 'muted'));
    if (p.tag) chips.push(chip('tag', p.tag));
    // Offer a restore chip for every guess the full parse found but this one doesn't show.
    for (const key of Object.keys(ignore)) if (full.parts[key] && !p.parts[key]) chips.push(restore(key));
    const showTitle = input.value.trim() && p.title !== input.value.trim();
    preview.replaceChildren(...chips);
    titleLine.textContent = showTitle ? `Title: “${p.title}”` : '';
  }
  const titleLine = h('p.qa-title', { 'aria-live': 'polite' });
  input.addEventListener('input', renderPreview);
  renderPreview();

  const submit = () => {
    const raw = input.value.trim();
    if (!raw) {
      input.classList.remove('shake'); void input.offsetWidth; input.classList.add('shake');
      input.focus();
      return;
    }
    const p = parsed();
    const data = {
      title: p.title.slice(0, 200), date: p.date, time: p.time, duration: p.duration,
      category: p.tag ? ensureCategory(p.tag) : null,
      // Profile defaults: Anytime → reminder at the default time; timed → at the event time.
      ...taskDefaultReminder(getState(), p.time),
    };
    saveTask(data);
    // First reminder ever: let the browser ask (never switches notifications back on by itself).
    if ((data.reminder !== null || data.reminderAt) && reminderStatus() === 'default') ensureReminderPermission();
    sheet.close();
    const where = relativeLabel(p.date);
    if (p.date !== ctx.ui.date) {
      toast(`Added to ${where}${p.time ? ' at ' + fmtTime(p.time, st.settings.timeFormat) : ''}`,
        { action: 'View', onAction: () => { ctx.setDate(p.date); ctx.go('today'); } });
    }
  };

  const form = h('form.qa-form', { onsubmit: (e) => { e.preventDefault(); submit(); } },
    input,
    preview,
    titleLine,
    h('p.field-hint', 'Tap a guessed date or time to keep those words in the title. Understands today, tomorrow, weekdays, “6pm”, “18:00”, “at 9”, “for 30m”, and #tags.'),
    h('div.qa-actions',
      h('button.btn.ghost', {
        type: 'button',
        onclick: () => {
          const p = parsed();
          sheet.close();
          openTaskForm(null, {
            title: input.value.trim() ? p.title : '', date: p.date, time: p.time, duration: p.duration,
            category: p.tag ? findCategory(p.tag) : null, newCategory: p.tag && !findCategory(p.tag) ? p.tag : null,
          });
        },
      }, 'More options'),
      h('button.btn.primary', { type: 'submit' }, icon('plus', { size: 18 }), 'Add task')));

  const modeSwitch = segmented([
    { value: 'task', label: 'Task', icon: 'check' },
    { value: 'habit', label: 'Habit', icon: 'habits' },
    { value: 'workout', label: 'Workout', icon: 'dumbbell' },
    { value: 'journal', label: 'Journal', icon: 'book' },
  ], 'task', (v) => {
    if (v === 'habit') { sheet.close(); openHabitForm(null); }
    if (v === 'workout') { sheet.close(); openStartOrLog(); }
    if (v === 'journal') { sheet.close(); openJournalForm(ctx.ui.date); }
  }, { label: 'What to add' });

  const sheet = openSheet({ title: 'Quick add', content: [modeSwitch, form] });
}

// ---------------- Task form ----------------
/**
 * opts.onClose(result): called after the form closes (e.g. so the View sheet can take focus back).
 * opts.family: the family entry being edited (households stage 3; `task` is then its fields). Owners get "Assign to".
 */
export function openTaskForm(task, defaults = {}, opts = {}) {
  if (heldOpen('task', task, opts, (t, o) => openTaskForm(t, defaults, o))) return;
  const st = getState();
  const isNew = !task;
  const d = task ? JSON.parse(JSON.stringify(task)) : {
    title: '', notes: '', date: ctx.ui.date, time: null, duration: null, category: null,
    reminder: null, reminderAt: null, recur: { type: 'none', days: [], interval: 2 }, ...defaults,
  };
  // A new task starts with the profile's default reminder (unless the caller chose one).
  if (isNew && !('reminder' in defaults) && !('reminderAt' in defaults)) Object.assign(d, taskDefaultReminder(st, d.time));
  if (!d.recur) d.recur = { type: 'none', days: [], interval: 2 };
  // A #tag typed in quick add becomes a category only if the task is actually saved.
  const pendingCat = d.newCategory ? d.newCategory.charAt(0).toUpperCase() + d.newCategory.slice(1, 40) : null;
  delete d.newCategory;
  if (pendingCat) d.category = '__new';

  const title = h('input.input', { type: 'text', value: d.title, placeholder: 'What do you need to do?', maxlength: 200, autofocus: isNew && !d.title, required: true, autocomplete: 'off' });
  const notes = h('textarea.input', { rows: 2, placeholder: 'Notes (optional)', maxlength: 2000 }, d.notes || '');
  const date = h('input.input', { type: 'date', value: d.date, required: true });
  const time = h('input.input', { type: 'time', value: d.time || '' });
  const clearTime = h('button.btn.ghost.small', { type: 'button', onclick: () => { time.value = ''; time.dispatchEvent(new Event('input')); } }, 'Clear');
  // An older household task (before 2.0) with a time, for Only / Everyone people, was reminded at its start time: the form shows that, so saving doesn't silently turn it off.
  const legacyRemind = !!opts.family && !!d.time && (opts.family.mode === 'only' || opts.family.mode === 'everyone') && d.reminder == null && !d.reminderAt && !d.noRemind;
  const reminder = select([['', 'No reminder'], [0, 'At the time'], [5, '5 min before'], [10, '10 min before'], [15, '15 min before'], [30, '30 min before'], [60, '1 hour before']], d.reminder ?? (legacyRemind ? 0 : ''));
  const reminderField = field('Reminder', reminder);
  // Anytime tasks (no start time): remind at a chosen time of day instead of "N min before".
  const reminderAt = h('input.input', { type: 'time', value: d.reminderAt || '', 'aria-label': 'Reminder time' });
  const clearAt = h('button.btn.ghost.small', { type: 'button', onclick: () => { reminderAt.value = ''; touched = true; syncTime(); } }, 'None');
  const reminderAtField = h('div.field', h('label.field-label', { for: 'task-remind-at' }, 'Reminder at ', clearAt), reminderAt);
  reminderAt.id = 'task-remind-at';
  // 2.4.0: no Duration field (a stored duration is kept); the reminder shows once a time is entered. An older Anytime task's
  // "Reminder at" still shows while it has one, so it can be cleared.
  const keepAt = !!d.reminderAt;
  const timeExtras = h('div.grid-2', reminderField, reminderAtField);
  const hasReminder = () => (time.value ? reminder.value !== '' : !!reminderAt.value);
  const taskNotice = reminderNotice(hasReminder);
  // Once the user touches a reminder control, picking a time no longer swaps in the default.
  let touched = false;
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
    // New task, reminder untouched: keep the profile default in step with Anytime / timed.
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
  let daysTouched = !isNew;
  const makeDayChips = () => dayChips(recur.days, (v) => { recur.days = v; daysTouched = true; });
  date.addEventListener('change', () => {
    if (daysTouched || !isValidKey(date.value)) return;
    recur.days = [dow(date.value)];
    daysRow.replaceChildren(makeDayChips());
  });
  const recurSel = select([['none', 'Does not repeat'], ['daily', 'Every day'], ['weekdays', 'Every weekday (Mon–Fri)'], ['weekly', 'Weekly on…'], ['monthly', 'Monthly (same date)'], ['interval', 'Every N days']], recur.type);
  const daysRow = h('div.recur-extra', makeDayChips());
  const intervalInput = h('input.input.narrow', { type: 'number', min: 2, max: 365, value: recur.interval || 2, inputmode: 'numeric', 'aria-label': 'Repeat every N days' });
  const intervalRow = h('div.recur-extra.inline', h('span', 'Every'), intervalInput, h('span', 'days'));
  const syncRecur = () => {
    recur.type = recurSel.value;
    daysRow.hidden = recur.type !== 'weekly';
    intervalRow.hidden = recur.type !== 'interval';
    assign?.refresh?.(); // "Take turns" needs a repeating task
  };
  recurSel.addEventListener('change', syncRecur);
  // "Must be done on this day": keeps the task out of Today's Future tasks (can't be done ahead of time).
  const fixedDay = h('input', { type: 'checkbox', checked: !!d.fixedDay, id: 'task-fixed-day' });
  const fixedRow = h('label.check-row', { for: 'task-fixed-day' }, fixedDay, h('span', 'Must be done on this day'));

  // Photos: added files are stored right away (IndexedDB) but only kept if you save;
  // removals apply on save. Cancel undoes both.
  const photos = { list: [...(d.attachments || [])], added: [], saved: false };
  const photoGrid = h('ul.photo-grid', { 'aria-label': 'Photos' });
  const photoStatus = h('p.field-hint.photo-status', { role: 'status', 'aria-live': 'polite' });
  const photoInput = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: () => { const f = [...photoInput.files]; photoInput.value = ''; addPhotos(f); } });
  const addBtn = h('button.btn.secondary.small', { type: 'button', onclick: () => photoInput.click() }, icon('upload', { size: 16 }), 'Add photo');
  if (getExternal()) { addBtn.hidden = true; photoInput.disabled = true; } // another person's photos live in their account
  const urls = [];
  function renderPhotos() {
    urls.splice(0).forEach((u) => URL.revokeObjectURL(u));
    photoGrid.replaceChildren(...photos.list.map((a, i) => {
      const img = h('img', { alt: `${title.value.trim() || 'Task'} – photo ${i + 1}`, width: 72, height: 72 });
      fileUrl(a.id).then((u) => { if (u) { urls.push(u); img.src = u; } else { const li = img.closest('li'); li?.classList.add('missing'); li?.append(h('span.photo-elsewhere', syncedPhotoStatus(getActiveProfile()?.id, a.id) === 'downloading' ? 'Downloading…' : 'Photo on another device')); } });
      return h('li.photo-item', img, getExternal() ? null : h('button.photo-remove', {
        type: 'button', 'aria-label': `Remove photo ${i + 1}`,
        onclick: () => { photos.list.splice(i, 1); renderPhotos(); photoStatus.textContent = 'Photo removed – Save to apply.'; addBtn.focus(); },
      }, icon('x', { size: 14 })));
    }));
    addBtn.disabled = photos.list.length >= MAX_PER_TASK;
  }
  async function addPhotos(files) {
    const room = MAX_PER_TASK - photos.list.length;
    if (room <= 0) { photoStatus.textContent = `A task can have up to ${MAX_PER_TASK} photos.`; return; }
    const imgs = files.filter((f) => f && /^image\//.test(f.type || ''));
    if (!imgs.length) { photoStatus.textContent = files.length ? 'That file isn’t an image.' : ''; return; }
    const take = imgs.slice(0, room);
    for (let i = 0; i < take.length; i++) {
      photoStatus.textContent = take.length > 1 ? `Processing photo ${i + 1} of ${take.length}…` : 'Processing photo…';
      try {
        const a = await addPhoto(take[i], getActiveProfile().id, task?.id || null);
        photos.list.push(a); photos.added.push(a.id);
        renderPhotos();
      } catch (e) { photoStatus.textContent = e.message || 'That photo couldn’t be added.'; return; }
    }
    photoStatus.textContent = imgs.length > room ? `Added ${take.length}. A task can have up to ${MAX_PER_TASK} photos.` : `${take.length === 1 ? 'Photo' : `${take.length} photos`} added.`;
  }
  renderPhotos();
  const photoField = h('div.field.photo-field',
    h('span.field-label', 'Photos'), photoGrid,
    h('div.recur-extra.inline', addBtn, photoInput), photoStatus);

  // Assign to (owners with a household; stage 3): who the item is for. Anyone else than just the current user makes it a family item.
  const assign = assignField({ initial: opts.family ? { who: opts.family.who, mode: opts.family.mode, also: opts.family.also } : null, onChange: () => syncAssign(), rotation: () => recur.type !== 'none' });
  const famNote = h('p.field-hint', 'Shared items don’t carry photos. A reminder goes to the people it’s assigned to (on their turn, for Take turns).');
  const follow = assign ? followersField({ initial: opts.family?.followers || null, mine: !!opts.family }) : null; // #169
  function syncAssign() {
    const shared = !!assign && !assign.value().personal;
    famNote.hidden = !shared;
    photoField.hidden = shared;
    if (follow) follow.el.hidden = !shared;
  }
  const err = h('p.form-error', { role: 'alert' });
  const form = h('form.form', {
    onsubmit: (e) => { e.preventDefault(); submit(); }, novalidate: true,
    // Desktop: drop or paste images anywhere on the form.
    ondragover: (e) => { if ([...(e.dataTransfer?.items || [])].some((i) => i.kind === 'file')) e.preventDefault(); },
    ondrop: (e) => { const f = [...(e.dataTransfer?.files || [])]; if (f.length) { e.preventDefault(); addPhotos(f); } },
    onpaste: (e) => { const f = [...(e.clipboardData?.files || [])].filter((x) => /^image\//.test(x.type)); if (f.length) { e.preventDefault(); addPhotos(f); } },
  },
    field('Title', title),
    field('Notes', notes),
    photoField,
    h('div.grid-2', field('Date', date), h('div.field', h('label.field-label', { for: 'task-time' }, 'Time ', clearTime), time)),
    timeExtras,
    taskNotice.el,
    groupField('Category', catWrap),
    field('Repeat', recurSel),
    daysRow, intervalRow,
    fixedRow,
    assign?.el || null,
    follow?.el || null,
    assign ? famNote : null,
    err);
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
      recur: { type: recur.type, days: [...recur.days], interval: Math.max(2, Math.min(365, parseInt(intervalInput.value, 10) || 2)) },
    };
    data.fixedDay = fixedDay.checked;
    return data;
  }
  const initial = isNew ? null : collect(true); // what the form showed when it opened (#172 item 17)
  const opened = isNew ? null : JSON.parse(JSON.stringify(opts.family ? opts.family.item : task));
  let famBusy = false, saveBtn = null; // a family save in flight (it may sync first, up to 5 s): one Save only (2.1 QA)
  function submit() {
    if (famBusy) return;
    const t = title.value.trim();
    if (!t) { err.textContent = 'Please give the task a title.'; title.focus(); return; }
    if (!isValidKey(date.value)) { err.textContent = 'Please pick a valid date.'; date.focus(); return; }
    const data = collect();
    // Family items (stage 3): not just the current user → saved as a family item (or moved between the profile and the family).
    const fam = opts.family || null;
    const a = assign ? assign.value() : (fam ? { who: fam.who, mode: fam.mode, also: fam.also || null, personal: false } : null);
    if (fam || (a && !a.personal)) {
      if (fam) onlyChanged(data, initial, opened, Fam.itemById(fam.id)?.item);
      famBusy = true; if (saveBtn) saveBtn.disabled = true;
      (async () => {
        let ok;
        try {
          if (fam && a.personal && Fam.assignChanged(fam, a)) ok = await Fam.moveToPersonal({ entry: fam, data });
          else if (fam) ok = !!(await Fam.saveItem({ entry: fam, kind: 'task', data: noRem(data), who: a.who, mode: a.mode, also: a.also, followers: follow?.value() }));
          else if (isNew) ok = !!(await Fam.saveItem({ entry: null, kind: 'task', data: noRem(data), who: a.who, mode: a.mode, also: a.also, followers: follow?.value() }));
          else ok = await Fam.moveToFamily({ kind: 'task', personalId: task.id, data, who: a.who, mode: a.mode, also: a.also, followers: follow?.value() });
        } catch (e) { err.textContent = e.message || 'That couldn’t be saved.'; return; } finally { famBusy = false; if (saveBtn) saveBtn.disabled = false; }
        if (ok) sheet.close();
      })();
      return;
    }
    if (!isNew) {
      // Deleted in another window while this form was open: don't bring it back.
      if (!getState().tasks.some((x) => x.id === task.id)) { sheet.close(); toast('This task was deleted in another window, so the changes weren’t saved.'); return; }
      data.id = task.id;
      onlyChanged(data, initial, opened, getState().tasks.find((x) => x.id === task.id));
    }
    if ((data.reminder !== null || data.reminderAt) && ['default', 'off'].includes(reminderStatus())) ensureReminderPermission();
    data.attachments = photos.list.map((a) => ({ id: a.id, w: a.w, h: a.h, type: a.type }));
    // Photos untouched in this form: keep the stored list (photos added on another device meanwhile stay; #172 item 17).
    if (!isNew && same(data.attachments.map((x) => x.id), (opened.attachments || []).map((x) => x.id))) {
      const cur = getState().tasks.find((x) => x.id === task.id);
      if (cur) data.attachments = JSON.parse(JSON.stringify(cur.attachments || []));
    }
    const savedId = saveTask(data);
    // Photos: point new files at the task; delete the ones removed in this edit.
    const kept = new Set(photos.list.map((a) => a.id));
    if (photos.added.length) assignFiles(photos.added.filter((x) => kept.has(x)), savedId, getActiveProfile().id).catch(() => {});
    const removed = [...(d.attachments || []), ...photos.added.map((id) => ({ id }))].map((a) => a.id).filter((x) => !kept.has(x));
    if (removed.length) deleteFiles(removed).catch(() => {});
    photos.saved = true;
    sheet.close();
  }

  const footer = [
    !isNew ? h('button.btn.danger-ghost', {
      type: 'button',
      onclick: async () => { const ok = opts.family ? await Fam.deleteItem(opts.family) : await deleteTask(task.id, ctx.ui.date); if (ok) sheet.close(); },
    }, icon('trash', { size: 18 }), 'Delete') : h('span'),
    (saveBtn = h('button.btn.primary', { type: 'button', onclick: submit }, isNew ? 'Add task' : 'Save')),
  ];
  const sheet = openSheet({
    title: isNew ? 'New task' : 'Edit task', content: form, footer,
    onClose: (r) => {
      urls.forEach((u) => URL.revokeObjectURL(u));
      // Cancelled: forget photos added in this session (removed ones were never deleted).
      if (!photos.saved && photos.added.length) deleteFiles(photos.added).catch(() => {});
      opts.onClose?.(r);
    },
  });
}

// ---------------- Habit form ----------------
/** "30 min", "1 hour", "2 hours" for the warning choices. */
const fmtWarnShort = (m) => (m % 60 === 0 ? `${m / 60} hour${m === 60 ? '' : 's'}` : `${m} min`);

/** Keep the stored schedule's other fields as they were; only the chosen type's own field changes. */
function scheduleFor(orig, ui) {
  const out = { ...(orig || {}), type: ui.type };
  if (ui.type === 'days') out.days = [...ui.days];
  if (ui.type === 'perWeek') out.times = ui.times || 3;
  if (!orig && ui.type !== 'days') delete out.days;
  return out;
}

/** opts.family: the family entry being edited (households stage 3; `habit` is then its fields). Owners get "Assign to". */
/** Category chips (None, each category, + New) for the habit form (#151: habits have categories, like tasks). */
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

export function openHabitForm(habit, opts = {}) {
  if (heldOpen('habit', habit, opts, (x, o) => openHabitForm(x, o))) return;
  const isNew = !habit;
  const d = habit ? JSON.parse(JSON.stringify(habit)) : {
    name: '', emoji: '✅', color: HABIT_COLORS[Math.floor(Math.random() * HABIT_COLORS.length)],
    schedule: { type: 'daily', days: [1, 2, 3, 4, 5], times: 3 },
    goal: { type: 'check', target: 8, unit: '' }, target: null, reminder: null,
  };
  if (d.goal.type !== 'count') d.goal.target = d.goal.target > 1 ? d.goal.target : 8;

  const name = h('input.input', { type: 'text', value: d.name, placeholder: 'e.g. Drink water, Read, Meditate', maxlength: 100, autofocus: isNew, autocomplete: 'off' });

  // Icon picker: emoji grid, custom emoji, or an image (e.g. an iOS Genmoji, which isn't text).
  if (!validIcon(d.icon)) delete d.icon;
  const preview = h('span.emoji-preview', { style: { '--c': d.color }, 'aria-hidden': 'true' });
  const emojiGrid = h('div.emoji-grid', { role: 'radiogroup', 'aria-label': 'Icon' });
  const custom = h('input.input.narrow', { type: 'text', maxlength: 8, placeholder: '🙂', 'aria-label': 'Custom emoji', value: EMOJIS.includes(d.emoji) ? '' : d.emoji });
  const setEmoji = (e) => { d.emoji = e; delete d.icon; renderEmojis(); };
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
  // Adjust: scale, rotate and position the current icon (emoji, Genmoji or photo) in the editor (#60, #70). An emoji
  // becomes a small transparent image icon (its emoji text stays as the fallback); an image is edited from what's stored.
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
    { value: 'daily', label: 'Every day' }, { value: 'days', label: 'Some days' }, { value: 'perWeek', label: 'X / week' },
  ], d.schedule.type, (v) => { d.schedule.type = v; syncSched(); }, { label: 'Schedule' });

  // Goal
  const target = h('input.input.narrow', { type: 'number', min: 1, max: 999, value: d.goal.target, inputmode: 'numeric', 'aria-label': 'Daily target' });
  const unit = h('input.input', { type: 'text', value: d.goal.unit || '', placeholder: 'unit (glasses, pages…)', maxlength: 24, 'aria-label': 'Unit' });
  const countRow = h('div.recur-extra.inline', h('span', 'Target'), target, unit);
  const noGoalOnly = []; // sections that don't apply to a "no goal" habit (every day, no time); filled below
  const syncGoal = () => {
    countRow.hidden = d.goal.type !== 'count';
    const none = d.goal.type === 'none';
    for (const el of noGoalOnly) el.hidden = none;
    syncEach(); syncBy();
  };
  const goal = segmented([
    { value: 'check', label: 'Check off' }, { value: 'count', label: 'Count' }, { value: 'none', label: 'No goal' },
  ], d.goal.type, (v) => { d.goal.type = v; syncGoal(); }, { label: 'Goal' });

  // Complete by: Anytime, or a target time. A target enables the "N minutes left" warning.
  const byTime = h('input.input', { type: 'time', value: d.target || '', 'aria-label': 'Complete by' });
  const byLabel = h('span', 'Complete by');
  const byRow = h('div.recur-extra.inline', byLabel, byTime);
  // A count habit above 1 can have a time per instance: "Complete each by a time" shows one field per instance.
  const eachBox = h('input', { type: 'checkbox', checked: Array.isArray(d.targets) && d.targets.length > 1, 'aria-label': 'Complete each by a time' });
  const eachFields = h('div.each-times');
  const eachRow = h('div.recur-extra', h('label.check-row', eachBox, h('span', 'Complete each by a time')), eachFields);
  const countN = () => (d.goal.type === 'count' || d.goal.type === 'none' ? Math.max(1, Math.min(999, parseInt(target.value, 10) || 1)) : 1);
  const syncEach = () => {
    const n = countN();
    const can = !!d.target && n > 1;
    eachRow.hidden = !can;
    byLabel.textContent = d.goal.type === 'count' && n > 1 ? 'Complete all by' : 'Complete by';
    const on = can && eachBox.checked;
    byRow.hidden = !d.target || on;
    // Hiding the fields (or a count that is briefly 1 or blank while retyping) keeps the times; only saving drops the extras.
    if (!on) { eachFields.replaceChildren(); return; }
    // Fields for the first n times; new ones (the target went up, or "each" was just ticked) copy the last time.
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
  const err = h('p.form-error', { role: 'alert' });
  // A plan habit is always check-off: the Goal field is hidden while a plan is attached (F2).
  const goalField = groupField('Goal', h('div', goal, countRow), 'Count goals: tap to add one, tap − to remove one. No goal: just records when it happens (a plus on Today adds one).');
  // A Bible reading-plan habit (#75): its plan is changed in the plan sheet; here it can be opened or taken off.
  let keepBible = !!habit?.bible;
  // A habit that looks like Bible reading but has no plan can get one here (#91). The plan is only added when the form is saved (Cancel leaves the habit alone).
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
  const schedField = groupField('Schedule', h('div', sched, daysRow, timesRow));
  const completeByField = groupField('Complete by', h('div', by, byRow, eachRow));

  const assign = assignField({ initial: opts.family ? { who: opts.family.who, mode: opts.family.mode, also: opts.family.also } : null, kind: 'habit', onChange: () => syncFollow() });
  // Household habits have "Followed by" too (user, 2026-12-10): every owner by default, like household tasks.
  const follow = assign ? followersField({ initial: opts.family?.followers || null, mine: !!opts.family }) : null;
  function syncFollow() { if (follow) follow.el.hidden = !assign || assign.value().personal; }
  const cats = opts.family ? null : categoryChips(d.category || null); // family items carry no category
  const form = h('form.form', { onsubmit: (e) => { e.preventDefault(); submit(); }, novalidate: true },
    h('div.habit-name-row', preview, field('Name', name)),
    bibleField,
    groupField('Icon', h('div', emojiGrid, h('div.recur-extra.inline', h('span', 'Or type your own'), custom), h('div.icon-adjust-row', adjustBtn, imageToggle), imgRow, imagePanel)),
    groupField('Color', colors),
    cats ? groupField('Category', cats.el) : null,
    schedField,
    goalField,
    completeByField,
    warnField,
    habitNotice.el,
    assign?.el || null,
    follow?.el || null,
    err);
  syncFollow();
  noGoalOnly.push(schedField, completeByField);
  syncSched(); syncGoal(); syncBy();

  // The habit fields as the form shows them.
  function collect() {
    const n = name.value.trim();
    const data = {
      name: n, emoji: d.emoji || '✅', icon: d.icon ? { type: 'image', data: d.icon.data } : undefined, color: d.color,
      schedule: scheduleFor(habit?.schedule, d.schedule), // kept (and ignored) for a no-goal habit
      goal: { type: d.goal.type, target: d.goal.type === 'count' || d.goal.type === 'none' ? Math.max(1, Math.min(999, parseInt(target.value, 10) || 1)) : 1, unit: unit.value.trim() },
      target: d.target || null,
      targets: undefined,
      // undefined = follow the profile default, 0 = none, else minutes (only with a target).
      warn: d.target && warn.value !== 'default' ? (warn.value === 'none' ? 0 : Number(warn.value)) : undefined,
      reminder: null, // habits no longer have a time-of-day reminder (only the "N minutes left" warning)
      category: cats ? cats.value() || undefined : undefined,
    };
    if (d.target && (d.goal.type === 'count' || d.goal.type === 'none') && countN() > 1 && eachBox.checked && d.targets?.length) {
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
    if (!n) { err.textContent = 'Please name your habit.'; name.focus(); return; }
    const data = collect();
    // Family items (stage 3): not just the current user → a family item (or moved between the profile and the family).
    const fam = opts.family || null;
    const a = assign ? assign.value() : (fam ? { who: fam.who, mode: fam.mode, also: fam.also || null, personal: false } : null);
    if (fam || (a && !a.personal)) {
      if (fam) onlyChanged(data, initial, opened, Fam.itemById(fam.id)?.item);
      famBusy = true; if (saveBtn) saveBtn.disabled = true;
      (async () => {
        let ok;
        try {
          if (fam && a.personal && Fam.assignChanged(fam, a)) ok = await Fam.moveToPersonal({ entry: fam, data });
          else if (fam) ok = !!(await Fam.saveItem({ entry: fam, kind: 'habit', data, who: a.who, mode: a.mode, also: a.also, followers: follow?.value() }));
          else if (isNew) ok = !!(await Fam.saveItem({ entry: null, kind: 'habit', data, who: a.who, mode: a.mode, also: a.also, followers: follow?.value() }));
          else ok = await Fam.moveToFamily({ kind: 'habit', personalId: habit.id, data, who: a.who, mode: a.mode, also: a.also, followers: follow?.value() });
        } catch (e) { err.textContent = e.message || 'That couldn’t be saved.'; return; } finally { famBusy = false; if (saveBtn) saveBtn.disabled = false; }
        if (ok) sheet.close();
      })();
      return;
    }
    if ((data.target && warnActive()) && ['default', 'off'].includes(reminderStatus())) ensureReminderPermission();
    if (!isNew) { data.id = habit.id; onlyChanged(data, initial, opened, getState().habits.find((x) => x.id === habit.id)); }
    // A new habit that looks like Bible reading: the reading plan is offered the first time it is completed (#124), not now.
    if (isNew && looksLikeBibleReading(n)) data.planOffer = true;
    const curBible = isNew ? null : getState().habits.find((x) => x.id === habit.id)?.bible;
    if (keepBible && curBible) { data.bible = curBible; data.goal = { type: 'check', target: 1, unit: '' }; data.targets = undefined; }
    // Remove plan (#101): the plan ends (kept in Past plans with its ticks, with Undo), like "End this plan".
    if (!isNew && !keepBible && curBible) endBiblePlan(habit.id);
    const savedId = saveHabit(data);
    if (!isNew && keepBible && pendingPlan && !curBible) beginBiblePlan(habit.id, pendingPlan);
    sheet.close();
  }

  const footer = [h('span'), (saveBtn = h('button.btn.primary', { type: 'button', onclick: submit }, isNew ? 'Create habit' : 'Save'))];
  const sheet = openSheet({ title: isNew ? 'New habit' : 'Edit habit', content: form, footer });
}

export { todayKey };
