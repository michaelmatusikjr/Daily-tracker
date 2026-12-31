// A household item’s details card and Follow sheet.
import { h, openSheet, toast } from './ui.js';
import { icon } from './icons.js';
import { getState } from './store.js';
import { ctx } from './ctx.js';
import * as F from './family.js';
import * as W from './watch.js';
import { fmtTime, weekdayLabels, fmtDateShort, weekdayShort, todayKey } from './dates.js';
import { whenWords } from './finish.js';
import { familyDone, lastSection } from './lastDone.js';
import { personAvatar } from './assignUi.js';
import { isRecurring, recurrenceLabel, removedDays, isPerWeek, scheduleLabel, weekLines, weekText, taskWeek } from './logic.js';
import { editEntry } from './views/familyRows.js';
import { canFamHandOff, handOffsOf, handOffSection, openFamilyHandOff } from './famHandOff.js';
import { canNudge, nudgeFor } from './hhNudge.js';
import { askWho, changeWhen, completeAs, openWhoDid } from './whoDid.js';
import { canReopen, reopen } from './famReopen.js';
import { thankMenuItem } from './thanks.js';
import { onFamilyChange } from './household/family.js';

const KIND_CHOICES = [['both', 'Both', 'Done and late', ['done', 'pastdue']], ['done', 'Done', 'Tell me when it’s done', ['done']], ['pastdue', 'Late', 'Tell me only when it’s late', ['pastdue']]];
const KIND_NOTE = { both: 'done or late', done: 'done', pastdue: 'late' };
/** Both is the default. */
export function openWatchKindsSheet({ title, current = null, onPick, canPastDue = true, okLabel = null, intro = 'What should this watch tell you? You can change it later from the same menu.' }) {
  let sel = current ? (W.normKinds(current).length === 2 ? 'both' : W.normKinds(current)[0]) : 'both';
  if (!canPastDue && sel !== 'done') sel = 'done';
  const rows = KIND_CHOICES.map(([id, label, sub]) => h('label.hh-choose-row.hh-kind-row', { dataset: { kind: id } },
    h('input', { type: 'radio', name: 'hh-watch-kind', value: id, checked: sel === id, disabled: !canPastDue && id !== 'done', onchange: () => { sel = id; } }),
    h('span.hh-choose-name', h('strong', label), h('span.muted.small', ' · ' + sub))));
  const sheet = openSheet({
    title,
    content: h('div.hh-choose', h('p.muted.small', intro), rows, canPastDue ? null : h('p.muted.small.hh-kind-note', 'No time set, so it can’t be late.')),
    footer: h('div.sheet-actions', h('button.btn.primary', { type: 'button', id: 'hh-watch-save', onclick: () => { const k = KIND_CHOICES.find((c) => c[0] === sel)[3]; sheet.close(); onPick(k); } }, okLabel || (current ? 'Save' : 'Watch'))),
  });
  return sheet;
}
export const kindWord = (kinds) => KIND_NOTE[W.normKinds(kinds).length === 2 ? 'both' : W.normKinds(kinds)[0]];

/** "Follow this task / habit" row (#171 item 11: the one way to follow an item). Redraws itself in place. */
function followRow(e) {
  const m = F.model();
  if (!m || !W.available()) return null;
  const what = e.kind === 'habit' ? 'habit' : 'task';
  // 2.4.0: Everyone items have past due too (each person separately); "X / week" habits are past due at the end of the week.
  const canPast = !!W.ruleFor(e.kind, e.item, undefined, { done: [] });
  const wrap = h('div.fd-follow-wrap');
  const pick = (current, cb) => openWatchKindsSheet({ title: `Follow this ${what}`, current, canPastDue: canPast, okLabel: current ? 'Save' : 'Follow', intro: 'What should following tell you? You can change it here later.', onPick: cb });
  const set = (v, k = null) => { W.followItem(e.id, v, k); draw(); toast(v ? `Following this ${what}.` + W.onNote() : `No longer following this ${what}.`, { force: true }); };
  function draw() {
    const on = F.following(e, F.model());
    const kinds = W.normKinds(F.followPref(e.id)?.kinds);
    const sw = h('button.switch', { type: 'button', role: 'switch', id: 'fd-follow-switch', 'aria-checked': String(on), 'aria-label': `Follow this ${what}`,
      onclick: () => { if (on) set(false); else pick(null, (k) => set(true, k)); } }, h('span.knob'));
    wrap.replaceChildren(...[
      h('div.set-row.fd-follow', h('span.set-text', h('span.set-label', `Follow this ${what}`), h('span.set-desc', on ? `You’re told when it’s ${kindWord(kinds)}.` : 'Be told when it’s done or late.')), sw),
      on ? h('div.set-actions', h('button.link-btn.fd-follow-change', { type: 'button', onclick: () => pick(kinds, (k) => set(true, k)) }, 'Change…')) : null].filter(Boolean));
  }
  draw();
  return { el: wrap };
}

