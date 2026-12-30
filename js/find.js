// Find by name: rows and the full app's sheet.
import { h, openSheet } from './ui.js';
import { icon } from './icons.js';
import { ctx } from './ctx.js';
import { getExternal, getState, subscribe } from './store.js';
import { todayKey } from './dates.js';
import * as F from './family.js';
import { onFamilyChange } from './household/family.js';
import { whoLine, visibleItems } from './householdItems.js';
import { carryDay, isRecurring } from './logic.js';
import { familyDone, ownDone } from './lastDone.js';
import { familyRows, ownRows, sortRows } from './findLogic.js';
import { openTaskView } from './taskView.js';
import { openFamilyDetails } from './familyDetails.js';
import { habitIcon } from './habitIcon.js';
import { taskBubble } from './taskPicField.js';

const MOST = 60;
const lateFrom = (it, seen, today) => F.halvesOf(it.id).filter((x) => seen.has(x)).map((x) => ({ id: x.id, k: carryDay(x.fields, today) })).find((x) => x.k && !F.doneDays(x.id).includes(x.k));
export function findRows(q) {
  if (!q.trim()) return [];
  const st = getState(), today = todayKey();
  const seen = visibleItems() || [], all = new Set(seen);
  const fam = seen.filter((it) => it.kind === 'habit' || !isRecurring(it.fields) || F.latestOf(it.id) === it.id)
    .map((it) => ({ id: it.id, kind: it.kind, item: it.fields, whose: whoLine(it), who: it.who.length === 1 ? it.who[0] : null, days: it.kind === 'task' ? F.doneDays(it.id) : [], last: it.kind === 'task' ? familyDone(it.id)[0]?.day : null, late: it.kind === 'task' && isRecurring(it.fields) ? lateFrom(it, all, today) : null }));
  return sortRows([...ownRows(st, q, today, (t) => ownDone(st.tasks, t)[0]?.day), ...familyRows(fam, q, today)]);
}
/** Opens the card of a row that isn't a habit of one's own. */
export function openFound(x) {
  if (x.kind === 'task') { openTaskView(x.id, x.k); return; }
  const k = x.habit ? todayKey() : x.k, live = F.entryById(x.id, k), it = F.itemById(x.id);
  if (live || it) openFamilyDetails(live || { ...it, done: false, n: 0, target: 1, doneBy: [], mine: it.who.includes(F.model()?.me), date: k });
}
export const findBox = (attrs) => h('label.find-box', icon('search', { size: 20 }), h('input.input', { type: 'text', enterkeyhint: 'search', autocomplete: 'off', maxlength: 100, placeholder: 'A word from the name or a note', 'aria-label': 'What to find', ...attrs }));
export const nothing = (q) => (q.trim() ? `Nothing has “${q.trim()}” in its name or notes.` : 'Finished tasks and archived habits show up, too.');

const pic = (x) => (x.kind === 'habit' || x.habit ? h('span.find-pic', { 'aria-hidden': 'true', style: { background: `color-mix(in srgb, ${x.item.color || 'var(--accent)'} 16%, transparent)` } }, habitIcon(x.item)) : h('span.find-pic', { 'aria-hidden': 'true' }, taskBubble(x.item)));
export function openFind() {
  let q = '';
  const out = h('div.find-out'), said = h('p.sr-only', { role: 'status' });
  const open = (x) => { if (x.kind !== 'habit') openFound(x); else { sheet.close(); ctx.go('habit/' + x.id); } };
  const draw = () => {
    const rows = findRows(q), shown = rows.slice(0, MOST);
    said.textContent = q.trim() ? `${rows.length} found` : '';
    out.replaceChildren(...(rows.length ? shown.flatMap((x, i) => [x.group !== shown[i - 1]?.group ? h('h3.find-group', x.group) : null,
      h(`button.find-row${x.over ? '.over' : ''}`, { type: 'button', dataset: { id: x.id, kind: x.kind }, onclick: () => open(x) }, pic(x), h('span', x.title, h(`small${x.warn ? '.warn' : ''}`, x.small), x.note ? h('small', x.note) : null), icon('chevronRight', { size: 18 }))]).filter(Boolean) : [h('p.hint-line', nothing(q))]),
    ...(rows.length > MOST ? [h('p.hint-line', `${rows.length - MOST} more. Type another word to narrow it down.`)] : []));
  };
  const ext = getExternal(), offs = [subscribe(() => draw()), onFamilyChange(() => draw())];
  const sheet = openSheet({ title: ext ? `Find in ${F.personOf(ext.aid)?.name || 'their'}’s day` : 'Find', cls: 'find-sheet', content: h('div.find', findBox({ autofocus: true, oninput: (e) => { q = e.target.value; draw(); } }), said, out), onClose: () => offs.forEach((off) => off()) });
  draw();
  return sheet;
}
