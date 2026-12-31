// Guide: setting someone as away, one question at a time. Owners for the others; your own from "Get help".
import { h, openSheet, toast } from '../ui.js';
import * as F from '../family.js';
import { awayOn, awayText, awayOf, loadAway, rowsFor, habitsFor, saveAway, endAway, daysError, optionLabel } from '../away.js';
import { restChoices, takeChoice } from '../awayPlan.js';
import { sortPeople } from '../householdOrder.js';
import { ctx } from '../ctx.js';
import { addDays, todayKey, fmt, fmtDateShort } from '../dates.js';

const isMe = (aid) => F.model()?.me === aid;
const nameOf = (aid) => (isMe(aid) ? 'You' : F.personOf(aid)?.name || 'Someone');
const others = () => sortPeople([...(F.model()?.people.values() || [])].filter((p) => !p.me));
const allowed = (aid) => awayOn() && !!F.personOf(aid) && (isMe(aid) || F.isOwner());
export const canSetAway = () => awayOn() && F.isOwner() && others().length > 0;
/** Where a person's away questions start: the first one, or "are they back?" while they're away. */
export const awayStep = (aid) => ({ id: awayOf(aid) ? 'awayNow' : 'until', aid });
export const myAwayPick = () => { const me = F.model()?.me; return awayOn() && me && { label: 'I’ll be away', icon: 'moon', small: awayText(me) || 'For a few days', to: awayStep(me) }; };

function pickDays(aid, then) {
  const today = todayKey(), cur = awayOf(aid);
  const input = (id, label, value) => h('input.input', { type: 'date', id, value, min: today, 'aria-label': label });
  const from = input('gd-from', 'From', cur && cur.start > today ? cur.start : today), to = input('gd-to', 'Until', cur?.end || addDays(today, 6));
  from.onchange = () => { if (to.value < from.value) to.value = from.value; };
  const status = h('p.form-error', { role: 'alert' });
  const sheet = openSheet({
    title: isMe(aid) ? 'When are you away?' : `When is ${nameOf(aid)} away?`,
    content: h('div', h('div.handoff-dates', h('label.field-label', { for: 'gd-from' }, 'From'), from, h('label.field-label', { for: 'gd-to' }, 'Until'), to), status),
    cancel: true, footer: [h('button.btn.primary', { type: 'button', onclick: () => {
      status.textContent = daysError(from.value, to.value) || (from.value < today ? 'Pick today or later.' : '');
      if (!status.textContent) { sheet.close(); then(from.value, to.value); }
    } }, 'Next')],
  });
}

/** The tasks step fills itself in once the person's tasks are read. */
function startTasks(go, aid, a, b) {
  const plan = { aid, a, b, rows: null, still: new Set(), habits: [], keep: new Set() };
  go({ id: 'still', plan });
  loadAway(aid).then((who) => { plan.who = who; plan.rows = who ? rowsFor(who, a, b) : []; plan.habits = who ? habitsFor(who, a, b) : []; plan.keep = new Set(plan.habits.filter((x) => !x.pause).map((x) => x.id)); }).catch(() => { plan.failed = true; }).finally(() => ctx.rerender());
}
async function save(plan, picked, jump) {
  if (plan.saving) return;
  plan.saving = true;
  try {
    await saveAway(plan.who, picked, plan.a, plan.b, plan.habits.filter((x) => !plan.keep.has(x.id)).map((x) => x.id));
    jump(isMe(plan.aid) ? null : { id: 'house' });
  } catch (e) { toast(e?.message || 'That didn’t work. Try again.', { force: true }); } finally { plan.saving = false; }
}
/** After the tasks and the habits: what happens to the tasks that are left. */
function goOn(plan, { go, jump }) {
  const open = plan.rows.filter((r) => !plan.still.has(r.id)), done = plan.rows.filter((r) => plan.still.has(r.id)).map((r) => ({ ...r, pick: 'leave' }));
  return open.length ? go({ id: 'rest', plan, open, queue: [], done }) : save(plan, done, jump);
}
const titles = (rows) => rows.map((r) => r.title).join(', ');
const spanLine = ({ a, b }) => (a === b ? fmtDateShort(a) : `${fmtDateShort(a)} to ${fmtDateShort(b)}`);
const kickerOf = (plan) => `${isMe(plan.aid) ? 'You’re' : `${nameOf(plan.aid)} is`} away ${spanLine(plan)}`;
function choiceLabel(o, rows, self) {
  if (rows.length === 1) return { label: optionLabel(o === 'skip' && rows[0].opts.includes('move') ? 'move' : o, rows[0], self) };
  if (o === 'grab') return { label: 'Anyone can take them' };
  if (o === 'ask') return { label: 'Ask an owner' };
  if (o === 'skip') return { label: 'Skip them', small: rows.some((r) => r.opts.includes('move')) ? `One-time tasks move to when ${self ? 'you’re' : 'they’re'} back` : null };
  return { who: o.slice(5), label: o.slice(5) === F.model().me ? 'I’ll do them' : `Give them to ${nameOf(o.slice(5))}` };
}

