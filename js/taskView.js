// Read-only task card (a tap on a task or its reminder). Live while open.
import { h, openSheet, toast } from './ui.js';
import { icon } from './icons.js';
import { getExternal, getState, subscribe } from './store.js';
import { clockText, isTaskDone, isTaskMissed, isRecurring, recurrenceLabel, occursOn, isPerWeek, weekLines, lapsed, nextDue } from './logic.js';
import { todayKey, relativeLabel, fmtDateShort, fmtDateLong, weekdayLabels, fmtTime } from './dates.js';
import { changeDone, toggleTask, setMissed, undoDone } from './actions.js';
import { finishedOf, tickDay, whenWords } from './finish.js';
import { lastSection, ownDone } from './lastDone.js';
import { openTaskForm } from './forms.js';
import { taskMenu, showMenu } from './itemMenu.js';
import { timeRange, reminderWarnBadge } from './views/widgets.js';
import { canFire } from './reminders.js';
import { canHandOff, openHandOff } from './asks.js';
import { onFamilyChange } from './household/family.js';
import { handOffsOf, handOffSection } from './famHandOff.js';
import { model } from './family.js';

/** Notes → text nodes and safe links (http/https only, opened in a new tab). Never innerHTML. */
export function linkify(text) {
  const out = [];
  String(text || '').split('\n').forEach((line, i) => {
    if (i) out.push(h('br'));
    const re = /\bhttps?:\/\/[^\s<>"']+/gi;
    let last = 0, m;
    while ((m = re.exec(line))) {
      let url = m[0];
      // Keep a closing bracket whose opener is in the URL (e.g. …/wiki/Foo_(bar)).
      for (;;) {
        const c = url.slice(-1);
        const count = (ch) => url.split(ch).length - 1;
        if ('.,;:!?'.includes(c) && c) url = url.slice(0, -1);
        else if (c === ')' && count(')') > count('(')) url = url.slice(0, -1);
        else if (c === ']' && count(']') > count('[')) url = url.slice(0, -1);
        else break;
      }
      let ok = false;
      try { ok = ['http:', 'https:'].includes(new URL(url).protocol); } catch { /* not a URL */ }
      if (!ok) continue;
      if (m.index > last) out.push(document.createTextNode(line.slice(last, m.index)));
      out.push(h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, url));
      last = m.index + url.length;
    }
    if (last < line.length) out.push(document.createTextNode(line.slice(last)));
  });
  return out;
}

const reminderText = (min) => {
  if (min === 0) return 'At the start time';
  if (min % 1440 === 0) return `${min / 1440} day${min === 1440 ? '' : 's'} before`;
  if (min % 60 === 0) return `${min / 60} hour${min === 60 ? '' : 's'} before`;
  return `${min} min before`;
};

