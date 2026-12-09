// The details card of a household (family) item and the small Done / Past due / Both choice sheet used by Watch and Follow
// (households stage 4; #169: "Follow" lives in a household task's details). All user text goes in as text nodes.
import { h, openSheet, toast } from './ui.js';
import { icon } from './icons.js';
import { getState } from './store.js';
import { ctx } from './ctx.js';
import * as F from './family.js';
import * as W from './watch.js';
import { fmtTime, weekdayLabels, fmtDateShort, todayKey } from './dates.js';
import { isRecurring, recurrenceLabel } from './logic.js';
import { editEntry } from './views/familyRows.js';

const KIND_CHOICES = [['both', 'Both', 'Done and past due', ['done', 'pastdue']], ['done', 'Done', 'Tell me when it’s done', ['done']], ['pastdue', 'Past due', 'Tell me only when it’s past due', ['pastdue']]];
const KIND_NOTE = { both: 'done or past due', done: 'done', pastdue: 'past due' };
/**
 * The small choice sheet of a watch / follow (1.46.0): Done, Past due or Both. `current` = the kinds when changing one; `onPick(kinds)`
 * runs on Save / Watch (`okLabel` overrides the button's text). Both is the default.
 */
export function openWatchKindsSheet({ title, current = null, onPick, canPastDue = true, okLabel = null, intro = 'What should this watch tell you? You can change it later from the same menu.' }) {
  let sel = current ? (W.normKinds(current).length === 2 ? 'both' : W.normKinds(current)[0]) : 'both';
  if (!canPastDue && sel !== 'done') sel = 'done';
  const rows = KIND_CHOICES.map(([id, label, sub]) => h('label.hh-choose-row.hh-kind-row', { dataset: { kind: id } },
    h('input', { type: 'radio', name: 'hh-watch-kind', value: id, checked: sel === id, disabled: !canPastDue && id !== 'done', onchange: () => { sel = id; } }),
    h('span.hh-choose-name', h('strong', label), h('span.muted.small', ' · ' + sub))));
  const sheet = openSheet({
    title,
    content: h('div.hh-choose', h('p.muted.small', intro), rows, canPastDue ? null : h('p.muted.small.hh-kind-note', 'No time set, so it can’t be past due.')),
    footer: h('div.sheet-actions', h('button.btn.primary', { type: 'button', id: 'hh-watch-save', onclick: () => { const k = KIND_CHOICES.find((c) => c[0] === sel)[3]; sheet.close(); onPick(k); } }, okLabel || (current ? 'Save' : 'Watch'))),
  });
  return sheet;
}
export const kindWord = (kinds) => KIND_NOTE[W.normKinds(kinds).length === 2 ? 'both' : W.normKinds(kinds)[0]];

/**
 * "Follow this task / habit" row of a household item's details: a switch, and "Change…" when on. Redraws itself in place.
 * (#171 item 11: Follow is the one way to follow an item now: habits too, and the old per-item watches were moved into it.)
 */
function followRow(e) {
  const m = F.model();
  if (!m || !W.available()) return null;
  const what = e.kind === 'habit' ? 'habit' : 'task';
  const canPast = !!W.ruleFor(e.kind, e.item) && e.mode !== 'everyone';
  const wrap = h('div.fd-follow-wrap');
  const pick = (current, cb) => openWatchKindsSheet({ title: `Follow this ${what}`, current, canPastDue: canPast, okLabel: current ? 'Save' : 'Follow', intro: 'What should following tell you? You can change it here later.', onPick: cb });
  const set = (v, k = null) => { W.followItem(e.id, v, k); draw(); toast(v ? `Following this ${what}.` + W.onNote() : `No longer following this ${what}.`, { force: true }); };
  function draw() {
    const on = F.following(e, F.model());
    const kinds = W.normKinds(F.followPref(e.id)?.kinds);
    const sw = h('button.switch', { type: 'button', role: 'switch', id: 'fd-follow-switch', 'aria-checked': String(on), 'aria-label': `Follow this ${what}`,
      onclick: () => { if (on) set(false); else pick(null, (k) => set(true, k)); } }, h('span.knob'));
    wrap.replaceChildren(
      h('div.set-row.fd-follow', h('span.set-text', h('span.set-label', `Follow this ${what}`), h('span.set-desc', on ? `You’re told when it’s ${kindWord(kinds)}.` : 'Be told when it’s done or past due.')), sw),
      on ? h('div.set-actions', h('button.link-btn.fd-follow-change', { type: 'button', onclick: () => pick(kinds, (k) => set(true, k)) }, 'Change…')) : null);
  }
  draw();
  return { el: wrap };
}

