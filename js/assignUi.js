// "Assign to" (#149 stage 3): the people checkboxes in the task and habit forms (owners only), avatars, the Family tag.
import { h, makeSortable } from './ui.js';
import { avatarEl } from './profiles.js';
import { icon } from './icons.js';
import { PROFILE_COLORS } from './store.js';
import * as F from './family.js';

const hashOf = (t) => [...String(t)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
// ---------- avatars ----------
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
export function zoomable(el, avatar, name) {
  if (avatar?.type !== 'photo') return el;
  el.classList.add('avatar-zoom');
  el.setAttribute('role', 'button'); el.setAttribute('tabindex', '0'); el.setAttribute('aria-label', `View ${name || 'person'}’s photo`); el.removeAttribute('aria-hidden');
  el.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openAvatarViewer(avatar, name); });
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); openAvatarViewer(avatar, name); } });
  return el;
}
export const personAvatar = (p, size = 28) => zoomable(avatarEl({ name: p.name || p.username || '?', avatar: p.avatar || { type: 'emoji', emoji: '', color: PROFILE_COLORS[hashOf(p.username || p.name || '') % PROFILE_COLORS.length] } }, size), p.avatar, p.name || p.username);
/** The small "Family" tag in a row's meta line. */
export const familyTag = () => h('span.meta.family-tag', { title: 'A family item' }, 'Family');
export function doneAvatars(aids, size = 24) {
  const list = aids.map((a) => F.personOf(a)).filter(Boolean);
  if (!list.length) return null;
  return h('span.meta.done-avatars', { 'aria-label': `Done by ${list.map((p) => p.name).join(', ')}`, role: 'img' }, list.map((p) => personAvatar(p, size)));
}

export function doneByText(e) {
  if (!e.also || !e.done || !e.doneBy?.length) return null;
  const p = F.personOf(e.doneBy[0]);
  return h('span.meta.done-by-text', `Done by ${p ? (p.me ? 'you' : p.name) : 'someone'}`);
}

/**
 * The "Assign to" field: Just me (default) or Someone else, which opens a multi-select list of the household with two
 * switches, "Everyone gets their own task" and "Take turns" (only one on at a time). value(): { who (never empty; Take
 * turns: in turn order), mode, also, hh, personal }, or null when the form shouldn't offer it (not an owner, no one to
 * assign to, another person's profile open).
 */
