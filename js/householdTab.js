// Household rows on Today (docs/sync/households-stage4.md, households-today.md): other people's household items, mixed into
// the one Today list with the person's photo. Owners see every household item. User text goes in as text nodes.
import { h, openSheet, toast, choose } from './ui.js';
import { icon } from './icons.js';
import { getState } from './store.js';
import { ctx } from './ctx.js';
import * as HH from './household.js';
import * as F from './family.js';
import * as W from './watch.js';
import { sortPeople } from './householdOrder.js';
import { doneAvatars, doneByText, personAvatar } from './assignUi.js';
import { makeSwipeable } from './rowSwipe.js';
import { attachMenu, showMenu } from './itemMenu.js';
import { thankMenuItem } from './thanks.js';
import { todayKey, nowMin, timeToMin, fmtTime } from './dates.js';
import { lapsed, carryDay } from './logic.js';
import { editEntry, turnText, leadPic } from './views/familyRows.js';
import { whenTag, weekMeta } from './views/widgets.js';
import { openFamilyDetails, openWatchKindsSheet } from './familyDetails.js';

export { openWatchKindsSheet };


// ---------- rows ----------
const famTime = (e) => (e.kind === 'task' ? e.item.time : e.item.goal?.type === 'none' ? null : e.item.target) || null;
/** done / pending / pastdue (time passed today) / notdone (an earlier day, still open) / missed (its next one is due) */
function statusOf(done, time, k, e = null) {
  if (done) return 'done';
  if (k < todayKey()) return e?.kind === 'task' && lapsed(e.item, k) ? 'missed' : 'notdone';
  if (k === todayKey() && time && timeToMin(time) < nowMin()) return 'pastdue';
  return 'pending';
}
export const STATUS_TEXT = { done: 'Done', pending: 'Not yet', pastdue: 'Past due', notdone: 'Not done', missed: 'Missed' };

const refOf = (r) => (r.family.loc === 'items' ? `item/${r.id}` : `fam/${F.model().hid}/item/${r.id}`);
export function dayRows(k) {
  if (!F.model()) return { rows: [], missed: [] };
  const fam = F.dayEntries(k);
  return { rows: [...fam.mine, ...fam.group].map((e) => rowOf(e, k)), missed: [] };
}
/** Repeating tasks carried to today (docs/logic-rules.md): each open entry of its own day, ticked for that day. */
export function carriedEntries(as = null, today = todayKey()) {
  const out = { mine: [], group: [] };
  const byDay = new Map();
  for (const it of F.model()?.items.values() || []) {
    const d = it.kind === 'task' ? carryDay(it.fields, today) : null;
    if (d) byDay.set(d, [...(byDay.get(d) || []), it.id]);
  }
  for (const [d, ids] of byDay) {
    const day = F.dayEntries(d, as);
    for (const side of ['mine', 'group']) for (const e of day[side]) if (ids.includes(e.id) && !e.done) out[side].push(e);
  }
  return out;
}
/** One Today entry (F.dayEntries) as a household row. */
export function rowOf(e, k) {
  const m = F.model();
  const time = famTime(e);
  const people0 = (e.mode === 'rotate' ? [e.turn] : e.who).map((a) => F.personOf(a)).filter(Boolean); // Take turns: the person whose turn it is that day
  const names = e.mode === 'rotate' ? people0 : sortPeople(people0); // else this person's own order (#171.3)
  const all = names.length >= m.people.size;
  const r = { kind: 'family', id: e.id, k, title: e.kind === 'task' ? e.item.title : e.item.name, time, done: e.done, status: e.week ? (e.done ? 'done' : 'pending') : statusOf(e.done, time, k, e), family: e, famKind: e.kind, people: names, personName: all ? 'Everyone' : names.map((p) => p.name).join(', '), can: F.canTick(e) && k <= todayKey() && (!e.done || F.canUntick(e)) };
  r.ref = refOf(r);
  return r;
}

// ---------- ticking ----------
export async function setRowDone(r, value) {
  if (!r.can) return false;
  await F.setCount(r.family, value ? r.family.target : 0);
  return true;
}

// ---------- editing ----------
const editRow = (r) => editEntry(r.family);
const isOwner = () => F.model()?.role === 'owner';

