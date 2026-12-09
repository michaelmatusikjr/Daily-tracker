// "Assign to" (households stage 3, BACKLOG #149): the people checkboxes in the task and habit forms (owners only), the
// small avatar used for family items, and the "Family" tag. All user text goes in as text nodes.
import { h, segmented } from './ui.js';
import { avatarEl } from './profiles.js';
import { icon } from './icons.js';
import { PROFILE_COLORS } from './store.js';
import * as F from './family.js';

const hashOf = (t) => [...String(t)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
/**
 * A larger view of a household person's photo (#163): tap, swipe down, Esc or Close to dismiss. Only photos open.
 * `avatar` = the person's avatar ({ type: 'photo', data }), `name` = who it is.
 */
export function openAvatarViewer(avatar, name) {
  if (avatar?.type !== 'photo' || typeof avatar.data !== 'string') return null;
  const prev = document.activeElement;
  const close = () => { root.remove(); document.removeEventListener('keydown', onKey, true); if (prev?.focus) try { prev.focus(); } catch { /* ignore */ } };
  const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
  let y0 = null;
  const root = h('div.avatar-viewer', { role: 'dialog', 'aria-modal': 'true', 'aria-label': `${name || 'Person'}’s photo`,
    onclick: close,
    ontouchstart: (e) => { y0 = e.touches[0]?.clientY ?? null; },
    ontouchmove: (e) => { if (y0 !== null && (e.touches[0]?.clientY ?? y0) - y0 > 70) { y0 = null; close(); } },
  },
  h('img.avatar-viewer-img', { src: avatar.data, alt: name ? `${name}’s photo` : 'Photo' }),
  name ? h('p.avatar-viewer-name', name) : null,
  h('button.btn.avatar-viewer-close', { type: 'button', onclick: (e) => { e.stopPropagation(); close(); } }, 'Close'));
  document.body.append(root);
  document.addEventListener('keydown', onKey, true);
  root.querySelector('.avatar-viewer-close').focus();
  return { close };
}
/** Make a person's photo avatar open the viewer when tapped (initials / emoji avatars do nothing); the tap never reaches the row. */
export function zoomable(el, avatar, name) {
  if (avatar?.type !== 'photo') return el;
  el.classList.add('avatar-zoom');
  el.setAttribute('role', 'button'); el.setAttribute('tabindex', '0'); el.setAttribute('aria-label', `View ${name || 'person'}’s photo`); el.removeAttribute('aria-hidden');
  el.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openAvatarViewer(avatar, name); });
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); openAvatarViewer(avatar, name); } });
  return el;
}
/** A person's avatar (their card's, else a coloured disc with their initials). A photo opens larger when tapped (#163). */
export const personAvatar = (p, size = 28) => zoomable(avatarEl({ name: p.name || p.username || '?', avatar: p.avatar || { type: 'emoji', emoji: '', color: PROFILE_COLORS[hashOf(p.username || p.name || '') % PROFILE_COLORS.length] } }, size), p.avatar, p.name || p.username);
/** The small "Family" tag in a row's meta line. */
export const familyTag = () => h('span.meta.family-tag', { title: 'A family item' }, 'Family');
/** Avatars of the people who have done an item (Everyone items: who has done it today). */
export function doneAvatars(aids, size = 18) {
  const list = aids.map((a) => F.personOf(a)).filter(Boolean);
  if (!list.length) return null;
  return h('span.meta.done-avatars', { 'aria-label': `Done by ${list.map((p) => p.name).join(', ')}`, role: 'img' }, list.map((p) => personAvatar(p, size)));
}

