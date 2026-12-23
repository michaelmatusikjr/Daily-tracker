// Task requests between household people: who may ask and answer, which answer wins, and the receiver's copy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normHead, normAnswer, headAllowed, answerAllowed, resolve, startOf, expOf, receivedTask, giverStop, coverDays, isYes, ASK_RE, ANS_RE, MADE_RE, askKey, askPlanted, buildAsks, isAskKey, KEEP_MS } from '../../js/askRules.js';

const id = (c) => c.repeat(22);
const O = id('o'), M = id('m'), N = id('n'), X = id('x');
const members = new Set([O, M, N]), owners = new Set([O]);
const head = (x = {}) => ({ to: N, from: M, src: null, start: '2027-05-03', exp: '2027-05-06', at: 1, author: M, t: 100, ...x });
const ans = (aid, a, t, day = '2027-05-04', h = 100) => ({ aid, author: aid, a, t, day, h });

test('keys and normalizers', () => {
  assert.ok(ASK_RE.test(askKey.ask(M, id('a'))) && ANS_RE.test(askKey.ans(M, id('a'), N)) && MADE_RE.test(askKey.made(M, id('a'), N)));
  assert.ok(!ASK_RE.test(`ask/${id('a')}`));
  assert.ok(!askPlanted(askKey.ask(M, id('a')), M) && askPlanted(askKey.ask(M, id('a')), O), 'a request row is only its writer’s');
  assert.ok(!askPlanted(askKey.ans(M, id('a'), N), N) && askPlanted(askKey.ans(M, id('a'), N), M), 'an answer row is only its answerer’s');
  assert.ok(askPlanted(askKey.made(M, id('a'), N), O));
  assert.equal(normAnswer({ a: 'accept', day: '2027-05-03', at: 1 }), null, 'an answer names the request it answers');
  assert.deepEqual(normHead({ to: N, from: M, start: '2027-05-03', exp: '2027-05-06', at: 5, src: 'bad id!' }), { to: N, from: M, src: null, start: '2027-05-03', exp: '2027-05-06', at: 5 });
  assert.equal(normHead({ to: M, from: M, start: '2027-05-03', exp: '2027-05-06', at: 5 }), null, 'not to yourself');
  assert.equal(normAnswer({ a: 'maybe', day: '2027-05-03', at: 1 }), null);
});

test('who may ask: the task\'s person or an owner, all in the household', () => {
  assert.ok(headAllowed(head(), M, members, owners));
  assert.ok(headAllowed(head({ from: N, to: M }), O, members, owners), 'an owner passes a member\'s task');
  assert.ok(!headAllowed(head({ from: N, to: M }), M, members, owners), 'a member cannot pass someone else\'s task');
  assert.ok(!headAllowed(head({ to: X }), M, members, owners), 'not to an outsider');
});

test('who may answer', () => {
  const h = head();
  assert.ok(answerAllowed(h, N, N, 'accept', owners));
  assert.ok(!answerAllowed(h, O, O, 'accept', owners), 'only the receiver accepts');
  assert.ok(answerAllowed(h, O, O, 'approve', owners) && !answerAllowed(h, N, N, 'approve', owners));
  assert.ok(answerAllowed(h, N, N, 'decline', owners) && answerAllowed(h, O, O, 'decline', owners) && !answerAllowed(h, M, M, 'decline', owners));
  assert.ok(answerAllowed(h, M, M, 'cancel', owners) && !answerAllowed(h, N, N, 'cancel', owners));
  assert.ok(!answerAllowed(h, M, N, 'accept', owners), 'an answer row is only its own writer\'s');
});