/** A details card for a family item (owners also get Edit and Follow). */
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
// Everyone does it: each person, done or not yet. Otherwise: who did it and when, once done.
function doneSection(e, fmt) {
  const doers = new Map(F.doersOf(e).map((d) => [d.aid, d]));
  const aids = e.mode === 'everyone' ? e.who : e.done ? [...doers.keys()] : [];
  const rows = aids.map((aid) => {
    const p = F.personOf(aid), d = doers.get(aid), when = d && F.whenOf(e, aid);
    if (!p) return null;
    const by = d && d.by && d.by !== aid ? F.personOf(d.by) : null;
    const text = d ? [when ? cap(whenWords(when, todayKey(), fmt)) : 'Done', by ? `checked off by ${by.me ? 'you' : by.name}` : ''].filter(Boolean).join(' · ') : 'Not yet';
    return h('li.fd-done-row', { dataset: { aid, done: String(!!d) } }, personAvatar(p, 24), h('span.fd-done-name', p.me ? 'You' : p.name), h('span.meta', text),
      when && F.canChangeWhen(e, aid) ? h('button.btn.small.secondary.when-change', { type: 'button', onclick: () => changeWhen(e, aid) }, 'Change') : null);
  }).filter(Boolean);
  return rows.length ? h('section.tv-section.fd-done', { 'aria-label': 'Who did it' }, h('h3.tv-head', e.mode === 'everyone' ? 'Who’s done it' : 'Done by'), h('ul.fd-done-list', rows)) : null;
}
// Days deleted from a repeating series, each with Restore. Owners only, since only owners delete days.
function removedSection(e) {
  if (e.kind !== 'task' || !F.isOwner() || !isRecurring(e.item)) return null;
  const wrap = h('section.tv-section.fd-removed', { id: 'fd-removed', 'aria-label': 'Deleted days' });
  const draw = () => {
    const cur = F.itemById(e.id);
    const { days, endedFrom } = cur ? removedDays(cur.item) : { days: [], endedFrom: null }, goesOn = F.latestOf(e.id) !== e.id;
    const row = (k, label) => h('li.fd-removed-row', { dataset: { day: k } }, h('span', label),
      h('button.btn.small.secondary', { type: 'button', onclick: async () => { const { restoreFamily } = await import('./repeatDelete.js'); if (await restoreFamily(e.id, k)) draw(); } }, 'Restore'));
    const rows = [...days.map((k) => row(k, `${weekdayShort(k)}, ${fmtDateShort(k)}`)), ...(endedFrom && !goesOn ? [row('end', `Every day from ${weekdayShort(endedFrom)}, ${fmtDateShort(endedFrom)} on`)] : [])];
    wrap.replaceChildren(...(rows.length ? [h('h3.tv-head', 'Deleted days'), h('ul.fd-removed-list', rows)] : []));
    wrap.style.display = rows.length ? '' : 'none';
  };
  draw();
  return wrap;
}
// Everyone: each person's own count (theirs alone when they're in the group); else the days anyone did it.
function weekLine(e, people) {
  const k = e.date || todayKey(), days = (aid) => new Set(F.doneDays(e.id, aid, true));
  if (e.mode !== 'everyone') { const s = days(null); return weekLines(e.item, k, (d) => s.has(d)).join('. '); }
  if (e.mine) { const s = days(e.as || F.model()?.me); return weekLines(e.item, k, (d) => s.has(d)).join('. '); }
  return people.map((p) => { const s = days(p.aid); return `${p.name}: ${weekText(taskWeek(e.item, k, (d) => s.has(d)))}`; }).join('. ');
}
/** The item as it is now on the card's day, also on a day it isn't due (a done notice about a day since moved). */
function liveEntry(e) {
  const day = e.date && F.dayEntries(e.date, e.as || null);
  const on = day && [...day.mine, ...day.group].find((x) => x.id === e.id);
  if (on) return on;
  const m = F.model(), it = m?.items.get(e.id);
  if (!it) return null;
  const doneBy = e.date ? F.doneBy(m, it, e.date) : [];
  return { ...e, ...F.itemById(e.id), doneBy, done: it.mode === 'everyone' ? doneBy.length > 0 && doneBy.length >= F.whoOn(m, it, e.date).length : doneBy.length > 0 };
}
const handOffs = (e) => (e.kind === 'task' ? handOffsOf(e.id, { day: e.date || todayKey(), who: e.who, recurring: isRecurring(e.item), done: e.done, mode: e.mode }) : []);
const sigOf = (e) => JSON.stringify([handOffs(e), e.done, e.n, F.doersOf(e), e.who, e.mode, e.turn || null, e.also, e.item]);
/** Opened from a notice, the check-off itself may still be on its way: the card follows the household while it's open. */
export function openFamilyDetails(e0) {
  let e = liveEntry(e0) || e0, sig = sigOf(e);
  const parts = () => detailParts(e, () => sheet.close());
  const name = (x) => (x.kind === 'task' ? x.item.title : x.item.name);
  let cur = parts();
  const off = onFamilyChange(() => {
    const now = liveEntry(e);
    if (!now || sigOf(now) === sig) return;
    e = now; sig = sigOf(now);
    const next = parts(), had = sheet.panel.contains(document.activeElement);
    cur.content.replaceWith(next.content);
    if (cur.footer && next.footer) cur.footer.replaceWith(next.footer);
    cur = next;
    sheet.panel.querySelector('.sheet-title').textContent = name(e);
    if (had && !sheet.panel.contains(document.activeElement)) sheet.panel.focus({ preventScroll: true });
  });
  const sheet = openSheet({ title: name(e), content: cur.content, cls: 'task-view-sheet', footer: cur.footer, onClose: () => off() });
  return sheet;
}
/** Marks an open task complete; asks who did it when more than one person can have. */
function markButton(e, close) {
  if (e.kind !== 'task' || !e.date || e.date > todayKey()) return null;
  const ask = askWho(e).length > 0;
  if (!ask && (e.done || !F.canTick(e))) return null;
  return h('button.btn.primary.block', { type: 'button', id: 'fd-complete', onclick: () => { close(); if (ask) openWhoDid(e); else completeAs(e, e.as || F.model().me); } }, icon('check', { size: 16 }), 'Mark complete');
}
/** For a finished task: a thank-you to who did it, and taking the check-off back. */
function doneButtons(e) {
  if (e.kind !== 'task') return [];
  const thanks = thankMenuItem(e);
  return [thanks && h('button.btn.primary.block', { type: 'button', id: 'fd-thanks', onclick: thanks.run }, icon('sparkles', { size: 16 }), 'Say thank you'),
    canReopen(e) && h('button.btn.secondary.block', { type: 'button', id: 'fd-reopen', onclick: () => reopen(e) }, icon('undo', { size: 16 }), 'Mark incomplete')];
}
function detailParts(e, close) {
  const st = getState();
  const f = e.item;
  const name = e.kind === 'task' ? f.title : f.name;
  const fmt = st.settings.timeFormat;
  const people = (e.who || []).map((a) => F.personOf(a)).filter(Boolean);
  const modeText = e.mode === 'everyone' ? 'Everyone does it' : e.mode === 'only' ? 'Only ' + (people[0]?.name || 'one person') : e.mode === 'rotate' ? 'Taking turns' : people.length === 1 ? 'For' : 'Anyone can do it';
  const turnName = e.mode === 'rotate' && e.turn ? F.personOf(e.turn)?.name || 'Someone' : null;
  const time = e.kind === 'task' ? f.time : f.target;
  const line = (ic, ...kids) => h('div.tv-line', icon(ic, { size: 16 }), h('span', ...kids));
  const follow = followRow(e);
  const content = h('div.task-view.family-details', [
    h(`div.tv-state${e.done ? '.done' : ''}`, e.done ? icon('check', { size: 14 }) : null, e.done ? 'Done' : 'Not done', e.target > 1 ? ` · ${e.n} of ${e.target}${f.goal?.unit ? ' ' + f.goal.unit : ''}` : ''),
    e.done ? doneSection(e, fmt) : null,
    ...doneButtons(e),
    h('section.tv-section', { 'aria-label': 'Details' },
      line('user', modeText + (e.mode !== 'only' && people.length ? ': ' + people.map((p) => p.name).join(', ') : '')),
      turnName ? line('repeat', h('span.fd-turn', `${turnName}’s turn${e.date ? ' on ' + fmtDateShort(e.date) : ''}`)) : null,
      e.hh ? line('eye', 'Household item: everyone in the household can see it') : null,
      e.also && e.kind === 'task' ? line('check', e.also === 'all' ? 'Everyone in the household can check it off' : `Also checked off by: ${e.also.map((a) => F.personOf(a)?.name).filter(Boolean).join(', ') || 'no one'}`) : null,
      time ? line('clock', e.kind === 'task' ? fmtTime(time, fmt) : `Complete by ${fmtTime(time, fmt)}`) : null,
      e.kind === 'habit' ? line('repeat', scheduleLabel(f, weekdayLabels('short'))) : isRecurring(f) ? line('repeat', recurrenceLabel(f, weekdayLabels('short'))) : null,
      e.kind === 'task' && isPerWeek(f) ? line('stats', weekLine(e, people)) : null,
      e.kind === 'task' && f.notes ? h('p.tv-notes', f.notes) : null),
    e.kind === 'task' ? lastSection(familyDone(e.id)) : null,
    markButton(e, close),
    handOffSection(handOffs(e), isRecurring(e.item)),
    e.done ? null : doneSection(e, fmt),
    removedSection(e),
    canFamHandOff(e) ? h('button.btn.secondary.block.fd-handoff', { type: 'button', id: 'fd-handoff', onclick: () => { close(); openFamilyHandOff(e); } }, icon('user', { size: 16 }), F.isOwner() ? 'Hand off' : 'Ask to hand off') : null,
    e.kind === 'task' ? h('button.btn.secondary.block.fd-stats', { type: 'button', id: 'fd-stats', onclick: () => import('./views/taskStats.js').then((m) => m.openTaskLog(F.seriesOf(e.item.coverOf || e.id))) }, icon('stats', { size: 16 }), 'Every time: who did it, done or missed') : null,
    follow ? h('section.tv-section', { 'aria-label': 'Follow' }, follow.el) : null,
  ].filter(Boolean));
  const nudge = canNudge(e);
  const footer = F.isOwner() ? h('div.sheet-actions.fd-foot',
    h('button.btn.danger-ghost', { type: 'button', id: 'fd-delete', onclick: async () => { const { deleteFamily } = await import('./repeatDelete.js'); if (await deleteFamily(e)) close(); } }, icon('trash', { size: 18 }), 'Delete'),
    h(`button.btn.${nudge ? 'secondary' : 'primary'}`, { type: 'button', id: 'fd-edit', onclick: () => { close(); editEntry(e); } }, 'Edit'),
    nudge ? h('button.btn.primary', { type: 'button', id: 'fd-nudge', onclick: () => { close(); nudgeFor(e); } }, icon('bell', { size: 18 }), 'Nudge') : null) : null;
  return { content, footer };
}

