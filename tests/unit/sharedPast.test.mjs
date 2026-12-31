// A task or habit that changed lists counts each past day once (js/sharedPast.js, js/houseHabits.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ownRows, houseRows, weeksOf, byTask, tally } from '../../js/taskLog.js';
import { countOnce, dropTaken, hiddenDay, sharedTasks } from '../../js/sharedPast.js';
import { withHouseHabits } from '../../js/houseHabits.js';
import { score } from '../../js/logic.js';
import { copyFields } from '../../js/lendPlan.js';
import { tickDay } from '../../js/finish.js';
import { normalize } from '../../js/store/normalize.js';
import { setWeekStartDay } from '../../js/dates.js';

setWeekStartDay(0);
const T = '2026-12-31', from = '2026-12-01', at = (k, h = 18) => new Date(`${k}T${String(h).padStart(2, '0')}:00:00`).getTime();
const daily = { type: 'daily', days: [], interval: 2 }, NOW = at(T, 9);
const done = (...d) => ({ doneDates: Object.fromEntries(d.map((x) => [`2026-12-${x}`, true])), doneAt: Object.fromEntries(d.map((x) => [`2026-12-${x}`, at(`2026-12-${x}`)])) });
const task = (id, o = {}) => ({ id, title: 'Bed', date: '2026-12-26', recur: daily, doneDates: {}, exceptions: [], createdAt: 1, ...o });
const item = (id, o = {}, x = {}) => ({ id, kind: 'task', mode: 'anyone', who: ['a', 'b'], fields: { ...task(id), createdAt: NOW, ...o, id }, ...x });
const model = (items) => ({ me: 'a', role: 'owner', items: new Map(items.map((i) => [i.id, i])), done: new Map(), people: new Map([['a', {}], ['b', {}]]) });
const fx = (m, hist = []) => ({ hist, whoOn: (_m, it) => it.who, isHousehold: () => true, seriesOf: (id) => m.items.get(id)?.fields.series || id });
const rowsOf = (st, m, hist) => { const own = ownRows(st, 'a', from, T, T), house = houseRows(m, fx(m, hist), from, T, T); countOnce(own, house, sharedTasks(st, m)); return { rows: dropTaken([...own.rows, ...house.rows]), tracks: [...own.tracks, ...house.tracks] }; };
const list = (rows) => rows.map((r) => `${r.k.slice(8)} ${r.st} ${r.hh ? 'house' : 'own'}`).sort();
const hist = (id, ...d) => d.map((x) => ({ id, k: `2026-12-${x}`, aid: 'a', at: at(`2026-12-${x}`) }));

