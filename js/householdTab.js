// The Household tab on Today (households stage 4a; BACKLOG #149 › Design chosen: C; SYNC.md › Stage 4a as built).
// One combined schedule: every shown person's habits and tasks of the selected day, plus the family items, in time order
// (then anytime). Rows stay clean: the actions are swipes (js/rowSwipe.js) and the press-and-hold menu (js/itemMenu.js).
// Owners read every account's profile this device holds (js/household.js `tabProfiles`); members see family items only.
// All user text goes in as text nodes (h() children). Dates are local date keys.
import { h, sectionHead, openSheet, toast, tabs, isSheetOpen } from './ui.js';
import { icon } from './icons.js';
import { getState, getActiveProfile, getExternal, hashOf } from './store.js';
import { ctx } from './ctx.js';
import * as HH from './household.js';
import * as F from './family.js';
import * as W from './watch.js';
import { familyTag, doneAvatars, personAvatar } from './assignUi.js';
import { makeSwipeable } from './rowSwipe.js';
import { attachMenu, showMenu } from './itemMenu.js';
import { openTaskForm, openHabitForm } from './forms.js';
import { toggleTask, toggleHabitDay } from './actions.js';
import { tasksOn, isTaskMissed, isTaskDone, activeHabits, isDueOn, habitStart, isWeekly, isNoGoal, habitDone, habitVal, habitTarget, habitShownTime, isRecurring, isHabitMissed } from './logic.js';
import { planOn } from './bibleLogic.js';
import { todayKey, nowMin, timeToMin, fmtTime } from './dates.js';
import { editEntry } from './views/familyRows.js';

const TAB_KEY = 'dailyTracker:todayTab';
/** The tab last used on this device ('mine' | 'household'). */
export function lastTab() { try { return localStorage.getItem(TAB_KEY) === 'household' ? 'household' : 'mine'; } catch { return 'mine'; } }
function rememberTab(t) { try { localStorage.setItem(TAB_KEY, t); } catch { /* ignore */ } }

/** Does Today offer the Household tab? (signed in, in a household, and this is the own profile, not another person's) */
export const tabAvailable = () => !getExternal() && !!F.model();
/** Which tab Today shows now. */
export const currentTab = () => (tabAvailable() && lastTab() === 'household' ? 'household' : 'mine');

// ---------- other people's profiles (cached; refreshed after household changes) ----------
let cache = null; // null: not loaded yet; else [{ aid, pid, name, avatar, data }]
let cacheSig = '';
let loading = false;
const sigOf = (list) => list.map((p) => `${p.aid}/${p.pid}:${p.name}:${hashOf(p.data)}`).sort().join('|');
async function load(force = false) {
  if (loading || (cache && !force)) return;
  loading = true;
  try {
    const list = F.model()?.role === 'owner' ? await HH.tabProfiles() : [];
    const sig = sigOf(list);
    const first = cache === null;
    cache = list;
    if (first || sig !== cacheSig) { cacheSig = sig; if (currentTab() === 'household' && !isSheetOpen()) ctx.rerender(); }
  } finally { loading = false; }
}
/** A household change (sync, edits): reload the other profiles and redraw when they differ. */
export function onHouseholdChange() { if (currentTab() === 'household' || cache) load(true).catch(() => {}); }
HH.onChange(() => onHouseholdChange());

// ---------- rows ----------
const timeOf = (kind, x, k, st) => (kind === 'task' ? x.time || null : isNoGoal(x) ? null : habitShownTime(x, habitVal(st, x, k), k === todayKey() ? nowMin() : k < todayKey() ? 1440 : null));
const famTime = (e) => (e.kind === 'task' ? e.item.time : e.item.goal?.type === 'none' ? null : e.item.target) || null;
/** done / pending / pastdue (a timed item whose time has passed today) / notdone (an earlier day) */
function statusOf(done, time, k) {
  if (done) return 'done';
  if (k < todayKey()) return 'notdone';
  if (k === todayKey() && time && timeToMin(time) < nowMin()) return 'pastdue';
  return 'pending';
}
export const STATUS_TEXT = { done: 'Done', pending: 'Not yet', pastdue: 'Past due', notdone: 'Not done' };

/** The refs of hidden items. Personal: `<pid>/<kind>/<id>`; family: `item/<id>` (items space) or `fam/<hid>/item/<id>` (an Only item). */
const refOf = (r) => (r.family ? (r.family.loc === 'items' ? `item/${r.id}` : `fam/${F.model().hid}/item/${r.id}`) : `${r.pid}/${r.kind}/${r.id}`);
const hiddenSet = () => new Set(HH.tabPrefs().hidden || []);
/** The shown profiles: null (no choice made yet) = everyone's. */
function showFn() {
  const show = HH.tabPrefs().show;
  if (!show) return () => true;
  const set = new Set(show.map((x) => x.aid));
  return (aid) => set.has(aid);
}

