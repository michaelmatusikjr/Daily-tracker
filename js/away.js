// I'm away (Settings › Household): dates, then a choice per task. Owners can also set someone else as away.
import { h, openSheet, toast } from './ui.js';
import { getState, update, getExternal } from './store.js';
import * as HH from './household.js';
import * as F from './family.js';
import * as W from './watch.js';
import * as S from './sync.js';
import { personAvatar } from './assignUi.js';
import { todayKey, addDays, fmtDateShort } from './dates.js';
import { ctx } from './ctx.js';
import { isTaskDone } from './logic.js';
import { askKey, awayKey, COVER_MAX_DAYS } from './askRules.js';
import { sendRequest, canHandOff, swapTurns, openFamilyHandOff } from './asks.js';
import { awayRows, pickFor, nextTurn, famDays } from './awayPlan.js';

const nameOf = (aid) => F.personOf(aid)?.name || 'Someone';
const spanText = (a, b) => (a === b ? fmtDateShort(a) : `${fmtDateShort(a)} to ${fmtDateShort(b)}`);
const write = (k, v) => HH.famWrite([{ space: 'done', k, v }]);

/** This person's away dates while they last, else null. */
export function awayOf(aid) {
  const a = F.model()?.away?.get(aid);
  return a && a.end >= todayKey() ? a : null;
}
export const awayText = (aid) => { const a = awayOf(aid); return a ? `Away ${spanText(a.start, a.end)}` : ''; };
export function awayNote(aid) {
  const t = awayText(aid);
  return t ? h('span.set-desc.hh-away', t) : null;
}
export const awayOn = () => !getExternal() && (F.model()?.people.size || 0) >= 2;

export function optionLabel(o, row, self) {
  if (o === 'skip') return row.fam ? (row.rot ? 'Skip (next person’s turn)' : 'Skip those days') : 'Skip those days';
  if (o === 'move') return self ? 'Move to when I’m back' : 'Move to when they’re back';
  if (o === 'grab') return 'Up for grabs';
  if (o === 'ask') return 'Ask an owner';
  if (o === 'leave') return self ? 'I can still do it' : 'They can still do it';
  return `Give to ${nameOf(o.slice(5))}`;
}

/** Someone else's tasks on an owner's device, and the profile they live in. */
async function theirs(aid) {
  if (getExternal()?.aid === aid) return { tasks: getState().tasks, pid: getExternal().pid };
  await S.syncNow().catch(() => false); // the stored copy is written back whole, so it must be fresh
  const p = (await HH.tabProfiles().catch(() => [])).find((x) => x.aid === aid);
  return p ? { tasks: p.data.tasks || [], pid: p.pid } : { tasks: [], pid: null };
}
/** Edits a task list: this person's own, the open day's, or (owners) another person's stored profile. */
async function editTasks(aid, pid, fn) {
  if (aid === F.model()?.me && !getExternal() || getExternal()?.aid === aid) { update(fn); return; }
  if (!pid) throw new Error('not loaded');
  let found = false;
  await HH.editProfileData(aid, pid, (s) => { found = true; fn(s); });
  if (!found) throw new Error('not saved');
}
const ended = (at = Date.now()) => ({ start: addDays(todayKey(), -1), end: addDays(todayKey(), -1), at, fam: [] });

