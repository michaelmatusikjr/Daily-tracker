// Household habits counted with a person's own (js/houseHabits.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inGap, isOver, othersPast, peopleThen, sharedFrom, spansFor, withHouseHabits } from '../../js/houseHabits.js';
import { pulse, periodRange } from '../../js/pulseLogic.js';
import { setWeekStartDay } from '../../js/dates.js';

setWeekStartDay(0);
const T = '2026-12-31'; // a Thursday
const fields = { name: 'Walk', goal: { type: 'check', target: 1 }, schedule: { type: 'daily', days: [] }, createdAt: '2026-12-27' };
const home = (mode, who, done, o = {}) => ({ items: new Map([['w', { id: 'w', kind: 'habit', mode, who, fields, ...o }], ['t', { id: 't', kind: 'task', mode, who, fields }]]), done: new Map([['w', new Map(done)]]) });
const mine = { settings: {}, tasks: [], habits: [], logs: {}, workouts: [] };
const num = (m, aid) => { const st = withHouseHabits(mine, m, aid), h = pulse(st, periodRange('week', st, T), T).habits; return [h.done, h.total]; };

test('an everyone habit counts each person’s own check-offs, and tasks stay out', () => {
  const m = home('everyone', ['a', 'b'], [['2026-12-27', { per: { a: { n: 1 }, b: { n: 1 } } }], ['2026-12-28', { per: { a: { n: 1 } } }]]);
  assert.deepEqual(num(m, 'a'), [2, 4]);
  assert.deepEqual(num(m, 'b'), [1, 4]);
  assert.equal(withHouseHabits(mine, m, 'a').habits.length, 1);
});
test('made one person’s own: the others’ days stay, and end the day after they last did it', () => {
  const m = home('anyone', ['a', 'b', 'c'], []), it = m.items.get('w'), ticks = { a: [T], b: ['2026-12-28', T] }, kept = othersPast(it, 'a', T, (x) => ticks[x] || []);
  assert.deepEqual(kept, { who: ['b', 'c'], since: {}, gaps: { b: [{ from: '2027-01-01' }], c: [{ from: T }] } });
  const now = { ...it, ...kept };
  assert.deepEqual([isOver(it), isOver(now), peopleThen(m, now, T).length, peopleThen(m, now, '2027-01-01').length], [false, true, 2, 0]);
  assert.equal(othersPast(it, 'a', T, (x) => (x === 'a' ? [T] : [])), null);
});
test('a day before anyone joined still shows; one before only some joined is for the others', () => {
  const on = (joinA) => { const m = { ...home('everyone', ['a', 'b'], [['2026-12-27', { per: { a: { n: 1 } } }]]), people: new Map([['a', { joined: joinA }], ['b', { joined: T }]]) }; return ['2026-12-27', '2026-12-30', T].map((k) => peopleThen(m, m.items.get('w'), k).join('')); };
  assert.deepEqual([on(T), on('2026-12-29')], [['ab', 'ab', 'ab'], ['ab', 'a', 'ab']]);
});
test('someone who isn’t on it, or has no household, keeps their own numbers', () => {
  assert.equal(withHouseHabits(mine, home('everyone', ['b'], []), 'a'), mine);
  assert.equal(withHouseHabits(mine, null, 'a'), mine);
});
test('a day someone sits out isn’t counted against them', () => {
  const m = home('everyone', ['a', 'b'], [['2026-12-28', { per: {}, off: new Set(['a']) }]]);
  assert.deepEqual([num(m, 'a')[1], num(m, 'b')[1]], [3, 4]);
});

