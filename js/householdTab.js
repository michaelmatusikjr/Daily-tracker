// The Household tab on Today (households stage 4a; BACKLOG #149 › Design chosen: C; SYNC.md › Stage 4a as built).
// One combined schedule: the household's items (family tasks and habits; #169: no personal items, no "Choose people") of the
// selected day, in time order (then anytime). Rows stay clean: the actions are swipes (js/rowSwipe.js) and the press-and-hold
// menu (js/itemMenu.js). Owners see every household item; members the ones assigned to them (and open ones).
// All user text goes in as text nodes (h() children). Dates are local date keys.
import { h, sectionHead, openSheet, toast, tabs } from './ui.js';
import { icon } from './icons.js';
import { getState, getExternal } from './store.js';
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
import { editEntry, turnText } from './views/familyRows.js';
import { habitIcon } from './habitIcon.js';
import { openFamilyDetails, openWatchKindsSheet } from './familyDetails.js';

export { openWatchKindsSheet };

const TAB_KEY = 'dailyTracker:todayTab';
/** The tab last used on this device ('mine' | 'household'). */
export function lastTab() { try { return localStorage.getItem(TAB_KEY) === 'household' ? 'household' : 'mine'; } catch { return 'mine'; } }
function rememberTab(t) { try { localStorage.setItem(TAB_KEY, t); } catch { /* ignore */ } }

/** Does Today offer the Household tab? (signed in, in a household, and this is the own profile, not another person's) */
export const tabAvailable = () => !getExternal() && !!F.model();
/** Which tab Today shows now. */
export const currentTab = () => (tabAvailable() && lastTab() === 'household' ? 'household' : 'mine');

// ---------- rows ----------
const famTime = (e) => (e.kind === 'task' ? e.item.time : e.item.goal?.type === 'none' ? null : e.item.target) || null;
/** done / pending / pastdue (a timed item whose time has passed today) / notdone (an earlier day) */
function statusOf(done, time, k) {
  if (done) return 'done';
  if (k < todayKey()) return 'notdone';
  if (k === todayKey() && time && timeToMin(time) < nowMin()) return 'pastdue';
  return 'pending';
}
export const STATUS_TEXT = { done: 'Done', pending: 'Not yet', pastdue: 'Past due', notdone: 'Not done', missed: 'Missed' };

/** The refs of items: `item/<id>` (items space) or `fam/<hid>/item/<id>` (an Only item). */
const refOf = (r) => (r.family.loc === 'items' ? `item/${r.id}` : `fam/${F.model().hid}/item/${r.id}`);
/** Hiding items was removed in 2.0.0 (#171): clear the old stored list (a cheap check), so anything hidden shows again. */
function clearOldHidden() {
  try { if (HH.tabPrefs().hidden) HH.setTabPref('hidden', null); } catch { /* ignore */ }
}
/** The rows of day k: [{ ref, kind: 'family', id, k, title, time, status, done, people[], personName, family, can }] (household items only). */
export function dayRows(k) {
  const m = F.model();
  if (!m) return { rows: [], missed: [] };
  const rows = [];
  const fam = F.dayEntries(k);
  for (const e of [...fam.mine, ...fam.group]) {
    const time = famTime(e);
    const people0 = (e.mode === 'rotate' ? [e.turn] : e.who).map((a) => F.personOf(a)).filter(Boolean); // Take turns: the person whose turn it is that day
    const names = e.mode === 'rotate' ? people0 : sortPeople(people0); // else this person's own order (#171.3)
    const all = names.length >= m.people.size;
    const r = { kind: 'family', id: e.id, k, title: e.kind === 'task' ? e.item.title : e.item.name, time, done: e.done, status: statusOf(e.done, time, k), family: e, famKind: e.kind, people: names, personName: all ? 'Everyone' : names.map((p) => p.name).join(', '), can: F.canTick(e) && k <= todayKey() };
    r.ref = refOf(r);
    rows.push(r);
  }
  return { rows, missed: [] };
}

// ---------- ticking ----------
/** Check a household row off (or back on) for the viewer. */
export async function setRowDone(r, value) {
  if (!r.can) return false;
  await F.setCount(r.family, value ? r.family.target : 0);
  return true;
}

// ---------- editing ----------
const editRow = (r) => editEntry(r.family);
const isOwner = () => F.model()?.role === 'owner';