/** Everyone whose profile this device can show: [{ aid, pid, name (the person), profile, avatar, me, data? }]. */
export function profileList() {
  const m = F.model();
  if (!m) return [];
  const out = [];
  const person = (aid) => m.people.get(aid);
  if (m.role === 'owner') {
    const mine = getActiveProfile();
    if (mine) out.push({ aid: m.me, pid: mine.id, profile: mine.name, me: true, get data() { return getState(); } });
    for (const p of cache || []) if (p.aid !== m.me) out.push({ aid: p.aid, pid: p.pid, profile: p.name, me: false, data: p.data });
  }
  return out.map((x) => {
    const pe = person(x.aid);
    return { ...x, person: pe || { aid: x.aid, name: x.profile || '?', avatar: null }, name: pe?.name || pe?.username || x.profile || '?' };
  }).sort((a, b) => (a.me ? -1 : b.me ? 1 : a.name.localeCompare(b.name)));
}

/** Can the viewer check this personal item off or on? */
function personalCan(r, st) {
  if (r.planned || r.noGoal) return false;
  const today = todayKey();
  if (r.me) return r.kind === 'task' ? true : r.k <= today;
  if (r.kind === 'task') return r.k === today && !r.item.earlyOf && !r.item.lateOf;
  return r.k <= today && !!st;
}

/** The rows of day k: [{ key, ref, kind, id, k, title, time, status, done, person, people[], family?, item, pid, aid, me, can, hidden, doneBy? }]. */
export function dayRows(k, { showHidden = false } = {}) {
  const m = F.model();
  if (!m) return { rows: [], hiddenCount: 0 };
  const hidden = hiddenSet();
  const shown = showFn();
  const rows = [];
  let hiddenCount = 0;
  const push = (r) => {
    r.ref = refOf(r);
    r.hidden = hidden.has(r.ref);
    if (r.hidden) { hiddenCount++; if (!showHidden) return; }
    rows.push(r);
  };
  for (const pr of profileList()) {
    if (!shown(pr.aid)) continue;
    const st = pr.data;
    for (const t of tasksOn(st, k)) {
      if (isTaskMissed(t, k)) continue;
      const done = isTaskDone(t, k);
      const time = t.time || null;
      const r = { kind: 'task', id: t.id, k, title: t.title, time, done, status: statusOf(done, time, k), item: t, pid: pr.pid, aid: pr.aid, me: pr.me, person: pr.person, personName: pr.name, planned: false, noGoal: false, recurring: isRecurring(t) };
      r.can = personalCan(r, st);
      push(r);
    }
    for (const hb of activeHabits(st)) {
      if (isNoGoal(hb) || !(habitStart(st, hb) <= k || k >= hb.createdAt)) continue;
      if (!(isWeekly(hb) || isDueOn(st, hb, k)) || isHabitMissed(st, hb, k)) continue;
      const done = habitDone(st, hb, k);
      const time = timeOf('habit', hb, k, st);
      const r = { kind: 'habit', id: hb.id, k, title: hb.name, time, done, status: statusOf(done, time, k), item: hb, pid: pr.pid, aid: pr.aid, me: pr.me, person: pr.person, personName: pr.name, planned: !!planOn(hb, k, st.bible?.[hb.id]), noGoal: false };
      r.can = personalCan(r, st);
      push(r);
    }
  }
  const fam = F.dayEntries(k);
  for (const e of [...fam.mine, ...fam.group]) {
    const time = famTime(e);
    const names = e.who.map((a) => F.personOf(a)).filter(Boolean);
    const all = names.length >= m.people.size;
    const r = { kind: 'family', id: e.id, k, title: e.kind === 'task' ? e.item.title : e.item.name, time, done: e.done, status: statusOf(e.done, time, k), family: e, famKind: e.kind, people: names, personName: all ? 'Everyone' : names.map((p) => p.name).join(', '), can: F.canTick(e) && k <= todayKey() };
    push(r);
  }
  return { rows, hiddenCount };
}