test('a shared task: each past day once, in one history, and the household’s from the day it was shared', () => {
  const own = task('own', { ...done('26', '28'), archived: true, archivedOn: '2026-12-30', updatedAt: NOW + 900 });
  const m = model([item('h')]), { rows } = rowsOf({ tasks: [own] }, m, hist('h', '26', '28', '30'));
  assert.deepEqual(list(rows), ['26 done own', '27 missed own', '28 done own', '29 missed own', '30 done house']);
  assert.deepEqual(byTask(rows, []).map((g) => [g.key, g.c.done, g.c.missed]), [['h', 3, 2]]);
});
test('a day skipped or finished late before sharing doesn’t come back as a miss', () => {
  const own = task('own', { ...done('26'), exceptions: ['2026-12-27'], archived: true, archivedOn: T, updatedAt: NOW + 900 });
  const late = task('late-own-2026-12-28', { recur: { type: 'none' }, date: '2026-12-29', done: true, completedAt: at('2026-12-29'), lateOf: { id: 'own', date: '2026-12-28' } });
  assert.deepEqual(list(rowsOf({ tasks: [own, late] }, model([item('h')]), hist('h', '26')).rows), ['26 done own', '28 late own', '29 missed own', '30 missed own']);
});
test('a renamed copy is still found by when it was made; two shared one after the other aren’t mixed up; another task stays apart', () => {
  const a = task('a1', { archived: true, archivedOn: T, updatedAt: NOW + 500 }), b = task('b1', { title: 'Dog', archived: true, archivedOn: T, updatedAt: NOW + 20500 }), other = task('c1', { title: 'Cat', archived: true, archivedOn: T, updatedAt: NOW + 9e6 });
  const s = sharedTasks({ tasks: [a, b, other] }, model([item('hb', { title: 'Walk the dog', createdAt: NOW + 20000 }), item('ha')]));
  assert.deepEqual([...s].map(([id, p]) => [id, p.t.id]), [['ha', 'a1'], ['hb', 'b1']]);
});
test('a task shared from today on keeps its past, and the household has none of it', () => {
  const own = task('own', { ...done('26'), archived: true, archivedOn: T, updatedAt: NOW + 900 });
  assert.equal(sharedTasks({ tasks: [own] }, model([item('h', { date: T })])).size, 0);
});
test('two shared within a minute: the one that starts anew takes no other item’s days', () => {
  const dish = task('d', { title: 'Dishes', archived: true, archivedOn: T, updatedAt: NOW + 500 }), gym = task('g', { title: 'Gym', ...done('31'), archived: true, archivedOn: '2027-01-01', updatedAt: NOW + 30500 });
  const m = model([item('hd', { title: 'Dishes' }), item('hg', { title: 'Gym', date: '2027-01-01', createdAt: NOW + 30000 })]);
  assert.deepEqual([...sharedTasks({ tasks: [gym, dish] }, m)].map(([id, p]) => [id, p.t.id]), [['hd', 'd']]);
});
test('shared with everyone: the others keep their own rows', () => {
  const bill = task('own', { recur: { type: 'none' }, date: '2026-12-30', done: true, completedAt: at('2026-12-30'), archived: true, archivedOn: T, updatedAt: NOW + 900 });
  const m = model([item('h', { recur: { type: 'none' }, date: '2026-12-30' }, { mode: 'everyone' })]);
  const { rows } = rowsOf({ tasks: [bill] }, m, [...hist('h', '30'), { id: 'h', k: '2026-12-30', aid: 'b', at: at('2026-12-30') }]);
  assert.deepEqual(rows.map((r) => [r.to, r.st, r.hh]), [['a', 'done', false], ['b', 'done', true]]);
});
test('on a past day of Today the household’s copy hides behind the own row', () => {
  const p = { t: task('own', { ...done('26'), archived: true, archivedOn: T }), cut: T };
  assert.deepEqual([hiddenDay(p, '2026-12-26', true), hiddenDay(p, '2026-12-27', false), hiddenDay(p, '2026-12-27', true), hiddenDay(p, T, false)], [true, true, false, false]);
});
test('a times-a-week task shared: one line a week', () => {
  const week = { type: 'perWeek', times: 2 }, own = task('own', { recur: week, date: '2026-12-13', ...done('14', '16', '21'), archived: true, archivedOn: '2026-12-29', updatedAt: NOW + 900 });
  const { tracks, rows } = rowsOf({ tasks: [own] }, model([item('h', { recur: week, date: '2026-12-13' })]), hist('h', '14', '16', '21', '29'));
  assert.deepEqual(weeksOf(tracks, from, T, T).map((w) => [w.from.slice(8), w.n, w.st, w.hh]), [['27', 1, 'now', true], ['20', 1, 'short', true], ['13', 2, 'hit', true]]);
  assert.equal(rows.length, 4);
});
test('a household task taken back: its check-offs aren’t repeated as deleted, and keep who did them', () => {
  const own = task('new', done('26', '27')), gone = [{ id: 'x', k: '2026-12-26', aid: 'b', at: at('2026-12-26'), deleted: true, title: 'Bed', kind: 'task' }, { id: 'y', k: '2026-12-27', aid: 'b', at: at('2026-12-27', 7), deleted: true, title: 'Rake', kind: 'task' }];
  const { rows } = rowsOf({ tasks: [own] }, model([]), gone);
  assert.deepEqual(rows.filter((r) => r.st === 'done').map((r) => [r.title, r.k.slice(8), r.by.join()]).sort(), [['Bed', '26', 'b'], ['Bed', '27', 'a'], ['Rake', '27', 'b']]);
});