// ---------- Nudge (stage 4b; js/watch.js) ----------
function nudgeLink(r, aid) {
  return r && nudgeEntitled(r).has(aid) ? W.familyItemLink(r.id, r.k) : null;
}
/** Who may be told what an item is (M2): owners, the item's person, and for shared items every assignee (everyone when open). */
function nudgeEntitled(r) {
  const m = F.model();
  const out = new Set([...m.owners]);
  const e = r.family;
  for (const a of e.who) out.add(a);
  for (const a of m.people.keys()) if (F.helps(e, a) || F.isHousehold(e)) out.add(a); // a household item: everyone sees it
  return out;
}
function nudgeDefaults(r) {
  const m = F.model();
  const e = r.family;
  if (e.done && e.mode !== 'everyone') return [];
  if (e.mode === 'rotate') return e.turn && e.turn !== m.me ? [e.turn] : []; // Take turns: only whose turn it is
  return e.who.filter((a) => a !== m.me && !e.doneBy.includes(a));
}
export function openNudgePicker(r) {
  const m = F.model();
  if (!m) return null;
  const pre = new Set(nudgeDefaults(r));
  const ent = nudgeEntitled(r);
  const people = sortPeople([...m.people.values()]).filter((p) => !p.me && ent.has(p.aid));
  const checked = new Map(people.map((p) => [p.aid, pre.has(p.aid)]));
  const rows = people.map((p) => h('label.hh-choose-row.hh-nudge-row', { dataset: { aid: p.aid } },
    h('input', { type: 'checkbox', checked: checked.get(p.aid), 'aria-label': `Nudge ${p.name}`, onchange: (e) => { checked.set(p.aid, e.target.checked); sync(); } }),
    h('span.hh-who', { 'aria-hidden': 'true' }, personAvatar(p, 36)), h('span.hh-choose-name', p.name)));
  const send = h('button.btn.primary', { type: 'button', id: 'hh-nudge-send', onclick: async () => {
    const picked = people.filter((p) => checked.get(p.aid));
    if (!picked.length) return;
    send.disabled = true;
    sheet.close();
    const item = { id: r.id, title: r.title, url: (aid) => nudgeLink(r, aid) };
    let res = await W.nudgeMany(picked.map((p) => ({ aid: p.aid, name: p.name })), item);
    const recent = res.filter((x) => x.status === 'recent');
    if (recent.length) {
      const again = await choose('Nudge again?', recent.map((x) => `${nudgerName(x.by)} just nudged ${x.name} to “${r.title}” less than 2 minutes ago.`).join('\n'),
        [{ value: true, label: 'Nudge anyway', style: 'primary' }, { value: false, label: 'Dismiss', style: 'ghost' }]);
      res = res.filter((x) => x.status !== 'recent');
      if (again) res = res.concat(await W.nudgeMany(recent.map((x) => ({ aid: x.aid, name: x.name })), item, { force: true }));
    }
    if (res.length) toast(nudgeSummary(res), { force: true });
  } }, 'Send nudge');
  const sync = () => { const n = people.filter((p) => checked.get(p.aid)).length; send.disabled = !n; send.textContent = n > 1 ? `Send ${n} nudges` : 'Send nudge'; };
  const sheet = openSheet({
    title: 'Nudge…',
    content: h('div.hh-choose.hh-nudge', h('p.muted.small', `Send a gentle push about “${r.title}”.`), rows.length ? rows : h('p.muted', 'There’s no one else in the household.')),
    footer: h('div.sheet-actions', send),
  });
  sync();
  return sheet;
}
function nudgerName(aid) {
  if (aid && aid === F.model()?.me) return 'You';
  return (aid && F.personOf(aid)?.name) || 'Another owner';
}
function nudgeSummary(res) {
  const ok = res.filter((x) => x.status === 'sent').map((x) => x.name);
  const quiet = res.filter((x) => x.status === 'quiet').map((x) => x.name);
  const failed = res.filter((x) => x.status === 'failed');
  const parts = [];
  if (ok.length) parts.push(`Nudged ${ok.join(', ')}`);
  if (quiet.length) parts.push(`${quiet.join(', ')} ${quiet.length > 1 ? 'haven’t' : 'hasn’t'} turned on notifications, so ${quiet.length > 1 ? 'those nudges' : 'that nudge'} didn’t arrive`);
  for (const f of failed) parts.push(String(f.message).replace(/[.]+$/, ''));
  return parts.join('. ') + '.';
}
export function openCheckForPicker(r) {
  const m = F.model();
  const e = r.family;
  if (!m || !e || e.mode !== 'everyone' || m.role !== 'owner') return null;
  const people = e.who.filter((a) => a !== m.me).map((a) => F.personOf(a)).filter(Boolean);
  const sheet = openSheet({
    title: `Check off for…`,
    content: h('div.hh-choose.hh-checkfor', h('p.muted.small', `“${r.title}”. Tap a person to check it off for them, or tap again to undo.`), people.length ? people.map((p) => {
      const done = e.doneBy.includes(p.aid);
      return h('button.hh-choose-row.hh-checkfor-row', { type: 'button', dataset: { aid: p.aid, done: String(done) }, onclick: async () => { sheet.close(); const prev = done ? F.everyoneRecord(e, p.aid) : null; if (await F.setCountFor(e, p.aid, done ? 0 : e.target)) { ctx.rerender(); if (done && prev) toast(`${p.name}’s check-off removed.`, { force: true, action: 'Undo', onAction: async () => { await F.restoreFor(e, p.aid, prev); ctx.rerender(); } }); else toast(done ? `${p.name}’s check-off removed.` : `Checked off for ${p.name}.`, { force: true }); } } },
        h('span.hh-who', { 'aria-hidden': 'true' }, personAvatar(p, 36)), h('span.hh-choose-name', p.name), h('span.muted.small', done ? 'Done · tap to undo' : 'Not done'));
    }) : h('p.muted', 'There’s no one else on this item.')),
  });
  return sheet;
}

