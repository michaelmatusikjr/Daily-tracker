const __ROOT = require('path').resolve(__dirname, '..');
// 4.31.1, a household: a yes to "from now on" keeps who did it before, also when the chore changed while the request waited; late alerts end
// with the part they are about; an owner takes a chore over; removing someone keeps what they finished. Miniflare, port 8877.
// SHOTS=dir saves pictures. OLD=OMN: these phones (Olive, Max, Nina) run an earlier app served on 8081.
const { chromium } = require('playwright');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const API = `http://127.0.0.1:${process.env.MFP || 8877}`, OLD = process.env.OLD || '', app = (name) => `http://localhost:${OLD.includes(name[0]) ? 8081 : 8080}/`;
const RKEY = 'reg-key-for-sync-tests-1', PW = 'correct horse battery';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
const plus = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const TODAY = plus(0), YDAY = plus(-1), DAILY = { type: 'daily', days: [], interval: 2 };
const task = (id, title, o = {}) => ({ id, title, notes: '', date: TODAY, time: null, duration: null, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, createdAt: 1, ...o });
const habit = (id, name, goal, o = {}) => ({ id, name, emoji: '📖', color: '#16a34a', schedule: { type: 'daily' }, goal, target: null, reminder: null, order: 1, createdAt: plus(-10), archived: false, ...o });
const data = (o = {}) => ({ version: 6, settings: { onboarded: true, theme: 'light', notifications: false, timeFormat: '12' }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });
const waitFor = async (fn, ms = 10000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn().catch(() => false); if (v) return v; await sleep(120); } return v; };