export function assignField({ initial = null, onChange = () => {}, rotation = () => false, kind = 'task' } = {}) {
  if (!F.canAssign()) return null;
  const people = F.assignees();
  const me = people.find((p) => p.me)?.aid;
  const known = (a) => people.some((p) => p.aid === a);
  const others = people.filter((p) => !p.me);
  const chosen = new Set(initial?.who?.length ? initial.who.filter(known) : [me]);
  if (!chosen.size) chosen.add(me);
  // Someone else may leave nobody ticked for a moment; the item then stays with the person adding it.
  let picking = !!others.length && !(chosen.size === 1 && chosen.has(me));
  let eachOn = initial?.mode === 'everyone' && chosen.size >= 2;
  let turnsOn = initial?.mode === 'rotate';
  let order = initial?.mode === 'rotate' && initial.who?.length ? initial.who.filter(known) : [];
  // Household task / habit: the whole household sees it; the members ticked below may also check it off (owners always can).
  // An older item that let others check it off is a household item, its helpers ticked; 'all' stays 'all' while everyone stays ticked.
  const m = F.model();
  const isOwnerAid = (a) => !!m?.owners.has(a);
  const wasAll = initial?.also === 'all';
  const a0 = wasAll ? people.map((p) => p.aid) : Array.isArray(initial?.also) ? initial.also.filter(known) : [];
  let helpersOn = !!initial?.hh || wasAll || a0.length > 0;
  const picked = new Set(a0);
  const rows = [];
  const put = (box, ...kids) => box.replaceChildren(...kids.filter(Boolean));
  const list = h('div.assign-list', { role: 'group', 'aria-label': 'Assign to' });
  const switchBox = h('div.assign-switches');
  const orderBox = h('div.assign-order', { role: 'group', 'aria-label': 'Turn order' });
  const helpBox = h('div.assign-help');
  const helpPick = h('div.assign-help-list', { role: 'group', 'aria-label': 'Who else can check it off' });
  const presetBox = h('div.assign-presets', { role: 'group', 'aria-label': 'Who does it' });
  const hint = h('p.field-hint.assign-hint.assign-summary');
  const live = h('p.sr-only', { 'aria-live': 'polite' });
  const who = () => (chosen.size ? chosen : new Set([me]));
  const many = () => who().size >= 2;
  const listed = () => people.filter((p) => !who().has(p.aid) && !isOwnerAid(p.aid));
  const allPicked = () => listed().every((p) => picked.has(p.aid));
  const rotOk = () => many() && !!rotation();
  const rotating = () => turnsOn && rotOk();
  const each = () => eachOn && many();
  const helpOk = () => !each(); // never when everyone gets their own
  const helping = () => helpersOn && helpOk();
  const turns = () => {
    order = [...order.filter((a) => who().has(a)), ...people.map((p) => p.aid).filter((a) => who().has(a) && !order.includes(a))];
    return order;
  };
  const nameOf = (p) => (p.me ? `${p.name} (you)` : p.name);
  const sw = (id, label, on, flip, off = false) => h('button.switch', { type: 'button', role: 'switch', id, 'aria-checked': String(on && !off), 'aria-label': label, disabled: off, onclick: flip }, h('span.knob'));
  const changed = () => { draw(); onChange(value()); };
  function setPicking(on) {
    if (on === picking) return;
    picking = on;
    chosen.clear();
    if (!on) { chosen.add(me); eachOn = false; turnsOn = false; }
    rows.forEach((fn) => fn()); changed();
  }
  function drawPresets() {
    presetBox.hidden = !others.length;
    put(presetBox, ...[['me', 'Just me', false], ['other', 'Someone else', true]].map(([v, label, on]) =>
      h('button.chip', { type: 'button', 'aria-pressed': String(picking === on), dataset: { preset: v }, onclick: () => setPicking(on) }, label)));
  }
  const joinAnd = (a) => (a.length < 3 ? a.join(' and ') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  function summary() {
    if (picking && !chosen.size) return 'Tap who it’s for. Until you do, it stays with you.';
    const nm = (p) => (p.me ? 'you' : p.name);
    const ps = (rotating() ? turns() : people.map((p) => p.aid).filter((a) => who().has(a))).map((a) => people.find((p) => p.aid === a));
    const names = joinAnd(ps.map(nm));
    const task = kind !== 'habit';
    const all = helping() ? ' Everyone in the household can see it.' : '';
    if (ps.length === 1) {
      const p = ps[0];
      if (!helping()) return p.me ? 'Just you: an ordinary item in your own list.' : `Only ${p.name} (and the owners) will see it.${task ? ` ${p.name} gets the reminder.` : ''}`;
      return `${cap(nm(p))} ${p.me ? 'do' : 'does'} it.${all}`;
    }
    if (rotating()) return `${cap(names)} take turns, starting with ${nm(ps[0])}. Only the person whose turn it is gets the reminder.`;
    if (each()) return `${cap(names)} each get their own ${task ? 'task' : 'habit'} to check off. Edit it once and it changes for all of them.`;
    return `Any one of ${names} can check it off.${task ? ' They all get the reminder.' : ''}${all}`;
  }

  // ---- Take turns: numbers 1..n fixed, the person cards with a ≡ handle.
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
      order = next.filter((a) => who().has(a));
      const p = people.find((x) => x.aid === moved);
      live.textContent = p ? `${nameOf(p)} is now turn ${order.indexOf(moved) + 1} of ${order.length}` : '';
      drawOrder(); onChange(value());
      orderBox.querySelector(`[data-fk="turn-${moved}"]`)?.focus();
    } });
    put(orderBox, h('p.field-hint', 'Order of turns: the first time it’s due goes to 1, the next to 2, and so on.'),
      h('div.assign-order-grid', h('div.assign-order-nums', { 'aria-hidden': 'true' }, ids.map((_, i) => h('span.assign-order-n', String(i + 1)))), cards));
  }
  // The two switches sit under the people; turning one on turns the other off.
  function drawSwitches() {
    switchBox.hidden = !picking;
    if (switchBox.hidden) return;
    const off = !many();
    const row = (id, label, on, flip, dim) => h('div.set-row.assign-switch-row', h('span.set-label', label), sw(id, label, on, flip, dim));
    const offTurns = off || !rotation();
    put(switchBox,
      row('assign-each', kind === 'habit' ? 'Everyone gets their own habit' : 'Everyone gets their own task', eachOn, () => { eachOn = !eachOn; if (eachOn) turnsOn = false; changed(); }, off),
      kind === 'habit' ? null : row('assign-turns', 'Take turns', turnsOn, () => { turnsOn = !turnsOn; if (turnsOn) eachOn = false; changed(); }, offTurns),
      off ? h('p.field-hint', 'Pick two or more people to use these.') : kind !== 'habit' && !rotation() ? h('p.field-hint', 'Take turns needs a task that repeats on set days.') : null);
  }
  function drawHelpers() {
    helpBox.hidden = !helpOk();
    if (helpBox.hidden) return;
    const label = kind === 'habit' ? 'Household habit' : 'Household task';
    const free = listed();
    const ws = [...who()];
    const one = ws.length === 1 ? people.find((p) => p.aid === ws[0]) : null;
    const remind = kind === 'habit' ? '' : one ? ` ${one.me ? 'You get' : `${one.name} gets`} the reminder.` : ' Reminders go only to the people it’s assigned to.';
    const note = `Everyone in the household can see it.${remind}${free.length && kind !== 'habit' ? ' The people ticked below can check it off too. Owners always can.' : ''}`;
    helpPick.hidden = !helpersOn || !free.length || kind === 'habit';
    if (!helpPick.hidden) {
      put(helpPick, h('span.field-label.assign-sub', 'Who else can check it off'),
        ...free.map((p) => {
          const box = h('input', { type: 'checkbox', checked: picked.has(p.aid), 'aria-label': `${nameOf(p)} can check it off`, dataset: { aid: p.aid },
            onchange: () => { if (box.checked) picked.add(p.aid); else picked.delete(p.aid); onChange(value()); } });
          return h('label.check-row.assign-help-row', { dataset: { aid: p.aid } }, box, personAvatar(p, 28), h('span.assign-name', nameOf(p)));
        }));
    }
    put(helpBox, h('div.set-row.assign-switch-row', h('span.set-label', label), sw('assign-help', label, helpersOn, () => { helpersOn = !helpersOn; changed(); })),
      helpersOn ? h('p.field-hint', note) : null, helpPick);
  }
  function draw() {
    drawPresets();
    list.hidden = !picking;
    drawSwitches();
    drawOrder();
    drawHelpers();
    hint.textContent = summary();
    hint.hidden = !hint.textContent;
  }
  for (const p of people) {
    const circle = h('span.habit-check.check', { 'aria-hidden': 'true', style: { '--c': 'var(--accent)' } }, icon('check', { size: 22 }));
    const row = h('div.task.assign-row', { role: 'checkbox', tabindex: '0', 'aria-checked': String(chosen.has(p.aid)), 'aria-label': `Assign to ${nameOf(p)}`, dataset: { aid: p.aid } },
      personAvatar(p, 36), h('span.assign-name', nameOf(p)), circle);
    const paint = () => { const on = chosen.has(p.aid); row.setAttribute('aria-checked', String(on)); circle.classList.toggle('done', on); row.classList.toggle('on', on); };
    const flip = () => {
      if (chosen.has(p.aid)) chosen.delete(p.aid); else chosen.add(p.aid);
      rows.forEach((fn) => fn()); changed();
    };
    row.addEventListener('click', flip);
    row.addEventListener('keydown', (e) => { if (e.target === row && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); flip(); } });
    rows.push(paint); paint();
    list.append(row);
  }
  function value() {
    const rot = rotating();
    const ids = rot ? turns() : people.map((p) => p.aid).filter((a) => who().has(a));
    const hh = helping();
    let also = null;
    if (hh) {
      const l = listed().map((p) => p.aid).filter((a) => picked.has(a));
      also = wasAll && allPicked() ? 'all' : l.length ? l : null;
    }
    const mode = ids.length < 2 ? (hh ? 'anyone' : 'everyone') : rot ? 'rotate' : each() ? 'everyone' : 'anyone';
    return { who: ids, mode, also, hh, personal: ids.length === 1 && ids[0] === me && !hh };
  }
  draw();
  const el = h('div.field.assign-field', { role: 'group', 'aria-label': 'Assign to' }, h('span.field-label', 'Assign to'), presetBox, list, switchBox, orderBox, helpBox, hint, live);
  return { el, value, refresh: draw };
}