// ---------- ticking ----------
function setTaskDoneIn(data, id, k, value) {
  const x = data.tasks.find((y) => y.id === id);
  if (!x) return;
  if (isRecurring(x)) {
    x.doneDates = x.doneDates || {};
    if (value) { x.doneDates[k] = true; x.doneAt = { ...(x.doneAt || {}), [k]: Date.now() }; }
    else { delete x.doneDates[k]; if (x.doneAt) { delete x.doneAt[k]; if (!Object.keys(x.doneAt).length) delete x.doneAt; } }
  } else {
    x.done = !!value;
    if (value) x.completedAt = Date.now(); else { delete x.completedAt; delete x.doneOn; }
  }
  if (value && x.missedDates) { const kk = isRecurring(x) ? k : null; if (kk === null) delete x.missedDates; else { delete x.missedDates[kk]; if (!Object.keys(x.missedDates).length) delete x.missedDates; } }
  x.updatedAt = Date.now();
}
function setHabitDoneIn(data, id, k, value) {
  const hx = data.habits.find((y) => y.id === id);
  if (!hx) return;
  const target = habitTarget(hx);
  data.logs[id] = data.logs[id] || {};
  if (value) data.logs[id][k] = target; else delete data.logs[id][k];
  if (data.autoHabit?.[id]) { delete data.autoHabit[id][k]; if (!Object.keys(data.autoHabit[id]).length) delete data.autoHabit[id]; }
  if (value) {
    if (hx.missed) { delete hx.missed[k]; if (!Object.keys(hx.missed).length) delete hx.missed; }
    hx.doneAt = { ...(hx.doneAt || {}), [k]: Date.now() };
  } else if (hx.doneAt?.[k]) { delete hx.doneAt[k]; if (!Object.keys(hx.doneAt).length) delete hx.doneAt; }
  hx.updatedAt = Date.now();
}
/** Check a row off (or back on) for the viewer. Own items use the ordinary actions; other people's go through the owner-write path. */
export async function setRowDone(r, value) {
  if (!r.can) return false;
  if (r.kind === 'family') { await F.setCount(r.family, value ? r.family.target : 0); return true; }
  if (r.me) { if (r.done === value) return true; if (r.kind === 'task') toggleTask(r.id, r.k); else toggleHabitDay(r.id, r.k); return true; }
  const ex = getExternal();
  if (ex && ex.aid === r.aid && ex.pid === r.pid) { // that person's day is open: the ordinary actions edit it in place
    if (r.done !== value) { if (r.kind === 'task') toggleTask(r.id, r.k); else toggleHabitDay(r.id, r.k); }
    return true;
  }
  const ok = await HH.editProfileData(r.aid, r.pid, (data) => (r.kind === 'task' ? setTaskDoneIn(data, r.id, r.k, value) : setHabitDoneIn(data, r.id, r.k, value)));
  if (!ok) { toast('That couldn’t be saved. Sync once and try again.', { force: true }); return false; }
  if (value && !r.done) W.itemDone({ keyring: r.aid, ref: `${r.pid}/${r.kind}/${r.id}`, person: true, name: r.personName, title: r.title }); // the watchers (stage 4b)
  await load(true);
  ctx.rerender();
  return true;
}

// ---------- hide / show ----------
function setHidden(ref, on) {
  const cur = hiddenSet();
  if (on) cur.add(ref); else cur.delete(ref);
  HH.setTabPref('hidden', [...cur].sort());
  ctx.rerender();
}

// ---------- editing and opening another person's day ----------
async function openDay(r) {
  const ok = await HH.openProfile(r.aid, r.pid);
  if (!ok) { toast(`Couldn’t open ${r.personName}’s day yet. Sync once and try again.`, { force: true }); return false; }
  ctx.setDate(r.k);
  return true;
}
async function editRow(r) {
  if (r.kind === 'family') return editEntry(r.family);
  if (!r.me && !(await openDay(r))) return;
  const st = getState();
  if (r.kind === 'task') { const t = st.tasks.find((x) => x.id === r.id); if (t) openTaskForm(t); } else { const hb = st.habits.find((x) => x.id === r.id); if (hb) openHabitForm(hb); }
}
const isOwner = () => F.model()?.role === 'owner';

