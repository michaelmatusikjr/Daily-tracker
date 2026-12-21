// Settings › Reminders › My Reminders: each habit or task that can remind, with an on/off switch and its timing in the row;
// and the household notice groups below it.
import { h, toast, choose, segmented } from './ui.js';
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
import { activeHabits, isNoGoal, isRecurring, recurrenceLabel, habitWarnMinutes } from './logic.js';
import { todayKey, fmtTime, fmtDateShort, weekdayLabels, timeToMin } from './dates.js';
import { ensureReminderPermission } from './reminders.js';

const TASK_LEADS = [[0, 'At the time'], [5, '5 min before'], [10, '10 min before'], [15, '15 min before'], [30, '30 min before'], [60, '1 hour before'], [120, '2 hours before']];
const HABIT_LEADS = [[5, '5 min before'], [10, '10 min before'], [15, '15 min before'], [30, '30 min before'], [60, '1 hour before'], [120, '2 hours before']];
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

function setTask(id, fields) { update((s) => { const t = s.tasks.find((x) => x.id === id); if (t) Object.assign(t, fields, { updatedAt: Date.now() }); }); }
function setHabit(id, warn) { update((s) => { const x = s.habits.find((y) => y.id === id); if (x) Object.assign(x, { warn, updatedAt: Date.now() }); }); }
const turnedOn = () => { ensureReminderPermission().catch(() => {}); };

function row(it, st) {
  const fmt = st.settings.timeFormat;
  const days = weekdayLabels('short');
  if (it.kind === 'habit') {
    const hb = it.item, lead = habitWarnMinutes(st, hb), on = lead > 0;
    const when = on ? leadSelect(HABIT_LEADS, lead, `When ${hb.name} reminds you`, (m) => setHabit(hb.id, m)) : null;
    return h('div.set-row.rem-row', { dataset: { rem: `habit:${hb.id}` } },
      h('span.set-text', h('span.rem-kind', 'Habit'), h('span.set-label', hb.name), h('span.rem-sub', on ? [when, ` ${fmtTime(hb.target, fmt)}`] : `Off · complete by ${fmtTime(hb.target, fmt)}`)),
      sw(on, `Reminder for ${hb.name}`, (v) => { setHabit(hb.id, v ? (st.settings.habitWarnDefault > 0 ? st.settings.habitWarnDefault : 30) : 0); if (v) turnedOn(); else toast(`No reminder for ${hb.name}`); }));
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
    sw(on, `Reminder for ${t.title}`, (v) => { setTask(t.id, { reminder: v ? 0 : null }); if (v) turnedOn(); else toast(`No reminder for ${t.title}`); }));
}

/** The My Reminders card's rows. */
export function myRemindersRows(st = getState()) {
  const items = myReminderItems(st);
  if (!items.length) return [h('p.set-desc.pad.rem-empty', 'Nothing can remind you yet. Give a task a time, or a habit a “complete by” time, and it shows up here.')];
  return items.map((it) => row(it, st));
}

