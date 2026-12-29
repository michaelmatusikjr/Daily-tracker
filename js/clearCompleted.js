// Settings › Storage: habits and workouts are never touched.
import { h, openSheet, toast, confirmDialog, segmented } from './ui.js';
import { icon } from './icons.js';
import { getState, update, getActiveProfile, mutateProfileData } from './store.js';
import { isRecurring, occursOn } from './logic.js';
import { todayKey, toKey, addMonths, addDays, fmtDateShort, isValidKey } from './dates.js';
import { isSynced } from './sync.js';
import { ctx } from './ctx.js';
import { archivedRow } from './archivedTasks.js';

const UNDO_MS = 10000;      // how long the Undo toast stays
const HORIZON = 800;        // days looked ahead to decide whether a repeating series is still running
export const fmtBytes = (b) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);
const big = (b) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : fmtBytes(b));
const bytesOf = (v) => JSON.stringify(v).length * 2; // localStorage is UTF-16 (2 bytes per character)

const completedDay = (t) => (t.completedAt ? toKey(new Date(t.completedAt)) : t.date);

/**
 * Done one-offs completed before `cutoff`, and finished repeating series. `partial`: running repeating tasks that keep
 * going but lose their completions before the cutoff (clearHistory sets `clearedBefore`).
 */
export function planClear(state, cutoff) {
  const today = todayKey();
  if (cutoff > today) cutoff = today; // never today or later, whatever a date field let through
  const tasks = [];
  const partial = [];
  for (const t of state.tasks) {
    if (!isRecurring(t)) {
      if (t.done && completedDay(t) < cutoff) tasks.push(t);
      continue;
    }
    const done = Object.keys(t.doneDates || {}).filter((k) => t.doneDates[k] && k < cutoff);
    if (!done.length) continue;
    let running = false;
    const later = Object.keys(t.doneDates).some((k) => t.doneDates[k] && k >= cutoff);
    for (let i = 0, k = cutoff; i < HORIZON && !running && !later; i++, k = addDays(k, 1)) running = occursOn(t, k);
    if (!running && !later) tasks.push(t); // finished series: cleared like a one-off
    else partial.push({ t, n: done.length }); // still running: only its old history goes
  }
  return { tasks, partial };
}

function clearHistory(t, cutoff) {
  const gone = { id: t.id, set: null, prevBefore: t.clearedBefore, done: {}, doneAt: {}, exceptions: [] };
  const before = (k) => k < cutoff;
  for (const k of Object.keys(t.doneDates || {})) if (before(k)) { gone.done[k] = t.doneDates[k]; delete t.doneDates[k]; }
  for (const k of Object.keys(t.doneAt || {})) if (before(k)) { gone.doneAt[k] = t.doneAt[k]; delete t.doneAt[k]; }
  if (t.doneAt && !Object.keys(t.doneAt).length) delete t.doneAt;
  gone.exceptions = (t.exceptions || []).filter(before);
  t.exceptions = (t.exceptions || []).filter((k) => !before(k));
  if (!t.clearedBefore || t.clearedBefore < cutoff) t.clearedBefore = cutoff;
  gone.set = t.clearedBefore;
  t.updatedAt = Date.now();
  return gone;
}

/** Undo: put back only what was removed, keep everything changed since. */
function restoreHistory(t, g) {
  if (t.clearedBefore === g.set) { if (g.prevBefore) t.clearedBefore = g.prevBefore; else delete t.clearedBefore; }
  else if (t.clearedBefore && t.clearedBefore > g.set) return; // cleared further since: leave it
  t.doneDates = t.doneDates || {};
  for (const [k, v] of Object.entries(g.done)) if (!(k in t.doneDates)) t.doneDates[k] = v;
  if (Object.keys(g.doneAt).length) { t.doneAt = t.doneAt || {}; for (const [k, v] of Object.entries(g.doneAt)) if (!(k in t.doneAt)) t.doneAt[k] = v; }
  t.exceptions = [...new Set([...(t.exceptions || []), ...g.exceptions])];
  t.updatedAt = Date.now();
}

export function clearTasks({ tasks, partial }, cutoff) {
  const pid = getActiveProfile().id;
  const snaps = tasks.map((t) => JSON.parse(JSON.stringify(t)));
  const idSet = new Set(snaps.map((t) => t.id));
  const pids = new Set(partial.map((x) => x.t.id));
  const gone = [];
  update((s) => {
    s.tasks = s.tasks.filter((t) => !idSet.has(t.id));
    for (const t of s.tasks) if (pids.has(t.id)) gone.push(clearHistory(t, cutoff));
  });
  const n = gone.reduce((a, g) => a + Object.keys(g.done).length, 0);
  const parts = [];
  if (snaps.length) parts.push(`${snaps.length} completed task${snaps.length === 1 ? '' : 's'}`);
  if (n) parts.push(`${n} completion${n === 1 ? '' : 's'}`);
  toast(`Cleared ${parts.join(' and ')}`, {
    action: 'Undo', duration: UNDO_MS, force: true,
    onAction: () => mutateProfileData(pid, (s) => {
      for (const t of snaps) if (!s.tasks.some((x) => x.id === t.id)) s.tasks.push(JSON.parse(JSON.stringify(t)));
      for (const g of gone) { const t = s.tasks.find((x) => x.id === g.id); if (t) restoreHistory(t, g); }
    }),
  });
  return { tasks: snaps.length, completions: n };
}

// ---------- The sheet ----------
const PICKS = [['1m', 'Older than 1 month'], ['3m', 'Older than 3 months'], ['1y', 'Older than 1 year'], ['custom', 'Custom date']];
const pickDate = (v, today) => (v === '1m' ? addMonths(today, -1) : v === '3m' ? addMonths(today, -3) : addMonths(today, -12));