/** A details card for a family item (owners also get Edit and Follow). */
export function openFamilyDetails(e) {
  const st = getState();
  const f = e.item;
  const name = e.kind === 'task' ? f.title : f.name;
  const fmt = st.settings.timeFormat;
  const people = (e.who || []).map((a) => F.personOf(a)).filter(Boolean);
  const modeText = e.mode === 'everyone' ? 'Everyone does it' : e.mode === 'only' ? 'Only ' + (people[0]?.name || 'one person') : e.mode === 'rotate' ? 'Taking turns' : 'Anyone can do it';
  const turnName = e.mode === 'rotate' && e.turn ? F.personOf(e.turn)?.name || 'Someone' : null;
  const time = e.kind === 'task' ? f.time : f.target;
  const line = (ic, ...kids) => h('div.tv-line', icon(ic, { size: 16 }), h('span', ...kids));
  const follow = followRow(e);
  // Owners: swap this day's turn of a Take turns item ("Give this day to…").
  const give = F.isOwner() && e.mode === 'rotate' && e.turn && e.date >= todayKey()
    ? h('section.tv-section', { 'aria-label': 'Turn' }, h('button.btn.secondary.fd-give', { type: 'button', id: 'fd-give-day', onclick: () => openGiveDay(e) }, 'Give this day to…')) : null;
  const content = h('div.task-view.family-details', [
    h(`div.tv-state${e.done ? '.done' : ''}`, e.done ? icon('check', { size: 14 }) : null, e.done ? 'Done' : 'Not done', e.target > 1 ? ` · ${e.n} of ${e.target}${f.goal?.unit ? ' ' + f.goal.unit : ''}` : ''),
    h('section.tv-section', { 'aria-label': 'Details' },
      line('user', modeText + (e.mode !== 'only' && people.length ? ': ' + people.map((p) => p.name).join(', ') : '')),
      turnName ? line('repeat', h('span.fd-turn', `${turnName}’s turn${e.date ? ' on ' + fmtDateShort(e.date) : ''}`)) : null,
      e.open ? line('check', 'Anyone in the household can check it off') : null,
      time ? line('clock', e.kind === 'task' ? fmtTime(time, fmt) : `Complete by ${fmtTime(time, fmt)}`) : null,
      e.kind === 'task' && isRecurring(f) ? line('repeat', recurrenceLabel(f, weekdayLabels('short'))) : null,
      e.kind === 'task' && f.notes ? h('p.tv-notes', f.notes) : null),
    follow ? h('section.tv-section', { 'aria-label': 'Follow' }, follow.el) : null,
    give,
  ].filter(Boolean));
  const sheet = openSheet({ title: name, content, cls: 'task-view-sheet', footer: F.isOwner() ? h('div.sheet-actions', h('button.btn.primary', { type: 'button', onclick: () => { sheet.close(); editEntry(e); } }, 'Edit')) : null });
  return sheet;
}

/**
 * "Give this day to…" (owners; Take turns, #171 item 9): pick who has `e.date`'s turn; "Usual turn" puts the rotation back.
 * Saves through js/family.js `giveDay` (an exception in the item's record), then closes.
 */
export function openGiveDay(e) {
  const people = (e.who || []).map((a) => F.personOf(a)).filter(Boolean);
  if (!people.length) return null;
  let sel = e.turn;
  const rows = people.map((p) => h('label.hh-choose-row', { dataset: { aid: p.aid } },
    h('input', { type: 'radio', name: 'give-day', value: p.aid, checked: sel === p.aid, onchange: () => { sel = p.aid; } }),
    h('span.hh-choose-name', h('strong', p.me ? `${p.name} (you)` : p.name))));
  const sheet = openSheet({
    title: 'Give this day to…',
    content: h('div.hh-choose', h('p.muted.small', `Who has “${e.item.title || e.item.name}” on ${fmtDateShort(e.date)}? Only this day changes; the turns after it stay as they were.`), rows),
    footer: h('div.sheet-actions',
      h('button.btn.secondary', { type: 'button', id: 'give-day-reset', onclick: async () => { sheet.close(); if (await F.giveDay(e.id, e.date, null)) toast('Back to the usual turn.', { force: true }); } }, 'Usual turn'),
      h('button.btn.primary', { type: 'button', id: 'give-day-save', onclick: async () => { sheet.close(); if (sel && sel !== e.turn && await F.giveDay(e.id, e.date, sel)) toast(`${F.personOf(sel)?.name || 'They'} has ${fmtDateShort(e.date)}.`, { force: true }); } }, 'Give')),
  });
  return sheet;
}