// ---------- Nudge (stage 4b; js/watch.js) ----------
/** The link a nudge opens for the nudged person `aid` (#156): their own item, an owner's view of someone else's, a family item. */
function nudgeLink(r, aid) {
  return r && nudgeEntitled(r).has(aid) ? W.familyItemLink(r.id, r.k) : null;
}
/** Who may be told what an item is (M2): owners, the item's person, and for shared items every assignee (everyone when open). */
function nudgeEntitled(r) {
  const m = F.model();
  const out = new Set([...m.owners]);
  const e = r.family;
  for (const a of e.who) out.add(a);
  for (const a of m.people.keys()) if (F.helps(e, a)) out.add(a); // 2.1: the helpers (`also`) may see it too
  return out;
}
/** Who a nudge about this row should pre-tick (#162): the assignees who haven't done it yet (never yourself). */
function nudgeDefaults(r) {
  const m = F.model();
  const e = r.family;
  if (e.done && e.mode !== 'everyone') return [];
  if (e.mode === 'rotate') return e.turn && e.turn !== m.me ? [e.turn] : []; // Take turns: only whose turn it is
  return e.who.filter((a) => a !== m.me && !e.doneBy.includes(a));
}
/** "Nudge…": a list of every household person but you (assignees who haven't done it are ticked); sends one nudge each (#162). */
export function openNudgePicker(r) {
  const m = F.model();
  if (!m) return null;
  const pre = new Set(nudgeDefaults(r));
  const ent = nudgeEntitled(r);
  const people = sortPeople([...m.people.values()]).filter((p) => !p.me && ent.has(p.aid));
  const checked = new Map(people.map((p) => [p.aid, pre.has(p.aid)]));
  const rows = people.map((p) => h('label.hh-choose-row.hh-nudge-row', { dataset: { aid: p.aid } },
    h('input', { type: 'checkbox', checked: checked.get(p.aid), 'aria-label': `Nudge ${p.name}`, onchange: (e) => { checked.set(p.aid, e.target.checked); sync(); } }),
    h('span.hh-who', { 'aria-hidden': 'true' }, personAvatar(p, 30)), h('span.hh-choose-name', p.name)));
  const send = h('button.btn.primary', { type: 'button', id: 'hh-nudge-send', onclick: async () => {
    const picked = people.filter((p) => checked.get(p.aid));
    if (!picked.length) return;
    send.disabled = true;
    sheet.close();
    const res = await W.nudgeMany(picked.map((p) => ({ aid: p.aid, name: p.name })), { title: r.title, url: (aid) => nudgeLink(r, aid) });
    toast(nudgeSummary(res), { force: true });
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
/** One toast for a batch of nudges: who got one, who didn't and why. */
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
/** "Check off for <person>…" (owners, an "Everyone does it" item): who of the item's people haven't done it, and who has (un-check). */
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
        h('span.hh-who', { 'aria-hidden': 'true' }, personAvatar(p, 30)), h('span.hh-choose-name', p.name), h('span.muted.small', done ? 'Done · tap to undo' : 'Not done'));
    }) : h('p.muted', 'There’s no one else on this item.')),
  });
  return sheet;
}

/** "View details" (#169): the same opener a "completed" / past-due notification uses (openHhLink). */
async function viewDetails(r) {
  const own = await openHhLink(W.familyItemLink(r.id, r.k));
  if (own) ctx.openDeepLink(own);
}