test('a moved or handed-off day stays with its task, also one moved before copies kept the link', () => {
  const once = { type: 'none' }, plant = task('p', { exceptions: ['2026-12-28'], endsOn: '2026-12-28' }), copy = { ...copyFields(plant, 'p', ['2026-12-29'], true), id: 'c', done: true };
  assert.equal(copy.coverOf, 'p');
  assert.equal(normalize({ tasks: [{ ...copy }], habits: [], logs: {} }).tasks[0].coverOf, 'p');
  const old = task('o', { recur: once, date: '2026-12-30', done: true }), bill = task('bill', { title: 'Bill', recur: once, date: '2026-12-30', done: true }), run = [task('r', { title: 'Run', recur: { type: 'perWeek', times: 2 }, exceptions: ['2026-12-28'] }), task('r1', { title: 'Run', recur: once, date: '2026-12-30', done: true })];
  assert.equal(ownRows({ tasks: run }, 'a', from, T, T).rows[0].rec, false);
  assert.deepEqual(byTask(ownRows({ tasks: [plant, copy, old, bill] }, 'a', from, T, T).rows, []).map((g) => [g.key, g.c.done, g.item?.id]), [['p', 2, 'p'], ['once', 1, undefined]]);
  const m = model([item('h', { exceptions: ['2026-12-28'], endsOn: '2026-12-28' }), item('hc', { recur: once, date: '2026-12-28' }, { who: ['b'] })]);
  assert.deepEqual(byTask(houseRows(m, fx(m, hist('hc', '28')), from, T, T).rows, []).map((g) => [g.key, g.c.all]), [['h', 3]]);
});
test('the day a household task was done stays when the clock is in another zone', () => {
  const m = model([item('h', { date: '2026-12-30' })]), next = at(T, 0) + 1800000;
  const st = (r) => houseRows(m, fx(m, [{ id: 'h', k: '2026-12-30', aid: 'a', at: next, ...r }]), from, T, T).rows[0].st;
  assert.deepEqual([st({ day: '2026-12-30' }), st({})], ['done', 'late']);
});
test('a one-time task finished late is done on whatever day its card opens', () => {
  assert.deepEqual([tickDay({ done: true, doneOn: '2026-12-22', date: '2026-12-20', recur: { type: 'none' } }, '2026-12-20'), tickDay({ done: true, date: '2026-12-20', recur: { type: 'none' } }, '2026-12-20')], ['2026-12-22', '2026-12-20']);
});

const hb = { name: 'Walk', goal: { type: 'check', target: 1 }, schedule: { type: 'daily', days: [] } }, none = { settings: {}, tasks: [], habits: [], logs: {}, workouts: [] };
const habit = (mode, who, createdAt, o = {}) => ({ id: 'w', kind: 'habit', mode, who, fields: { ...hb, createdAt }, ...o });
const num = (st, m, aid) => { const s = withHouseHabits(st, m, aid), r = score(s, s.habits.at(-1), '', T, T); return [r.done, r.total]; };
test('habits: each person from their own first day', () => {
  const m = { ...model([habit('everyone', ['a', 'b', 'c'], '2026-12-11', { since: { b: '2026-12-30' } })]), people: new Map([['a', {}], ['b', {}], ['c', { joined: '2026-12-29' }]]) };
  assert.deepEqual(['a', 'b', 'c'].map((p) => num(none, m, p)), [[0, 20], [0, 1], [0, 2]]);
});
test('habits: a shared one counts from its old start for the one who had it, and from the day it was shared for the rest', () => {
  const m = model([habit('anyone', ['a', 'b'], '2026-12-30')]);
  m.done.set('w', new Map([['2026-12-21', { any: { n: 1, by: 'a', author: 'a' }, per: {} }], ['2026-12-30', { any: { n: 1, by: 'a', author: 'a' }, per: {} }]]));
  const st = { ...none, habits: [{ id: 'o', ...hb, archived: true, createdAt: '2026-12-11', updatedAt: at('2026-12-30') }], logs: { o: { '2026-12-12': 1, '2026-12-21': 1 } } };
  assert.deepEqual([num(st, m, 'a'), num(none, m, 'b')], [[3, 20], [1, 1]]);
});

test('one line per person: what they did, what they missed, and weeks', () => {
  const rows = [{ to: 'a', by: ['b'], st: 'done' }, { to: 'a', by: [], st: 'missed' }, { to: null, by: [], st: 'missed' }, { to: 'b', by: ['b'], st: 'late' }];
  assert.deepEqual([null, 'a', 'b'].map((p) => tally({ rows }, p)), [{ done: 2, missed: 2 }, { done: 0, missed: 1 }, { done: 2, missed: 0 }]);
  const wk = (who, st, ...by) => ({ who, st, days: by.map((x) => ({ by: [x] })) });
  assert.deepEqual(tally({ weekly: true, weeks: [wk('a', 'hit', 'a', 'a'), wk('a', 'short')] }, 'a'), { done: 1, missed: 1, weeks: true });
  assert.deepEqual(tally({ weekly: true, weeks: [wk(null, 'hit', 'a', 'b', 'a')] }, 'a'), { times: 2 });
});
