// Settings › Storage › Archived tasks (1.47.0, BACKLOG #168): tasks that were archived by a move to the family (js/family.js
// moveToFamily). They are hidden from every list, so this is the one place to look at them (read-only) or delete them
// (with Undo; their photos go after the Undo window, like any deleted task). The row shows only when there are any.
import { h, openSheet } from './ui.js';
import { icon } from './icons.js';
import { getState, subscribe, getExternal } from './store.js';
import { isRecurring, recurrenceLabel } from './logic.js';
import { fmtDateShort, fmtDateLong, fmtTime, weekdayLabels } from './dates.js';
import { deleteArchivedTask } from './actions.js';
import { photoSection, linkify } from './taskView.js';

/** The archived tasks, newest archive day first. */
export const archivedTasks = () => getState().tasks.filter((t) => t.archived).sort((a, b) => (b.archivedOn || '').localeCompare(a.archivedOn || '') || a.title.localeCompare(b.title));

const when = (t) => (t.archivedOn ? `Moved to the family ${fmtDateShort(t.archivedOn)}` : 'Moved to the family');

/** The read-only card of an archived task, with Delete. */
export function openArchivedTask(id) {
  const find = () => getState().tasks.find((x) => x.id === id && x.archived);
  const t0 = find();
  if (!t0) return null;
  const body = h('div.task-view.archived-view');
  const render = () => {
    const t = find();
    if (!t) return false;
    const fmt = getState().settings.timeFormat;
    const line = (ic, text) => h('div.tv-line', icon(ic, { size: 16 }), h('span', text));
    const rec = isRecurring(t);
    body.replaceChildren(...[
      h('p.tv-status', icon('archive', { size: 15 }), `${when(t)}. It no longer shows in your lists. Its past check-offs stay in your history until you delete it.`),
      h('section.tv-section', { 'aria-label': 'When' }, h('h3.tv-head', 'When'),
        line('calendar', fmtDateLong(t.date)),
        t.time ? line('clock', fmtTime(t.time, fmt)) : t.duration ? line('clock', `About ${t.duration} min`) : null,
        rec ? line('repeat', recurrenceLabel(t, weekdayLabels('short'))) : null),
      t.notes ? h('section.tv-section', { 'aria-label': 'Notes' }, h('h3.tv-head', 'Notes'), h('p.tv-notes', linkify(t.notes))) : null,
      t.attachments?.length ? photoSection(t) : null,
      h('button.btn.block.danger-ghost.wrap', { type: 'button', id: 'archived-delete', onclick: async () => { if (await deleteArchivedTask(id)) sheet.close(); } }, icon('trash', { size: 18 }), 'Delete'),
    ].filter(Boolean));
    return true;
  };
  const sheet = openSheet({ title: t0.title, content: body, cls: 'task-view-sheet archived-sheet', onClose: () => unsub() });
  render();
  const unsub = subscribe(() => { if (getExternal() || !render()) sheet.close(); });
  return sheet;
}

/** The list sheet: each archived task opens its read-only card; Delete on the row. */
export function openArchivedList() {
  const list = h('div.archived-list');
  const render = () => {
    const items = archivedTasks();
    if (!items.length) return false;
    list.replaceChildren(...items.map((t) => h('div.set-row.archived-row', { dataset: { id: t.id } },
      h('button.set-text.archived-open', { type: 'button', style: { textAlign: 'left', flex: '1', minWidth: 0 }, onclick: () => openArchivedTask(t.id) }, h('span.set-label', t.title), h('span.set-desc', when(t))),
      h('button.btn.ghost.small.archived-del', { type: 'button', 'aria-label': `Delete ${t.title}`, onclick: () => deleteArchivedTask(t.id) }, icon('trash', { size: 16 })))));
    return true;
  };
  const sheet = openSheet({ title: 'Archived tasks', content: h('div.form', h('p.muted', 'Tasks you moved to the family. They are hidden from your lists. Open one to look at it, or delete it. Deleting one also removes its past check-offs from your history. You can undo a delete right after.'), list), cls: 'archived-sheet', onClose: () => unsub() });
  render();
  const unsub = subscribe(() => { if (getExternal() || !render()) sheet.close(); });
  return sheet;
}

/** The Storage row (null when there are none, or another person's profile is open). */
export function archivedRow() {
  if (getExternal()) return null;
  const n = archivedTasks().length;
  if (!n) return null;
  return h('div.set-row.col', { id: 'set-archived' },
    h('div.set-text', h('span.set-label', 'Archived tasks'), h('span.set-desc', `${n} task${n === 1 ? '' : 's'} moved to the family. View or delete them.`)),
    h('div.set-actions', h('button.btn.secondary.small', { type: 'button', id: 'archived-open', onclick: () => openArchivedList() }, icon('archive', { size: 16 }), 'Archived tasks…')));
}