/** The press-and-hold menu of a row. */
function rowMenu(r) {
  const items = [];
  if (r.can) items.push({ label: r.done ? 'Mark not done' : 'Check off', icon: r.done ? 'undo' : 'check', run: () => setRowDone(r, !r.done) });
  items.push({ label: 'View details', icon: 'eye', run: () => viewDetails(r) });
  const thx = thankMenuItem(r.family); // done by someone else: "Send a thank you"
  if (thx) items.push(thx);
  if (isOwner() && r.family.mode === 'everyone' && r.family.who.some((a) => a !== F.model().me) && r.k <= todayKey()) items.push({ label: 'Check off for…', icon: 'check', run: () => openCheckForPicker(r) });
  if (isOwner()) items.push({ label: 'Edit', icon: 'edit', run: () => editRow(r) });
  return { title: r.title, items };
}
/**
 * The swipe actions of a row ([inner, outer]; a full swipe runs the outer one, js/rowSwipe.js; #171.11).
 * Swipe left: inner Check off / Not done, outer Nudge… (owners; not on done rows; opens the picker, never sends). Swipe right:
 * inner Edit (owners), outer View details. Members: left = Check off only, right = View details only.
 */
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
// #172.11: a row looks and feels like a Mine row: the coloured type bar on the left, the "by"/time rail for timed items, title + meta
// line, the round check button on the right, and the same swipe gesture (js/rowSwipe.js makeSwipeable). The swipe actions stay Household's.
const STATUS_CHIP = { pastdue: 'Past due', notdone: 'Not done' };
function whoStack(people, size = 18) {
  return h('span.hh-who', { 'aria-hidden': 'true' }, people.slice(0, 3).map((p) => personAvatar(p, size)));
}
function rowEl(r, { timed = false } = {}) {
  const fmt = getState().settings.timeFormat;
  const meta = [];
  const name = r.personName;
  meta.push(whoStack(r.people));
  meta.push(h('span.hh-name', name));
  if (r.family.mode === 'everyone') meta.push(doneAvatars(r.family.doneBy));
  else if (r.family.mode === 'anyone' && r.family.done && r.family.doneBy.length) meta.push(r.family.also ? doneByText(r.family) : doneAvatars(r.family.doneBy));
  else if (r.family.mode === 'rotate') meta.push(turnText(r.family));
  if (r.time && !timed) meta.push(h('span.meta', icon('clock', { size: 13 }), fmtTime(r.time, fmt)));
  if (STATUS_CHIP[r.status]) meta.push(h(`span.meta.hh-status.${r.status}`, { 'data-status': r.status }, STATUS_CHIP[r.status]));
  const wt = W.available() ? W.targetOfRow(r) : null;
  if (wt && (W.itemWatch(wt.ref) || (wt.personal && wt.aid && W.personWatch(wt.aid)) || F.following(r.family))) meta.push(h('span.meta.hh-watch-tag', { 'aria-label': 'Watching' }, icon('bell', { size: 13 }), 'Watching'));
  const habit = r.famKind === 'habit';
  const main = h('button.task-main', { type: 'button', 'aria-label': `${r.title}, ${name}, ${STATUS_TEXT[r.status]}. Actions`, onclick: () => { const m = rowMenu(r); showMenu(m.title, m.items, { mode: 'touch' }); } },
    h('span.task-title-row', habit ? h('span.emoji-bubble.small', { 'aria-hidden': 'true' }, habitIcon(r.family.item)) : null, h('span.task-title', r.title)),
    h('span.task-meta', meta.filter(Boolean)));
  const label = r.done ? `Mark “${r.title}” as not done` : `Complete “${r.title}”`;
  const check = h(`button.habit-check.check${r.done ? '.done' : ''}`, { type: 'button', style: { '--c': habit ? r.family.item.color : 'var(--accent)' }, 'aria-pressed': String(r.done), disabled: !r.can, 'aria-label': label, onclick: () => setRowDone(r, !r.done) }, icon('check', { size: 22 }));
  const li = h(`li.task.family-row.has-bar.hh-row${timed ? '.timed' : ''}${r.done ? '.done' : ''}.${r.status}`, { dataset: { id: r.id, kind: r.kind, status: r.status, ref: r.ref, title: r.title } },
    // #172 item 9: Family items (Anyone, Take turns) get the Family bar, as on Mine; Everyone separately / Only look like ordinary items.
    F.isFamily(r.family) ? h('span.type-bar.bar-family', h('span', 'Family')) : h(`span.type-bar.${habit ? 'bar-habit' : 'bar-task'}`, h('span', habit ? 'Habit' : 'Task')),
    timed ? (habit ? h('span.task-time', h('small', 'by'), h('span', fmtTime(r.time, fmt))) : h('span.task-time', h('span', fmtTime(r.time, fmt)))) : null,
    main, check);
  if (habit) li.style.setProperty('--c', r.family.item.color);
  makeSwipeable(li, (side) => rowActions(r, side));
  attachMenu(li, () => rowMenu(r), main);
  return li;
}

/** The Household tab's content for day k. */
export function householdView(k) {
  const m = F.model();
  clearOldHidden();
  const { rows } = dayRows(k);
  const root = h('div.hh-tab', { id: 'today-tab-panel', role: 'tabpanel', 'aria-labelledby': 'today-tab-household' });
  if (!rows.length) {
    root.append(h('section.card.hh-empty', h('p.muted', m.role === 'owner' ? 'No household items for this day. Assign a task or habit to someone else to add one.' : 'No household items for this day.')));
    return root;
  }
  const byTime = (a, b) => timeToMin(a.time) - timeToMin(b.time);
  const timed = rows.filter((r) => r.time).sort(byTime);
  const anytime = rows.filter((r) => !r.time);
  if (timed.length) root.append(h('section.section.hh-schedule', sectionHead('Schedule', null, 'clock'), h('ol.timeline.hh-list', timed.map((r) => rowEl(r, { timed: true })))));
  if (anytime.length) root.append(h('section.section.hh-anytime', sectionHead('Anytime', h('span.muted.small', `${anytime.filter((r) => r.done).length}/${anytime.length}`), 'list'), h('ul.tasks.hh-list', anytime.map((r) => rowEl(r)))));
  return root;
}

// ---------- notification links (#156, #157; the forms are described in js/watch.js) ----------
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/**
 * A household notification's link (#open/hh/… or #open/hhf/…): opens the item's details card. Another person's item opens
 * that person's day first (owners; the same as "Open <person>'s day"). → the plain own-item link when the item is the
 * signed-in person's own (the caller opens it like a reminder), else null.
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

/** The `Mine | Household` switch (only while the account is in a household). */
export function tabSwitch() {
  if (!tabAvailable()) return null;
  const cur = currentTab();
  const el = tabs([{ value: 'mine', label: 'Mine' }, { value: 'household', label: 'Household' }], cur, (v) => { rememberTab(v); ctx.rerender(); }, { label: 'Today view', idPrefix: 'today-tab' });
  el.classList.add('hh-switch');
  return el;
}