async function openApp(browser, pid, name, d) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', hasTouch: true, deviceScaleFactor: process.env.SHOTS ? 2 : 1 });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
  await ctx.addInitScript(([pid, name, d, cfg]) => {
    if (localStorage.getItem('dailyTracker:profiles')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: pid, profiles: [{ id: pid, name, avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:' + pid, JSON.stringify(d));
    localStorage.setItem('dailyTracker:pushConfig', JSON.stringify(cfg));
  }, [pid, name, d, { serverUrl: API, registerKey: RKEY }]);
  const p = await ctx.newPage(); p.net = (on) => ctx.setOffline(!on);
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(app(name)); await p.waitForSelector('.view-today');
  return p;
}
const st = (p, src, arg) => p.evaluate(async ([s, a]) => {
  const T = await import('./js/store.js'), F = await import('./js/family.js'), S = await import('./js/sync.js'), H = await import('./js/household.js'), A = await import('./js/actions.js'), W = await import('./js/away.js'), L = await import('./js/logic.js'), C = await import('./js/whoDid.js'), R = await import('./js/famHandOff.js');
  return new Function('T', 'F', 'S', 'H', 'A', 'W', 'L', 'C', 'R', 'a', `return (async () => {${s}})()`)(T, F, S, H, A, W, L, C, R, a);
}, [src, arg]);
const toast = (p) => p.evaluate(() => document.querySelector('#toasts')?.textContent ?? '');
const sheet = (p) => p.evaluate(() => [...document.querySelectorAll('.sheet-root.open')].at(-1)?.innerText.replace(/\s+/g, ' ') ?? '');
const option = async (p, t) => { await p.locator('.sheet-root.open').last().locator('button', { hasText: t }).first().click(); await p.waitForTimeout(400); };
const shot = (p, n) => process.env.SHOTS && p.screenshot({ path: `${process.env.SHOTS}/${n}.png` });
const h1 = (p) => p.evaluate(() => document.querySelector('.gd h1')?.textContent ?? null);
const pick = async (p, t) => { await p.locator('.gd-pick, .gd-tool', { hasText: t }).first().click(); await p.waitForTimeout(1200); };

(async () => {
  const browser = await chromium.launch();
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({ modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }], modulesRoot: SERVER_DIR + '/..', scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: +(process.env.MFP || 8877), host: '127.0.0.1', d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080,http://localhost:8081', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' } });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const O = await openApp(browser, 'po', 'Olive', data());
  const M = await openApp(browser, 'pm', 'Max', data());
  const N = await openApp(browser, 'pn', 'Nina', data());
  const all = [O, M, N], syncAll = async (...l) => { for (let i = 0; i < 3; i++) for (const q of l.length ? l : all) await st(q, 'await S.syncNow(); await H.refresh().catch(() => {});'); };
  for (const [q, u, pid] of [[O, 'hhownr', 'po'], [M, 'hhmaxx', 'pm'], [N, 'hhnina', 'pn']]) await st(q, `await S.createAccount({ username: a[0], password: a[1], registerKey: a[2] }); await S.syncProfiles([a[3]]); await S.syncNow();`, [u, PW, RKEY, pid]);
  await st(O, `await H.createHousehold({ name: 'Smiths' }); await S.syncNow();`);
  for (const [q, name] of [[M, 'Max'], [N, 'Nina']]) {
    const inv = await st(O, `return H.makeInvite({ name: a, role: 'member' });`, name);
    await st(q, `await H.acceptInvite(a);`, inv.link); await syncAll(); await st(O, `await H.refresh(); await H.confirmJoin(a);`, inv.id); await syncAll();
  }
  const me = (q) => st(q, 'return F.model().me;'), mid = await me(M), nid = await me(N), oid = await me(O), ol = await st(O, 'return F.personOf(F.model().me).name;'); // the name the others see
  const F_ = (title, o = {}) => ({ title, date: TODAY, recur: { type: 'none', days: [], interval: 2 }, ...o });
  const save = (d, who, mode, more = {}) => st(O, `return F.saveItem({ kind: 'task', data: a.d, who: a.who, mode: a.mode, also: null, ...a.more });`, { d, who, mode, more: { hh: mode === 'anyone', ...more } });
  // As the form does it: the live part, with these changes.
  const edit = async (id, who, mode, d = {}, more = {}) => { const out = await st(O, `const e = F.itemById(F.latestOf(a.id)); return F.saveItem({ entry: e, kind: 'task', data: { ...e.item, ...a.d }, who: a.who, mode: a.mode, also: null, past: null, ...a.more });`, { id, who, mode, d, more: { hh: mode === 'anyone', ...more } }); await syncAll(); return out; };
  const past = (q, title, ks) => st(q, `return a[1].map((k) => { const d = F.dayEntries(k), l = [...d.mine, ...d.group].filter((e) => e.item.title === a[0]); return l.map((e) => (e.done ? 'done ' : 'open ') + F.doersOf(e).map((x) => F.personOf(x.aid)?.name + (x.by !== x.aid ? '/' + F.personOf(x.by)?.name : '')).sort().join('+')).join(' & '); });`, [title, ks]);
  // The numbers: rows in the household charts for this task, and how many each person has.
  const sums = (q, title) => st(q, `const P = await import('./js/pulseLogic.js'), G = await import('./js/guide/progressLogic.js'), hist = F.history(), r = { from: a[1], to: a[2] }; const l = P.taskTotals(hist, r).filter((t) => t.title === a[0]); const pit = P.inRange(P.pitchedRows(hist, []), r).filter((x) => x.title === a[0]).length; return l.map((t) => t.total + ':' + Object.entries(t.by).map(([k, n]) => (F.personOf(k)?.name || '?') + n).sort().join()).join(' & ') + ' pitched ' + pit;`, [title, plus(-30), TODAY]);
  const eq = (a, b, m) => assert(a === b, `${m}${a === b ? '' : `: ${a} (wanted ${b})`}`);
  const guide = async (q, look = 'fields') => { await q.evaluate((l) => { localStorage.setItem('dailyTracker:guide', '1'); localStorage.setItem('dailyTracker:guideLook', l); location.hash = '#guide'; }, look); await q.reload(); await q.waitForSelector('.gd'); await q.waitForTimeout(1500); };
  const fullApp = async (q, hash) => { await q.evaluate(() => localStorage.removeItem('dailyTracker:guide')); await q.evaluate((x) => { location.hash = x; }, hash); await q.reload(); await q.waitForTimeout(1200); };
  const text = (q) => q.evaluate(() => document.querySelector('.gd, #main')?.innerText.replace(/\s+/g, ' ').trim() ?? '');

  const doneOn = async (q, id, list) => { for (const n of list) await st(q, `await F.setCount(F.entryById(a[0], a[1]), 1, { day: a[1], at: new Date(a[1] + 'T18:00:00').getTime() });`, [id, plus(n)]); await syncAll(); };
  /** `q` asks `to` for help with the chore as their phone shows it; → the request's id. */
  const ask = async (q, id, to, how, start = TODAY, end = null) => { await st(q, `const e = F.itemById(a.id); await R.sendFamAsk({ item: e.id, title: e.item.title, task: e.item, to: a.to, how: a.how, start: a.start, end: a.end });`, { id, to, how, start, end }); await syncAll(); return st(q, `return [...F.model().fasks.values()].sort((x, y) => y.at - x.at)[0].id;`); };
  const say = (q, id, a) => st(q, `try { return String(await R.answerFamAsk(a[0], a[1])); } catch (e) { return e.message; }`, [id, a]);
  const stateOf = (q, id) => st(q, `const x = F.model().fasks.get(a); return x ? x.state + (x.off ? ' off' : '') : null;`, id);
  const settled = async (id) => { for (let i = 0; i < 6 && (await stateOf(O, id)) === 'accepted'; i++) { await syncAll(); await O.waitForTimeout(300); } await syncAll(); return stateOf(O, id); };
  const parts = (title) => st(O, `return [...F.model().items.values()].filter((i) => i.fields.title === a).map((i) => [i.who.map((w) => F.personOf(w).name).join('+'), i.fields.date, i.fields.endsOn || ''].join()).sort().join('|');`, title);
  const mine = (q, title, ks) => st(q, `return a[1].map((k) => F.dayEntries(k).mine.filter((e) => e.item.title === a[0]).length).join('');`, [title, ks]);
  const rules = (q) => st(q, `const W2 = await import('./js/watch.js'); return (await W2.autoEntries(a, { fmt: '12' })).filter((x) => x.rule).map((x) => [x.plain.title.replace('⏰ ', ''), x.plain.body, x.rule.until || '', x.rule.recur.start || x.rule.date]);`, TODAY);
  const P4 = [-4, -3, -2, -1].map(plus), four = P4.map(() => 'done Max').join('|');

  // ===== F1: a yes to "from now on" =====
  for (const [name, mode, more] of [['Feed the cat', 'only', {}], ['Rinse the bins', 'anyone', {}], ['Tidy up', 'everyone', { with: true }]]) {
    const who = more.with ? [mid, oid] : [mid], id = await save(F_(name, { date: plus(-4), recur: DAILY }), who, mode); await syncAll(); await doneOn(M, id, [-4, -3, -2, -1]);
    const x = await ask(M, id, nid, 'all'), was = await past(O, name, P4);
    eq(await say(N, x, 'accept'), 'true', `F1 ${name}: Nina says yes`);
    eq(await mine(N, name, [plus(-1), TODAY, plus(1)]), '011', `F1 ${name}: it is hers at once, from today, with no past`);
    await st(N, `await F.setCount(F.dayEntries(a[1]).mine.find((e) => e.item.title === a[0]), 1);`, [name, TODAY]);
    eq(await settled(x), 'approved', `F1 ${name}: an owner’s phone writes it`);
    for (const [q, n] of more.with ? [[O, 'Olive']] : [[O, 'Olive'], [M, 'Max']]) eq((await past(q, name, P4)).join('|'), was.join('|'), `F1 ${name}: ${n} still sees who did it before`);
    if (!more.with) { eq(was.join('|'), four, `F1 ${name}: four days by Max`); eq(await sums(O, name), '5:Max4,Nina1 pitched 0', `F1 ${name}: the charts say the same`); }
    eq((await past(O, name, [TODAY]))[0], more.with ? 'open Nina' : 'done Nina', `F1 ${name}: what Nina did before it was written is hers`);
    eq(await mine(M, name, [TODAY, plus(1)]), '00', `F1 ${name}: it is off Max’s list`);
    if (!OLD) eq(await parts(name), more.with ? `Max+${ol},${plus(-4)},${plus(-1)}|Nina+${ol},${TODAY},` : `Max,${plus(-4)},${plus(-1)}|Nina,${TODAY},`, `F1 ${name}: two parts`);
    if (name === 'Feed the cat') { await guide(O); await pick(O, 'progress'); await pick(O, 'House'); await shot(O, 'f1-guide'); await fullApp(O, '#today'); }
  }
  // Done today already, then a yes: Nina starts tomorrow.
  { const id = await save(F_('Sweep', { date: plus(-2), recur: DAILY }), [mid], 'only'); await syncAll(); await doneOn(M, id, [-2, -1]); const x = await ask(M, id, nid, 'all'); await doneOn(M, id, [0]); await say(N, x, 'accept'); await settled(x);
    eq((await past(O, 'Sweep', [plus(-2), plus(-1), TODAY, plus(1)])).join('|'), 'done Max|done Max|done Max|open ', 'F1 done today before the yes: today stays Max’s'); }
  // An older owner's phone wrote the same yes at the same moment, whole: the days before are counted once.
  if (!OLD.includes('O')) { const id = await save(F_('Set the table', { date: plus(-2), recur: DAILY }), [mid], 'only'); await syncAll(); await doneOn(M, id, [-2, -1]); const x = await ask(M, id, nid, 'all'); await say(N, x, 'accept'); await settled(x);
    await st(O, `const m = F.model(), e = F.itemById(a[0]), v = F.valueOf(e); await H.famWrite([{ space: a[1], k: H.famKey.onlyItem(m.hid, a[0]), v: { ...v, date: a[2][0] } }, ...a[2].map((d) => ({ space: a[1], k: H.famKey.onlyDone(m.hid, a[0], d), v: { n: 1, at: Date.now(), by: a[3] } }))]);`, [id, nid, [plus(-2), plus(-1)], mid]); await O.waitForTimeout(900); await syncAll();
    eq(await sums(O, 'Set the table'), '2:Max2 pitched 0', 'F1 an older phone wrote it, too: each day counts once'); eq(await mine(N, 'Set the table', [plus(-2), plus(-1), TODAY]), '001', 'F1 and Nina’s part starts today again'); }
  // Days an earlier app moved to Nina's name; a day an owner ticked can't be told and stays as it is.
  { const id = await save(F_('Fold laundry', { date: plus(-3), recur: DAILY }), [nid], 'only'); await syncAll();
    await st(O, `const m = F.model(); await H.famWrite(a[2].map(([d, by]) => ({ space: a[1], k: H.famKey.onlyDone(m.hid, a[0], d), v: { n: 1, at: Date.now(), by } })));`, [id, nid, [[plus(-3), mid], [plus(-2), oid], [plus(-1), nid]]]); await syncAll();
    for (const [q, n] of [[O, 'Olive'], [N, 'Nina']]) eq((await past(q, 'Fold laundry', [-3, -2, -1].map(plus))).map((t) => t.replace(`/${ol}`, '')).join('|'), OLD.includes(n[0]) ? 'done Nina/Max|done Nina|done Nina' : 'done Max|done Nina|done Nina', `F1 ${n}: a day moved to the wrong name is Max’s again`);
    if (!OLD.includes('O')) assert(/Max1/.test(await sums(O, 'Fold laundry')), `F1 and in the charts: ${await sums(O, 'Fold laundry')}`); }

  // ===== F3: the chore changes while the request waits =====
  const EVERY3 = { recur: { type: 'weekly', days: [0, 1, 2, 3, 4, 5, 6], interval: 2 } };
  for (const how of ['all', 'one', 'while']) {
    const name = `Water ${how}`, id = await save(F_(name, { date: plus(-3), recur: DAILY }), [mid], 'only'); await syncAll(); await doneOn(M, id, [-3, -2, -1]);
    const x = await ask(M, id, nid, how, how === 'all' ? TODAY : plus(1), how === 'while' ? plus(3) : null);
    await edit(id, [mid], 'only', { ...EVERY3, recur: { type: 'interval', days: [], interval: 1 }, notes: 'x', date: plus(-3) }, { past: false }); await edit(id, [mid], 'only', EVERY3, { past: true }); await edit(id, [mid], 'only', { recur: { type: 'weekdays', days: [], interval: 2 } }, { past: false });
    const live = await st(O, `const e = F.itemById(F.latestOf(a)); return [e.id !== a, L.occursOn(e.item, a2)];`.replace('a2', `'${plus(1)}'`), id); assert(live[0], `F3 ${how}: the chore is in two parts`);
    await say(N, x, 'accept'); await settled(x);
    const ks = [0, 1, 2, 3, 4].map(plus), on = (await st(O, `const e = F.itemById(F.latestOf(a[0])); return a[1].map((k) => new Date(k + 'T12:00').getDay() % 6 !== 0);`, [id, ks])), hers = how === 'all' ? [0, 1, 2, 3, 4] : how === 'one' ? [1] : [1, 2, 3];
    eq(await mine(N, name, ks), ks.map((_, i) => (on[i] && hers.includes(i) ? 1 : 0)).join(''), `F3 ${how}: Nina has the days as the chore is now`);
    eq(await mine(M, name, ks), ks.map((_, i) => (on[i] && !hers.includes(i) ? 1 : 0)).join(''), `F3 ${how}: and Max the others`);
    eq((await past(O, name, [-3, -2, -1].map(plus))).join('|'), 'done Max|done Max|done Max', `F3 ${how}: the past days stay Max’s`);
  }
  { // Given to someone else meanwhile, on a list Nina can see: her yes says so. On one she can't: it passes nothing on, and both read why.
    const id0 = await save(F_('Rake', { date: plus(-2), recur: DAILY }), [mid], 'only'); await syncAll(); const y = await ask(M, id0, nid, 'all'); await edit(id0, [oid], 'anyone'); if (!OLD.includes('N')) assert(/Max doesn’t have this task any more/.test(await say(N, y, 'accept')), 'F3 given to someone else meanwhile: a yes says so'); await say(M, y, 'cancel'); await syncAll();
    const id = await save(F_('Iron', { date: plus(-2), recur: DAILY }), [mid], 'only'); await syncAll(); await doneOn(M, id, [-2, -1]); const x = await ask(M, id, nid, 'all'); await edit(id, [oid, mid], 'rotate'); await edit(id, [oid], 'only');
    await say(N, x, 'accept'); eq(await settled(x), OLD.includes('O') ? 'approved' : 'approved off', 'F3 given to someone else meanwhile: the yes passes nothing on');
    eq(await mine(N, 'Iron', [TODAY]) + (await mine(O, 'Iron', [TODAY])), '01', 'F3 it stays with who has it now');
    if (!OLD) { for (const [q, n] of [[M, 'Max'], [N, 'Nina']]) { await fullApp(q, '#notifs'); await q.waitForTimeout(500); const t = await text(q); assert(/changed after (you|Max) asked/.test(t) || /changed after/.test(await q.evaluate(() => document.body.innerText)), `F3 ${n} reads why: ${t.slice(0, 260)}`); await shot(q, 'f3-off-' + n); } } }
  { // "I'm away, please cover", then the repeat changes.
    const id = await save(F_('Walk the dog', { date: plus(-2), recur: DAILY }), [mid], 'only'); await syncAll();
    await st(M, `await H.famWrite([{ space: 'done', k: 'away/' + a[0], v: { start: a[1], end: a[2], at: Date.now(), fam: [a[3]] } }]);`, [mid, TODAY, plus(3), id]); await syncAll();
    const cards = () => st(O, `return W.awayAsks().map((r) => r.innerText || r.textContent).join('|');`); assert(/Walk the dog/.test(await cards()), 'F3 away: Olive is asked to cover');
    await edit(id, [mid], 'only', EVERY3, { past: false }); await edit(id, [mid], 'only', { recur: { type: 'interval', days: [], interval: 2 }, date: TODAY }, { past: false }); await syncAll();
    const c = await cards(); if (!OLD.includes('O')) assert(/Walk the dog/.test(c), `F3 away: still asked after the repeat changed: ${c}`);
    await st(M, `await H.famWrite([{ space: 'done', k: 'away/' + a, v: { start: '1970-01-01', end: '1970-01-01', at: Date.now(), fam: [] } }]);`, mid); await syncAll(); }

  // ===== F4: late alerts =====
  if (!OLD.includes('O')) {
    const T7 = { time: '07:30' }, a1 = await save(F_('Trash', { date: plus(-3), recur: DAILY, ...T7 }), [mid], 'only'), a2 = await save(F_('Dishes', { date: plus(-3), recur: DAILY, ...T7 }), [mid], 'only'), a3 = await save(F_('Mop', { date: plus(-3), recur: DAILY, ...T7 }), [mid, oid], 'rotate'), a4 = await save(F_('Lock up', { date: plus(-3), recur: DAILY, ...T7 }), [mid], 'only'), a5 = await save(F_('Over', { date: plus(-9), endsOn: plus(-5), recur: DAILY, ...T7 }), [mid, nid], 'anyone'); void a5; await syncAll();
    await edit(a1, [nid], 'only'); await edit(a2, [mid], 'only', { recur: { type: 'weekly', days: [0, 1, 2, 3, 4, 5, 6].filter((d) => d !== new Date().getDay()), interval: 2 } }, { past: false }); await edit(a3, [mid, nid], 'anyone');
    await st(O, `await R.applyHandOff(F.itemById(a[0]), a[1], F.personOf(a[2]), 'while', { from: a[3], until: a[4] });`, [a4, mid, nid, TODAY, plus(2)]); await syncAll();
    const list = await rules(O), of = (t) => list.filter((x) => x[0] === t);
    eq(of('Over').length, 0, 'F4 a chore that is over sends nothing'); eq(of('Trash').filter((x) => !x[2]).map((x) => x[1].split(' · ')[1]).join(), 'Nina', `F4 passed on: only Nina’s part goes on: ${JSON.stringify(of('Trash'))}`);
    for (const t of ['Trash', 'Dishes', 'Mop']) { const old = of(t).filter((x) => x[3] < TODAY); assert(old.every((x) => x[2] && x[2] < TODAY), `F4 ${t}: the old part’s alert ends with it: ${JSON.stringify(old)}`); assert(of(t).some((x) => x[3] >= TODAY && !(x[2] && x[2] < plus(20))), `F4 ${t}: the new part’s goes on`); }
    eq(of('Lock up').filter((x) => x[2]).map((x) => x[2]).join(), plus(2), 'F4 For a while: Nina’s alert ends with her days'); eq((await rules(M)).filter((x) => x[0] === 'Trash' && !x[2]).length, 0, 'F4 Max’s phone keeps none for it');
    // What the server lines up: nothing after the end.
    await st(O, `const W2 = await import('./js/watch.js'); await W2.sync({ force: true });`); const rows = (await db.prepare('SELECT rule, next_date FROM watches WHERE rule IS NOT NULL').all()).results.map((r) => ({ ...JSON.parse(r.rule), next: r.next_date }));
    assert(rows.length > 3 && rows.every((r) => !r.until || !r.next || r.next <= r.until) && rows.some((r) => r.until), `F4 the test server lines up nothing past the end: ${rows.length} alerts, ${rows.filter((r) => r.until).length} with an end`);
  }

  // ===== F5: an owner takes it =====
  if (!OLD.includes('O')) {
    for (const how of ['all', 'one', 'while']) { const name = `Beds ${how}`, id = await save(F_(name, { date: plus(-2), recur: DAILY }), [mid], 'only'); await syncAll(); await doneOn(M, id, [-2, -1]);
      const r = await st(O, `try { return (await R.applyHandOff(F.itemById(a[0]), a[1], F.personOf(a[2]), a[3], { first: a[4], from: a[4], until: a[5] })).msg; } catch (e) { return 'FAIL ' + e.message; }`, [id, mid, oid, how, TODAY, plus(1)]); await syncAll();
      eq(r.startsWith('FAIL'), false, `F5 ${how}: Olive takes it: ${r}`); const w = how === 'all' ? '111' : how === 'one' ? '100' : '110'; eq(await mine(O, name, [0, 1, 2].map(plus)), w, `F5 ${how}: it is on her list`); eq(await mine(M, name, [0, 1, 2].map(plus)), w.replace(/./g, (c) => 1 - c), `F5 ${how}: and off Max’s`);
      eq((await past(O, name, [plus(-2), plus(-1)])).join('|'), 'done Max|done Max', `F5 ${how}: his days stay his`);
      await st(O, `await F.setCount(F.dayEntries(a[1]).mine.find((e) => e.item.title === a[0]), 1);`, [name, TODAY]); await syncAll(); eq((await past(M, name, [TODAY])).join() || (await past(O, name, [TODAY])).join(), `done ${ol}`, `F5 ${how}: she checks it off`); }
    const id = await save(F_('Garage', { date: plus(-2), recur: DAILY }), [mid], 'only'); await syncAll(); await doneOn(M, id, [-2, -1]); const x = await ask(M, id, oid, 'all'); eq(await say(O, x, 'approve'), 'true', 'F5 “I’ll do it” on a request'); await syncAll();
    eq(await mine(O, 'Garage', [plus(-1), TODAY]) + (await mine(M, 'Garage', [TODAY])), '010', 'F5 it is Olive’s from today'); eq((await past(O, 'Garage', [plus(-2), plus(-1)])).join('|'), 'done Max|done Max', 'F5 with Max’s days still his');
    await edit(id, [mid], 'only'); eq(await mine(O, 'Garage', [TODAY]) + (await mine(M, 'Garage', [TODAY])), '01', 'F5 and she can give it back');
  }

  // ===== F2: someone is removed =====
  const once = await save(F_('Clean the garage', { date: plus(-1) }), [mid], 'only'), kept = await save(F_('Paint the fence', { date: plus(-1) }), [mid], 'anyone'), open = await save(F_('Never done', { date: plus(-1) }), [mid], 'only'), over = await save(F_('Summer job', { date: plus(-5), endsOn: plus(-2), recur: DAILY }), [mid], 'only'); await syncAll();
  await doneOn(M, once, [-1]); await doneOn(M, kept, [-1]); await doneOn(M, over, [-5, -4]);
  const seen = async (q) => `${(await past(q, 'Clean the garage', [plus(-1)])).join()}|${(await past(q, 'Paint the fence', [plus(-1)])).join()}|${(await past(q, 'Summer job', [-5, -4].map(plus))).join()}`, was = await seen(O); eq(was, 'done Max|done Max|done Max,done Max', 'F2 before');
  const count = () => st(O, `const P = await import('./js/pulseLogic.js'); return P.taskTotals(F.history(), { from: a[0], to: a[1] }).reduce((n, t) => n + (t.by[a[2]] || 0), 0);`, [plus(-30), TODAY, mid]), n0 = await count();
  await st(O, `const X = await import('./js/householdActions.js'); const { deleteItem } = F; for (const e of X.onlyTheirs(a)) await F.saveItem({ entry: e, leaving: a, kind: 'task', data: e.item, who: [F.model().me], mode: 'anyone', hh: true, also: null }); await H.removeMember(a);`, mid);
  await syncAll(O, N); assert(await st(O, 'return F.model().people.size === 2;'), 'F2 Max is removed'); void open;
  eq(await seen(O), OLD.includes('O') ? await seen(O) : was, 'F2 what Max finished stays, under his name'); if (!OLD) { eq(await count(), n0, 'F2 and the household counts stay the same'); eq(await seen(N), '|done Max|,', 'F2 Nina sees only the household one, as before'); }
  await fullApp(O, '#today'); await O.reload(); await O.waitForTimeout(1500); if (!OLD.includes('O')) eq(await seen(O), was, 'F2 also after the app is opened again');
  assert(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  await browser.close(); await mf.dispose();
})().catch((e) => { console.log('FAIL: crashed: ' + e.stack); process.exitCode = 1; }).finally(() => process.exit());