/** "Followed by" (#169). value() is undefined when an older task's list wasn't touched (it stays followed by every owner). */
export function followersField({ initial = null, mine = false } = {}) {
  const m = F.model();
  if (!m || m.role !== 'owner') return null;
  const owners = [...m.owners].map((a) => m.people.get(a)).filter(Boolean).sort((a, b) => (b.me - a.me) || a.name.localeCompare(b.name));
  if (!owners.length) return null;
  const legacy = !Array.isArray(initial) && mine;
  const chosen = new Set(Array.isArray(initial) ? initial : owners.map((p) => p.aid)); // every owner by default, and an older item without a list is followed by every owner (user, 2026-12-10)
  let touched = false;
  const list = h('div.assign-list.followers-list', { role: 'group', 'aria-label': 'Followed by' });
  for (const p of owners) {
    const box = h('input', { type: 'checkbox', checked: chosen.has(p.aid), 'aria-label': `Followed by ${p.name}${p.me ? ' (you)' : ''}`, dataset: { aid: p.aid }, onchange: () => { touched = true; if (box.checked) chosen.add(p.aid); else chosen.delete(p.aid); } });
    list.append(h('label.check-row.follower-row', box, personAvatar(p, 24), h('span.assign-name', p.me ? `${p.name} (you)` : p.name)));
  }
  const el = h('div.field.followers-field', { role: 'group', 'aria-label': 'Followed by' }, h('span.field-label', 'Followed by'), list,
    h('p.field-hint', 'Followers are told when it’s done or late. Each owner can change this in its details.'));
  return { el, value: () => (legacy && !touched ? undefined : owners.map((p) => p.aid).filter((a) => chosen.has(a))) };
}