async function viewDetails(r) {
  const own = await openHhLink(W.familyItemLink(r.id, r.k));
  if (own) ctx.openDeepLink(own);
}

function rowMenu(r) {
  const items = [];
  if (r.can) items.push({ label: r.done ? 'Mark not done' : 'Check off', icon: r.done ? 'undo' : 'check', run: () => setRowDone(r, !r.done) });
  items.push({ label: 'View details', icon: 'eye', run: () => viewDetails(r) });
  const thx = thankMenuItem(r.family);
  if (thx) items.push(thx);
  if (isOwner() && r.family.mode === 'everyone' && r.family.who.some((a) => a !== F.model().me) && r.k <= todayKey()) items.push({ label: 'Check off for…', icon: 'check', run: () => openCheckForPicker(r) });
  if (isOwner()) items.push({ label: 'Edit', icon: 'edit', run: () => editRow(r) });
  return { title: r.title, items };
}
function rowActions(r, side) {
  const out = [];
  if (side === 'left') {
    if (r.can) out.push({ name: 'complete', label: r.done ? 'Not done' : 'Check off', icon: r.done ? 'undo' : 'check', run: () => setRowDone(r, !r.done) });
    if (isOwner() && !r.done && W.available()) out.push({ name: 'nudge', label: 'Nudge…', icon: 'bell', run: () => openNudgePicker(r) });
    return out;
  }
  if (isOwner()) out.push({ name: 'edit', label: 'Edit', icon: 'edit', run: () => editRow(r) });
  out.push({ name: 'details', label: 'View details', icon: 'eye', run: () => viewDetails(r) });
  return out;
}

// ---------- view ----------
// A row looks and feels like a Mine row (js/rowSwipe.js makeSwipeable); the swipe actions stay Household's.
const STATUS_CHIP = { pastdue: 'Past due', notdone: 'Not done', missed: 'Missed' };
function whoStack(people, size = 24) {
  return h('span.hh-who', { 'aria-hidden': 'true' }, people.slice(0, 3).map((p) => personAvatar(p, size)));
}
export function householdRow(r, { timed = false, draggable = false } = {}) {
  const fmt = getState().settings.timeFormat;
  const meta = [];
  const name = r.personName;
  const rot = r.family.mode === 'rotate'; // its turn line carries the person's avatar and name
  if (!rot) meta.push(whoStack(r.people), h('span.hh-name', name));
  if (r.family.mode === 'everyone') meta.push(doneAvatars(r.family.doneBy));
  else if (r.family.mode === 'anyone' && r.family.done && r.family.doneBy.length) meta.push(r.family.also ? doneByText(r.family) : doneAvatars(r.family.doneBy));
  else if (rot) meta.push(turnText(r.family));
  if (r.family.canDo) meta.push(h('span.meta.hh-help', 'you can help'));
  weekMeta(meta, r.family.week);
  if (r.time && !timed) meta.push(h('span.meta', icon('clock', { size: 13 }), fmtTime(r.time, fmt)));
  if (r.time && timed) meta.unshift(whenTag(r.time, fmt, r.famKind === 'habit'));
  if (STATUS_CHIP[r.status]) meta.push(h(`span.meta.hh-status.${r.status}`, { 'data-status': r.status }, STATUS_CHIP[r.status]));
  const wt = W.available() ? W.targetOfRow(r) : null;
  if (wt && (W.itemWatch(wt.ref) || (wt.personal && wt.aid && W.personWatch(wt.aid)) || F.following(r.family))) meta.push(h('span.meta.hh-watch-tag', { 'aria-label': 'Watching' }, icon('bell', { size: 13 }), 'Watching'));
  const habit = r.famKind === 'habit';
  const main = h('button.task-main', { type: 'button', 'aria-label': `${r.title}, ${name}, ${STATUS_TEXT[r.status]}. Actions`, onclick: () => { const m = rowMenu(r); showMenu(m.title, m.items, { mode: 'touch' }); } },
    h('span.task-title-row', h('span.task-title', r.title)),
    h('span.task-meta', meta.filter(Boolean)));
  const label = r.done ? `Mark “${r.title}” as not done` : `Complete “${r.title}”`;
  const check = h(`button.habit-check.check${r.done ? '.done' : ''}`, { type: 'button', style: { '--c': habit ? r.family.item.color : 'var(--accent)' }, 'aria-pressed': String(r.done), disabled: !r.can, 'aria-label': label, onclick: () => setRowDone(r, !r.done) }, icon('check', { size: 22 }));
  const li = h(`li.task.family-row.has-bar.hh-row${r.family.mine ? '' : '.hh-other'}${timed ? '.timed' : ''}${r.done ? '.done' : ''}.${r.status}`, { dataset: { id: r.id, kind: r.kind, status: r.status, ref: r.ref, title: r.title } },
    F.isFamily(r.family) ? h('span.type-bar.bar-family', h('span', 'Family')) : h(`span.type-bar.${habit ? 'bar-habit' : 'bar-task'}`, h('span', habit ? 'Habit' : 'Task')),
    leadPic(r.famKind, r.family.item, F.isFamily(r.family)), main, check,
    draggable ? h('button.drag-handle', { type: 'button', 'data-fk': 'dh-' + r.id, 'aria-label': `Reorder “${r.title}” (use arrow keys)` }, icon('grip', { size: 18 })) : null);
  if (habit) li.style.setProperty('--c', r.family.item.color);
  makeSwipeable(li, (side) => rowActions(r, side));
  attachMenu(li, () => rowMenu(r), main);
  return li;
}

