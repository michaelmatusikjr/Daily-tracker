// The history behind Stats › Tasks and the Guide's Progress (js/taskLog.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ownRows, houseRows, askedRows, weeksOf, shortRows, byTask, counts, weekCounts, isTheirs } from '../../js/taskLog.js';
import { setWeekStartDay } from '../../js/dates.js';

setWeekStartDay(0);
const T = '2026-12-31'; // a Thursday
const at = (k, h = 18) => new Date(`${k}T${String(h).padStart(2, '0')}:00:00`).getTime();
const daily = { type: 'daily', days: [], interval: 2 }, once = { type: 'none' }, twice = { type: 'perWeek', times: 2 };
const task = (id, o = {}) => ({ id, title: id, date: '2026-12-27', recur: daily, doneDates: {}, exceptions: [], ...o });
const short = (rows) => rows.map((r) => `${r.k.slice(5)} ${r.st}`).sort();

test('own tasks: done, missed once the next day has come, still open yesterday, and nothing for a day under way', () => {
  const { rows } = ownRows({ tasks: [task('a', { doneDates: { '2026-12-28': true }, doneAt: { '2026-12-28': at('2026-12-28') } }), task('w', { date: '2026-12-25', recur: { type: 'weekly', days: [5] } })] }, 'me', '2026-12-01', T, T);
  assert.deepEqual(short(rows.filter((r) => r.id === 'a')), ['12-27 missed', '12-28 done', '12-29 missed', '12-30 missed']);
  assert.deepEqual(short(rows.filter((r) => r.id === 'w')), ['12-25 open'], 'a weekly one is late until its next day');
  assert.deepEqual(rows.find((r) => r.st === 'done').by, ['me']);
});
test('own tasks: finished late stays on the day it was assigned, under its own task', () => {
  const t = task('a', { date: '2026-12-29' }), copy = task('late-a-2026-12-29', { recur: once, date: '2026-12-30', done: true, completedAt: at('2026-12-30'), lateOf: { id: 'a', date: '2026-12-29' } });
  const bill = task('bill', { recur: once, date: '2026-12-20', done: true, doneOn: '2026-12-22' }), old = task('old', { recur: once, date: '2026-12-21' });
  const { rows } = ownRows({ tasks: [t, copy, bill, old] }, 'me', '2026-12-01', T, T);
  assert.deepEqual(short(rows), ['12-20 late', '12-21 open', '12-29 late', '12-30 missed']);
  const late = rows.find((r) => r.k === '2026-12-29');
  assert.deepEqual([late.key, late.day, late.open.id, late.rec], ['a', '2026-12-30', 'late-a-2026-12-29', true]);
});

const item = (id, mode, who, fields, o = {}) => ({ id, kind: 'task', mode, who, fields: { ...task(id), ...fields, id }, ...o });
const model = (role, items) => ({ me: 'a', role, items: new Map(items.map((i) => [i.id, i])), done: new Map(), people: new Map([['a', {}], ['b', {}], ['c', {}]]) });
const fx = (hist = []) => ({ hist, whoOn: (_m, it) => it.who, isHousehold: (it) => it.hh === true, seriesOf: (id) => id });
const from = '2026-12-01';