test('an owner\'s answer beats a member\'s, the later owner wins, else the first; the same on every device', () => {
  const h = head();
  assert.deepEqual(resolve(h, [], owners, '2027-05-04'), { state: 'open', by: null, day: null });
  assert.equal(resolve(h, [], owners, '2027-05-07').state, 'expired');
  const a = [ans(O, 'decline', 20), ans(N, 'accept', 10)];
  assert.deepEqual(resolve(h, a, owners, '2027-05-04'), { state: 'declined', by: O, day: '2027-05-04' }, 'an owner beats an earlier member');
  const two = new Set([O, X]);
  assert.equal(resolve(h, [ans(O, 'approve', 5), ans(X, 'decline', 9), ans(N, 'accept', 1)], two, '2027-05-04').state, 'declined', 'between owners the later wins');
  assert.equal(resolve(h, [ans(O, 'approve', 9), ans(X, 'decline', 5)], two, '2027-05-04').state, 'approved');
  assert.equal(resolve(h, [ans(M, 'cancel', 9), ans(N, 'accept', 5)], owners, '2027-05-04').state, 'accepted', 'between members the first wins');
  assert.deepEqual(resolve(h, [...a].reverse(), owners, '2027-05-04'), resolve(h, a, owners, '2027-05-04'), 'order of rows does not matter');
  assert.equal(resolve(h, [ans(N, 'accept', 5, '2027-05-09')], owners, '2027-05-09').state, 'expired', 'an answer after the last day does not count');
  assert.equal(resolve(h, [ans(M, 'accept', 1), ans(O, 'approve', 2)], owners, '2027-05-04').state, 'approved', 'a disallowed answer is skipped');
  assert.equal(resolve(h, [ans(N, 'accept', 1, '2027-05-04', 99)], owners, '2027-05-04').state, 'open', 'an answer to an older version of the request does not count');
  assert.deepEqual(resolve(head({ author: O }), [], owners, '2027-05-09'), { state: 'approved', by: O, day: null }, 'an owner’s request needs no answer');
  assert.ok(isYes('accepted') && isYes('approved') && !isYes('declined'));
});

test('dates: last day to answer, first day it is theirs, where the giver stops', () => {
  const one = { date: '2027-05-10', recur: { type: 'none' } }, rep = { date: '2027-01-01', recur: { type: 'daily' } };
  assert.equal(expOf(one, '2027-05-03'), '2027-05-10');
  assert.equal(expOf({ ...one, date: '2027-05-01' }, '2027-05-03'), '2027-05-03', 'a past one-off: today');
  assert.equal(expOf(rep, '2027-05-03'), '2027-05-06');
  assert.equal(startOf(head(), { day: '2027-05-05' }), '2027-05-05');
  assert.equal(startOf(head(), { day: '2027-05-01' }), '2027-05-03');
  assert.equal(giverStop(one, '2027-05-03'), '2027-05-10');
  assert.equal(giverStop(rep, '2027-05-05'), '2027-05-05');
});

test('the receiver\'s copy: new id, no photos, category or history, starts on the start day', () => {
  const t = { id: 'old', title: 'Bins', date: '2027-01-04', recur: { type: 'weekly', days: [1] }, attachments: [{ id: 'p' }], category: 'c', doneDates: { '2027-01-04': true }, exceptions: ['2027-01-11', '2027-06-07'], archived: true, archivedOn: '2027-02-01', order: 4, time: '07:00' };
  const r = receivedTask(t, id('r'), '2027-05-03');
  assert.equal(r.id, id('r'));
  assert.deepEqual([r.attachments, r.category, r.archived, r.order], [undefined, null, undefined, undefined]);
  assert.deepEqual(r.doneDates, {});
  assert.deepEqual(r.exceptions, ['2027-06-07']);
  assert.equal(r.clearedBefore, '2027-05-03', 'older days are not theirs');
  assert.equal(r.time, '07:00');
  assert.equal(r.forWho, undefined);
  assert.equal(receivedTask({ ...t, forWho: id('x') }, id('r'), '2027-05-03', id('g')).forWho, id('g'), 'who it is done for');
  assert.equal(receivedTask({ ...t, recur: { type: 'none' } }, id('r'), '2027-05-03').clearedBefore, undefined);
});

