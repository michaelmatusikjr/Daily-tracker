// A sheet with one question and a list of answers, each { label, small?, icon }.
import { h, openSheet } from './ui.js';
import { icon } from './icons.js';

/** The answer tapped, or null when closed. */
export const pickSheet = (title, items, { about = null, id = null } = {}) => new Promise((resolve) => {
  let pick = null;
  const sheet = openSheet({
    title, cls: 'action-menu', onClose: () => resolve(pick),
    content: [about ? h('p.field-hint.left-about', about) : null, h('div.menu-list', { role: 'menu', id, 'aria-label': title }, items.map((c) => h('button.menu-item.when-pick', { type: 'button', role: 'menuitem', dataset: { when: c.id || '' }, onclick: () => { pick = c; sheet.close(); } },
      icon(c.icon, { size: 20 }), h('span', c.label, c.small ? h('small', c.small) : null))))].filter(Boolean),
  });
});