const hashOf = (t) => [...String(t)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
const shown = HH.shownName;
const KIND_OPTS = [{ value: 'off', label: 'Off' }, { value: 'done', label: 'Done' }, { value: 'pastdue', label: 'Late' }, { value: 'both', label: 'Both' }];
const toChoice = (k) => (!k ? 'off' : W.normKinds(k).length === 2 ? 'both' : W.normKinds(k)[0]);
const fromChoice = (c) => (c === 'off' ? null : c === 'both' ? ['done', 'pastdue'] : [c]);
const kindWords = (k) => (!k ? 'off' : W.normKinds(k).length === 2 ? 'done and late' : W.normKinds(k)[0] === 'done' ? 'done' : 'late');
const openSet = () => (ctx.ui.remOpen = ctx.ui.remOpen || new Set());
const rerender = () => ctx.rerender?.();

function expandRow({ key, head, sub, body, attrs = {} }) {
  const open = openSet().has(key);
  return h(`div.rem-x${open ? '.open' : ''}`, { dataset: { remx: key }, ...attrs },
    h('button.rem-x-head', { type: 'button', 'aria-expanded': String(open), onclick: () => { const o = openSet(); if (o.has(key)) o.delete(key); else o.add(key); rerender(); } },
      head, h('span.set-text', ...sub), icon(open ? 'chevronDown' : 'chevronRight', { size: 18 })),
    open ? h('div.rem-x-body', body()) : null);
}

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
    const summary = !by.habit && !by.task ? 'Off' : [by.habit ? `Habits: ${kindWords(by.habit)}` : null, by.task ? `Tasks: ${kindWords(by.task)}` : null].filter(Boolean).join(' · ');
    return expandRow({
      key: 'p:' + aid, attrs: { 'data-aid': aid },
      head: avatarEl({ name: p.username, avatar: avatarOf(p) || { type: 'emoji', emoji: '', color: PROFILE_COLORS[hashOf(p.username) % PROFILE_COLORS.length] } }, 34),
      sub: [h('span.set-label', name), h('span.set-desc.rem-sum', summary + (single.length ? ` · ${single.length} followed one by one` : ''))],
      body: () => [
        h('span.rem-seg-label', 'Habits'), segmented(KIND_OPTS, toChoice(by.habit), (c) => setMember(aid, name, 'habit', by.habit, fromChoice(c)), { label: `${name}’s habits` }),
        h('span.rem-seg-label', 'Tasks'), segmented(KIND_OPTS, toChoice(by.task), (c) => setMember(aid, name, 'task', by.task, fromChoice(c)), { label: `${name}’s tasks` }),
        single.length ? h('div.rem-singles', h('span.rem-seg-label', 'Followed one by one'), ...single.map((w) => h('div.rem-single', h('span', `${w.title || 'Untitled'} · ${w.src.kind === 'habit' ? 'habit' : 'task'} · ${kindWords(w.kinds)}`),
          h('button.link-btn', { type: 'button', onclick: () => { W.unwatchItem(w.ref); toast(`No longer following ${w.title || 'it'}.`, { force: true }); rerender(); } }, 'Stop')))) : null,
      ],
    });
  });
  return h('section.set-group', { id: 'set-hh-members' }, h('h2.set-title', 'Household Member Notifications'), h('div.card.set-card', rows));
}

/** Kinds turned off may also come off that person's items followed one by one. */
async function setMember(aid, name, what, before, after) {
  const gone = W.normKinds(before || []).filter((k) => before && !(after || []).includes(k));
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

/** Every household item you follow (or turned off on this page during this visit). */
export function householdItemsGroup() {
  if (!S.hasAccount() || !W.available()) return null;
  const m = F.model();
  if (!m) return null;
  const seen = (ctx.ui.remItemsSeen = ctx.ui.remItemsSeen || new Set());
  const rows = [];
  for (const id of m.items.keys()) {
    const e = F.itemById(id);
    if (!e) continue;
    const on = F.following(e, m);
    if (!on && !seen.has(id)) continue;
    if (e.kind === 'task' && !isRecurring(e.item) && F.doneDays(id).length) continue;
    seen.add(id);
    const kinds = on ? W.normKinds(F.followPref(id)?.kinds) : null;
    const canPast = !!W.ruleFor(e.kind, e.item, undefined, { done: [] });
    const title = (e.kind === 'task' ? e.item.title : e.item.name) || 'Untitled';
    const opts = canPast ? KIND_OPTS : KIND_OPTS.filter((o) => o.value === 'off' || o.value === 'done');
    rows.push(expandRow({
      key: 'i:' + id, attrs: { 'data-item': id },
      head: null,
      sub: [h('span.set-label', title), h('span.set-desc.rem-sum', `${e.kind === 'habit' ? 'Habit' : 'Task'} · ${on ? kindWords(kinds).replace(/^./, (c) => c.toUpperCase()) : 'Off'}`)],
      body: () => [segmented(opts, on ? toChoice(kinds) : 'off', (c) => { const k = fromChoice(c); W.followItem(id, !!k, k); rerender(); }, { label: `Notifications for ${title}` }),
        canPast ? null : h('p.set-desc.rem-note', 'No time set, so it can’t be late.'),
        h('button.link-btn.rem-open', { type: 'button', onclick: () => ctx.openDeepLink?.(W.familyItemLink(id, 'today')) }, `Open ${e.kind === 'habit' ? 'habit' : 'task'}`)],
    }));
  }
  const body = rows.length ? rows : [h('p.set-desc.pad.hh-follows-empty', 'You don’t follow any household task or habit. Follow one from its details.')];
  return h('section.set-group', { id: 'set-hh-items' }, h('h2.set-title', 'Household Tasks & Habits'), h('div.card.set-card', body));
}