test('buildAsks: writer rules, planted ids, orphans, age', () => {
  const R = id('r'), now = 200 + KEEP_MS;
  const hv = { to: N, from: M, start: '2027-05-03', exp: '2027-05-06', at: 1, task: { title: 'Bins' } };
  const rows = [
    { k: askKey.ask(M, R), v: hv, t: 100, author: M },
    { k: askKey.ans(M, R, N), v: { a: 'accept', day: '2027-05-04', at: 1, h: 100 }, t: 120, author: N },
    { k: askKey.made(M, R, N), v: { at: 1 }, t: 130, author: N },
    { k: askKey.ask(N, id('s')), v: { ...hv, from: M }, t: 100, author: N }, // a member passing someone else's task
    { k: askKey.ask(O, id('p')), v: hv, t: 100, author: M }, // planted under the owner's key
    { k: askKey.ans(O, id('g'), N), v: { a: 'accept', day: '2027-05-04', at: 1, h: 5 }, t: 10, author: N }, // no request
  ];
  const { asks, orphans } = buildAsks(rows, members, owners, '2027-05-04', 150);
  assert.deepEqual([...asks.keys()], [R]);
  const x = asks.get(R);
  assert.deepEqual([x.state, x.by, x.made, x.old, x.author], ['accepted', N, true, false, M]);
  assert.deepEqual(orphans, [{ hk: `${O}/${id('g')}`, aid: N, t: 10 }]);
  assert.equal(buildAsks(rows, members, owners, '2027-05-04', now + 101).asks.get(R).old, true);
  const twin = buildAsks([...rows, { k: askKey.ask(O, R), v: hv, t: 140, author: O }], members, owners, '2027-05-04', 150);
  assert.equal(twin.asks.size, 0, 'two requests with one id: neither is followed');
  const marker = buildAsks([rows[0], { k: askKey.made(M, R, O), v: { at: 1 }, t: 130, author: O }], members, owners, '2027-05-04', 150);
  assert.equal(marker.asks.get(R).made, false, 'only the receiver’s marker counts');
});

test('did rows: a check-off done for someone else, only the writer’s own, never for themselves', async () => {
  const { DID_RE, didKey, normDid, buildDid } = await import('../../js/askRules.js');
  const k = didKey(N, 'task_1', '2027-05-04');
  assert.ok(DID_RE.test(k) && isAskKey(k));
  assert.ok(askPlanted(k, M) && !askPlanted(k, N), 'only the key’s writer may write it');
  assert.equal(normDid({ for: 'x', at: 5 }), null);
  assert.deepEqual(normDid({ for: M, at: 5.4, title: 'Bins', extra: 1 }), { for: M, at: 5, title: 'Bins' });
  assert.equal(normDid({ for: M, at: 5, title: 'Bins', ho: true }).ho, true, 'a hand-off keeps its tag');
  const rows = [
    { k, v: { for: M, at: 5, title: 'Bins' }, author: N },
    { k: didKey(N, 'task_2', '2027-05-04'), v: { for: M, at: 6, title: 'x' }, author: M },
    { k: didKey(N, 'task_3', '2027-05-04'), v: { for: N, at: 7, title: 'self' }, author: N },
    { k: didKey(X, 'task_4', '2027-05-04'), v: { for: M, at: 8, title: 'gone' }, author: X },
  ];
  assert.deepEqual(buildDid(rows, members), [{ by: N, task: 'task_1', day: '2027-05-04', for: M, at: 5, title: 'Bins' }]);
});

