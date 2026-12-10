// "Assign to" (households stage 3, BACKLOG #149): the people checkboxes in the task and habit forms (owners only), the
// small avatar used for family items, and the "Family" tag. All user text goes in as text nodes.
import { h, segmented, makeSortable } from './ui.js';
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

/** "Done by Sam" for an Anyone item with helpers (2.1 `also`; #161 open items) that is done; null otherwise. */
export function doneByText(e) {
  if (!e.also || !e.done || !e.doneBy?.length) return null;
  const p = F.personOf(e.doneBy[0]);
  return h('span.meta.done-by-text', `Done by ${p ? (p.me ? 'you' : p.name) : 'someone'}`);
}

/**
 * The "Assign to" field (2.1, #172 items 1–4; mockups/assignments.html, mockups/turn-order.html). `initial` = { who: [aid], mode, also }
 * of the item being edited (a personal item: nothing). Returns { el, value(), refresh() } where value() = { who: [aid…] (never empty;
 * Take turns: in turn order), mode ('everyone' | 'anyone' | 'rotate'), also ('all' | [aid…] | null: "Let others check it off"),
 * personal (only the current user and no helpers) }, or null when the form shouldn't offer it (not an owner, no one to assign to,
 * another person's profile open). `rotation()` = Take turns is possible (a task that repeats).
 */