// ---------- Watch and Nudge (stage 4b; js/watch.js) ----------
async function watchAction(fn, onText, offText) {
  try { const r = await fn(); toast(r === 'on' ? onText + W.onNote() : offText, { force: true }); } catch (e) { toast(e?.message || 'That didn’t work. Try again.', { force: true }); }
  ctx.rerender();
}
async function nudgeAction(aid, name) {
  try {
    const { delivered } = await W.nudge(aid, name);
    toast(delivered ? `Nudged ${name}` : `${name} hasn’t turned on notifications, so the nudge didn’t arrive.`, { force: true });
  } catch (e) { toast(e?.message || 'That didn’t work. Try again.', { force: true }); }
}
/** Menu entries: Watch this item, Watch <person> (someone else's rows), Nudge <person> (owners). */
function watchItems(r) {
  if (!W.available() || r.planned) return [];
  const t = W.targetOfRow(r);
  if (!t) return [];
  const out = [];
  const mine = t.aid && F.model()?.me === t.aid;
  if (!mine) {
    const on = !!W.itemWatch(t.ref);
    out.push({ label: on ? 'Stop watching this' : 'Watch: notify me when done / past due', icon: 'bell', run: () => watchAction(() => W.toggleItem(r), 'Watching. You’ll be told when it’s done or past due.', 'No longer watching this.') });
  }
  if (t.personal && t.aid && !mine) {
    const name = t.person || r.personName || 'them';
    const on = !!W.personWatch(t.aid);
    out.push({ label: on ? `Stop watching ${name}` : `Watch ${name}`, icon: 'eye', run: () => watchAction(() => W.togglePerson(t.aid, name), `Watching ${name}. You’ll be told when they finish something or a timed item is past due.`, `No longer watching ${name}.`) });
    if (isOwner()) out.push({ label: `Nudge ${name}`, icon: 'bell', run: () => nudgeAction(t.aid, name) });
  }
  return out;
}

/** The press-and-hold menu of a row. */
function rowMenu(r, ui) {
  const items = [];
  if (r.can) items.push({ label: r.done ? 'Mark not done' : 'Check off', icon: r.done ? 'undo' : 'check', run: () => setRowDone(r, !r.done) });
  if (isOwner()) items.push({ label: 'Edit', icon: 'edit', run: () => editRow(r) });
  if (r.kind !== 'family' && !r.me) items.push({ label: `Open ${r.personName}’s day`, icon: 'user', run: () => openDay(r) });
  items.push(...watchItems(r));
  items.push(r.hidden ? { label: 'Show in my Household tab', icon: 'eye', run: () => setHidden(r.ref, false) } : { label: 'Hide from my Household tab', icon: 'eyeOff', run: () => setHidden(r.ref, true) });
  if (ui.hiddenCount && !ui.showHidden) items.push({ label: 'Show hidden items', icon: 'eye', run: () => { ctx.ui.hhShowHidden = true; ctx.rerender(); } });
  return { title: r.title, items };
}
/** The swipe actions of a row: left = check off / un-check; right = edit and open the person's day. */
function rowActions(r, side) {
  const out = [];
  if (side === 'left') { if (r.can) out.push({ name: 'complete', label: r.done ? 'Not done' : 'Check off', icon: r.done ? 'undo' : 'check', run: () => setRowDone(r, !r.done) }); return out; }
  if (isOwner()) out.push({ name: 'edit', label: 'Edit', icon: 'edit', run: () => editRow(r) });
  if (r.kind !== 'family' && !r.me) out.push({ name: 'day', label: 'Open day', icon: 'user', run: () => openDay(r) });
  return out;
}

// ---------- view ----------
const statusPill = (r) => h(`span.hh-status.${r.status}`, { 'data-status': r.status }, STATUS_TEXT[r.status]);
function whoStack(people, size = 26) {
  return h('span.hh-who', { 'aria-hidden': 'true' }, people.slice(0, 3).map((p) => personAvatar(p, size)));
}
function rowEl(r, ui) {
  const fmt = getState().settings.timeFormat;
  const meta = [];
  const name = r.kind === 'family' ? r.personName : r.personName;
  meta.push(h('span.hh-name', name));
  if (r.kind === 'family') {
    meta.push(familyTag());
    if (r.family.mode === 'everyone') meta.push(doneAvatars(r.family.doneBy));
    else if (r.family.mode === 'anyone' && r.family.done && r.family.doneBy.length) meta.push(doneAvatars(r.family.doneBy));
  }
  if (r.time) meta.push(h('span.meta', icon('clock', { size: 13 }), fmtTime(r.time, fmt)));
  if (r.hidden) meta.push(h('span.meta.hh-hidden-tag', 'Hidden'));
  const wt = W.available() ? W.targetOfRow(r) : null;
  if (wt && (W.itemWatch(wt.ref) || (wt.personal && wt.aid && W.personWatch(wt.aid)))) meta.push(h('span.meta.hh-watch-tag', { 'aria-label': 'Watching' }, icon('bell', { size: 13 }), 'Watching'));
  const lead = r.kind === 'family' ? whoStack(r.people) : h('span.hh-who', { 'aria-hidden': 'true' }, personAvatar(r.person, 30));
  const main = h('button.task-main', { type: 'button', 'aria-label': `${r.title}, ${name}, ${STATUS_TEXT[r.status]}. Actions`, onclick: () => { const m = rowMenu(r, ui); showMenu(m.title, m.items, { mode: 'touch' }); } },
    h('span.task-title-row', h('span.task-title', r.title)),
    h('span.task-meta', meta.filter(Boolean)));
  const li = h(`li.task.hh-row${r.done ? '.done' : ''}.${r.status}${r.hidden ? '.is-hidden' : ''}`, { dataset: { id: r.id, kind: r.kind, status: r.status, ref: r.ref, title: r.title } }, lead, main, statusPill(r));
  makeSwipeable(li, (side) => rowActions(r, side));
  attachMenu(li, () => rowMenu(r, ui), main);
  return li;
}