test('covers: a repeating task handed off for some days only', async () => {
  const { occursOn } = await import('../../js/logic.js');
  const base = { to: N, from: M, src: 't1', start: '2027-05-03', exp: '2027-05-04', at: 5 };
  assert.equal(normHead({ ...base, end: '2027-05-09' }).end, '2027-05-09');
  assert.equal(normHead({ ...base, end: '2027-05-02' }).end, undefined, 'never before the start');
  assert.equal(normHead({ ...base, end: '2027-09-01' }).end, undefined, 'at most about 3 months');
  assert.equal(normHead({ ...base, src: null, end: '2027-05-09' }).end, undefined, 'only for a task that is handed off');
  const t = { id: 't1', title: 'Feed dogs', date: '2027-05-01', recur: { type: 'weekly', days: [1, 3, 5] }, exceptions: ['2027-05-05'] };
  assert.deepEqual(coverDays(t, '2027-05-03', '2027-05-09'), ['2027-05-03', '2027-05-07'], 'the days it happens, not already skipped');
  assert.equal(expOf(t, '2027-05-02', '2027-05-03'), '2027-05-03', 'answered by the cover’s last day');
  assert.equal(expOf(t, '2027-05-02', '2027-06-01'), '2027-05-05');
  const r = receivedTask(t, id('c'), '2027-05-03', M, '2027-05-09');
  assert.equal(r.endsOn, '2027-05-09');
  assert.ok(occursOn(r, '2027-05-07') && !occursOn(r, '2027-05-10'), 'it stops after the cover');
  assert.equal(receivedTask({ ...t, endsOn: '2027-05-06' }, id('c'), '2027-05-03', M, '2027-05-09').endsOn, '2027-05-06', 'never longer than the giver’s own end');
  const rows = [{ k: askKey.ask(M, id('r')), v: { ...base, end: '2027-05-09', task: { title: 'x' } }, t: 100, author: M }, { k: askKey.made(M, id('r'), M), v: { at: 1 }, t: 110, author: M }];
  const x = buildAsks(rows, members, owners, '2027-05-20', 100 + KEEP_MS + 1).asks.get(id('r'));
  assert.deepEqual([x.end, x.gave, x.made, x.old], ['2027-05-09', true, false, false], 'kept two weeks past its end');
  assert.equal(buildAsks(rows, members, owners, '2027-05-24', 100 + KEEP_MS + 1).asks.get(id('r')).old, true);
});

test('up for grabs: anyone but the giver takes it, the first taker wins, an owner can remove it', () => {
  assert.deepEqual(normHead({ grab: true, from: M, start: '2027-05-03', exp: '2027-05-06', at: 5 }), { to: null, from: M, src: null, start: '2027-05-03', exp: '2027-05-06', at: 5, grab: true });
  assert.equal(normHead({ grab: true, to: N, from: M, start: '2027-05-03', exp: '2027-05-06', at: 5 }), null, 'a grab names nobody');
  const g = head({ to: null, grab: true });
  assert.ok(headAllowed(g, M, members, owners) && !headAllowed(g, N, members, owners));
  assert.ok(answerAllowed(g, N, N, 'accept', owners) && answerAllowed(g, O, O, 'accept', owners) && !answerAllowed(g, M, M, 'accept', owners));
  assert.ok(!answerAllowed(g, O, O, 'approve', owners), 'nobody to approve it for');
  assert.ok(answerAllowed(g, O, O, 'decline', owners) && !answerAllowed(g, N, N, 'decline', owners));
  assert.deepEqual(resolve(g, [], owners, '2027-05-04'), { state: 'open', by: null, day: null });
  assert.equal(resolve(g, [], owners, '2027-05-07').state, 'expired');
  const og = head({ to: null, grab: true, from: O, author: O });
  assert.equal(resolve(og, [], owners, '2027-05-04').state, 'open', 'an owner’s grab still waits for a taker');
  assert.deepEqual(resolve(g, [ans(N, 'accept', 110), ans(O, 'accept', 120)], owners, '2027-05-04').by, N, 'first taker wins, an owner too');
  assert.equal(resolve(g, [ans(N, 'accept', 110), ans(O, 'decline', 120)], owners, '2027-05-04').state, 'declined', 'an owner’s Remove wins');
  const R = id('r');
  const hv = { grab: true, from: M, start: '2027-05-03', exp: '2027-05-06', at: 1, task: { title: 'Bins' } };
  const rows = [{ k: askKey.ask(M, R), v: hv, t: 100, author: M }, { k: askKey.ans(M, R, N), v: { a: 'accept', day: '2027-05-04', at: 1, h: 100 }, t: 120, author: N }, { k: askKey.made(M, R, N), v: { at: 1 }, t: 130, author: N }];
  const x = buildAsks(rows, members, owners, '2027-05-04', 150).asks.get(R);
  assert.deepEqual([x.state, x.to, x.made, x.grab], ['accepted', N, true, true]);
  assert.equal(buildAsks(rows.slice(0, 1), members, owners, '2027-05-04', 150).asks.get(R).to, null);
});

