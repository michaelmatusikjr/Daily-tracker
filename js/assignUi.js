// "Assign to" (households stage 3, BACKLOG #149): the people checkboxes in the task and habit forms (owners only), the
// small avatar used for family items, and the "Family" tag. All user text goes in as text nodes.
import { h, segmented } from './ui.js';
import { avatarEl } from './profiles.js';
import { PROFILE_COLORS } from './store.js';
import * as F from './family.js';

const hashOf = (t) => [...String(t)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
/** A person's avatar (their card's, else a coloured disc with their initials). */
export const personAvatar = (p, size = 28) => avatarEl({ name: p.name || p.username || '?', avatar: p.avatar || { type: 'emoji', emoji: '', color: PROFILE_COLORS[hashOf(p.username || p.name || '') % PROFILE_COLORS.length] } }, size);
/** The small "Family" tag in a row's meta line. */
export const familyTag = () => h('span.meta.family-tag', { title: 'A family item' }, 'Family');
/** Avatars of the people who have done an item (Everyone items: who has done it today). */
export function doneAvatars(aids, size = 18) {
  const list = aids.map((a) => F.personOf(a)).filter(Boolean);
  if (!list.length) return null;
  return h('span.meta.done-avatars', { 'aria-label': `Done by ${list.map((p) => p.name).join(', ')}`, role: 'img' }, list.map((p) => personAvatar(p, size)));
}

/**
 * The "Assign to" field. `initial` = { who: [aid], mode } of the item being edited (a personal item: nothing). Returns
 * { el, value() } where value() = { who: [aid…] (never empty), mode, personal } (personal: only the current user is checked),
 * or null when the form shouldn't offer it (not an owner, no one to assign to, another person's profile open).
 */
export function assignField({ initial = null, onChange = () => {} } = {}) {
  if (!F.canAssign()) return null;
  const people = F.assignees();
  const me = people.find((p) => p.me)?.aid;
  const chosen = new Set(initial?.who?.length ? initial.who.filter((a) => people.some((p) => p.aid === a)) : [me]);
  if (!chosen.size) chosen.add(me);
  let mode = initial?.mode === 'anyone' ? 'anyone' : 'everyone';
  const list = h('div.assign-list', { role: 'group', 'aria-label': 'Assign to' });
  const toggle = h('div.assign-mode');
  const hint = h('p.field-hint.assign-hint');
  const draw = () => {
    toggle.hidden = chosen.size < 2;
    hint.textContent = chosen.size === 1 && !chosen.has(me)
      ? 'Only that person (and the owners) will see it.'
      : chosen.size === 1 ? 'Just you: an ordinary item in your own list.' : '';
    hint.hidden = !hint.textContent;
  };
  for (const p of people) {
    const box = h('input', { type: 'checkbox', checked: chosen.has(p.aid), 'aria-label': `Assign to ${p.name}${p.me ? ' (you)' : ''}`, dataset: { aid: p.aid } });
    box.addEventListener('change', () => {
      if (box.checked) chosen.add(p.aid);
      else if (chosen.size > 1) chosen.delete(p.aid);
      else box.checked = true; // someone always has it
      draw(); onChange(value());
    });
    list.append(h('label.check-row.assign-row', box, personAvatar(p, 28), h('span.assign-name', p.me ? `${p.name} (you)` : p.name)));
  }
  toggle.append(segmented([
    { value: 'everyone', label: 'Everyone selected must complete' },
    { value: 'anyone', label: 'Anyone selected can complete' },
  ], mode, (v) => { mode = v; onChange(value()); }, { label: 'Who completes it' }));
  function value() {
    const who = people.map((p) => p.aid).filter((a) => chosen.has(a));
    return { who, mode, personal: who.length === 1 && who[0] === me };
  }
  draw();
  const el = h('div.field.assign-field', { role: 'group', 'aria-label': 'Assign to' }, h('span.field-label', 'Assign to'), list, toggle, hint);
  return { el, value };
}
