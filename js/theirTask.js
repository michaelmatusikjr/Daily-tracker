// Someone's own task on an owner's device: its details, from this device's copy, over whatever is open.
import { h, openSheet, toast } from './ui.js';
import { icon } from './icons.js';
import { ctx } from './ctx.js';
import { getExternal, getState } from './store.js';
import * as F from './family.js';
import * as HH from './household.js';
import * as W from './watch.js';
import { syncNow } from './sync.js';
import { refused } from './freshGate.js';
import { isTaskDone, isRecurring, isPerWeek, weekLines, recurrenceLabel } from './logic.js';
import { finishedOf, unfinishIn, whenWords } from './finish.js';
import { lastSection, ownDone } from './lastDone.js';
import { personAvatar } from './assignUi.js';
import { fmtDateLong, fmtDateShort, todayKey, weekdayLabels } from './dates.js';
import { timeRange } from './views/widgets.js';
import { linkify } from './taskView.js';
import { handOffsOf, handOffSection } from './famHandOff.js';
import { openThanks } from './thanks.js';
import { sendNudges } from './hhNudge.js';

/** ref: { aid, pid, id, k }. → { ref, data, t, k, done, when } or null. A day finished late is on its copy. */
export async function readTheir(ref) {
  const data = (await HH.tabProfiles().catch(() => [])).find((x) => x.aid === ref.aid && x.pid === ref.pid)?.data;
  return data ? theirIn(data, ref) : null;
}
export function theirIn(data, ref) {
  let t = data.tasks.find((x) => x.id === ref.id), { k } = ref;
  const copy = !(t && isTaskDone(t, k)) && data.tasks.find((x) => x.done && x.lateOf?.id === ref.id && x.lateOf.date === k);
  if (copy) { t = copy; k = copy.date; }
  if (!t) return null;
  const done = isTaskDone(t, k) || (!isRecurring(t) && !!t.done);
  return { ref, data, t, k, done, when: done ? finishedOf(t, k)?.when || null : null };
}
export function thankTheir(x) {
  const at = x.when?.at || Date.now(), { aid, pid } = x.ref;
  openThanks([{ key: `${x.t.id}|${x.k}|${aid}`, id: x.t.id, k: x.k, aid, name: F.personOf(aid)?.name || 'Someone', title: x.t.title, at, url: W.ownItemLink('task', pid, x.t.id, x.k), sentUrl: W.personalItemLink(aid, pid, 'task', x.t.id, x.k) }]);
}
/** → where the task is open again, or null. `after`: runs once it is stored, and again after Undo. */
export async function reopenTheir(x, after = () => {}) {
  if (refused()) return null;
  const { aid, pid } = x.ref;
  let back = null;
  const edit = async (fn) => { const ok = await HH.editProfileData(aid, pid, fn).catch(() => false); if (!ok) toast('That couldn’t be saved. Sync once and try again.', { force: true }); return ok; };
  if (!(await edit((s) => { back = unfinishIn(s, x.t.id, x.k, Date.now()); })) || !back) return null;
  after({ ...x.ref, id: back.id, k: back.k });
  toast(`“${x.t.title}” is marked incomplete.`, { force: true, action: 'Undo', onAction: async () => { if (!refused() && await edit(back.undo)) after({ ...x.ref, id: x.t.id, k: x.k }); } });
  return back;
}