test('away rows: the writer’s own, up to 3 months, and an owner-only up for grabs', async () => {
  const { awayKey, normAway, buildAway, isAskKey, askPlanted, normHead, answerAllowed } = await import('../../js/askRules.js');
  const k = awayKey(N);
  assert.ok(isAskKey(k) && askPlanted(k, M) && !askPlanted(k, N));
  assert.deepEqual(normAway({ start: '2027-05-03', end: '2027-05-09', at: 5.2, fam: ['bins', 'bins', 'bad id!'] }), { start: '2027-05-03', end: '2027-05-09', at: 5, fam: ['bins'] });
  assert.equal(normAway({ start: '2027-05-09', end: '2027-05-03', at: 5 }), null);
  assert.equal(normAway({ start: '2027-05-03', end: '2027-09-03', at: 5 }), null);
  assert.equal(buildAway([{ k, v: { start: 'a' }, author: M }, { k: awayKey(X), v: { start: 'b' }, author: X }], members).size, 0);
  const head = normHead({ grab: true, own: true, from: N, start: '2027-05-03', exp: '2027-05-03', at: 5, src: 't1' });
  assert.equal(head.own, true);
  assert.ok(!answerAllowed({ ...head, author: N }, M, M, 'accept', new Set([X])), 'a member can’t take it');
  assert.ok(answerAllowed({ ...head, author: N }, X, X, 'accept', new Set([X])), 'an owner can');
});

test('away set by an owner: only an owner’s own row for someone else, and the latest row counts', async () => {
  const { awayKey, buildAway, isAskKey, askPlanted } = await import('../../js/askRules.js');
  const byO = awayKey(N, O);
  assert.equal(byO, `away/${O}/${N}`);
  assert.equal(awayKey(N, N), awayKey(N), 'a person’s own row');
  assert.ok(isAskKey(byO) && !askPlanted(byO, O) && askPlanted(byO, N), 'only the owner in the key writes it');
  const row = (start, end, at, fam = []) => ({ start, end, at, fam });
  const own = { k: awayKey(N), v: row('2027-05-03', '2027-05-09', 10, ['bins']), author: N };
  const set = { k: byO, v: row('2027-05-05', '2027-05-20', 20, ['x']), author: O };
  let a = buildAway([own, set], members, owners).get(N);
  assert.deepEqual(a, { ...set.v, fam: [], by: O }, 'the owner’s later row wins, asking nobody to cover');
  a = buildAway([own, { ...set, v: row('2027-05-05', '2027-05-20', 5) }], members, owners).get(N);
  assert.equal(a.by, null, 'the person’s own later row wins');
  a = buildAway([own, set, { k: awayKey(N), v: null, t: 30, author: N }], members, owners).get(N);
  assert.ok(a.end === '1970-01-01' && a.by === null, 'an older app’s I’m back (a delete) ends it');
  assert.equal(buildAway([{ k: awayKey(N, M), v: row('2027-05-05', '2027-05-20', 50), author: M }], members, owners).size, 0, 'a member can’t set someone else away');
  assert.equal(buildAway([{ k: awayKey(O, O), v: row('2027-05-05', '2027-05-20', 50), author: O }, { k: `away/${O}/${X}`, v: row('2027-05-05', '2027-05-20', 50), author: O }], members, owners).get(X), undefined, 'not for an outsider');
});