// ---------- notification links (#156, #157; the forms are described in js/watch.js) ----------
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/**
 * A household notification's link (#open/hh/… or #open/hhf/…). → the plain own-item link when the item is the signed-in
 * person's own (the caller opens it like a reminder), else null.
 */
export async function openHhLink(hash) {
  let parts;
  try { parts = String(hash).split('/').map((x) => decodeURIComponent(x)); } catch { parts = []; }
  const fam = parts[1] === 'hhf';
  const date = (fam ? parts[3] : parts[6]) === 'today' ? todayKey() : (fam ? parts[3] : parts[6]);
  let m = F.model();
  for (let i = 0; !m && i < 24; i++) { await new Promise((r) => setTimeout(r, 250)); m = F.model(); } // a cold launch: the household loads after the app
  if (!date || !DATE_RE.test(date) || (fam ? parts.length !== 4 : parts.length !== 7)) { toast('That notification’s link isn’t valid.', { force: true }); return null; }
  if (!m) { toast('Open that from the household once you’re signed in.', { force: true }); return null; }
  if (fam) {
    const id = parts[2];
    const find = () => F.entryById(id, date) || (() => { const it = F.itemById(id); return it ? { ...it, done: false, n: 0, target: 1, doneBy: [], mine: false, date } : null; })();
    let e = find();
    if (!e) {
      // Not on this device yet (a new item from a notification): pull and wait up to ~10 s before giving up (F3).
      await new Promise((resolve) => {
        let off = () => {};
        const done = () => { clearTimeout(to); off(); resolve(); };
        const to = setTimeout(done, 10000);
        off = HH.onFamilyChange(() => { if (find()) done(); });
        const pull = () => import('./sync.js').then((S) => S.syncNow()).then(() => { if (find()) done(); else if (Date.now() - t0 < 7500) setTimeout(pull, 2500); }).catch(() => {});
        const t0 = Date.now();
        pull();
      });
      e = find();
    }
    if (!e) { toast('Couldn’t load that item yet. Sync once and try again.', { force: true }); return null; }
    openFamilyDetails(e);
    return null;
  }
  const [, , aid, pid, kind, id] = parts;
  if (kind !== 'task' && kind !== 'habit') return null;
  if (aid === m.me) return W.ownItemLink(kind, pid, id, date);
  if (!(await HH.openProfile(aid, pid))) { toast('Couldn’t open that person’s day yet. Sync once and try again.', { force: true }); return null; }
  ctx.setDate(date);
  const st = getState();
  const exists = kind === 'task' ? st.tasks.some((t) => t.id === id) : st.habits.some((x) => x.id === id);
  if (!exists) { toast('That item was deleted.', { force: true }); return null; }
  const open = kind === 'task' ? (await import('./taskView.js')).openTaskView : (await import('./habitSheet.js')).openHabitView;
  setTimeout(() => open(id, date, { fromNotification: false }), 250);
  return null;
}

