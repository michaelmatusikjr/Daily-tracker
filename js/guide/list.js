// Guide: a list of records on one card, a few rows at a time.
import { h, makeSortable } from '../ui.js';
import { icon } from '../icons.js';
import { ctx } from '../ctx.js';
import { face } from './face.js';

/** rows: [{ label, small, value, warn, who, run, group }], a heading over each new `group`. `step` keeps how many are shown. */
export function recordList(step, rows) {
  if (!rows.length) return h('p.gd-none', 'Nothing here.');
  const shown = step.shown || 8, left = rows.length - shown;
  return h('div.gd-list', rows.slice(0, shown).map((x, i, all) => [x.group && x.group !== all[i - 1]?.group ? h('h2.gd-group', x.group) : null, h(x.run ? 'button.gd-row' : 'div.gd-row', x.run ? { type: 'button', onclick: x.run } : {},
    h('span', x.label, x.small ? h('small', x.small) : null), h(`b${x.warn ? '.warn' : ''}`, x.value || ''), face(x.who))]),
  left > 0 ? h('button.gd-row.gd-more', { type: 'button', onclick: () => { step.shown = shown + 30; ctx.rerender(); } }, `Show more (${left} left)`) : null);
}

/** rows: [{ id, label, small, who }], put in order by dragging a handle, or with the arrow keys on it. */
export function sortList(rows, onReorder) {
  const list = h('div.gd-list', rows.map((x) => h('div.gd-row', { dataset: { id: x.id } }, h('span', x.label, x.small ? h('small', x.small) : null), face(x.who),
    h('button.drag-handle', { type: 'button', 'data-fk': `gd-${x.id}`, 'aria-label': `Move ${x.label} (use arrow keys)` }, icon('grip', { size: 20 })))));
  makeSortable(list, { onReorder });
  return list;
}