// ---------- setting it ----------
/** Everything needed to set someone as away, or null when not allowed. aid: someone else (owners only). */
export async function loadAway(aid = null) {
  const m = F.model();
  if (!awayOn() || !m) return null;
  const owner = m.role === 'owner', me = aid || m.me, self = me === m.me;
  if (!self && !owner) return null;
  const { tasks, pid } = self ? { tasks: getState().tasks, pid: null } : await theirs(me);
  return { m, me, self, owner, name: nameOf(me), tasks, pid, others: F.assignees().filter((p) => p.aid !== me) };
}
export function rowsFor({ tasks, m, me, owner, others }, start, end) {
  const today = todayKey();
  // A day that's already done has nothing left to skip or hand off.
  const open = (r) => { const done = r.fam ? new Set(F.doneDays(r.id)) : null; return { ...r, days: r.days.filter((d) => (done ? !done.has(d) : !isTaskDone(r.task, d))) }; };
  return awayRows({ tasks, m, me, owner, start: start < today ? today : start, end, others, canHand: (t) => canHandOff(t, me), turnOf: F.turnOf }).map(open).filter((r) => r.days.length);
}
/** Why these days can't be used, or null. */
export function daysError(a, b) {
  if (!a || !b || b < a) return 'Pick the day away starts and the day it ends.';
  return addDays(a, COVER_MAX_DAYS - 1) < b ? 'Away can be up to 3 months.' : null;
}
/** rows: rowsFor's, each with its pick. */
export async function saveAway({ me, self, owner, name, pid }, rows, a, b) {
  const failed = await apply(rows, { me, owner, a, b, self, pid });
  toast(failed.length ? `Saved. These didn’t work: ${failed.join(', ')}` : self ? `You’re away ${spanText(a, b)}` : `${name} is away ${spanText(a, b)}`, { force: !!failed.length });
  ctx.rerender();
}
/** An ended row, never a delete: another row for this person (theirs or an owner's) may still say away. */
export async function endAway(aid) {
  const m = F.model(), self = aid === m.me, name = nameOf(aid);
  await write(awayKey(aid, m.me), ended());
  if (!self) W.sendNotice(aid, name, 'ask', { title: 'marked you as back', body: '', url: '#open/notifs' }).catch(() => {});
  toast(self ? 'Welcome back' : `${name} is back`); ctx.rerender();
}

// ---------- sheet ----------
/** aid: an owner setting someone else as away; omitted, the signed-in person. days: { start, end } to begin with. */
export async function openAway(aid = null, days = null) {
  const plan = await loadAway(aid);
  if (!plan) return;
  const { m, me, self, owner, name, others } = plan, today = todayKey();
  const cur = awayOf(me);
  const from = h('input.input', { type: 'date', id: 'away-from', value: days?.start || (cur && cur.start > today ? cur.start : today), min: today, 'aria-label': 'From' });
  const to = h('input.input', { type: 'date', id: 'away-to', value: days?.end || cur?.end || addDays(today, 6), min: today, 'aria-label': 'Until' });
  const allOpts = [['skip', 'Skip, or move one-time tasks'], ...(owner ? [['grab', 'Up for grabs']] : []), ...others.map((p) => [`give:${p.aid}`, `Give to ${p.name}`]), ...(owner ? [] : [['ask', 'Ask an owner']]), ['leave', self ? 'I can still do them' : 'They can still do them']];
  const all = h('select.input', { id: 'away-all', 'aria-label': 'For all tasks' }, allOpts.map(([v, t]) => h('option', { value: v }, t)));
  const list = h('ul.tasks.away-list');
  const status = h('p.form-error', { role: 'alert' });
  let rows = [];
  const build = () => {
    status.textContent = '';
    const a = from.value, b = to.value;
    if (!a || !b || b < a) { rows = []; list.replaceChildren(h('p.field-hint', self ? 'Pick when you leave and when you’re back.' : 'Pick when they leave and when they’re back.')); return; }
    rows = rowsFor(plan, a, b);
    if (!rows.length) { list.replaceChildren(h('p.field-hint', self ? 'None of your tasks happen on those days.' : `None of ${name}’s tasks happen on those days.`)); return; }
    list.replaceChildren(...rows.map((r) => {
      r.sel = h('select.input.away-pick', { 'aria-label': `What happens to ${r.title}`, dataset: { id: r.id } }, r.opts.map((o) => h('option', { value: o }, optionLabel(o, r, self))));
      r.sel.value = pickFor(r, all.value);
      const when = r.days.length === 1 ? fmtDateShort(r.days[0]) : `${r.days.length} days`;
      return h('li.task.away-row', { dataset: { id: r.id } }, h('div.task-main', h('span.task-title', r.title), h('span.meta', r.fam ? `${when} · Household` : when)), r.sel);
    }));
  };
  from.onchange = () => { if (to.value < from.value) to.value = from.value; build(); };
  to.onchange = build;
  all.onchange = () => { for (const r of rows) r.sel.value = pickFor(r, all.value); };
  const save = h('button.btn.primary', { type: 'button', id: 'away-save' }, 'Save');
  save.onclick = async () => {
    const a = from.value < today ? today : from.value, b = to.value;
    status.textContent = daysError(a, b) || '';
    if (status.textContent) return;
    save.disabled = true;
    try {
      await saveAway(plan, rows.map((r) => ({ ...r, pick: r.sel.value })), a, b);
      sheet.close();
    } catch (e) { status.textContent = e?.message || 'That didn’t work. Try again.'; } finally { save.disabled = false; }
  };
  const back = cur ? h('button.btn.ghost', { type: 'button', id: 'away-back', onclick: async () => { await endAway(me); sheet.close(); } }, self ? 'I’m back' : `${name} is back`) : null;
  build();
  const sheet = openSheet({
    title: self ? 'I’m away' : `${name} is away`,
    content: h('div.away',
      cur ? h('p.field-hint', `${self ? 'You’re' : name + ' is'} away ${spanText(cur.start, cur.end)}${cur.by && cur.by !== m.me ? ` (set by ${nameOf(cur.by)})` : ''}. Saving again changes the dates.`) : null,
      h('div.handoff-dates', h('label.field-label', { for: 'away-from' }, 'From'), from, h('label.field-label', { for: 'away-to' }, 'Until'), to),
      h('div.field', h('label.field-label', { for: 'away-all' }, 'For all tasks'), all),
      list,
      h('p.field-hint', `Habits stay with ${self ? 'you' : 'them'}. Household tasks others can do aren’t listed.`),
      status),
    footer: [back, save].filter(Boolean),
  });
}