/** "Choose people": a checkbox per person (their profile when they have several); saves `acct/hh/show`. */
export function openChoosePeople() {
  const list = profileList();
  const shown = showFn();
  const people = [...new Map(list.map((p) => [p.aid, p])).values()]; // one row per person
  const checked = new Map(people.map((p) => [p.aid, shown(p.aid)]));
  const rows = people.map((p) => {
    const key = p.aid;
    const input = h('input', { type: 'checkbox', checked: checked.get(key), onchange: (e) => checked.set(key, e.target.checked) });
    return h('label.hh-choose-row', { dataset: { key } }, input, h('span.hh-who', { 'aria-hidden': 'true' }, personAvatar(p.person, 30)), h('span.hh-choose-name', p.name + (p.me ? ' (you)' : '')));
  });
  const sheet = openSheet({
    title: 'Choose people',
    content: h('div.hh-choose', h('p.muted.small', 'Whose habits and tasks show in your Household tab. Family items always show.'), rows.length ? rows : h('p.muted', 'No one else’s data is on this device yet.')),
    footer: h('div.sheet-actions', h('button.btn.primary', { type: 'button', id: 'hh-choose-save', onclick: () => {
      HH.setTabPref('show', people.filter((p) => checked.get(p.aid)).map((p) => ({ aid: p.aid })));
      sheet.close();
      ctx.rerender();
    } }, 'Save')),
  });
}

/** The Household tab's content for day k. */
export function householdView(k) {
  const m = F.model();
  const showHidden = !!ctx.ui.hhShowHidden;
  if (cache === null) load().catch(() => {});
  const { rows, hiddenCount } = dayRows(k, { showHidden });
  const ui = { hiddenCount, showHidden };
  const root = h('div.hh-tab', { id: 'today-tab-panel', role: 'tabpanel', 'aria-labelledby': 'today-tab-household' });
  const tools = [];
  if (m.role === 'owner') tools.push(h('button.link-btn.hh-choose-btn', { type: 'button', onclick: () => openChoosePeople() }, icon('user', { size: 15 }), 'Choose people'));
  if (hiddenCount) tools.push(h('button.link-btn.hh-hidden-btn', { type: 'button', onclick: () => { ctx.ui.hhShowHidden = !showHidden; ctx.rerender(); } }, showHidden ? 'Stop showing hidden items' : `Show hidden items (${hiddenCount})`));
  if (tools.length) root.append(h('div.hh-tools', tools));
  if (!rows.length) {
    root.append(h('section.card.hh-empty', h('p.muted', m.role === 'owner' ? 'Nothing on the household’s schedule for this day. Choose people, or add family items by assigning a task or habit to several people.' : 'No family items for this day.')));
    return root;
  }
  const byTime = (a, b) => timeToMin(a.time) - timeToMin(b.time);
  const timed = rows.filter((r) => r.time).sort(byTime);
  const anytime = rows.filter((r) => !r.time);
  if (timed.length) root.append(h('section.section.hh-schedule', sectionHead('Schedule', null, 'clock'), h('ul.tasks.hh-list', timed.map((r) => rowEl(r, ui)))));
  if (anytime.length) root.append(h('section.section.hh-anytime', sectionHead('Anytime', h('span.muted.small', `${anytime.filter((r) => r.done).length}/${anytime.length}`), 'list'), h('ul.tasks.hh-list', anytime.map((r) => rowEl(r, ui)))));
  return root;
}

/** The `Mine | Household` switch (only while the account is in a household). */
export function tabSwitch() {
  if (!tabAvailable()) return null;
  const cur = currentTab();
  const el = tabs([{ value: 'mine', label: 'Mine' }, { value: 'household', label: 'Household' }], cur, (v) => { rememberTab(v); ctx.ui.hhShowHidden = false; ctx.rerender(); }, { label: 'Today view', idPrefix: 'today-tab' });
  el.classList.add('hh-switch');
  return el;
}