function parts(x, act) {
  const { t, k, done, when, data } = x, today = todayKey(), fmt = getState().settings.timeFormat, rec = isRecurring(t);
  const p = F.personOf(x.ref.aid), name = p?.name || 'Someone', due = t.lateOf?.date || (rec ? k : t.date);
  const line = (ic, text) => h('div.tv-line', icon(ic, { size: 16 }), h('span', text));
  const cat = t.category ? data.categories?.find((c) => c.id === t.category) : null;
  const late = done && when && when.day > due && !isPerWeek(t), words = when && whenWords(when, today, fmt);
  const btn = (cls, id, ic, label, run) => h(`button.btn.block.${cls}`, { type: 'button', id, onclick: run }, icon(ic, { size: 18 }), label);
  return h('div.task-view.their-task', [
    h(`div.tv-state${done ? '.done' : ''}`, done ? icon('check', { size: 14 }) : null, done ? 'Done' : 'Not done'),
    done ? h('section.tv-section.fd-done', { 'aria-label': 'Who did it' }, h('h3.tv-head', 'Completed'), h('ul.fd-done-list',
      h('li.fd-done-row', p ? personAvatar(p, 28) : null, h('span.fd-done-name', name), h('span.meta', [words ? words[0].toUpperCase() + words.slice(1) : 'Done', late ? `due ${fmtDateShort(due)}` : ''].filter(Boolean).join(' · '))))) : null,
    done && W.available() ? btn('primary', 'tt-thanks', 'sparkles', 'Say thank you', act.thank) : null,
    done ? btn('secondary', 'tt-reopen', 'undo', 'Mark incomplete', act.reopen) : W.available() && k <= today ? btn('primary', 'tt-nudge', 'bell', `Nudge ${name}`, act.nudge) : null,
    h('section.tv-section', { 'aria-label': 'Details' }, h('h3.tv-head', 'Details'),
      line('user', `${name}’s own task`),
      line('calendar', `Due ${fmtDateLong(due)}`),
      t.time ? line('clock', timeRange(t, fmt)) : t.duration ? line('clock', `About ${t.duration} min`) : null,
      rec ? line('repeat', recurrenceLabel(t, weekdayLabels('short'))) : null,
      isPerWeek(t) ? line('stats', weekLines(t, k, (d) => !!t.doneDates?.[d]).join('. ')) : null,
      cat ? line('tag', cat.name) : null),
    t.notes ? h('section.tv-section', { 'aria-label': 'Notes' }, h('h3.tv-head', 'Notes'), h('p.tv-notes', linkify(t.notes))) : null,
    lastSection(ownDone(data.tasks, t)),
    handOffSection(handOffsOf(t.id, { day: k, who: [x.ref.aid], recurring: rec, done }), rec),
    document.body.classList.contains('guide-on') ? null : btn('secondary', 'tt-day', 'eye', `Open ${name}’s day`, act.day), // the Guide's own card has it
  ].filter(Boolean));
}

/** Up at once from this device's copy; a check-off the notification told of can still be on its way. */
export function openTheirTask(ref, { onReopen = () => {} } = {}) {
  const body = h('div', h('p.muted', { role: 'status' }, 'Getting it…'));
  if (getExternal()) HH.closeProfile(); // an open day takes its edits itself
  let sig = '', closed = false, synced = false;
  const draw = async () => {
    const x = await readTheir(ref);
    if (closed) return;
    const next = JSON.stringify(x ? [ref, x.t, x.k] : [ref, synced]);
    if (next === sig) return;
    sig = next;
    const had = body.contains(document.activeElement);
    sheet.panel.querySelector('.sheet-title').textContent = x?.t.title || 'Task details';
    body.replaceChildren(x ? parts(x, {
      thank: () => thankTheir(x),
      reopen: () => reopenTheir(x, (to) => { ref = to; draw(); onReopen(to); }),
      nudge: () => sendNudges([F.personOf(ref.aid)], { id: x.t.id, title: x.t.title, url: W.ownItemLink('task', ref.pid, x.t.id, x.k) }),
      day: () => { sheet.close(); openInDay(ref.aid, ref.pid, x.t.id, x.k); },
    }) : h('p.muted', { role: 'status' }, synced ? 'That task isn’t here. It may have been deleted, or it hasn’t reached this device yet.' : 'Getting it…'));
    if (had) sheet.panel.focus({ preventScroll: true });
  };
  const off = HH.onChange(() => draw());
  const sheet = openSheet({ title: 'Task details', content: body, cls: 'task-view-sheet', onClose: () => { closed = true; off?.(); } });
  draw();
  Promise.race([syncNow().catch(() => false), new Promise((r) => setTimeout(r, 6000))]).then(() => { synced = true; draw(); });
  return sheet;
}
async function openInDay(aid, pid, id, k) {
  if (!(await HH.openProfile(aid, pid))) { toast('Couldn’t open that person’s day yet. Sync once and try again.', { force: true }); return; }
  ctx.setDate(k);
  setTimeout(() => import('./taskView.js').then((m) => m.openTaskView(id, k)), 250);
}
