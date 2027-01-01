// Settings › Reminders › My Reminders: each habit or task that can remind, with an on/off switch and its timing in the row;
// and the household notice groups below it.
import { h, toast, choose } from './ui.js';
import { icon } from './icons.js';
import { ctx } from './ctx.js';
import * as S from './sync.js';
import * as HH from './household.js';
import * as W from './watch.js';
import * as F from './family.js';
import { avatarEl } from './profiles.js';
import { sortPeople } from './householdOrder.js';
import { avatarOf } from './householdUi.js';
import { getState, update, PROFILE_COLORS } from './store.js';
import { activeHabits, isNoGoal, isRecurring, recurrenceLabel, scheduleLabel, habitWarnMinutes } from './logic.js';
import { todayKey, fmtTime, fmtDateShort, weekdayLabels, timeToMin } from './dates.js';
import { ensureReminderPermission } from './reminders.js';
import { isOver } from './houseHabits.js';

export const TASK_LEADS = [[0, 'At the time'], [5, '5 min before'], [10, '10 min before'], [15, '15 min before'], [30, '30 min before'], [60, '1 hour before'], [120, '2 hours before']];
export const HABIT_LEADS = [[5, '5 min before'], [10, '10 min before'], [15, '15 min before'], [30, '30 min before'], [60, '1 hour before'], [120, '2 hours before']];
const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };

/** The rows' data: { kind: 'habit'|'task'|'anytime', item, sort }. */
export function myReminderItems(st = getState(), today = todayKey()) {
  const out = [];
  for (const hb of activeHabits(st)) if (hb.target && !isNoGoal(hb)) out.push({ kind: 'habit', item: hb, sort: `0|${hb.target}|${hb.name}` });
  for (const t of st.tasks) {
    if (t.archived) continue;
    const rec = isRecurring(t);
    if (rec && t.endsOn && t.endsOn < today) continue; // a series deleted from some day on
    if (!rec) {
      if (t.done || t.date < today || t.missedDates?.[t.date]) continue;
      if (t.date === today && t.time && timeToMin(t.time) <= nowMin()) continue; // already passed today
    }
    if (t.time) out.push({ kind: 'task', item: t, sort: `${rec ? 1 : 2}|${rec ? '' : t.date}|${t.time}|${t.title}` });
    else if (t.reminderAt) out.push({ kind: 'anytime', item: t, sort: `${rec ? 1 : 2}|${rec ? '' : t.date}|${t.reminderAt}|${t.title}` });
  }
  return out.sort((a, b) => a.sort.localeCompare(b.sort));
}

const leadSelect = (choices, value, label, onChange) => {
  const sel = h('select.rem-when', { 'aria-label': label, onchange: () => onChange(Number(sel.value)) },
    choices.map(([m, l]) => h('option', { value: String(m), selected: m === value }, l)));
  if (!choices.some(([m]) => m === value)) sel.prepend(h('option', { value: String(value), selected: true }, `${value} min before`));
  return sel;
};
const sw = (on, label, onChange) => h('button.switch', { type: 'button', role: 'switch', 'aria-checked': String(on), 'aria-label': label, onclick: () => onChange(!on) }, h('span.knob'));

export function setTask(id, fields) { update((s) => { const t = s.tasks.find((x) => x.id === id); if (t) Object.assign(t, fields, { updatedAt: Date.now() }); }); }
export function setHabit(id, warn) { update((s) => { const x = s.habits.find((y) => y.id === id); if (x) Object.assign(x, { warn, updatedAt: Date.now() }); }); }
const turnedOn = () => { ensureReminderPermission().catch(() => {}); };
/** A habit's or timed task's reminder on (at its usual time before) or off. */
export function switchReminder({ kind, item }, on) {
  if (kind === 'habit') { const usual = getState().settings.habitWarnDefault; setHabit(item.id, on ? (usual > 0 ? usual : 30) : 0); } else setTask(item.id, { reminder: on ? 0 : null });
  if (on) turnedOn(); else toast(`No reminder for ${item.name || item.title}`);
}