/** Does each pick; returns the titles that failed. The away row is written last, with the household tasks to ask about. */
async function apply(rows, { me, owner, a, b, self = true, pid = null }) {
  const failed = [], fam = [];
  for (const r of rows) {
    try {
      if (r.pick === 'leave') continue;
      if (r.fam) {
        if (r.pick === 'ask') { fam.push(r.id); continue; }
        const full = F.itemById(r.id);
        if (!full) throw new Error('gone');
        if (r.rot) {
          const map = {};
          for (const d of r.days) map[d] = r.pick === 'skip' ? nextTurn(full, me) : r.pick.slice(5);
          if (Object.values(map).some((x) => !x || x === me)) throw new Error('no one');
          if (!(await swapTurns(full, map))) throw new Error('not saved');
        } else if (r.pick === 'skip') {
          if (!(await F.saveItem({ entry: full, kind: 'task', data: { ...full.item, skipDays: r.days }, who: full.who, mode: full.mode, also: full.also, followers: full.followers || undefined }))) throw new Error('not saved');
        }
        continue;
      }
      const t = r.task;
      const rep = t.recur && t.recur.type !== 'none';
      if (r.pick === 'skip') await editTasks(me, pid, (s) => { const y = s.tasks.find((x) => x.id === r.id); if (y) { y.exceptions = [...new Set([...(y.exceptions || []), ...r.days])].sort(); y.updatedAt = Date.now(); } });
      else if (r.pick === 'move') await editTasks(me, pid, (s) => { const y = s.tasks.find((x) => x.id === r.id); if (y) { y.date = addDays(b, 1); y.updatedAt = Date.now(); } });
      else {
        const to = r.pick === 'grab' || r.pick === 'ask' ? '*' : r.pick.slice(5);
        await sendRequest({ to, task: t, src: t.id, from: self ? null : me, cover: rep ? { start: r.days[0], end: r.days[r.days.length - 1] } : null, own: r.pick === 'ask' });
      }
    } catch { failed.push(r.title); }
  }
  await write(awayKey(me, self ? null : F.model().me), { start: a, end: b, at: Date.now(), fam: self ? fam : [] });
  if (!self) W.sendNotice(me, nameOf(me), 'ask', { title: 'set you as away', body: spanText(a, b), url: '#open/notifs' }).catch(() => {});
  if (self && fam.length && !owner) {
    const m = F.model();
    for (const o of m.owners) if (o !== me) W.sendNotice(o, nameOf(o), 'ask', { title: `${nameOf(me)} is away and asks you to cover household tasks`, body: spanText(a, b), url: '#open/notifs' }).catch(() => {});
  }
  return failed;
}