test('household hand-off requests: members ask, the first owner answer decides', async () => {
  const { faskKey, FASK_RE, FANS_RE, normFask, normFans, buildFasks, isAskKey, askPlanted } = await import('../../js/askRules.js');
  const k = faskKey.ask(M, id('a')), ak = faskKey.ans(M, id('a'), O);
  assert.ok(FASK_RE.test(k) && FANS_RE.test(ak) && isAskKey(k) && isAskKey(ak));
  assert.ok(!askPlanted(k, M) && askPlanted(k, O) && !askPlanted(ak, O) && askPlanted(ak, M), 'each row is only its writer’s');
  const v = { item: 'bins', to: N, how: 'one', start: '2027-05-04', exp: '2027-05-04', at: 5, title: 'Bins' };
  assert.deepEqual(normFask(v), v);
  assert.equal(normFask({ ...v, how: 'while' }), null, 'a while needs an end');
  assert.equal(normFask({ ...v, how: 'while', end: '2027-09-04' }), null, 'up to 3 months');
  assert.equal(normFask({ ...v, how: 'ever' }), null);
  assert.equal(normFans({ a: 'accept', at: 1, h: 1 }), null, 'members don’t accept these');
  const rows = (answers) => [{ k, v, t: 100, author: M }, ...answers.map(([aid, a, t, h = 100]) => ({ k: faskKey.ans(M, id('a'), aid), v: { a, at: t, h }, t, author: aid }))];
  const two = new Set([O, X]), ppl = new Set([O, M, N, X]);
  const get = (answers, today = '2027-05-03') => buildFasks(rows(answers), ppl, two, today, 200).fasks.get(id('a'));
  assert.equal(get([]).state, 'open');
  assert.equal(get([], '2027-05-05').state, 'expired');
  assert.equal(get([[N, 'approve', 110]]).state, 'open', 'the person asked can’t approve');
  assert.deepEqual([get([[X, 'approve', 110], [O, 'decline', 120]]).state, get([[X, 'approve', 110], [O, 'decline', 120]]).by], ['approved', X], 'one owner is enough, the first answer decides');
  assert.equal(get([[O, 'approve', 110, 99]]).state, 'open', 'an answer to an older version doesn’t count');
  assert.equal(get([[M, 'cancel', 105], [O, 'decline', 110]]).state, 'cancelled');
  assert.equal(get([[O, 'decline', 105], [X, 'approve', 110]]).state, 'approved', 'an approve already made its change, so it wins over a decline that crossed it');
  assert.equal(normFask({ ...v, exp: '2027-09-04' }), null, 'a request can’t stay open for months');
  assert.equal(buildFasks([{ k: faskKey.ask(O, id('b')), v, t: 1, author: O }], ppl, two).fasks.size, 0, 'owners hand off directly');
  assert.equal(buildFasks([{ k, v: { ...v, to: M }, t: 1, author: M }], ppl, two).fasks.size, 0, 'not to themselves');
  assert.equal(buildFasks([{ k: ak, v: { a: 'approve', at: 1, h: 1 }, t: 1, author: O }], ppl, two).orphans.length, 1);
});

