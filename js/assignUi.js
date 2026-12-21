// "Assign to" (#149 stage 3): the people checkboxes in the task and habit forms (owners only), avatars, the Family tag.
import { h, segmented, makeSortable } from './ui.js';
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
 * The "Assign to" field (#172 items 1–4). value(): { who (never empty; Take turns: in turn order), mode, also, personal },
 * or null when the form shouldn't offer it (not an owner, no one to assign to, another person's profile open).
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
  // Household task / habit: the whole household sees it; the members ticked below may also check it off (owners always can).
  // An older item that let others check it off is a household item, its helpers ticked; 'all' stays 'all' while everyone stays ticked.
  const m = F.model();
  const isOwnerAid = (a) => !!m?.owners.has(a);
  const wasAll = initial?.also === 'all';
  const a0 = wasAll ? people.map((p) => p.aid) : Array.isArray(initial?.also) ? initial.also.filter(known) : [];
  let helpersOn = !!initial?.hh || wasAll || a0.length > 0;
  const picked = new Set(a0);
  const rows = [];
  const list = h('div.assign-list', { role: 'group', 'aria-label': 'Assign to' });
  const modeBox = h('div.assign-mode');
  const turnsBox = h('div.assign-turns');
  const orderBox = h('div.assign-order', { role: 'group', 'aria-label': 'Turn order' });
  const helpBox = h('div.assign-help');
  const helpPick = h('div.assign-help-list', { role: 'group', 'aria-label': 'Who else can check it off' });
  const listed = () => people.filter((p) => !chosen.has(p.aid) && !isOwnerAid(p.aid));
  const allPicked = () => listed().every((p) => picked.has(p.aid));
  const hint = h('p.field-hint.assign-hint.assign-summary');
  // Review 17: four presets cover most items; the full controls sit under More options (kept open on this device once opened).
  const MORE_KEY = 'dailyTracker:assignMore';
  const others = people.filter((p) => !p.me);
  let lastOther = initial?.who?.length === 1 && initial.who[0] !== me ? initial.who[0] : others[0]?.aid;
  const presetBox = h('div.assign-presets', { role: 'group', 'aria-label': 'Who does it' });
  const moreBtn = h('button.link-btn.assign-more-btn', { type: 'button', 'aria-expanded': 'false', onclick: () => { moreOn = !moreOn; try { localStorage.setItem(MORE_KEY, moreOn ? '1' : '0'); } catch { /* private mode */ } draw(); } });
  const moreBox = h('div.assign-more');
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
  const helping = () => helpersOn && helpOk();
  function presetOf() {
    const all = chosen.size === people.length && chosen.size >= 2;
    if (chosen.size === 1 && !helping()) return chosen.has(me) ? 'me' : 'other';
    if (all && rotating()) return 'turns';
    if (all && mode === 'everyone') return 'everyone';
    return null;
  }
  function setPreset(v) {
    const one = chosen.size === 1 && !chosen.has(me) ? [...chosen][0] : lastOther;
    chosen.clear(); turnsOn = false; helpersOn = false;
    if (v === 'me') chosen.add(me);
    else if (v === 'other') chosen.add(one);
    else { people.forEach((p) => chosen.add(p.aid)); mode = v === 'turns' ? 'anyone' : 'everyone'; turnsOn = v === 'turns'; }
    rows.forEach((fn) => fn()); changed();
  }
  function drawPresets() {
    const cur = presetOf();
    const opts = [['me', 'Just me'], ...(others.length ? [['other', 'Someone else'], ...(rotation() ? [['turns', 'Take turns']] : []), ['everyone', 'Everyone separately']] : [])];
    presetBox.replaceChildren(...opts.map(([v, label]) => h('button.chip', { type: 'button', 'aria-pressed': String(cur === v), dataset: { preset: v }, onclick: () => setPreset(v) }, label)));
  }
  const joinAnd = (a) => (a.length < 3 ? a.join(' and ') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  function summary() {
    const nm = (p) => (p.me ? 'you' : p.name);
    const ps = (rotating() ? turns() : people.map((p) => p.aid).filter((a) => chosen.has(a))).map((a) => people.find((p) => p.aid === a));
    const names = joinAnd(ps.map(nm));
    const task = kind !== 'habit';
    const all = helping() ? ' Everyone in the household can see it.' : '';
    if (ps.length === 1) {
      const p = ps[0];
      if (!helping()) return p.me ? 'Just you: an ordinary item in your own list.' : `Only ${p.name} (and the owners) will see it.${task ? ` ${p.name} gets the reminder.` : ''}`;
      return `${cap(nm(p))} ${p.me ? 'do' : 'does'} it.${all}`;
    }
    if (rotating()) return `${cap(names)} take turns, starting with ${nm(ps[0])}. Only the person whose turn it is gets the reminder.`;
    if (mode === 'everyone') return `${cap(names)} each get their own copy to check off.`;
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
      ...(mode === 'everyone' ? [h('p.field-hint', 'Each person gets their own copy to check off, like a separate task for each. Edit it once and it changes for all of them.')] : []));
    }
    if (!turnsBox.hidden) {
      turnsBox.replaceChildren(h('div.set-row.assign-switch-row', h('span.set-label', 'Take turns'), sw('assign-turns', 'Take turns', turnsOn, () => { turnsOn = !turnsOn; changed(); })),
        ...(turnsOn ? [h('p.field-hint', 'Only the person whose turn it is gets it and the reminder.')] : []));
    }
  }
  function drawHelpers() {
    helpBox.hidden = !helpOk();
    if (helpBox.hidden) return;
    const label = kind === 'habit' ? 'Household habit' : 'Household task';
    const others = listed();
    const one = chosen.size === 1 ? people.find((p) => chosen.has(p.aid)) : null;
    const remind = kind === 'habit' ? '' : one ? ` ${one.me ? 'You get' : `${one.name} gets`} the reminder.` : ' Reminders go only to the people it’s assigned to.';
    const note = `Everyone in the household can see it.${remind}${others.length ? ' The people ticked below can check it off too. Owners always can.' : ''}`;
    helpPick.hidden = !helpersOn || !others.length;
    if (!helpPick.hidden) {
      helpPick.replaceChildren(h('span.field-label.assign-sub', 'Who else can check it off'),
        ...others.map((p) => {
          const box = h('input', { type: 'checkbox', checked: picked.has(p.aid), 'aria-label': `${nameOf(p)} can check it off`, dataset: { aid: p.aid },
            onchange: () => { if (box.checked) picked.add(p.aid); else picked.delete(p.aid); onChange(value()); } });
          return h('label.check-row.assign-help-row', { dataset: { aid: p.aid } }, box, personAvatar(p, 28), h('span.assign-name', nameOf(p)));
        }));
    }
    helpBox.replaceChildren(...[h('div.set-row.assign-switch-row', h('span.set-label', label), sw('assign-help', label, helpersOn, () => { helpersOn = !helpersOn; changed(); })),
      helpersOn ? h('p.field-hint', note) : null, helpPick].filter(Boolean)); // replaceChildren turns null into the text "null"
  }
  function draw() {
    drawPresets();
    drawMode();
    drawOrder();
    drawHelpers();
    const cur = presetOf();
    if (cur === null) moreOn = true; // a custom setup keeps the options open
    const single = cur === 'other' && !moreOn; // Someone else: pick one person
    list.hidden = !moreOn && cur !== 'other';
    list.querySelectorAll('.assign-row').forEach((r) => { r.hidden = single && r.dataset.aid === me; });
    moreBox.hidden = !moreOn;
    moreBtn.textContent = moreOn ? 'Fewer options' : 'More options';
    moreBtn.setAttribute('aria-expanded', String(moreOn));
    moreBtn.hidden = cur === null;
    hint.textContent = summary();
    hint.hidden = !hint.textContent;
  }
  for (const p of people) {
    const circle = h('span.habit-check.check', { 'aria-hidden': 'true', style: { '--c': 'var(--accent)' } }, icon('check', { size: 22 }));
    const row = h('div.task.assign-row', { role: 'checkbox', tabindex: '0', 'aria-checked': String(chosen.has(p.aid)), 'aria-label': `Assign to ${nameOf(p)}`, dataset: { aid: p.aid } },
      personAvatar(p, 36), h('span.assign-name', nameOf(p)), circle);
    const paint = () => { const on = chosen.has(p.aid); row.setAttribute('aria-checked', String(on)); circle.classList.toggle('done', on); row.classList.toggle('on', on); };
    const flip = () => {
      if (!moreOn && presetOf() === 'other') { chosen.clear(); chosen.add(p.aid); lastOther = p.aid; }
      else if (!chosen.has(p.aid)) chosen.add(p.aid);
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
    const hh = helpersOn && helpOk();
    let also = null;
    if (hh) {
      const l = listed().map((p) => p.aid).filter((a) => picked.has(a));
      also = wasAll && allPicked() ? 'all' : l.length ? l : null;
    }
    return { who, mode: who.length < 2 ? (hh ? 'anyone' : 'everyone') : rot ? 'rotate' : mode, also, hh, personal: who.length === 1 && who[0] === me && !hh };
  }
  let moreOn = false;
  try { moreOn = localStorage.getItem(MORE_KEY) === '1'; } catch { /* private mode */ }
  moreBox.append(modeBox, turnsBox, helpBox);
  draw();
  const el = h('div.field.assign-field', { role: 'group', 'aria-label': 'Assign to' }, h('span.field-label', 'Assign to'), presetBox, list, moreBtn, moreBox, orderBox, hint, live);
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
    h('p.field-hint', 'Followers are told when it’s done or past due. Each owner can change this in its details.'));
  return { el, value: () => (legacy && !touched ? undefined : owners.map((p) => p.aid).filter((a) => chosen.has(a))) };
}
