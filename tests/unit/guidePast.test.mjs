// Guide › a day that is over (js/guide/pastLogic.js): what counts as missed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ownPast, extraPast, missedCount, dayLabel } from '../../js/guide/pastLogic.js';
import { weekCount } from '../../js/logic.js';
import { todayKey, addDays } from '../../js/dates.js';

const T = todayKey(), Y = addDays(T, -1), D = (n) => addDays(T, n);
const task = (id, o = {}) => ({ id, title: id, date: Y, recur: { type: 'none' }, done: false, doneDates: {}, exceptions: [], ...o });
const habit = (id, o = {}) => ({ id, name: id, schedule: { type: 'daily' }, goal: { type: 'check' }, createdAt: D(-9), ...o });
const state = (o = {}) => ({ settings: {}, tasks: [], habits: [], logs: {}, ...o });
const missed = (st, k = Y) => ownPast(st, k).filter((x) => x.counts).map((x) => x.id);

test('open tasks of that day only, daily ones included', () => {
  const st = state({ tasks: [task('once'), task('older', { date: D(-3) }), task('daily', { date: D(-5), recur: { type: 'daily' } }), task('done', { done: true }), task('skipped', { date: D(-5), recur: { type: 'daily' }, exceptions: [Y] }), task('today', { date: T })] });
  assert.deepEqual(missed(st), ['once', 'daily']);
  assert.deepEqual(missed(st, D(-3)), ['older', 'daily', 'skipped']);
});
test('a task finished late is no longer open on its day', () => {
  const copy = task('late-daily', { date: T, done: true, lateOf: { id: 'daily', date: Y } });
  assert.deepEqual(missed(state({ tasks: [task('once', { done: true, doneOn: T }), task('daily', { date: D(-5), recur: { type: 'daily' } }), copy] })), []);
});
test('habits due that day; no goal, new ones and other weekdays don’t count', () => {
  const st = state({ logs: { done: { [Y]: 1 }, part: { [Y]: 2 } }, habits: [habit('open'), habit('done'), habit('part', { goal: { type: 'count', target: 3 } }), habit('none', { goal: { type: 'none' } }), habit('new', { createdAt: Y }), habit('future', { createdAt: T }), habit('off', { schedule: { type: 'days', days: [] } })] });
  assert.deepEqual(missed(st), ['open', 'part']);
  assert.ok(ownPast(st, Y).some((x) => x.id === 'new'));
  assert.ok(!ownPast(st, Y).some((x) => x.id === 'future'));
});
test('marked missed on purpose and times a week are listed but not counted', () => {
  const st = state({ tasks: [task('t', { missedDates: { [Y]: true } }), task('tw', { date: D(-9), recur: { type: 'perWeek', times: 7 } })], habits: [habit('h', { missed: { [Y]: true } }), habit('w', { schedule: { type: 'perWeek', times: 3 } })] });
  assert.equal(missedCount(ownPast(st, Y)), 0);
  assert.deepEqual(ownPast(st, Y).map((x) => x.id).sort(), ['h', 't', 'tw', 'w']);
  assert.equal(dayLabel(ownPast(st, Y)), 'Nothing missed');
});
test('no goal: there to log on any day, never missed or done', () => {
  const st = state({ logs: { n: { [Y]: 2 } }, habits: [habit('n', { goal: { type: 'none' } }), habit('added', { goal: { type: 'none' }, createdAt: T }), habit('gone', { goal: { type: 'none' }, archived: true })] });
  assert.deepEqual(ownPast(st, Y).map((x) => [x.id, x.noGoal, x.n]), [['n', true, 2], ['added', true, 0]]);
  assert.equal(dayLabel(ownPast(st, Y)), 'Nothing missed');
});
test('a day’s label', () => {
  assert.equal(dayLabel(ownPast(state({ tasks: [task('a')] }), Y)), '1 missed');
  assert.equal(dayLabel(ownPast(state({ tasks: [task('a', { done: true })] }), Y)), 'All done');
});
test('what else can be logged: habits that were not due that day', () => {
  const wd = new Date(Y + 'T12:00').getDay();
  const st = state({ logs: { off: { [Y]: 1 }, week: { [D(-2)]: 1, [D(-3)]: 1 } }, habits: [habit('due'), habit('off', { schedule: { type: 'days', days: [(wd + 1) % 7] } }), habit('none', { goal: { type: 'none' } }), habit('new', { createdAt: T, schedule: { type: 'days', days: [(wd + 1) % 7] } }), habit('gone', { archived: true, schedule: { type: 'days', days: [(wd + 1) % 7] } })] });
  assert.deepEqual(extraPast(st, Y).map((x) => [x.id, x.done, x.counts]), [['off', true, false]]);
  assert.ok(!ownPast(st, Y).some((x) => x.id === 'off'), 'never twice');
  const full = state({ logs: { w: { [Y]: 1 } }, habits: [habit('w', { schedule: { type: 'perWeek', times: 1 } })] });
  const same = [0, 1, 2, 3, 4, 5, 6].map((n) => addDays(Y, -n)).filter((k) => weekCount(full, full.habits[0], k) === 1 && k !== Y);
  for (const k of same) assert.deepEqual(extraPast(full, k).map((x) => x.id), ['w'], 'its week was full already');
  assert.deepEqual(extraPast(full, Y), []);
});