test('who handed it off: rows, requests that came before them, and which ones a day shows', async () => {
  const { hoffKey, HOFF_RE, normHoff, buildHoffs, shownHoffs, HOFF_KEEP_MS, buildFasks, faskKey } = await import('../../js/askRules.js');
  const A = id('a'), k = hoffKey(O, 'item1', A), v = { from: M, to: N, start: '2027-05-03', at: 1000 };
  assert.ok(HOFF_RE.test(k) && isAskKey(k) && !askPlanted(k, O) && askPlanted(k, M), 'only its writer’s');
  assert.deepEqual(normHoff({ ...v, end: '2027-05-01', turn: 'x', ask: { by: 'bad', at: 1 } }), v, 'bad extras are dropped');
  assert.equal(normHoff({ ...v, to: M }), null);
  const none = new Map(), build = (rows, asks = none, fasks = none, now = 2000) => buildHoffs(rows, asks, fasks, members, owners, now);
  assert.deepEqual(build([{ k, v, author: O }]).hoffs.get('item1'), [{ ...v, item: 'item1', by: O }]);
  assert.equal(build([{ k: hoffKey(M, 'item1', A), v, author: M }]).hoffs.size, 0, 'a member can’t say they handed it off');
  assert.equal(build([{ k: hoffKey(N, 'item1', A), v: { ...v, took: true }, author: N }]).hoffs.size, 1, 'but can say they took it');
  assert.equal(build([{ k, v, author: O }], none, none, 1000 + HOFF_KEEP_MS + 1).stale.length, 1);
  // From requests.
  const task = { title: 'T', date: '2027-05-03' };
  const askRow = (author, x) => ({ k: askKey.ask(author, A), v: { to: N, from: M, src: 's1', start: '2027-05-03', exp: '2027-05-06', at: 5, task, ...x }, t: 5, author });
  const asked = buildAsks([askRow(M), { k: askKey.ans(M, A, O), v: { a: 'approve', day: '2027-05-03', at: 9, h: 5 }, t: 9, author: O }], members, owners, '2027-05-03', 10).asks;
  assert.deepEqual(build([], asked).hoffs.get(A), [{ item: A, from: M, to: N, start: '2027-05-03', by: O, at: 9, ask: { by: M, at: 5 } }]);
  const direct = buildAsks([askRow(O)], members, owners, '2027-05-03', 10).asks;
  assert.deepEqual(build([], direct).hoffs.get(A), [{ item: A, from: M, to: N, start: '2027-05-03', by: O, at: 5 }], 'an owner’s own needs no approval');
  assert.equal(build([], buildAsks([askRow(M)], members, owners, '2027-05-03', 10).asks).hoffs.size, 0, 'nothing while it waits');
  const f = buildFasks([{ k: faskKey.ask(M, A), v: { item: 'item2', to: N, how: 'all', start: '2027-05-03', exp: '2027-05-06', at: 5, title: 'T' }, t: 5, author: M }, { k: faskKey.ans(M, A, O), v: { a: 'approve', at: 9, h: 5 }, t: 9, author: O }], members, owners, '2027-05-03', 10).fasks;
  assert.deepEqual(build([], none, f).hoffs.get('item2'), [{ item: 'item2', from: M, to: N, start: '2027-05-03', by: O, at: 9, ask: { by: M, at: 5 } }]);
  // Which show.
  const on = (list, day, x = {}) => shownHoffs(list, { day, who: [N], recurring: true, ...x }).map((y) => y.at);
  assert.deepEqual(on([v, { ...v, at: 2000 }], '2027-05-04'), [2000], 'the latest for that person');
  assert.deepEqual(on([v], '2027-05-02', { done: true }), [], 'not on a day finished before it');
  assert.deepEqual(on([v], '2027-05-02'), [1000], 'a day still open went along');
  assert.deepEqual(on([{ ...v, end: '2027-05-05' }], '2027-05-06'), []);
  assert.deepEqual(on([v], '2027-05-04', { who: [X] }), [], 'someone else has it now');
  const turn = { ...v, turn: true, end: '2027-05-05' };
  assert.deepEqual(on([turn], '2027-05-04', { who: [M, N], turn: N, cover: M }), [1000]);
  assert.deepEqual(on([turn], '2027-05-04', { who: [M, N], turn: N, cover: null }), [], 'their own turn in between');
  assert.deepEqual(on([turn], '2027-05-04', { who: [M, N], turn: M, cover: null }), []);
});
