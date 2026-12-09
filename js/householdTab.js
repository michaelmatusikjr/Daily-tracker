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
import { familyTag, doneAvatars, doneByText, personAvatar } from './assignUi.js';
import { makeSwipeable } from './rowSwipe.js';
import { attachMenu, showMenu } from './itemMenu.js';
import { todayKey, nowMin, timeToMin, fmtTime } from './dates.js';
import { editEntry, turnText } from './views/familyRows.js';
import { openFamilyDetails, openWatchKindsSheet, kindWord } from './familyDetails.js';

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

/** The refs of hidden items: `item/<id>` (items space) or `fam/<hid>/item/<id>` (an Only item). Older hidden personal refs are ignored. */
const refOf = (r) => (r.family.loc === 'items' ? `item/${r.id}` : `fam/${F.model().hid}/item/${r.id}`);
const hiddenSet = () => new Set(HH.tabPrefs().hidden || []);
/** The rows of day k: [{ ref, kind: 'family', id, k, title, time, status, done, people[], personName, family, can, hidden }] (household items only). */
export function dayRows(k, { showHidden = false } = {}) {
  const m = F.model();
  if (!m) return { rows: [], missed: [], hiddenCount: 0 };
  const hidden = hiddenSet();
  const rows = [];
  let hiddenCount = 0;
  const fam = F.dayEntries(k);
  for (const e of [...fam.mine, ...fam.group]) {
    const time = famTime(e);
    const names = (e.mode === 'rotate' ? [e.turn] : e.who).map((a) => F.personOf(a)).filter(Boolean); // Take turns: the person whose turn it is that day
    const all = names.length >= m.people.size;
    const r = { kind: 'family', id: e.id, k, title: e.kind === 'task' ? e.item.title : e.item.name, time, done: e.done, status: statusOf(e.done, time, k), family: e, famKind: e.kind, people: names, personName: all ? 'Everyone' : names.map((p) => p.name).join(', '), can: F.canTick(e) && k <= todayKey() };
    r.ref = refOf(r);
    r.hidden = hidden.has(r.ref);
    if (r.hidden) { hiddenCount++; if (!showHidden) continue; }
    rows.push(r);
  }
  return { rows, missed: [], hiddenCount };
}

// ---------- ticking ----------
/** Check a household row off (or back on) for the viewer. */
export async function setRowDone(r, value) {
  if (!r.can) return false;
  await F.setCount(r.family, value ? r.family.target : 0);
  return true;
}

// ---------- hide / show ----------
function setHidden(ref, on) {
  const cur = hiddenSet();
  if (on) cur.add(ref); else cur.delete(ref);
  HH.setTabPref('hidden', [...cur].sort());
  ctx.rerender();
}

// ---------- editing ----------
const editRow = (r) => editEntry(r.family);
const isOwner = () => F.model()?.role === 'owner';