/** "Done by Sam" for an open item (#161: anyone can check it off) that is done; null otherwise. */
export function doneByText(e) {
  if (!e.open || !e.done || !e.doneBy?.length) return null;
  const p = F.personOf(e.doneBy[0]);
  return h('span.meta.done-by-text', `Done by ${p ? (p.me ? 'you' : p.name) : 'someone'}`);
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
  let open = !!initial?.open;
  const rows = [];
  const list = h('div.assign-list', { role: 'group', 'aria-label': 'Assign to' });
  const toggle = h('div.assign-mode');
  const hint = h('p.field-hint.assign-hint');
  // #161: anyone in the household can check it off (not for "just you", nor for "everyone selected must complete").
  const openBox = h('input', { type: 'checkbox', id: 'assign-open', checked: open, onchange: () => { open = openBox.checked; onChange(value()); } });
  const openRow = h('label.check-row.assign-open', openBox, h('span', 'Anyone in the household can check it off'));
  const openOk = () => !(chosen.size === 1 && chosen.has(me)) && !(chosen.size >= 2 && mode === 'everyone');
  const draw = () => {
    openRow.hidden = !openOk();
    toggle.hidden = chosen.size < 2;
    hint.textContent = chosen.size === 1 && !chosen.has(me)
      ? 'Only that person (and the owners) will see it.'
      : chosen.size === 1 ? 'Just you: an ordinary item in your own list.' : '';
    hint.hidden = !hint.textContent;
  };
  // Large rows like a Today habit row (#169): avatar, name, a round check circle on the right; the whole row toggles.
  for (const p of people) {
    const circle = h('span.habit-check.check', { 'aria-hidden': 'true', style: { '--c': 'var(--accent)' } }, icon('check', { size: 22 }));
    const row = h('div.task.assign-row', { role: 'checkbox', tabindex: '0', 'aria-checked': String(chosen.has(p.aid)), 'aria-label': `Assign to ${p.name}${p.me ? ' (you)' : ''}`, dataset: { aid: p.aid } },
      personAvatar(p, 36), h('span.assign-name', p.me ? `${p.name} (you)` : p.name), circle);
    const paint = () => { const on = chosen.has(p.aid); row.setAttribute('aria-checked', String(on)); circle.classList.toggle('done', on); row.classList.toggle('on', on); };
    const flip = () => {
      if (!chosen.has(p.aid)) chosen.add(p.aid);
      else if (chosen.size > 1) chosen.delete(p.aid);
      else return; // someone always has it
      rows.forEach((fn) => fn()); draw(); onChange(value());
    };
    row.addEventListener('click', flip);
    row.addEventListener('keydown', (e) => { if (e.target === row && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); flip(); } });
    rows.push(paint); paint();
    list.append(row);
  }
  toggle.append(segmented([
    { value: 'everyone', label: 'Everyone selected must complete' },
    { value: 'anyone', label: 'Anyone selected can complete' },
  ], mode, (v) => { mode = v; draw(); onChange(value()); }, { label: 'Who completes it' }));
  function value() {
    const who = people.map((p) => p.aid).filter((a) => chosen.has(a));
    return { who, mode, personal: who.length === 1 && who[0] === me, open: open && openOk() };
  }
  draw();
  const el = h('div.field.assign-field', { role: 'group', 'aria-label': 'Assign to' }, h('span.field-label', 'Assign to'), list, toggle, openRow, hint);
  return { el, value };
}

/**
 * "Followed by" (#169; tasks): the owners who are told when the household task is done or past due, all checked by default. `initial` =
 * the followers of the task being edited; `mine` = it is an existing household task (one made before this list existed has none, so
 * nothing changes unless the person edits the list). Returns { el, value() } with value() = [aid…] (the checked owners), or
 * undefined when an older task's list wasn't touched.
 */
export function followersField({ initial = null, mine = false } = {}) {
  const m = F.model();
  if (!m || m.role !== 'owner') return null;
  const owners = [...m.owners].map((a) => m.people.get(a)).filter(Boolean).sort((a, b) => (b.me - a.me) || a.name.localeCompare(b.name));
  if (!owners.length) return null;
  const legacy = !Array.isArray(initial) && mine;
  const chosen = new Set(Array.isArray(initial) ? initial : legacy ? [] : owners.map((p) => p.aid));
  let touched = false;
  const list = h('div.assign-list.followers-list', { role: 'group', 'aria-label': 'Followed by' });
  for (const p of owners) {
    const box = h('input', { type: 'checkbox', checked: chosen.has(p.aid), 'aria-label': `Followed by ${p.name}${p.me ? ' (you)' : ''}`, dataset: { aid: p.aid }, onchange: () => { touched = true; if (box.checked) chosen.add(p.aid); else chosen.delete(p.aid); } });
    list.append(h('label.check-row.follower-row', box, personAvatar(p, 24), h('span.assign-name', p.me ? `${p.name} (you)` : p.name)));
  }
  const el = h('div.field.followers-field', { role: 'group', 'aria-label': 'Followed by' }, h('span.field-label', 'Followed by'), list,
    h('p.field-hint', 'Followers are told when it’s done or past due. Each owner can change this in the task’s details.'));
  return { el, value: () => (legacy && !touched ? undefined : owners.map((p) => p.aid).filter((a) => chosen.has(a))) };
}