// ---------- taken off and put back ----------
const no = () => false;
const older = { ...fields, createdAt: '2026-12-01' };
test('someone put back keeps their misses, and the days they were off count neither way', () => {
  const it = { who: ['a', 'b'], since: { a: '2026-12-10' } };
  const off = spansFor(it, ['b'], '2026-12-20', '2026-12-20', no);
  assert.deepEqual(off, { since: { a: '2026-12-10' }, gaps: { a: [{ from: '2026-12-20' }] } });
  const back = spansFor({ who: ['b'], ...off }, ['a', 'b'], '2026-12-25', '2026-12-25', no);
  assert.deepEqual(back, { since: { a: '2026-12-10' }, gaps: { a: [{ from: '2026-12-20', to: '2026-12-25' }] } });
  assert.deepEqual(['2026-12-19', '2026-12-20', '2026-12-24', '2026-12-25'].map((k) => inGap(back, 'a', k)), [false, true, true, false]);
  const done = [['2026-12-12', { per: { a: { n: 1 } } }], ['2026-12-26', { per: { a: { n: 1 } } }]];
  const m = (who, x) => home('everyone', who, done, { fields: older, ...x });
  const count = (mm) => { const st = withHouseHabits(mine, mm, 'a'); return pulse(st, periodRange('month', st, T), T).habits; };
  const h = count(m(['a', 'b'], back));
  assert.deepEqual([h.done, h.total], [2, 16]); // Dec 10-19 and 25-30: today isn't over
  const away = count(m(['b'], off));
  assert.deepEqual([away.done, away.total, away.rows[0].hb.archived], [1, 10, true]);
});
test('off and back the same day changes nothing; a check-off that day still counts; someone new starts now', () => {
  const it = { who: ['a', 'b'] };
  const off = spansFor(it, ['b'], T, T, no);
  assert.deepEqual(spansFor({ who: ['b'], ...off }, ['a', 'b'], '2027-01-01', T, no), {});
  assert.deepEqual(spansFor(it, ['b'], T, T, () => true).gaps, { a: [{ from: '2027-01-01' }] });
  assert.deepEqual(spansFor(it, ['a', 'b', 'c'], T, T, no), { since: { c: T } });
  assert.deepEqual(spansFor({ who: ['a', 'b'], since: { a: T } }, ['b'], T, T, no), {}); // added and taken off again
});
test('nothing done on the days off counts for them, and one person’s check-off isn’t another’s', () => {
  const gaps = { a: [{ from: '2026-12-28' }] }, any = [['2026-12-27', { any: { n: 1, by: 'b' }, per: {} }], ['2026-12-29', { any: { n: 1, by: 'b' }, per: {} }]];
  assert.deepEqual(Object.keys(withHouseHabits(mine, home('anyone', ['b'], any, { gaps }), 'a').logs.w), ['2026-12-27']);
  const only = [['2026-12-26', { only: { n: 1, by: 'b', target: 'b', did: 'a' }, per: {} }], ['2026-12-27', { only: { n: 1, by: 'b', target: 'b' }, per: {} }]];
  assert.deepEqual(Object.keys(withHouseHabits(mine, home('only', ['b'], only, { gaps, fields: older }), 'a').logs.w), ['2026-12-26']);
});

// ---------- whose past days ----------
test('a past day belongs to who was on the habit then', () => {
  const m = { people: new Map([['a', {}], ['b', {}]]), ...home('everyone', ['b'], [['2026-12-28', { per: { a: { n: 1 } } }]], { since: { b: '2026-12-30' }, gaps: { a: [{ from: '2026-12-30' }] } }) };
  const it = m.items.get('w');
  assert.deepEqual(peopleThen(m, it, '2026-12-28'), ['a']);
  assert.deepEqual(peopleThen(m, it, '2026-12-30'), ['b']);
});
test('a shared habit is found by its link, whatever it is called now', () => {
  const own = { id: 'o', name: 'Stroll', archived: true, createdAt: '2026-06-01', goal: fields.goal, schedule: fields.schedule, updatedAt: 1, sharedAs: 'w' };
  const st = { ...mine, habits: [own], logs: { o: { '2026-06-02': 1 } } }, m = home('everyone', ['a'], []);
  assert.equal(sharedFrom(st, m.items.get('w')), own);
  assert.equal(withHouseHabits(st, m, 'a').logs.w['2026-06-02'], 1);
  // Check-offs that went along count only as the household has them now.
  const cut = { ...st, habits: [{ ...own, carriedFrom: '2026-06-03' }], logs: { o: { '2026-06-02': 1, '2026-06-03': 1 } } };
  assert.deepEqual(withHouseHabits(cut, m, 'a').logs.w, { '2026-06-02': 1 });
  assert.equal(sharedFrom({ habits: [{ ...own, sharedAs: 'x' }] }, m.items.get('w')), undefined);
});