function row(it, st) {
  const fmt = st.settings.timeFormat;
  const days = weekdayLabels('short');
  if (it.kind === 'habit') {
    const hb = it.item, lead = habitWarnMinutes(st, hb), on = lead > 0;
    const when = on ? leadSelect(HABIT_LEADS, lead, `When ${hb.name} reminds you`, (m) => setHabit(hb.id, m)) : null;
    return h('div.set-row.rem-row', { dataset: { rem: `habit:${hb.id}` } },
      h('span.set-text', h('span.rem-kind', 'Habit'), h('span.set-label', hb.name), h('span.rem-sub', on ? [when, ` ${fmtTime(hb.target, fmt)}`] : `Off · complete by ${fmtTime(hb.target, fmt)}`)),
      sw(on, `Reminder for ${hb.name}`, (v) => switchReminder(it, v)));
  }
  const t = it.item, rec = isRecurring(t);
  const kind = rec ? `Repeating task · ${recurrenceLabel(t, days)}` : `Task · ${fmtDateShort(t.date)}`;
  if (it.kind === 'anytime') {
    const input = h('input.input.rem-time', { type: 'time', value: t.reminderAt, 'aria-label': `Reminder time for ${t.title}`, onchange: () => { if (/^\d{2}:\d{2}$/.test(input.value)) setTask(t.id, { reminderAt: input.value }); } });
    return h('div.set-row.rem-row', { dataset: { rem: `task:${t.id}` } },
      h('span.set-text', h('span.rem-kind', kind), h('span.set-label', t.title), h('span.rem-sub', 'At ', input)),
      sw(true, `Reminder for ${t.title}`, () => { setTask(t.id, { reminderAt: null }); toast(`No reminder for ${t.title}`); }));
  }
  const on = t.reminder !== null && t.reminder !== undefined;
  const when = on ? leadSelect(TASK_LEADS, t.reminder, `When ${t.title} reminds you`, (m) => setTask(t.id, { reminder: m })) : null;
  return h('div.set-row.rem-row', { dataset: { rem: `task:${t.id}` } },
    h('span.set-text', h('span.rem-kind', kind), h('span.set-label', t.title), h('span.rem-sub', on ? [when, t.reminder ? ` ${fmtTime(t.time, fmt)}` : ` (${fmtTime(t.time, fmt)})`] : `Off · ${fmtTime(t.time, fmt)}`)),
    sw(on, `Reminder for ${t.title}`, (v) => switchReminder(it, v)));
}

/** The My Reminders card's rows. */
export function myRemindersRows(st = getState()) {
  const items = myReminderItems(st);
  if (!items.length) return [h('p.set-desc.pad.rem-empty', 'Nothing can remind you yet. Give a task a time, or a habit a “complete by” time, and it shows up here.')];
  return items.map((it) => row(it, st));
}