export function openClearSheet() {
  const today = todayKey();
  const pid = getActiveProfile().id;
  let pick = '3m';
  let custom = addMonths(today, -6);
  const preview = h('div.clear-preview', { role: 'status', 'aria-live': 'polite' });
  const dateIn = h('input.input', { type: 'date', value: custom, max: today, 'aria-label': 'Completed before', onchange: (e) => { custom = e.target.value; if (isValidKey(custom) && custom > today) { custom = today; e.target.value = today; } refresh(); } });
  const customRow = h('div.field', { hidden: true }, h('label.field-label', 'Completed before'), dateIn);
  const go = h('button.btn.danger', { type: 'button', disabled: true, onclick: () => run() }, 'Clear…');
  let plan = null;
  const cutoff = () => (pick === 'custom' ? (isValidKey(custom) ? (custom > today ? today : custom) : null) : pickDate(pick, today));

  function refresh() {
    customRow.hidden = pick !== 'custom';
    const c = cutoff();
    go.disabled = true; plan = null;
    if (!c) { preview.replaceChildren(h('p.muted', 'Choose a date.')); return; }
    const { tasks, partial } = planClear(getState(), c);
    const comps = partial.reduce((n, x) => n + x.n, 0);
    const taskBytes = tasks.reduce((n, t) => n + bytesOf(t), 0) + comps * 100; // a completion: its date key (+ time) in the task
    plan = { c, tasks, comps };
    if (!tasks.length && !comps) { preview.replaceChildren(h('p.muted', `No completed tasks before ${fmtDateShort(c)}, ${c.slice(0, 4)}.`)); return; }
    const when = `${fmtDateShort(c)}, ${c.slice(0, 4)}`;
    preview.replaceChildren(
      h('p.clear-line', h('strong', String(tasks.length)), ` completed task${tasks.length === 1 ? '' : 's'} before ${when}`),
      ...(comps ? [h('p.clear-line', `Also clears ${comps} completion${comps === 1 ? '' : 's'} of ${partial.length} repeating task${partial.length === 1 ? '' : 's'} before ${when}. The task${partial.length === 1 ? ' keeps' : 's keep'} repeating.`)] : []),
      h('p.clear-line', 'Frees about ', h('strong', fmtBytes(taskBytes))));
    go.disabled = false;
  }

  async function run() {
    if (!plan) return;
    const fresh = planClear(getState(), plan.c); // what's eligible right now
    const nc = fresh.partial.reduce((n, x) => n + x.n, 0);
    if (!fresh.tasks.length && !nc) { refresh(); return; }
    const synced = isSynced(pid);
    const where = synced ? ' They are also deleted from your account and from your other devices.' : ' This only affects this device.';
    const ok = await confirmDialog('Clear completed tasks?',
      `Delete ${[fresh.tasks.length ? `${fresh.tasks.length} completed task${fresh.tasks.length === 1 ? '' : 's'}` : '', nc ? `${nc} old completion${nc === 1 ? '' : 's'} of repeating tasks (the tasks stay)` : ''].filter(Boolean).join(' and ')} from ${getActiveProfile().name}.${where} You can undo right after.`,
      { ok: 'Clear', danger: true });
    if (!ok) return;
    sheet.close();
    clearTasks(planClear(getState(), plan.c), plan.c);
    ctx.rerender?.();
  }

  const seg = segmented(PICKS.map(([value, label]) => ({ value, label: label.replace('Older than ', '') })), pick, (v) => { pick = v; refresh(); }, { label: 'Completed before' });
  const sheet = openSheet({
    title: 'Clear completed tasks', cls: 'clear-sheet',
    content: h('div.form',
      h('p.muted', 'Deletes tasks completed before the date you pick. Repeating tasks keep repeating, but their old completions go. Habits and workouts are never touched.'),
      h('div.field', h('label.field-label', 'Completed before'), seg), customRow, preview),
    footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel'), go],
  });
  refresh();
  return sheet;
}

// ---------- Settings › Storage ----------
const lsBytes = () => {
  let n = 0;
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith('dailyTracker:')) n += (k.length + (localStorage.getItem(k) || '').length) * 2; } } catch { /* unavailable */ }
  return n;
};

export const appDataText = () => `${fmtBytes(lsBytes())} on this device`;
export async function deviceText() {
  const e = await navigator.storage?.estimate?.();
  return e?.usage != null ? `The app uses about ${big(e.usage)} here${e.quota ? `; the browser allows up to ${big(e.quota)}` : ''}` : '';
}

export function storageSection(wrapGroup) {
  const dataEl = h('span.set-desc', appDataText());
  const deviceEl = h('span.set-desc', '');
  deviceText().then((t) => { deviceEl.textContent = t; }).catch(() => {});
  const line = (label, el) => h('div.set-row.col', h('div.set-text', h('span.set-label', label), el));
  const sec = wrapGroup('Storage',
    line('App data', dataEl),
    line('This device', deviceEl),
    h('div.set-row.col',
      h('div.set-text', h('span.set-label', 'Clear completed tasks'), h('span.set-desc', 'Free space by deleting old completed tasks. You can undo right after.')),
      h('div.set-actions', h('button.btn.secondary.small', { type: 'button', onclick: () => openClearSheet() }, icon('trash', { size: 16 }), 'Clear completed tasks…'))),
    archivedRow());
  sec.id = 'set-storage';
  return sec;
}

export function goToStorage() {
  ctx.ui.scrollTo = 'set-storage';
  ctx.go('settings/data');
}
