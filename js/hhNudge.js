// Household nudges.
import { h, openSheet, toast, choose } from './ui.js';
import * as F from './family.js';
import * as W from './watch.js';
import { sortPeople } from './householdOrder.js';
import { personAvatar } from './assignUi.js';
import { todayKey } from './dates.js';

function nudgeLink(r, aid) {
  return r && nudgeEntitled(r).has(aid) ? W.familyItemLink(r.id, r.k) : null;
}
/** Who may be told what an item is (M2): owners, the item's person, and for shared items every assignee (everyone when open). */
function nudgeEntitled(r) {
  const m = F.model();
  const out = new Set([...m.owners]);
  const e = r.family;
  for (const a of e.who) out.add(a);
  if (e.turn) out.add(e.turn);
  for (const a of m.people.keys()) if (F.helps(e, a) || F.isHousehold(e)) out.add(a); // a household item: everyone sees it
  return out;
}
function nudgeDefaults(r) {
  const m = F.model();
  const e = r.family;
  if (e.done && e.mode !== 'everyone') return [];
  if (e.mode === 'rotate') return e.turn && e.turn !== m.me ? [e.turn] : []; // Take turns: only whose turn it is
  return e.who.filter((a) => a !== m.me && !e.doneBy.includes(a));
}
/** Whether an owner's details sheet offers Nudge: someone else still has it to do that day (today or earlier). */
export function canNudge(e) {
  const m = F.model();
  if (!m || m.role !== 'owner' || !W.available() || !e.date || e.date > todayKey()) return false;
  const live = F.entryById(e.id, e.date); // the sheet may hold an older copy
  if (!live) return false;
  if (live.mode === 'everyone' || live.mode === 'rotate') return nudgeDefaults({ family: live }).length > 0;
  return !live.done && [...m.people.keys()].some((a) => a !== m.me && (live.who.includes(a) || F.helps(live, a)));
}
/** The picker from an entry (the details sheet) instead of a row. */
export const nudgeFor = (e) => openNudgePicker({ id: e.id, k: e.date, title: e.kind === 'task' ? e.item.title : e.item.name, family: F.entryById(e.id, e.date) || e });
export async function sendNudges(people, item) {
  let res = await W.nudgeMany(people.map((p) => ({ aid: p.aid, name: p.name })), item);
  const recent = res.filter((x) => x.status === 'recent');
  if (recent.length) {
    const again = await choose('Nudge again?', recent.map((x) => `${nudgerName(x.by)} just nudged ${x.name} to “${item.title}” less than 2 minutes ago.`).join('\n'),
      [{ value: true, label: 'Nudge anyway', style: 'primary' }, { value: false, label: 'Dismiss', style: 'ghost' }]);
    res = res.filter((x) => x.status !== 'recent');
    if (again) res = res.concat(await W.nudgeMany(recent.map((x) => ({ aid: x.aid, name: x.name })), item, { force: true }));
  }
  if (res.length) toast(nudgeSummary(res), { force: true });
}
export function openNudgePicker(r) {
  const m = F.model();
  if (!m) return null;
  const pre = new Set(nudgeDefaults(r));
  const ent = nudgeEntitled(r);
  const people = sortPeople([...m.people.values()]).filter((p) => !p.me && ent.has(p.aid));
  const checked = new Map(people.map((p) => [p.aid, pre.has(p.aid)]));
  const rows = people.map((p) => h('label.hh-choose-row.hh-nudge-row', { dataset: { aid: p.aid } },
    h('input', { type: 'checkbox', checked: checked.get(p.aid), 'aria-label': `Nudge ${p.name}`, onchange: (e) => { checked.set(p.aid, e.target.checked); sync(); } }),
    h('span.hh-who', { 'aria-hidden': 'true' }, personAvatar(p, 36)), h('span.hh-choose-name', p.name)));
  const send = h('button.btn.primary', { type: 'button', id: 'hh-nudge-send', onclick: async () => {
    const picked = people.filter((p) => checked.get(p.aid));
    if (!picked.length) return;
    send.disabled = true;
    sheet.close();
    const item = { id: r.id, title: r.title, url: (aid) => nudgeLink(r, aid) };
    await sendNudges(picked, item);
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
function nudgerName(aid) {
  if (aid && aid === F.model()?.me) return 'You';
  return (aid && F.personOf(aid)?.name) || 'Another owner';
}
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