export const AWAY_SCREENS = {
  whoAway: () => (canSetAway() ? { tab: 'Away', title: 'Who’s away?', picks: others().map((p) => ({ label: p.name, who: p.aid, small: awayText(p.aid), to: awayStep(p.aid) })) } : null),
  awayNow({ aid }) {
    if (!allowed(aid) || !awayOf(aid)) return null;
    return {
      tab: nameOf(aid), who: aid, kicker: awayText(aid), title: isMe(aid) ? 'Are you back?' : `Is ${nameOf(aid)} back?`,
      picks: [
        { label: isMe(aid) ? 'I’m back' : `${nameOf(aid)} is back`, run: () => endAway(aid).catch(() => toast('That didn’t work. Try again.', { force: true })) },
        { label: 'Change the days', to: { id: 'until', aid } },
      ],
    };
  },
  until({ aid }) {
    if (!allowed(aid)) return null;
    const today = todayKey(), toSun = (7 - new Date(`${today}T12:00`).getDay()) % 7;
    const day = (label, n) => ({ label, small: fmt(addDays(today, n), { weekday: 'short', month: 'short', day: 'numeric' }), run: ({ go }) => startTasks(go, aid, today, addDays(today, n)) });
    return {
      tab: isMe(aid) ? 'Away' : nameOf(aid), who: aid, kicker: isMe(aid) ? 'You' : nameOf(aid), title: 'Away until when?',
      picks: [day('Just today', 0), day('Through tomorrow', 1), toSun > 1 && day('Through Sunday', toSun),
        { label: 'Other days', small: 'Pick the dates', run: ({ go }) => pickDays(aid, (a, b) => startTasks(go, aid, a, b)) }],
    };
  },
  still({ plan }) {
    const { aid, rows, still } = plan, self = isMe(aid), name = nameOf(aid);
    if (!allowed(aid)) return null;
    const base = { tab: 'Tasks', who: aid, kicker: kickerOf(plan) };
    if (plan.failed) return { ...base, title: 'The tasks couldn’t be loaded', say: 'Go back and try again.' };
    if (!rows) return { ...base, title: self ? 'Getting your tasks…' : `Getting ${name}’s tasks…` };
    const missing = !self && !plan.who?.pid ? `${name}’s own tasks couldn’t be loaded, so only household tasks are here.` : null;
    const open = rows.filter((r) => !still.has(r.id));
    const habits = plan.habits.length > 0;
    const next = { label: open.length && !still.size ? 'None of them' : open.length || habits ? 'Next' : 'Save', run: (nav) => (habits ? nav.go({ id: 'awayHabits', plan }) : goOn(plan, nav)) };
    if (!rows.length) return { ...base, title: 'No tasks to sort out', say: missing || (self ? 'None of your tasks are due on those days.' : `None of ${name}’s tasks are due on those days.`), next };
    return {
      ...base, title: self ? 'Which can you still do?' : `Which can ${name} still do?`, say: missing || (self ? 'Tap the ones you can do while away.' : 'Tap the ones they can do while away.'), next,
      picks: rows.map((r) => ({
        label: r.title, on: still.has(r.id), small: still.has(r.id) ? 'Can still do it' : r.days.length === 1 ? fmtDateShort(r.days[0]) : `${r.days.length} days`,
        run: () => { if (!still.delete(r.id)) still.add(r.id); ctx.rerender(); },
      })),
    };
  },
  awayHabits({ plan }) {
    const { aid, habits, keep } = plan, self = isMe(aid), open = plan.rows.some((r) => !plan.still.has(r.id));
    if (!allowed(aid)) return null;
    return {
      tab: 'Habits', who: aid, kicker: kickerOf(plan), title: self ? 'Which habits will you keep up?' : `Which habits will ${nameOf(aid)} keep up?`,
      say: self ? 'Tap the ones you’ll keep. The rest pause, and their streaks wait for you.' : 'Tap the ones they’ll keep. The rest pause, and their streaks wait.',
      picks: habits.map((x) => ({ label: x.name, on: keep.has(x.id), small: keep.has(x.id) ? 'Keeping it up' : 'Paused', run: () => { if (!keep.delete(x.id)) keep.add(x.id); ctx.rerender(); } })),
      next: { label: open ? (keep.size ? 'Next' : 'Pause them all') : 'Save', run: (nav) => goOn(plan, nav) },
    };
  },
  rest({ plan, open, queue, done, again }) {
    if (!allowed(plan.aid)) return null;
    const self = isMe(plan.aid), one = open.length === 1;
    const choose = (o) => ({ go, jump }) => {
      const r = takeChoice(open, o), all = [...done, ...r.done];
      const ask = r.left.length ? r.left : queue[0];
      return ask ? go({ id: 'rest', plan, open: ask, queue: r.left.length ? queue : queue.slice(1), done: all, again: r.left.length > 0 }) : save(plan, all, jump);
    };
    return {
      tab: one ? open[0].title : 'The rest', who: plan.aid, kicker: again ? 'That doesn’t work for every task' : kickerOf(plan),
      title: one ? `What about ${open[0].title}?` : `What about ${done.length ? 'the other' : 'these'} ${open.length}?`, say: one ? null : titles(open),
      picks: restChoices(open).map((o) => ({ ...choiceLabel(o, open, self), run: choose(o) })),
      links: [!one && { label: 'Choose one at a time', small: 'An answer for each task', icon: 'list', run: ({ go }) => go({ id: 'rest', plan, open: [open[0]], queue: [...open.slice(1).map((r) => [r]), ...queue], done }) }],
    };
  },
};
