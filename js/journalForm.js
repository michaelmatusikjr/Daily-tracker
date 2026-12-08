// Journal entry sheet (the day's note) and the shared read-only entry body. The journal is just the journal:
// the old mood picker is gone (1.24.0); "How did you sleep?" lives in js/sleep.js.
import { h, openSheet } from './ui.js';
import { getState, JOURNAL_MAX } from './store.js';
import { fmtDateLong } from './dates.js';
import { saveJournal, deleteJournal } from './actions.js';
import { blockedExternal } from './extGuard.js';

/** Add or edit the journal entry for day k (an existing entry is edited). Saving an empty entry removes it. */
export function openJournalForm(k) {
  if (blockedExternal('The journal')) return;
  const existing = getState().journal[k] || null;
  const note = h('textarea.input.journal-note', { rows: 6, maxlength: Math.max((existing?.note || '').length, Math.min(JOURNAL_MAX, Math.max(1000, (existing?.note || '').length + 1000))), placeholder: 'A few words about the day…', 'aria-label': 'Journal note', autofocus: true }, existing?.note || '');
  const save = () => { sheet.close(); saveJournal(k, { note: note.value }); };
  const sheet = openSheet({
    title: `Journal · ${fmtDateLong(k)}`, cls: 'journal-sheet',
    content: h('form.form', { onsubmit: (e) => { e.preventDefault(); save(); } }, note),
    footer: [
      existing ? h('button.btn.danger-ghost', { type: 'button', onclick: () => { sheet.close(); deleteJournal(k); } }, 'Delete') : h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel'),
      h('button.btn.primary', { type: 'button', onclick: save }, 'Save'),
    ],
  });
  return sheet;
}

/** Icon + note for an entry (text nodes only). */
export function entryBody(entry) {
  return [
    h('span.journal-mood', { 'aria-hidden': 'true' }, '📓'),
    h('span.journal-text', h('span.journal-note-text', entry.note || '')),
  ];
}