export function assignField({ initial = null, onChange = () => {}, rotation = () => false, kind = 'task' } = {}) {
  if (!F.canAssign()) return null;
  const people = F.assignees();
  const me = people.find((p) => p.me)?.aid;
  const known = (a) => people.some((p) => p.aid === a);
  const chosen = new Set(initial?.who?.length ? initial.who.filter(known) : [me]);
  if (!chosen.size) chosen.add(me);
  // "Who completes it" (2+ people): Everyone separately | Anyone can complete; Take turns is a switch under Anyone (repeating tasks).
  let mode = initial?.mode === 'anyone' || initial?.mode === 'rotate' ? 'anyone' : 'everyone';
  let turnsOn = initial?.mode === 'rotate';
  let order = initial?.mode === 'rotate' && initial.who?.length ? initial.who.filter(known) : [];
  // "Let others check it off": 'all' (everyone else in the household) or the picked people (never the assigned ones).
  const a0 = initial?.also === 'all' ? 'all' : Array.isArray(initial?.also) ? initial.also.filter(known) : null;
  let helpersOn = a0 === 'all' || (Array.isArray(a0) && a0.length > 0);
  let helpAll = a0 === 'all' || !helpersOn; // switching it on starts with "Everyone else in the household"
  const picked = new Set(Array.isArray(a0) ? a0 : []);
  const rows = [];
  const list = h('div.assign-list', { role: 'group', 'aria-label': 'Assign to' });
  const modeBox = h('div.assign-mode');
  const turnsBox = h('div.assign-turns');
  const orderBox = h('div.assign-order', { role: 'group', 'aria-label': 'Turn order' });
  const helpBox = h('div.assign-help');
  const helpPick = h('div.assign-help-list', { role: 'group', 'aria-label': 'Who else can check it off' });
  const hint = h('p.field-hint.assign-hint');
  const live = h('p.sr-only', { 'aria-live': 'polite' });
  const rotOk = () => chosen.size >= 2 && mode === 'anyone' && !!rotation();
  const rotating = () => turnsOn && rotOk();
  const helpOk = () => !(chosen.size >= 2 && mode === 'everyone'); // never for Everyone separately
  const turns = () => {
    order = [...order.filter((a) => chosen.has(a)), ...people.map((p) => p.aid).filter((a) => chosen.has(a) && !order.includes(a))];
    return order;
  };
  const nameOf = (p) => (p.me ? `${p.name} (you)` : p.name);
  const sw = (id, label, on, flip) => h('button.switch', { type: 'button', role: 'switch', id, 'aria-checked': String(on), 'aria-label': label, onclick: flip }, h('span.knob'));
  const changed = () => { draw(); onChange(value()); };

  // ---- Take turns: numbers 1..n fixed on the left, the person cards on the right with a ≡ handle (drag, or arrow keys on the handle).
  function drawOrder() {
    orderBox.hidden = !rotating();
    if (orderBox.hidden) { orderBox.replaceChildren(); return; }
    const ids = turns();
    const cards = h('div.assign-order-cards', ids.map((aid, i) => {
      const p = people.find((x) => x.aid === aid);
      return h('div.assign-order-card', { dataset: { id: aid, aid } }, personAvatar(p, 36), h('span.assign-name', nameOf(p)),
        h('button.drag-handle.assign-grip', { type: 'button', 'data-fk': 'turn-' + aid, 'aria-label': `Turn ${i + 1}: ${nameOf(p)}. Move with the arrow keys` }, icon('grip', { size: 20 })));
    }));
    makeSortable(cards, { onReorder: (next, moved) => {
      order = next.filter((a) => chosen.has(a));
      const p = people.find((x) => x.aid === moved);
      live.textContent = p ? `${nameOf(p)} is now turn ${order.indexOf(moved) + 1} of ${order.length}` : '';
      drawOrder(); onChange(value());
      orderBox.querySelector(`[data-fk="turn-${moved}"]`)?.focus();
    } });
    orderBox.replaceChildren(h('p.field-hint', 'Order of turns: the first time it’s due goes to 1, the next to 2, and so on.'),
      h('div.assign-order-grid', h('div.assign-order-nums', { 'aria-hidden': 'true' }, ids.map((_, i) => h('span.assign-order-n', String(i + 1)))), cards));
  }
  function drawMode() {
    modeBox.hidden = chosen.size < 2;
    turnsBox.hidden = !rotOk();
    if (!modeBox.hidden) {
      modeBox.replaceChildren(h('span.field-label.assign-sub', 'Who completes it'), segmented([
        { value: 'everyone', label: 'Everyone separately' },
        { value: 'anyone', label: 'Anyone can complete' },
      ], mode, (v) => { mode = v; changed(); }, { label: 'Who completes it' }),
      mode === 'everyone' ? h('p.field-hint', 'Each person gets their own copy to check off, like a separate task for each. Edit it once and it changes for all of them.') : null);
    }
    if (!turnsBox.hidden) {
      turnsBox.replaceChildren(h('div.set-row.assign-switch-row', h('span.set-label', 'Take turns'), sw('assign-turns', 'Take turns', turnsOn, () => { turnsOn = !turnsOn; changed(); })),
        turnsOn ? h('p.field-hint', 'Only the person whose turn it is gets it and the reminder.') : null);
    }
  }
  function drawHelpers() {
    helpBox.hidden = !helpOk();
    if (helpBox.hidden) return;
    const others = people.filter((p) => !chosen.has(p.aid));
    for (const a of [...picked]) if (chosen.has(a)) picked.delete(a);
    const one = chosen.size === 1 ? people.find((p) => chosen.has(p.aid)) : null;
    const note = one ? (kind === 'habit' ? 'Makes it a Family habit. The people below can check it off too.' : `Makes it a Family task. ${one.me ? 'You get' : `${one.name} gets`} the reminder; the people below can check it off too.`) : 'The people below can check it off too. Reminders still go only to the people it’s assigned to.';
    helpPick.hidden = !helpersOn;
    if (helpersOn) {
      const allBox = h('input', { type: 'checkbox', id: 'assign-help-all', checked: helpAll, onchange: () => { helpAll = allBox.checked; changed(); } });
      helpPick.replaceChildren(h('label.check-row.assign-help-all', allBox, h('span', 'Everyone else in the household')),
        ...others.map((p) => {
          const box = h('input', { type: 'checkbox', checked: helpAll || picked.has(p.aid), disabled: helpAll, 'aria-label': `${nameOf(p)} can check it off`, dataset: { aid: p.aid },
            onchange: () => { if (box.checked) picked.add(p.aid); else picked.delete(p.aid); onChange(value()); } });
          return h('label.check-row.assign-help-row', { dataset: { aid: p.aid } }, box, personAvatar(p, 22), h('span.assign-name', nameOf(p)));
        }));
    }
    helpBox.replaceChildren(h('div.set-row.assign-switch-row', h('span.set-label', 'Let others check it off'), sw('assign-help', 'Let others check it off', helpersOn, () => { helpersOn = !helpersOn; changed(); })),
      helpersOn ? h('p.field-hint', note) : null, helpPick);
  }
  function draw() {
    drawMode();
    drawOrder();
    drawHelpers();
    const helping = helpersOn && helpOk();
    hint.textContent = chosen.size === 1 && !helping ? (chosen.has(me) ? 'Just you: an ordinary item in your own list.' : 'Only that person (and the owners) will see it.') : '';
    hint.hidden = !hint.textContent;
  }
  // Large rows like a Today habit row (#169): avatar, name, a round check circle on the right; the whole row toggles.
  for (const p of people) {
    const circle = h('span.habit-check.check', { 'aria-hidden': 'true', style: { '--c': 'var(--accent)' } }, icon('check', { size: 22 }));
    const row = h('div.task.assign-row', { role: 'checkbox', tabindex: '0', 'aria-checked': String(chosen.has(p.aid)), 'aria-label': `Assign to ${nameOf(p)}`, dataset: { aid: p.aid } },
      personAvatar(p, 36), h('span.assign-name', nameOf(p)), circle);
    const paint = () => { const on = chosen.has(p.aid); row.setAttribute('aria-checked', String(on)); circle.classList.toggle('done', on); row.classList.toggle('on', on); };
    const flip = () => {
      if (!chosen.has(p.aid)) chosen.add(p.aid);
      else if (chosen.size > 1) chosen.delete(p.aid);
      else return; // someone always has it
      rows.forEach((fn) => fn()); changed();
    };
    row.addEventListener('click', flip);
    row.addEventListener('keydown', (e) => { if (e.target === row && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); flip(); } });
    rows.push(paint); paint();
    list.append(row);
  }
  function value() {
    const sel = people.map((p) => p.aid).filter((a) => chosen.has(a));
    const rot = rotating();
    const who = rot ? turns() : sel;
    let also = null;
    if (helpersOn && helpOk()) {
      if (helpAll) also = 'all';
      else { const l = people.map((p) => p.aid).filter((a) => picked.has(a) && !chosen.has(a)); also = l.length ? l : null; }
    }
    return { who, mode: who.length < 2 ? (also ? 'anyone' : 'everyone') : rot ? 'rotate' : mode, also, personal: who.length === 1 && who[0] === me && !also };
  }
  draw();
  const el = h('div.field.assign-field', { role: 'group', 'aria-label': 'Assign to' }, h('span.field-label', 'Assign to'), list, modeBox, turnsBox, orderBox, helpBox, hint, live);
  return { el, value, refresh: draw };
}

/**
 * "Followed by" (#169; tasks): the owners who are told when the household task is done or past due; only you are checked by default. `initial` =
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
  const chosen = new Set(Array.isArray(initial) ? initial : legacy ? [] : owners.filter((p) => p.me).map((p) => p.aid)); // only you by default: nobody follows another person's new task automatically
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