/** From a notification: Complete / Missed, or a banner with Undo. state: 'open' | 'done' | 'missed'. */
export function notifyActions({ state, at = null, fmt = '12', canMiss = true, onDone, onMissed, onUndo }) {
  if (state === 'open') {
    return h('div.tv-quick', { role: 'group', 'aria-label': 'Quick actions' },
      h('button.btn.primary.tv-big.tv-complete', { type: 'button', onclick: onDone }, icon('check', { size: 22 }), 'Complete'),
      canMiss ? h('button.btn.secondary.tv-big.tv-missed', { type: 'button', onclick: onMissed }, icon('skip', { size: 22 }), 'Missed') : null);
  }
  const text = state === 'missed' ? 'Marked missed'
    : at ? `Completed at ${(() => { const d = new Date(at); return clockText(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`, fmt); })()}` : 'Completed';
  return h(`div.tv-banner.${state}`, { role: 'status' },
    icon(state === 'missed' ? 'skip' : 'check', { size: 20 }), h('span.tv-banner-text', text),
    h('button.btn.secondary.tv-undo', { type: 'button', onclick: onUndo }, icon('undo', { size: 16 }), 'Undo'));
}

export function openTaskView(id, k = null, { fromNotification = false } = {}) {
  let t = getState().tasks.find((x) => x.id === id);
  if (!t) { toast('That task was deleted.'); return null; }
  k = k || t.date;
  // e.g. an old notification for a day that was skipped since: don't open an empty sheet.
  if (isRecurring(t) && !occursOn(t, k) && !isTaskDone(t, k)) { toast('That occurrence was skipped or moved.'); return null; }
  const body = h('div.task-view');
  const rowOrder = [...document.querySelectorAll('.task[data-id]')].map((e) => e.dataset.id);
  let deletingHere = false;
  let handOff = false, given = '[]';
  const handOffs = () => { const aid = getExternal()?.aid || model()?.me; return aid ? handOffsOf(id, { day: k, who: [aid], recurring: isRecurring(t), done: isTaskDone(t, tickDay(t, k)) }) : []; };
  const render = () => {
    const st = getState();
    t = st.tasks.find((x) => x.id === id);
    if (!t) return false;
    const today = todayKey();
    if (!isRecurring(t)) k = t.date; // a one-off task follows its date (e.g. after Move to tomorrow)
    if (isRecurring(t) && !occursOn(t, k) && !isTaskDone(t, k)) return false; // this occurrence was skipped/deleted
    const on = tickDay(t, k), done = isTaskDone(t, on);
    const fmt = st.settings.timeFormat;
    const rec = isRecurring(t);
    const cat = t.category ? st.categories.find((c) => c.id === t.category) : null;
    const when = [h('div.tv-line', icon('calendar', { size: 16 }), h('span', `${relativeLabel(k, today)} · ${fmtDateLong(k)}`))];
    if (t.time) when.push(h('div.tv-line', icon('clock', { size: 16 }), h('span', timeRange(t, fmt))));
    else if (t.duration) when.push(h('div.tv-line', icon('clock', { size: 16 }), h('span', `About ${t.duration} min`)));
    if (rec) when.push(h('div.tv-line', icon('repeat', { size: 16 }), h('span', `${recurrenceLabel(t, weekdayLabels('short'))} · showing ${fmtDateShort(k)}`)));
    if (isPerWeek(t)) when.push(h('div.tv-line', icon('stats', { size: 16 }), h('span', weekLines(t, k, (d) => !!t.doneDates?.[d]).join('. '))));
    const details = [];
    if (cat) details.push(h('div.tv-line', icon('tag', { size: 16 }), h('span.cat', { style: { '--c': cat.color } }, cat.name)));
    if (!t.time && t.reminderAt) {
      details.push(h('div.tv-line', icon('bell', { size: 16 }), h('span', `Reminder: at ${fmtTime(t.reminderAt, fmt)}`), canFire() ? null : reminderWarnBadge()));
    }
    if (t.reminder !== null && t.reminder !== undefined && t.time) {
      details.push(h('div.tv-line', icon('bell', { size: 16 }), h('span', `Reminder: ${reminderText(t.reminder)}`), canFire() ? null : reminderWarnBadge()));
    }
    let status = null;
    if (isTaskMissed(t, k)) status = h('p.tv-status.missed', icon('skip', { size: 15 }), 'Marked as missed for this day – it still counts as not done.');
    else if (!rec && t.done && t.doneOn && k !== t.doneOn) status = h('p.tv-status', icon('check', { size: 15 }), `Finished ${fmtDateShort(t.doneOn)}, after its due day. It counts on the day it was finished.`);
    else if (!rec && done && t.doneOn) status = h('p.tv-status', icon('clock', { size: 15 }), `Finished late – it was due ${fmtDateShort(t.date)}.`);
    else if (lapsed(t, k, today)) status = h('p.tv-status.missed', icon('skip', { size: 15 }), `Missed – the next one was due ${fmtDateShort(nextDue(t, k))}.`);
    else if (!done && rec && !isPerWeek(t) && k < today && nextDue(t, k)) status = h('p.tv-status.overdue', icon('alert', { size: 15 }), `Still open – it stays on Today until the next one is due ${fmtDateShort(nextDue(t, k))}.`);
    else if (!done && !rec && t.date < today) status = h('p.tv-status.overdue', icon('alert', { size: 15 }), `Overdue – it was due ${relativeLabel(t.date, today).toLowerCase()}.`);
    const fin = finishedOf(t, k);
    const doneAt = rec ? t.doneAt?.[k] : t.completedAt;
    const quick = fromNotification ? notifyActions({
      state: done ? 'done' : isTaskMissed(t, k) || lapsed(t, k, today) ? 'missed' : 'open', at: doneAt, fmt, canMiss: k <= today,
      onDone: () => toggleTask(id, on),
      onMissed: () => setMissed('task', id, k, true),
      onUndo: () => (done ? undoDone(id, on) : setMissed('task', id, k, false)),
    }) : null;
    handOff = canHandOff(t, null, k);
    const ho = handOffs();
    given = JSON.stringify(ho);
    body.replaceChildren(...[
      quick,
      h(`div.tv-state${done ? '.done' : ''}`, done ? icon('check', { size: 14 }) : null, done ? 'Done' : 'Not done', rec ? ` · ${fmtDateShort(k)}` : ''),
      fin ? h('div.tv-line.tv-fin', icon('check', { size: 16 }), h('span', `Finished ${whenWords(fin.when, today, fmt, true)}`), h('button.btn.small.secondary.when-change', { type: 'button', onclick: () => changeDone(id, k) }, 'Change')) : null,
      status,
      h('section.tv-section', { 'aria-label': 'When' }, h('h3.tv-head', 'When'), ...when),
      lastSection(ownDone(st.tasks, t)),
      details.length ? h('section.tv-section', { 'aria-label': 'Details' }, h('h3.tv-head', 'Details'), ...details) : null,
      t.notes ? h('section.tv-section', { 'aria-label': 'Notes' }, h('h3.tv-head', 'Notes'), h('p.tv-notes', linkify(t.notes))) : null,
      handOffSection(ho, rec),
      h(`button.btn.block.tv-done${done ? '.secondary' : '.primary'}`, {
        type: 'button', onclick: () => toggleTask(id, on),
      }, icon(done ? 'undo' : 'check', { size: 18 }), done ? 'Mark not done' : 'Mark done'),
      handOff ? h('button.btn.secondary.block.tv-handoff', { type: 'button', onclick: () => openHandOff(id, k) }, icon('user', { size: 16 }), 'Hand off') : null,
      h('div.tv-actions',
        h('button.btn.secondary.tv-edit', {
          type: 'button',
          // The form's Edit button is gone after the re-render: focus the current one (re-queried), or the title.
          onclick: () => openTaskForm(t, {}, { onClose: () => { if (!document.contains(sheet.panel)) return; (sheet.panel.querySelector('.tv-edit') || titleEl).focus({ preventScroll: true }); } }),
        }, icon('edit', { size: 16 }), 'Edit'),
        h('button.btn.secondary', {
          type: 'button', 'aria-label': 'More actions', 'aria-haspopup': 'menu',
          onclick: (e) => {
            const m = taskMenu(id, k);
            if (!m) return;
            // Edit, Mark done and Hand off are already buttons here; Delete shows its own Undo toast, so don't add a second.
            const items = m.items.filter((it) => it && !['Edit', 'Mark done', 'Mark not done', 'Hand off…'].includes(it.label)).map((it) => (it.danger ? { ...it, run: () => { deletingHere = true; it.run(); } } : it));
            showMenu(m.title, items, { mode: 'touch', anchor: e.currentTarget, keepOthers: true });
          },
        }, icon('list', { size: 16 }), 'More')),
    ].filter(Boolean)); // (null children would render as "null" text)
    titleEl.textContent = t.title;
    setTimeout(() => { const a = document.activeElement; if ((!a || a === document.body) && document.contains(titleEl)) titleEl.focus({ preventScroll: true }); }, 0);
    return true;
  };
  const sheet = openSheet({
    title: t.title, content: body, cls: 'task-view-sheet',
    onClose: () => {
      unsub();
      offFamily();
      // The row that opened the view may have been re-rendered (e.g. after an edit): focus its replacement.
      const a = document.activeElement;
      if (a && a !== document.body && !sheet.panel.contains(a)) return;
      const rowBtn = (key) => document.querySelector(`.task[data-id="${CSS.escape(key)}"] .task-main`);
      const selfKey = id;
      let target = rowBtn(selfKey);
      if (!target) {
        // The task is gone: focus the next row, else the previous one, else the heading (never <body>).
        const i = rowOrder.indexOf(selfKey);
        const next = rowOrder.slice(i + 1).map(rowBtn).find(Boolean) || rowOrder.slice(0, Math.max(0, i)).reverse().map(rowBtn).find(Boolean);
        target = next || document.querySelector('main .section-title, main h1');
        if (target && !next && !target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
      }
      target?.focus({ preventScroll: true });
    },
  });
  const titleEl = sheet.panel.querySelector('.sheet-title');
  titleEl.setAttribute('tabindex', '-1');
  render();
  const unsub = subscribe((st, info = {}) => {
    if (render()) return;
    const gone = !getState().tasks.some((x) => x.id === id);
    sheet.close();
    // Removed in another tab: say so. A delete made here already showed its own Undo toast.
    if (gone && !deletingHere && info.external) toast('That task was deleted.', { force: true });
  });
  // Opened from a notice, the card can be up before the household has loaded.
  const offFamily = onFamilyChange(() => { if (t && (canHandOff(t, null, k) !== handOff || JSON.stringify(handOffs()) !== given)) render(); });
  setTimeout(() => titleEl.focus({ preventScroll: true }), 60); // after openSheet's own focus
  return sheet;
}