test('household: nobody did it is a miss, and on nobody in particular when anyone could', () => {
  const m = model('owner', [item('dish', 'anyone', ['a', 'b'], { date: '2026-12-29' }, { hh: true }), item('mow', 'anyone', ['b'], { date: '2026-12-29' }, { hh: true })]);
  const { rows } = houseRows(m, fx([{ id: 'dish', k: '2026-12-30', aid: 'b', at: at('2026-12-30') }]), from, T, T);
  assert.deepEqual(rows.filter((r) => r.id === 'dish').map((r) => [r.k.slice(8), r.st, r.to, r.by.join()]), [['30', 'done', null, 'b'], ['29', 'missed', null, '']]);
  assert.deepEqual(rows.filter((r) => r.st === 'missed' && isTheirs(r, 'b')).map((r) => r.id), ['mow', 'mow']);
});
test('household: whose turn it was, and who did it', () => {
  const m = model('owner', [item('trash', 'rotate', ['a', 'b'], { date: '2026-12-28' }, { rot: { from: '2026-12-28' }, order: ['a', 'b'] })]);
  const { rows } = houseRows(m, fx([{ id: 'trash', k: '2026-12-29', aid: 'c', at: at('2026-12-30'), turn: 'b' }]), from, T, T);
  assert.deepEqual(rows.map((r) => [r.k.slice(8), r.st, r.to, r.by.join()]).sort(), [['28', 'missed', 'a', ''], ['29', 'late', 'b', 'c'], ['30', 'missed', 'a', '']]);
  assert.deepEqual(rows.filter((r) => isTheirs(r, 'c')).length, 1);
});
test('household: everyone has a row of their own; one checked off by someone else names that person', () => {
  const m = model('owner', [item('bed', 'everyone', ['a', 'b'], { recur: once, date: '2026-12-30' })]);
  const { rows } = houseRows(m, fx([{ id: 'bed', k: '2026-12-30', aid: 'b', by: 'a', at: at('2026-12-30') }]), from, T, T);
  assert.deepEqual(rows.map((r) => [r.to, r.st, r.by.join()]).sort(), [['a', 'open', ''], ['b', 'done', 'a']]);
});
test('household: a member sees their own, the shared ones and the turns they were given', () => {
  const m = model('member', [item('theirs', 'only', ['b'], {}), item('shared', 'anyone', ['b', 'c'], {}, { hh: true }), item('turns', 'rotate', ['b', 'c'], { date: '2026-12-29' }, { rot: { from: '2026-12-29', swaps: { '2026-12-30': 'a' } }, order: ['b', 'c'] })]);
  const { rows } = houseRows(m, fx(), from, T, T);
  assert.deepEqual([...new Set(rows.map((r) => r.id))].sort(), ['shared', 'turns']);
  assert.deepEqual(rows.filter((r) => r.id === 'turns').map((r) => [r.k, r.to, r.from]), [['2026-12-30', 'a', 'c']]);
});
test('household: a deleted task keeps what was done, a deleted habit is no task', () => {
  const { rows } = houseRows(model('owner', []), fx([{ id: 'x', k: '2026-12-20', aid: 'b', at: 0, deleted: true, title: 'Rake', kind: 'task' }, { id: 'h', k: '2026-12-20', aid: 'b', at: 0, deleted: true, title: 'Walk', kind: 'habit' }]), from, T, T);
  assert.deepEqual(rows.map((r) => [r.title, r.gone, r.open]), [['Rake', true, null]]);
  assert.deepEqual(byTask(rows, []), []);
});
test('a task of mine that someone did after a yes', () => {
  const did = [{ by: 'b', for: 'a', task: 't', day: '2026-12-20', at: 5, title: 'Mow' }, { by: 'b', for: 'a', task: 'u', day: '2026-12-20', title: 'Had' }, { by: 'b', for: 'c', task: 'v', day: '2026-12-20', title: 'Other' }];
  assert.deepEqual(askedRows(did, 'a', from, T, new Set(['u|2026-12-20'])).map((r) => [r.title, r.by[0], r.from]), [['Mow', 'b', 'a']]);
});

test('times a week: hit, short, under way, and a first week that started partway', () => {
  const on = (...d) => Object.fromEntries(d.map((x) => [`2026-12-${x}`, true]));
  const st = { tasks: [task('vac', { recur: twice, date: '2026-12-09', doneDates: on('09', '11', '14', '16', '17', '22', '29') })] };
  const { rows, tracks } = ownRows(st, 'me', from, T, T), w = weeksOf(tracks, from, T, T);
  assert.deepEqual(w.map((x) => [x.from.slice(5), x.n, x.st]), [['12-27', 1, 'now'], ['12-20', 1, 'short'], ['12-13', 3, 'hit'], ['12-06', 2, 'part']]);
  assert.deepEqual(weekCounts(w), { all: 2, short: 1, hit: 1 });
  assert.ok(rows.every((r) => r.st === 'done'), 'a day without it is no miss');
  assert.deepEqual(shortRows(w).map((r) => [r.k, r.st]), [['2026-12-26', 'missed']]);
});
test('times a week: changed on a Wednesday, both halves make one week; removed days leave a week out', () => {
  const a = task('a', { recur: twice, date: '2026-12-06', endsOn: '2026-12-15', doneDates: { '2026-12-14': true, '2026-12-08': true, '2026-12-09': true } }), b = task('b', { series: 'a', recur: { type: 'perWeek', times: 3 }, date: '2026-12-16', doneDates: { '2026-12-17': true }, exceptions: ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'] });
  const w = weeksOf(ownRows({ tasks: [a, b] }, 'me', from, T, T).tracks, from, '2026-12-27', T);
  assert.deepEqual(w.map((x) => [x.from.slice(5), x.n, x.times, x.st]), [['12-20', 0, 3, 'part'], ['12-13', 2, 3, 'short'], ['12-06', 2, 2, 'hit']]);
});
test('times a week: everyone has weeks of their own', () => {
  const m = model('owner', [item('vac', 'everyone', ['a', 'b'], { recur: twice, date: '2026-12-20' })]);
  const { tracks } = houseRows(m, fx(['21', '22'].map((d) => ({ id: 'vac', k: `2026-12-${d}`, aid: 'a', at: at(`2026-12-${d}`) }))), from, T, T);
  assert.deepEqual(weeksOf(tracks, from, '2026-12-26', T).map((x) => [x.who, x.st]).sort(), [['a', 'hit'], ['b', 'short']]);
});

test('by task: most missed first, one-time tasks together at the end', () => {
  const st = { tasks: [task('good', { date: '2026-12-29', doneDates: { '2026-12-29': true, '2026-12-30': true } }), task('bad', { date: '2026-12-29' }), task('one', { recur: once, date: '2026-12-29', done: true })] };
  const g = byTask(ownRows(st, 'me', from, T, T).rows, []);
  assert.deepEqual(g.map((x) => [x.title, x.c.all, x.missed]), [['bad', 2, 2], ['good', 2, 0], ['One-time tasks', 1, 0]]);
  assert.deepEqual(counts(g[1].rows), { all: 2, missed: 0, late: 0, done: 2 });
});