// ---------- owners ----------
/** Owners: a member's task they asked an owner to find someone for (from the Requests card). */
export function findSomeone(x) {
  const m = F.model();
  if (!m || m.role !== 'owner') return;
  const status = h('p.form-error', { role: 'alert' });
  const pick = (p) => async () => {
    status.textContent = '';
    try {
      const start = x.start < todayKey() ? todayKey() : x.start;
      await sendRequest({ to: p.aid, task: x.task, src: x.src, from: x.from, cover: x.end ? { start, end: x.end } : null });
      await write(askKey.ans(x.author, x.id, m.me), { a: 'decline', day: todayKey(), at: Date.now(), h: x.t });
      sheet.close();
      toast(`Handed off to ${p.name}`);
      ctx.rerender();
    } catch (e) { status.textContent = e?.message || 'That didn’t work. Try again.'; }
  };
  const people = F.assignees().filter((p) => p.aid !== x.from);
  const sheet = openSheet({
    title: 'Find someone',
    content: h('div.handoff', h('p', h('strong', x.task.title)), h('p.field-hint', `${nameOf(x.from)} is away. It goes straight onto their list.`),
      h('div.assign-list', people.map((p) => h('button.task.assign-row.handoff-person', { type: 'button', onclick: pick(p), dataset: { aid: p.aid } }, personAvatar(p, 36), h('span.assign-name', p.name)))), status),
  });
}

/** Owners, on Today: household tasks an away member asked an owner to cover, while some days are still theirs. */
export function awayAsks() {
  const m = F.model();
  if (!m || m.role !== 'owner' || getExternal() || !m.away) return [];
  const today = todayKey(), rows = [];
  for (const [aid, a] of m.away) {
    if (aid === m.me || a.end < today || !a.fam.length) continue;
    for (const id of a.fam) {
      const it = m.items.get(id);
      const days = it ? famDays(m, it, aid, a.start < today ? today : a.start, a.end, F.turnOf) : [];
      if (!days.length) continue;
      const full = F.itemById(id);
      const btns = [h('button.btn.small.primary', { type: 'button', onclick: () => openFamilyHandOff({ ...full, as: aid, date: days[0], turn: aid }) }, 'Hand off')];
      if (it.mode !== 'rotate') btns.push(h('button.btn.small.secondary', { type: 'button', onclick: async () => { await F.saveItem({ entry: full, kind: 'task', data: { ...full.item, skipDays: days }, who: full.who, mode: full.mode, also: full.also, followers: full.followers || undefined }); toast('Skipped those days'); } }, 'Skip those days'));
      const p = F.personOf(aid);
      rows.push(h('li.ask-row.away-ask', { dataset: { id, aid } }, p ? personAvatar(p, 36) : null,
        h('div.ask-text', h('span.meta.ask-line', `${nameOf(aid)} is away and asks you to cover`), h('span.ask-title', it.fields.title), h('span.meta.ask-when', days.length === 1 ? fmtDateShort(days[0]) : `${days.length} days, ${spanText(days[0], days[days.length - 1])}`)),
        h('div.ask-btns', btns)));
    }
  }
  return rows;
}
export function awayCard() {
  const rows = awayAsks();
  return rows.length ? h('section.card.asks-card.away-card', { 'aria-label': 'Away' }, h('h2.section-title', 'Away'), h('ul.ask-list', rows)) : null;
}