// ---------- Watch and Nudge (stage 4b; js/watch.js) ----------
async function watchAction(fn, onText, offText) {
  try { const r = await fn(); toast(r === 'on' ? onText + W.onNote() : offText, { force: true }); } catch (e) { toast(e?.message || 'That didn’t work. Try again.', { force: true }); }
  ctx.rerender();
}
/** The link a nudge opens for the nudged person `aid` (#156): their own item, an owner's view of someone else's, a family item. */
function nudgeLink(r, aid) {
  return r && nudgeEntitled(r).has(aid) ? W.familyItemLink(r.id, r.k) : null;
}
/** Who may be told what an item is (M2): owners, the item's person, and for shared items every assignee (everyone when open). */
function nudgeEntitled(r) {
  const m = F.model();
  const out = new Set([...m.owners]);
  const e = r.family;
  if (e.open) for (const a of m.people.keys()) out.add(a);
  else for (const a of e.who) out.add(a);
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
  const people = [...m.people.values()].filter((p) => !p.me && ent.has(p.aid)).sort((a, b) => a.name.localeCompare(b.name));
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
/** Menu entries: Watch this item, Watch <person> (an Only item's person), Nudge… (owners). Each Watch asks Done / Past due / Both; an existing one can be changed. */
function watchItems(r) {
  if (!W.available()) return [];
  const t = W.targetOfRow(r);
  if (!t) return [];
  const out = [];
  const mine = t.aid && F.model()?.me === t.aid;
  if (!mine) {
    const w = W.itemWatch(t.ref);
    if (w) {
      out.push({ label: 'Stop watching this', icon: 'bell', run: () => watchAction(() => W.toggleItem(r), '', 'No longer watching this.') });
      out.push({ label: `Change watch (${W.kindsLabel(w.kinds)})…`, icon: 'edit', run: async () => openWatchKindsSheet({ title: 'Watch this item', canPastDue: await W.canBePastDue(r), current: w.kinds, onPick: (k) => { W.setKinds({ ref: t.ref }, k); toast(`Watching: you’ll be told when it’s ${kindWord(k)}.`, { force: true }); ctx.rerender(); } }) });
    } else out.push({ label: 'Watch this item…', icon: 'bell', run: async () => openWatchKindsSheet({ title: 'Watch this item', canPastDue: await W.canBePastDue(r), onPick: (k) => watchAction(() => W.toggleItem(r, k), `Watching. You’ll be told when it’s ${kindWord(k)}.`, '') }) });
  }
  if (t.personal && t.aid && !mine) {
    const name = t.person || r.personName || 'them';
    const w = W.personWatch(t.aid);
    if (w) {
      out.push({ label: `Stop watching ${name}`, icon: 'eye', run: () => watchAction(() => W.togglePerson(t.aid, name), '', `No longer watching ${name}.`) });
      out.push({ label: `Change watch of ${name} (${W.kindsLabel(w.kinds)})…`, icon: 'edit', run: () => openWatchKindsSheet({ title: `Watch ${name}`, current: w.kinds, onPick: (k) => { W.setKinds({ aid: t.aid }, k); toast(`Watching ${name}: you’ll be told when something is ${kindWord(k)}.`, { force: true }); ctx.rerender(); } }) });
    } else out.push({ label: `Watch ${name}…`, icon: 'eye', run: () => openWatchKindsSheet({ title: `Watch ${name}`, onPick: (k) => watchAction(() => W.togglePerson(t.aid, name, k), `Watching ${name}. You’ll be told when ${k.length === 1 && k[0] === 'pastdue' ? 'a timed item is past due' : k.length === 1 ? 'they finish something' : 'they finish something or a timed item is past due'}.`, '') }) });
  }
  if (isOwner() && !(t.personal && mine)) out.push({ label: 'Nudge…', icon: 'bell', run: () => openNudgePicker(r) });
  return out;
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
function rowMenu(r, ui) {
  const items = [];
  if (r.can) items.push({ label: r.done ? 'Mark not done' : 'Check off', icon: r.done ? 'undo' : 'check', run: () => setRowDone(r, !r.done) });
  items.push({ label: 'View details', icon: 'eye', run: () => viewDetails(r) });
  if (isOwner() && r.family.mode === 'everyone' && r.family.who.some((a) => a !== F.model().me) && r.k <= todayKey()) items.push({ label: 'Check off for…', icon: 'check', run: () => openCheckForPicker(r) });
  if (isOwner()) items.push({ label: 'Edit', icon: 'edit', run: () => editRow(r) });
  items.push(...watchItems(r));
  items.push(r.hidden ? { label: 'Show in my Household tab', icon: 'eye', run: () => setHidden(r.ref, false) } : { label: 'Hide from my Household tab', icon: 'eyeOff', run: () => setHidden(r.ref, true) });
  if (ui.hiddenCount && !ui.showHidden) items.push({ label: 'Show hidden items', icon: 'eye', run: () => { ctx.ui.hhShowHidden = true; ctx.rerender(); } });
  return { title: r.title, items };
}
/** The swipe actions of a row: left = check off / un-check; right = edit. */
function rowActions(r, side) {
  const out = [];
  if (side === 'left') { if (r.can) out.push({ name: 'complete', label: r.done ? 'Not done' : 'Check off', icon: r.done ? 'undo' : 'check', run: () => setRowDone(r, !r.done) }); return out; }
  if (isOwner()) out.push({ name: 'edit', label: 'Edit', icon: 'edit', run: () => editRow(r) });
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
  const name = r.personName;
  meta.push(h('span.hh-name', name));
  meta.push(familyTag());
  if (r.family.mode === 'everyone') meta.push(doneAvatars(r.family.doneBy));
  else if (r.family.mode === 'anyone' && r.family.done && r.family.doneBy.length) meta.push(r.family.open ? doneByText(r.family) : doneAvatars(r.family.doneBy));
  else if (r.family.mode === 'rotate') meta.push(turnText(r.family));
  if (r.time) meta.push(h('span.meta', icon('clock', { size: 13 }), fmtTime(r.time, fmt)));
  if (r.hidden) meta.push(h('span.meta.hh-hidden-tag', 'Hidden'));
  const wt = W.available() ? W.targetOfRow(r) : null;
  if (wt && (W.itemWatch(wt.ref) || (wt.personal && wt.aid && W.personWatch(wt.aid)) || F.following(r.family))) meta.push(h('span.meta.hh-watch-tag', { 'aria-label': 'Watching' }, icon('bell', { size: 13 }), 'Watching'));
  const lead = whoStack(r.people);
  const main = h('button.task-main', { type: 'button', 'aria-label': `${r.title}, ${name}, ${STATUS_TEXT[r.status]}. Actions`, onclick: () => { const m = rowMenu(r, ui); showMenu(m.title, m.items, { mode: 'touch' }); } },
    h('span.task-title-row', h('span.task-title', r.title)),
    h('span.task-meta', meta.filter(Boolean)));
  const li = h(`li.task.hh-row${r.done ? '.done' : ''}.${r.status}${r.hidden ? '.is-hidden' : ''}`, { dataset: { id: r.id, kind: r.kind, status: r.status, ref: r.ref, title: r.title } }, lead, main, statusPill(r));
  makeSwipeable(li, (side) => rowActions(r, side));
  attachMenu(li, () => rowMenu(r, ui), main);
  return li;
}

/** The Household tab's content for day k. */
export function householdView(k) {
  const m = F.model();
  const showHidden = !!ctx.ui.hhShowHidden;
  const { rows, hiddenCount } = dayRows(k, { showHidden });
  const ui = { hiddenCount, showHidden };
  const root = h('div.hh-tab', { id: 'today-tab-panel', role: 'tabpanel', 'aria-labelledby': 'today-tab-household' });
  if (hiddenCount) root.append(h('div.hh-tools', h('button.link-btn.hh-hidden-btn', { type: 'button', onclick: () => { ctx.ui.hhShowHidden = !showHidden; ctx.rerender(); } }, showHidden ? 'Stop showing hidden items' : `Show hidden items (${hiddenCount})`)));
  if (!rows.length) {
    root.append(h('section.card.hh-empty', h('p.muted', m.role === 'owner' ? 'No household items for this day. Assign a task or habit to someone else to add one.' : 'No household items for this day.')));
    return root;
  }
  const byTime = (a, b) => timeToMin(a.time) - timeToMin(b.time);
  const timed = rows.filter((r) => r.time).sort(byTime);
  const anytime = rows.filter((r) => !r.time);
  if (timed.length) root.append(h('section.section.hh-schedule', sectionHead('Schedule', null, 'clock'), h('ul.tasks.hh-list', timed.map((r) => rowEl(r, ui)))));
  if (anytime.length) root.append(h('section.section.hh-anytime', sectionHead('Anytime', h('span.muted.small', `${anytime.filter((r) => r.done).length}/${anytime.length}`), 'list'), h('ul.tasks.hh-list', anytime.map((r) => rowEl(r, ui)))));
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
  const el = tabs([{ value: 'mine', label: 'Mine' }, { value: 'household', label: 'Household' }], cur, (v) => { rememberTab(v); ctx.ui.hhShowHidden = false; ctx.rerender(); }, { label: 'Today view', idPrefix: 'today-tab' });
  el.classList.add('hh-switch');
  return el;
}
