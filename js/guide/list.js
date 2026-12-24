// Guide: a list of records on one card, a few rows at a time.
import { h } from '../ui.js';
import { ctx } from '../ctx.js';

/** rows: [{ label, small, value, warn, run }]. `step` keeps how many are shown. */
export function recordList(step, rows) {
  if (!rows.length) return h('p.gd-none', 'Nothing here.');
  const shown = step.shown || 8, left = rows.length - shown;
  return h('div.gd-list', rows.slice(0, shown).map((x) => h(x.run ? 'button.gd-row' : 'div.gd-row', x.run ? { type: 'button', onclick: x.run } : {},
    h('span', x.label, x.small ? h('small', x.small) : null), h(`b${x.warn ? '.warn' : ''}`, x.value || ''))),
  left > 0 ? h('button.gd-row.gd-more', { type: 'button', onclick: () => { step.shown = shown + 30; ctx.rerender(); } }, `Show more (${left} left)`) : null);
}
