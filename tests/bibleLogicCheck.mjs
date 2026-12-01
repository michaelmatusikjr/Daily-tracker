// Node checks for js/bibleLogic.js (backlog #75): the behind / catch-up maths from the backlog example. Run: node tests/bibleLogicCheck.mjs
import { planLength, expandLegacyTicks, passagesOf, isDayComplete, planStatus, toggleReading, dayTicks, cursorDay, doneDates, looksLikeBibleReading, behindText, PLAN_DAYS, readingsOf } from '../js/bibleLogic.js';
let failed = 0;
const ok = (c, m) => { if (!c) { failed++; console.log('FAIL: ' + m); } };
const B = { plan: 'canonical', start: '2027-01-04', mode: 'plan' };
const MON = '2027-01-04', TUE = '2027-01-05', WED = '2027-01-06';
const readDay = (prog, n, k) => { let p = prog; readingsOf(B.plan, n).forEach((_, i) => { if (!dayTicks(p, B.plan, n)[i]) p = toggleReading(p, B.plan, n, i, k); }); return p; };

let p = {};
let s = planStatus(B, p, MON);
ok(s.delta === 0 && s.cursor === 1 && !s.done, 'start day on time');
ok(s.endDate === '2028-01-03', 'end date is start + 364 (got ' + s.endDate + ')');
p = readDay(p, 1, MON);
s = planStatus(B, p, MON);
ok(s.done && s.delta === 0 && s.completed === 1, 'read on time: not behind');
// Miss Monday. Tuesday morning: day 1 still shows, 1 day behind, end moves out.
p = {};
s = planStatus(B, p, TUE);
ok(s.cursor === 1 && s.delta === 1 && behindText(s.delta) === '1 day behind' && s.endDate === '2028-01-04', 'missed a day: 1 day behind, end moves out one day');
// Tuesday: read day 1 -> habit done (plan mode), still 1 day behind.
p = readDay(p, 1, TUE);
s = planStatus(B, p, TUE);
ok(s.done && s.delta === 1 && s.cursor === 2, 'Tuesday reads Monday’s readings: done, 1 day behind');
ok(doneDates(p, B.plan, 'plan').has(TUE) && !doneDates(p, B.plan, 'plan').has(MON), 'Monday stays missed (only Tuesday counts)');
// Both days on Tuesday: caught up.
p = readDay(p, 2, TUE);
s = planStatus(B, p, TUE);
ok(s.done && s.delta === 0 && s.cursor === 3 && s.endDate === '2028-01-03', 'both days read: caught up, end date back');
ok(!doneDates(p, B.plan, 'plan').has(MON), 'the missed day stays missed after catching up');
s = planStatus(B, p, WED);
ok(s.delta === 0 && s.cursor === 3, 'next day is on time');
// A whole next day read early moves the end date left one day.
p = readDay({}, 1, MON); p = readDay(p, 2, MON);
s = planStatus(B, p, MON);
ok(s.delta === -1 && s.ahead === 1 && s.endDate === '2028-01-02' && s.cursor === 3, 'a whole extra day: end date one day earlier');
// Partial days need a plan day with 2+ readings: use the chronological plan (many such days).
{
  const C = { plan: 'chronological', start: '2027-01-04', mode: 'plan' };
  const multi = []; for (let n = 1; n <= PLAN_DAYS; n++) if (readingsOf(C.plan, n).length >= 2) multi.push(n);
  const m = multi[0], m2 = multi.find((n) => n > m + 1);
  const K = '2027-02-20'; const startFor = (S) => { const d = new Date(2027, 1, 20 - (S - 1), 12); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const B2 = { ...C, start: startFor(m) }; // plan day m is scheduled for K
  const read = (prog, n, k) => { let q = prog; readingsOf(C.plan, n).forEach((_, i) => { if (!dayTicks(q, C.plan, n)[i]) q = toggleReading(q, C.plan, n, i, k); }); return q; };
  let q = {}; for (let n = 1; n < m; n++) q = read(q, n, '2027-02-01');
  // On time before reading; a partial of the day: not done in plan mode, end unchanged, ticks kept.
  ok(planStatus(B2, q, K).delta === 0, 'caught up before today’s reading');
  const part = toggleReading(q, C.plan, m, 0, K);
  const sp = planStatus(B2, part, K);
  ok(sp.delta === 0 && sp.cursor === m && !sp.done && dayTicks(part, C.plan, m).filter(Boolean).length === 1, 'partial day: same plan again with its ticked passages, end date unchanged');
  // Whole days ahead, plus a partial of a later day: the partial does not move the end date.
  let ahead = q; for (let n = m; n < m2; n++) ahead = read(ahead, n, K);
  const base = planStatus(B2, ahead, K);
  const withPartial = planStatus(B2, toggleReading(ahead, C.plan, m2, 0, K), K);
  ok(base.delta === m - (m2 - 1) && base.delta < 0, 'whole days read ahead move the end date left (delta ' + base.delta + ')');
  ok(withPartial.delta === base.delta && withPartial.endDate === base.endDate && withPartial.cursor === m2, 'full day plus a partial: only the whole days move the end date');
  void K;
}
// Modes.
{
  const Cm = { plan: 'chronological', start: MON };
  const day = 4; // two readings
  p = toggleReading({}, Cm.plan, day, 0, MON);
  ok(planStatus({ ...Cm, mode: 'plan' }, p, MON).done === false, 'plan mode: a partial day is not done');
  ok(planStatus({ ...Cm, mode: 'any' }, p, MON).done === true, 'any mode: any passage counts');
  ok(planStatus({ ...Cm, mode: 'any' }, p, MON).delta === planStatus({ ...Cm, mode: 'plan' }, p, MON).delta, 'a partial day moves the end date the same in both modes');
  ok(Object.keys(toggleReading(p, Cm.plan, day, 0, MON)).length === 0, 'tapping a ticked passage again clears it');
}
s = planStatus(B, {}, '2026-12-30');
ok(s.notStarted && s.delta === 0, 'before the start: not behind');
let all = {};
for (let n = 1; n <= PLAN_DAYS; n++) all = readDay(all, n, MON);
s = planStatus(B, all, WED);
ok(s.finished && s.delta === 0 && cursorDay(all, B.plan) === 366, 'all 365 days read: finished');
for (const n of ['Bible reading', 'Read the Bible', 'Bible', 'bible study', 'Daily Bible reading', 'Read my bible!']) ok(looksLikeBibleReading(n), 'detects ' + n);
for (const n of ['Read', 'Reading', 'Biblical studies', 'Bible school pickup', 'Water', '']) ok(!looksLikeBibleReading(n), 'does not detect ' + n);
// One row per chapter (#92).
{
  const rows = readingsOf('canonical', 1);
  ok(passagesOf('canonical', 1).length === 1 && rows.length === 3 && rows.every((r) => r.from === r.to && r.book === 'gen'), 'Gen 1–3 is three rows');
  let q = toggleReading({}, 'canonical', 1, 0, MON);
  ok(!isDayComplete(q, 'canonical', 1) && dayTicks(q, 'canonical', 1).filter(Boolean).length === 1, 'one chapter ticked: the day is not complete');
  q = toggleReading(toggleReading(q, 'canonical', 1, 1, MON), 'canonical', 1, 2, MON);
  ok(isDayComplete(q, 'canonical', 1), 'every chapter row ticked: the day is complete');
  const lg = expandLegacyTicks('canonical', 1, [MON]);
  ok(lg.length === 3 && lg.every((x) => x === MON), 'a ticked old passage ticks all its chapters');
  ok(expandLegacyTicks('canonical', 1, [null]).every((x) => x === null), 'an unticked old passage stays unticked');
  ok(expandLegacyTicks('canonical', 1, [MON, TUE]).length === 4 && expandLegacyTicks('canonical', 1, [MON, TUE])[3] === TUE, 'ticks beyond the plan day are kept, never cut');
  const again = expandLegacyTicks('canonical', 1, []);
  ok(again.length === 3, 'no ticks: just rows');
}
// A 90-day plan (Bible in 90 days): end date, behind, catch-up, reading ahead and finishing, with the 365-day behaviour unchanged.
{
  const N = { plan: 'days90', start: MON, mode: 'plan' };
  ok(planLength('days90') === 90 && planLength('canonical') === 365 && planLength('mcheyne') === 365 && PLAN_DAYS === 365, 'plan lengths');
  const rd = (prog, n, k) => { let q = prog; readingsOf(N.plan, n).forEach((_, i) => { if (!dayTicks(q, N.plan, n)[i]) q = toggleReading(q, N.plan, n, i, k); }); return q; };
  let q = {};
  let st = planStatus(N, q, MON);
  ok(st.delta === 0 && st.onTimeEnd === '2027-04-03' && st.endDate === '2027-04-03', 'days90 ends start + 89 (got ' + st.endDate + ')');
  st = planStatus(N, q, TUE);
  ok(st.delta === 1 && behindText(st.delta) === '1 day behind' && st.endDate === '2027-04-04', 'days90: a missed day = 1 day behind');
  q = rd(rd(q, 1, TUE), 2, TUE);
  st = planStatus(N, q, TUE);
  ok(st.delta === 0 && st.cursor === 3, 'days90: both days on Tuesday = caught up');
  q = rd({}, 1, MON); q = rd(q, 2, MON);
  st = planStatus(N, q, MON);
  ok(st.delta === -1 && st.ahead === 1 && st.endDate === '2027-04-02', 'days90: reading a day ahead moves the end one day earlier');
  // Read all 90 days over 90 calendar days: finished on day 90, never "behind", no day 91.
  let all90 = {}; for (let n = 1; n <= 90; n++) all90 = rd(all90, n, MON);
  st = planStatus(N, all90, '2027-04-03');
  ok(st.finished && st.cursor === 91 && st.completed === 90 && st.delta === 0 && st.behind === 0 && st.endDate === st.onTimeEnd, 'days90: finished after day 90');
  ok(cursorDay(all90, N.plan) === 91 && !isDayComplete(all90, N.plan, 91) && readingsOf(N.plan, 91).length === 0, 'days90: there is no day 91');
  st = planStatus(N, all90, '2027-06-30');
  ok(st.finished && st.delta === 0, 'days90: still finished long after the end');
  // A day on the last day of the plan: one before the end, not finished.
  let n89 = {}; for (let n = 1; n <= 89; n++) n89 = rd(n89, n, MON);
  st = planStatus(N, n89, '2027-04-03');
  ok(!st.finished && st.cursor === 90 && st.delta === 0, 'days90: day 90 still to read on its day = on time');
  // Ticks of a longer plan survive a switch: day 200 stays stored; it is simply not part of the 90-day plan.
  const kept = toggleReading({ 200: [MON] }, 'days90', 1, 0, MON);
  ok(kept[200] && kept[200][0] === MON && cursorDay(kept, 'days90') === 1, 'ticks beyond the plan length are kept and ignored');
}
console.log(failed ? `\n${failed} check(s) FAILED` : 'All Bible logic checks passed');
process.exit(failed ? 1 : 0);
