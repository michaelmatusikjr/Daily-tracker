// Guide: upcoming tasks, yours, the household's or both. Days and single tasks open the cards in tasks.js.
import { ctx } from '../ctx.js';
import { getExternal, getState, normalize } from '../store.js';
import * as F from '../family.js';
import * as HH from '../household.js';
import { isRecurring, recurrenceLabel } from '../logic.js';
import { fmt, fmtTime, todayKey, weekdayLabels } from '../dates.js';
import { sortPeople } from '../householdOrder.js';
import { openFamilyDetails } from '../familyDetails.js';
import { openDay } from './their.js';
import { askDay } from './tasks.js';
import { byDay, familyAhead, ownAhead } from './aheadLogic.js';
import { recordList } from './list.js';

const FRESH_MS = 60000;
const TITLE = { mine: 'My upcoming tasks', theirs: 'My household’s upcoming tasks', both: 'Mine and my household’s upcoming tasks' };
const day = (k) => fmt(k, { weekday: 'short', month: 'short', day: 'numeric', ...(k.slice(0, 4) === todayKey().slice(0, 4) ? {} : { year: 'numeric' }) });
const others = () => (getExternal() ? [] : sortPeople([...(F.model()?.people.values() || [])].filter((p) => !p.me)));
const soleOther = (e, me) => { const l = e.mode === 'rotate' ? [e.turn] : e.who; return l.length === 1 && l[0] !== me ? l[0] : null; };
const nameOf = (aid, me) => (aid === me ? 'You' : F.personOf(aid)?.name || 'Someone');

/** Other people's own tasks, for owners, from this phone's copy. Kept on the step so that a change made meanwhile shows on return. */
function theirOwn(step) {
  if (!F.isOwner()) return [];
  if (!step.own || Date.now() - step.own.at > FRESH_MS) {
    const was = step.own?.list, own = step.own = { at: Date.now(), list: was || null };
    HH.tabProfiles().catch(() => []).then((all) => { own.list = all.map((p) => { try { return { aid: p.aid, pid: p.pid, st: normalize(JSON.parse(JSON.stringify(p.data))) }; } catch { return null; } }).filter(Boolean); ctx.rerender(); });
  }
  return step.own.list;
}
function familyRows(whose, today) {
  const m = F.model(), ex = getExternal(), days = new Map();
  if (!m) return [];
  const entryOn = (id, k) => {
    if (!days.has(k)) { const d = F.dayEntries(k, ex?.aid); days.set(k, new Map([...d.mine, ...d.group].map((e) => [e.id, e]))); }
    return days.get(k).get(id) || null;
  };
  const me = ex?.aid || m.me, who = (e) => (e.mode === 'rotate' ? [e.turn] : [...e.who].sort((a, b) => (b === m.me) - (a === m.me))).map((a) => nameOf(a, m.me)).join(', ');
  return familyAhead([...m.items.values()].filter((it) => it.kind === 'task'), today, whose, me, entryOn)
    .map(({ e, k }) => ({ t: e.item, k, who: whose === 'mine' ? 'Household' : who(e), aid: whose !== 'mine' && soleOther(e, m.me), run: () => openFamilyDetails(e) }));
}
function upcoming(step, whose, go) {
  const today = todayKey(), st = getState(), rows = [], ppl = whose === 'mine' ? [] : others();
  if (whose !== 'theirs') rows.push(...ownAhead(st, today).map(({ t, k }) => ({ t, k, who: whose === 'both' ? 'You' : null, run: () => go({ id: 'ahead', task: t.id, k, tab: t.title }) })));
  rows.push(...familyRows(whose, today));
  const own = ppl.length ? theirOwn(step) : [];
  for (const p of own || []) {
    if (!ppl.some((x) => x.aid === p.aid)) continue;
    rows.push(...ownAhead(p.st, today).map(({ t, k }) => ({ t, k, who: nameOf(p.aid), aid: p.aid, run: async () => { step.own = null; if (await openDay(p.aid, p.pid)) go({ id: 'ahead', task: t.id, k, tab: t.title }); } })));
  }
  const list = byDay(rows.map((x) => ({ ...x, label: x.t.title, time: x.t.time && x.t.time !== '23:59' ? x.t.time : null })));
  return {
    say: own === null ? 'Getting everyone’s tasks…' : list.some((x) => isRecurring(x.t)) ? 'A repeating task shows only its next time.' : null,
    list: recordList(step, list.map((x) => ({ label: x.label, value: day(x.k), who: x.aid, run: x.run,
      small: [x.time && fmtTime(x.time, st.settings.timeFormat), isRecurring(x.t) && recurrenceLabel(x.t, weekdayLabels('short')), x.who].filter(Boolean).join(' · ') }))),
  };
}
const oneDay = { label: 'Look at one day', small: 'Everything on it, habits too', icon: 'calendar', run: ({ go }) => askDay((k) => go({ id: 'day', k })) };

export const AHEAD_SCREENS = {
  /** Whose tasks. Without anyone else at home, or on someone else's day, there is only one answer. */
  coming(step, _needs, go) {
    const ppl = others(), ex = getExternal();
    if (!ppl.length) return { tab: 'Coming up', title: ex ? `${nameOf(ex.aid)}’s upcoming tasks` : TITLE.mine, ...upcoming(step, 'mine', go), links: [oneDay] };
    const names = ppl.length > 3 ? `${ppl.length} people` : ppl.map((p) => p.name).join(', ');
    return {
      tab: 'Coming up', title: 'Whose upcoming tasks?',
      picks: [['mine', 'My upcoming tasks', 'Household ones for you too', 'Mine'], ['theirs', 'My household’s upcoming tasks', names, 'Household'], ['both', 'Mine and my household’s', 'All of them together', 'Everyone']]
        .map(([whose, label, small, tab]) => ({ label, small, to: { id: 'upcoming', whose, tab } })),
      links: [oneDay],
    };
  },
  upcoming: (step, _needs, go) => (others().length || step.whose === 'mine' ? { tab: step.tab, title: TITLE[step.whose], ...upcoming(step, step.whose, go) } : null),
};