// Household notices as a switch grid (user, 2026-12-21): a Done and a Late switch on every row.
const hashOf = (t) => [...String(t)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
const shown = HH.shownName;
const rerender = () => ctx.rerender?.();
const has = (k, x) => !!k && k.includes(x);
/** One switch flipped: the other kind stays as it was; null = off. */
const flip = (k, x, on) => { const s = new Set(k || []); if (on) s.add(x); else s.delete(x); const a = ['done', 'pastdue'].filter((y) => s.has(y)); return a.length ? a : null; };
const cellSw = (on, label, onChange, disabled = false) => h('button.switch.rem-sw', { type: 'button', role: 'switch', 'aria-checked': String(on), 'aria-label': label, disabled, onclick: () => onChange(!on) }, h('span.knob'));
const cols = () => h('div.rem-cols', { 'aria-hidden': 'true' }, h('span', 'Done'), h('span', 'Late'));

/** null when there is nobody to follow. */
export function memberNotifGroup() {
  if (!S.hasAccount() || !W.available()) return null;
  const st = HH.status();
  if (!st.household || st.household.role !== 'owner') return null;
  const people = sortPeople(st.people).filter((p) => !p.me);
  if (!people.length) return null;
  const rows = people.map((p) => {
    const name = shown(p), aid = p.accountId;
    const by = W.personBy(W.personWatch(aid));
    const single = W.watchList().filter((w) => w.scope === 'item' && w.src?.t === 'p' && w.src.aid === aid);
    const line = (what, label) => h('div.rem-line', { dataset: { what } }, h('span.rem-line-label', label),
      cellSw(has(by[what], 'done'), `${name}’s ${label.toLowerCase()}: done`, (on) => setMember(aid, name, what, by[what], flip(by[what], 'done', on))),
      cellSw(has(by[what], 'pastdue'), `${name}’s ${label.toLowerCase()}: late`, (on) => setMember(aid, name, what, by[what], flip(by[what], 'pastdue', on))));
    return h('div.rem-person', { dataset: { aid } },
      h('div.rem-person-head', avatarEl({ name: p.username, avatar: avatarOf(p) || { type: 'emoji', emoji: '', color: PROFILE_COLORS[hashOf(p.username) % PROFILE_COLORS.length] } }, 34), h('span.set-label', name)),
      line('habit', 'Habits'), line('task', 'Tasks'),
      single.length ? h('div.rem-singles', h('span.rem-seg-label', 'Followed one by one'), ...single.map((w) => h('div.rem-single', h('span', `${w.title || 'Untitled'} · ${w.src.kind === 'habit' ? 'habit' : 'task'} · ${kindWords(w.kinds)}`),
        h('button.link-btn', { type: 'button', onclick: () => { W.unwatchItem(w.ref); toast(`No longer following ${w.title || 'it'}.`, { force: true }); rerender(); } }, 'Stop')))) : null);
  });
  return h('section.set-group', { id: 'set-hh-members' }, h('h2.set-title', 'Household members'), h('div.card.set-card', cols(), rows));
}
const kindWords = (k) => (W.normKinds(k).length === 2 ? 'done and late' : W.normKinds(k)[0] === 'done' ? 'done' : 'late');

/** Kinds turned off may also come off that person's items followed one by one. */
async function setMember(aid, name, what, before, after) {
  const gone = (before || []).filter((k) => !(after || []).includes(k));
  const singles = gone.length ? W.watchList().filter((w) => w.scope === 'item' && w.src?.t === 'p' && w.src.aid === aid && w.src.kind === what && W.normKinds(w.kinds).some((k) => gone.includes(k))) : [];
  try { await W.setPersonFollow(aid, name, what, after); } catch (e) { toast(e?.message || 'That didn’t work. Try again.', { force: true }); rerender(); return; }
  if (singles.length) {
    const words = gone.length === 2 ? 'done and late' : gone[0] === 'done' ? 'done' : 'late';
    const list = singles.map((w) => w.title || 'Untitled').join(', ');
    const ok = (await choose(`Also for ${what === 'habit' ? 'habits' : 'tasks'} you follow one by one?`,
      `You also follow ${singles.length === 1 ? 'one of' : `${singles.length} of`} ${name}’s ${what === 'habit' ? 'habits' : 'tasks'} on its own (${list}). Stop the “${words}” notifications for ${singles.length === 1 ? 'it' : 'those'} too?`,
      [{ value: true, label: 'Remove them too', style: 'primary' }, { value: false, label: 'Keep them', style: 'ghost' }])) === true;
    if (ok) for (const w of singles) {
      const left = W.normKinds(w.kinds).filter((k) => !gone.includes(k));
      if (left.length && left.length < W.normKinds(w.kinds).length) W.setKinds({ ref: w.ref }, left);
      else if (!left.length) W.unwatchItem(w.ref);
    }
  }
  rerender();
}

const GROUPS = [['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly'], ['yearly', 'Yearly'], ['every', 'Every few days'], ['once', 'One-time'], ['habit', 'Habits']];
function groupOf(e) {
  if (e.kind === 'habit') return 'habit';
  const t = e.item.recur?.type;
  return t === 'daily' || t === 'weekdays' ? 'daily' : t === 'weekly' || t === 'perWeek' ? 'weekly' : t === 'monthly' || t === 'nthDay' ? 'monthly' : t === 'yearly' ? 'yearly' : t === 'interval' ? 'every' : 'once';
}
function whenText(e) {
  const f = e.item, fmt = getState().settings.timeFormat, days = weekdayLabels('short');
  const time = e.kind === 'task' ? f.time : f.target;
  const at = typeof time === 'string' && time ? (e.kind === 'task' ? fmtTime(time, fmt) : `by ${fmtTime(time, fmt)}`) : 'anytime';
  const when = e.kind === 'habit' ? scheduleLabel(f, days) : isRecurring(f) ? recurrenceLabel(f, days) : f.date ? fmtDateShort(f.date) : '';
  return [when, at].filter(Boolean).join(' · ');
}

/** Every household task and habit you can see, by how often it comes up; one you follow is always listed. Null without a household. */
export function householdFollows() {
  if (!S.hasAccount() || !W.available()) return null;
  const m = F.model();
  if (!m) return null;
  const by = new Map(GROUPS.map(([g]) => [g, []]));
  for (const [id, it] of m.items) {
    const e = F.itemById(id);
    if (!e || e.item?.archived || isOver(it)) continue;
    const on = F.following(e, m);
    if (!on && !(m.role === 'owner' || it.who?.includes(m.me) || F.helps(it, m.me) || e.hh)) continue;
    if (e.kind === 'task' && !isRecurring(e.item) && F.doneDays(id).length) continue;
    by.get(groupOf(e)).push({ e, title: (e.kind === 'task' ? e.item.title : e.item.name) || 'Untitled', when: whenText(e), kinds: on ? W.normKinds(F.followPref(id)?.kinds) : [], canLate: !!W.ruleFor(e.kind, e.item, undefined, { done: [] }) });
  }
  return GROUPS.map(([id, label]) => ({ id, label, list: by.get(id).sort((a, b) => a.title.localeCompare(b.title)) })).filter((g) => g.list.length);
}
/** kind: 'done' or 'pastdue'. */
export function followHousehold({ e, kinds }, kind, on) { const k = flip(kinds, kind, on); W.followItem(e.id, !!k, k); rerender(); }

export function householdItemsGroup() {
  const groups = householdFollows();
  if (!groups) return null;
  const closed = (ctx.ui.remClosed = ctx.ui.remClosed || new Set());
  const itemRow = (it) => {
    const { e, title, kinds, canLate } = it;
    return h('div.rem-item', { dataset: { item: e.id } },
      h('button.rem-item-text', { type: 'button', 'aria-label': `Open ${title}`, onclick: () => ctx.openDeepLink?.(W.familyItemLink(e.id, 'today')) }, h('span.set-label', title), h('span.set-desc', it.when)),
      cellSw(has(kinds, 'done'), `${title}: done`, (v) => followHousehold(it, 'done', v)),
      canLate ? cellSw(has(kinds, 'pastdue'), `${title}: late`, (v) => followHousehold(it, 'pastdue', v)) : cellSw(false, `${title}: no time, so it can’t be late`, () => {}, true));
  };
  const body = [];
  for (const { id: g, label, list } of groups) {
    const open = !closed.has(g);
    body.push(h('div.rem-group', { dataset: { group: g } },
      h('button.rem-group-head', { type: 'button', 'aria-expanded': String(open), onclick: () => { if (open) closed.add(g); else closed.delete(g); rerender(); } },
        h('span', `${label} · ${list.length}`), icon(open ? 'chevronDown' : 'chevronRight', { size: 18 })),
      open ? list.map(itemRow) : null));
  }
  if (!body.length) return h('section.set-group', { id: 'set-hh-items' }, h('h2.set-title', 'Household tasks'), h('div.card.set-card', h('p.set-desc.pad.hh-follows-empty', 'No household tasks or habits yet.')));
  return h('section.set-group', { id: 'set-hh-items' }, h('h2.set-title', 'Household tasks'), h('div.card.set-card', cols(), body),
    h('p.set-desc.rem-foot', 'Done tells you when it’s checked off. Late tells you when it’s past its time; one with no time can’t be late. Tap a name to open it.'));
}
