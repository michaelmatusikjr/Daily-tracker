const __ROOT = require('path').resolve(__dirname, '..');
// 4.30, a household, changes in a row: chores passed on keep who did them, two finishes and one taken back, a repeat in parts deleted as one,
// back early after a change, and "I’ll do it" when someone is removed. The Guide and the full app must agree. Miniflare, port 8876. SHOTS=dir saves pictures.
const { chromium } = require('playwright');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/', API = 'http://127.0.0.1:8876';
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
  await p.goto(APP); await p.waitForSelector('.view-today');
  return p;
}
const st = (p, src, arg) => p.evaluate(async ([s, a]) => {
  const T = await import('./js/store.js'), F = await import('./js/family.js'), S = await import('./js/sync.js'), H = await import('./js/household.js'), A = await import('./js/actions.js'), W = await import('./js/away.js'), L = await import('./js/logic.js'), C = await import('./js/whoDid.js');
  return new Function('T', 'F', 'S', 'H', 'A', 'W', 'L', 'C', 'a', `return (async () => {${s}})()`)(T, F, S, H, A, W, L, C, a);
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
  const mf = new Miniflare({ modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }], modulesRoot: SERVER_DIR + '/..', scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8876, host: '127.0.0.1', d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' } });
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
  const me = (q) => st(q, 'return F.model().me;'), mid = await me(M), nid = await me(N), oid = await me(O);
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

  // ===== 1: a chore passed on, again and again =====
  const dog = await save(F_('Feed the dog', { date: plus(-6), recur: DAILY }), [mid], 'only'); await syncAll();
  for (let i = -6; i < 0; i++) await st(M, `await F.setCount(F.entryById(a[0], a[1]), 1, { day: a[1], at: new Date(a[1] + 'T18:00:00').getTime() });`, [dog, plus(i)]);
  await syncAll();
  const DAYS = [-6, -5, -4, -3, -2, -1].map(plus), six = DAYS.map(() => 'done Max').join('|');
  const steady = async (what) => { for (const [q, n] of [[O, 'the owner'], [M, 'Max']]) { eq((await past(q, 'Feed the dog', DAYS)).join('|'), six, `1 ${what}: ${n} still sees Max’s six days`); } eq(await sums(O, 'Feed the dog'), '6:Max6 pitched 0', `1 ${what}: one line in the charts, six by Max`); };
  await steady('before'); await fullApp(O, `#today/${plus(-1)}`); await shot(O, 'h1-before');
  await edit(dog, [mid, nid], 'anyone'); await steady('Nina is added');
  eq((await past(N, 'Feed the dog', [plus(-1), TODAY])).join('|'), '|open ', '1 Nina: Max’s day is no miss of hers; today is open');
  await edit(dog, [mid, nid], 'everyone'); await steady('everyone their own'); await edit(dog, [mid, nid, oid], 'rotate'); await steady('taking turns'); await edit(dog, [nid], 'only'); await steady('only Nina'); await edit(dog, [mid], 'only'); await steady('only Max again');
  await edit(dog, [mid], 'only', { recur: { type: 'interval', days: [], interval: 1 + 1 } }, { past: false }); await steady('and another repeat');
  await fullApp(O, '#today'); await O.evaluate((k) => { location.hash = '#today/' + k; }, plus(-1)); await O.waitForTimeout(900); await O.locator('#done-toggle').click().catch(() => {}); await O.waitForTimeout(400); await shot(O, 'h1'); assert(/Feed the dog/.test(await text(O)), `1 it is on the past day’s page: ${(await text(O)).slice(0, 260)}`);
  await guide(N); const gn = await text(N); assert(!/missed/i.test(gn), `1 the Guide asks Nina about nothing missed: ${gn.slice(0, 200)}`); await shot(N, 'h1-guide');
  await guide(O); await pick(O, 'progress'); await pick(O, 'House'); await shot(O, 'h1-house'); await fullApp(O, '#stats');
  // Your own task given away, and a household one taken back.
  await st(O, `T.update((s) => { s.tasks.push({ id: 'bed', title: 'Change the sheets', notes: '', date: a[0], time: null, duration: null, category: null, reminder: null, reminderAt: null, recur: { type: 'daily', days: [], interval: 2 }, done: false, doneDates: Object.fromEntries(a[1].map((k) => [k, true])), exceptions: [], order: 1, createdAt: 1 }); });`, [plus(-6), DAYS]);
  const move = async (src, a) => { st(O, src, a).catch(() => {}); await O.waitForTimeout(600); console.log('   ' + await sheet(O)); await option(O, 'Move'); await O.waitForTimeout(700); await syncAll(); };
  const ownDays = () => st(O, `const L = await import('./js/logic.js'); return a.map((k) => L.tasksOn(T.getState(), k).filter((t) => t.title === 'Change the sheets').map((t) => (L.isTaskDone(t, k) ? 'done' : 'open')).join()).join('|');`, [...DAYS, TODAY]);
  const mineSix = DAYS.map(() => 'done').join('|') + '|';
  await move(`const t = T.getState().tasks.find((x) => x.id === 'bed'); await F.moveToFamily({ kind: 'task', personalId: 'bed', data: { ...t }, who: [a], mode: 'only', also: null, hh: false });`, nid);
  eq(await ownDays(), mineSix, '1 your own task given to Nina: your days stay yours'); eq((await past(N, 'Change the sheets', [...DAYS, TODAY])).join('|'), '||||||open ', '1 she starts today, with nothing missed');
  await O.locator('#toasts button', { hasText: 'Undo' }).last().click(); await O.waitForTimeout(700); await syncAll(); eq(await ownDays(), mineSix + 'open', '1 Undo: all yours again');
  const lawn = await save(F_('Mow', { date: plus(-6), recur: DAILY }), [nid, oid], 'anyone'); await syncAll(); for (const k of DAYS) await st(N, `await F.setCount(F.entryById(a[0], a[1]), 1, { day: a[1], at: null });`, [lawn, k]); await syncAll();
  await move(`const e = F.itemById(a); await F.moveToPersonal({ entry: e, data: e.item });`, lawn);
  eq((await past(O, 'Mow', DAYS)).join('|'), DAYS.map(() => 'done Nina').join('|'), '1 a household task taken to your own list: Nina’s days stay hers');
  eq(await st(O, `const L = await import('./js/logic.js'); return a.map((k) => L.tasksOn(T.getState(), k).filter((t) => t.title === 'Mow').length).join('');`, [...DAYS, TODAY]), '0000001', '1 yours starts today');
  // A one-time task and checks for the same day.
  const vac = await save(F_('Vacuum', { recur: DAILY, date: plus(-1) }), [mid, nid], 'anyone'); await syncAll();
  await st(N, `await C.checkOff(F.entryById(a[0], a[1]), 1, 'Vacuum');`, [vac, TODAY]); await syncAll(); await edit(vac, [oid, mid], 'everyone');
  eq((await past(O, 'Vacuum', [TODAY, plus(1)])).join('|'), 'done Nina|open ', '1 done today, then passed on: today stays Nina’s, the change starts tomorrow');

  // ===== 2: two finishes, one taken back =====
  const bins = await save(F_('Take out bins'), [mid, nid, oid], 'anyone'); await syncAll();
  const both = async () => { for (const q of [M, N]) await q.net(false); for (const q of [M, N]) await st(q, `C.checkOff(F.entryById(a[0], a[1]), 1, 'Take out bins').catch(() => {}); await new Promise((r) => setTimeout(r, 400));`, [bins, TODAY]); for (const q of [M, N]) await q.net(true); await syncAll(); };
  const undo = async (q) => { await st(q, `await F.setCount(F.entryById(a[0], a[1]), 0);`, [bins, TODAY]); await syncAll(); }, now = async (q) => (await past(q, 'Take out bins', [TODAY]))[0];
  for (const [first, a, b] of [[N, 'Max', M], [M, 'Nina', N]]) {
    await both(); eq(await now(O), 'done Max+Nina', '2 both names');
    await fullApp(first, '#today'); if (a === 'Max') await shot(first, 'h2-both'); await undo(first);
    if (a === 'Max') { console.log('   ' + await toast(first)); await shot(first, 'h2'); }
    for (const q of all) eq(await now(q), `done ${a}`, '2 one is taken back: the other name stays');
    await undo(b); for (const q of all) eq(await now(q), 'open ', '2 the last one is taken back: open again');
  }
  await both(); await st(O, `await F.setCount(F.entryById(a[0], a[1]), 0);`, [bins, TODAY]); await syncAll(); eq(await now(M), 'open ', '2 an owner who did not do it reopens it');

  // ===== 4: the whole series =====
  const plants = await save(F_('Water plants', { date: plus(-5), recur: DAILY }), [mid], 'only'); await syncAll();
  for (const i of [-5, -4, -3]) await st(M, `await F.setCount(F.entryById(a[0], a[1]), 1, { day: a[1], at: null });`, [plants, plus(i)]); await syncAll();
  await edit(plants, [mid], 'only', { recur: { type: 'weekdays', days: [], interval: 2 } }, { past: false }); await edit(plants, [mid, nid], 'anyone');
  const parts = () => st(O, `return [...F.model().items.values()].filter((i) => i.fields.title === 'Water plants').map((i) => [i.id, i.mode, i.who.length, i.fields.date, i.fields.endsOn || ''].join()).sort().join('|');`), was = await parts(), wasPast = (await past(O, 'Water plants', [-5, -4, -3, -2].map(plus))).join('|');
  assert(was.split('|').length === 2 && wasPast === 'done Max|done Max|done Max|open ', `4 two parts: ${was} ${wasPast}`);
  for (const from of ['live', 'old']) {
    st(O, `const R = await import('./js/repeatDelete.js'); const l = F.halvesOf(a[0]), live = F.latestOf(a[0]), id = a[1] === 'live' ? live : l.find((x) => x.id !== live).id; R.deleteFamily({ ...F.itemById(id), date: a[1] === 'live' ? a[2] : a[3] });`, [plants, from, TODAY, plus(-3)]).catch(() => {}); await O.waitForTimeout(700);
    if (from === 'live') await shot(O, 'h4-ask'); await option(O, 'whole series'); await waitFor(async () => (await parts()) === ''); eq(await parts(), '', `4 the whole series, asked from the ${from} part: nothing is left`);
    await O.locator('#toasts button', { hasText: 'Undo' }).last().click(); await waitFor(async () => (await parts()) === was); await syncAll(); eq(await parts(), was, '4 Undo: both parts are back'); eq((await past(M, 'Water plants', [-5, -4, -3, -2].map(plus))).join('|'), wasPast, '4 with the days that were done');
  }

  // ===== 11: back early after a change =====
  const beds = await save(F_('Make the beds', { recur: DAILY, date: plus(-2) }), [mid, nid], 'everyone'), mail = await save(F_('Get the mail', { recur: DAILY, date: plus(-2) }), [mid], 'only'); await syncAll();
  await st(O, `const plan = await W.loadAway(a[2]), rows = W.rowsFor(plan, a[0], a[1]); await W.saveAway(plan, rows.map((r) => ({ ...r, pick: 'skip' })), a[0], a[1]);`, [TODAY, plus(5), mid]); await syncAll();
  const his = (t, k) => st(M, `return F.dayEntries(a[1]).mine.filter((e) => e.item.title === a[0]).length;`, [t, k]);
  eq(`${await his('Make the beds', plus(2))}${await his('Get the mail', plus(2))}`, '00', '11 away: both are off Max’s list');
  await edit(beds, [mid, nid], 'everyone', { recur: { type: 'interval', days: [], interval: 2 }, date: TODAY }, { past: false }); await edit(mail, [mid], 'only', { recur: { type: 'weekly', days: [0, 1, 2, 3, 4, 5, 6], interval: 2 }, title: 'Get the mail' }, { past: false });
  await st(O, 'await W.endAway(a);', mid); console.log('   ' + await toast(O)); await syncAll();
  const back = []; for (let i = 0; i < 6; i++) back.push([await his('Make the beds', plus(i)), await his('Get the mail', plus(i))]);
  assert(back.some((x) => x[0]) && back.every((x) => x[1] === 1), `11 back early: the changed chores are on his list again: ${JSON.stringify(back)}`);
  const due = await st(N, `return [0, 1, 2, 3, 4, 5].map((i) => F.dayEntries(a[i]).mine.filter((e) => e.item.title === 'Make the beds').length);`, [0, 1, 2, 3, 4, 5].map(plus)); eq(back.map((x) => x[0]).join(), due.join(), '11 on the same days as Nina’s'); await fullApp(M, '#today'); await shot(M, 'h11');

  // ===== 10, 1: someone is removed =====
  const trash = await save(F_('Sort the recycling', { recur: DAILY, date: plus(-3) }), [mid], 'only'); await syncAll(); for (const i of [-3, -2, -1]) await st(M, `await F.setCount(F.entryById(a[0], a[1]), 1, { day: a[1], at: null });`, [trash, plus(i)]);
  await syncAll(); const before = await sums(O, 'Feed the dog'), seen = (await past(O, 'Feed the dog', DAYS)).join('|');
  await O.evaluate(() => { localStorage.setItem('dailyTracker:guide', '1'); location.hash = '#settings/household'; }); await O.waitForTimeout(900);
  O.evaluate(async (a) => { const X = await import('./js/householdActions.js'), H = await import('./js/household.js'); X.removePerson(H.status().people.find((p) => p.accountId === a), async (fn) => { try { await fn(); return true; } catch (e) { window.failed = e.message; return false; } }); }, mid).catch(() => {}); await O.waitForTimeout(700); console.log('   ' + await sheet(O)); await shot(O, 'h10');
  await option(O, 'I’ll do'); await option(O, 'Continue'); await option(O, 'Remove'); const gone = await waitFor(() => st(O, 'return F.model().people.size === 2;')); assert(gone, `10 “I’ll do them”: Max is removed: ${await O.evaluate(() => window.failed || '')}`); await syncAll(O, N);
  const own = await st(O, `return T.getState().tasks.map((t) => t.title).sort().join();`); assert(/Feed the dog/.test(own) && /Get the mail/.test(own) && /Sort the recycling/.test(own), `10 his chores are Olive’s own now: ${own}`);
  assert(await st(O, `const L = await import('./js/logic.js'); return L.tasksOn(T.getState(), a).some((t) => t.title === 'Sort the recycling') && !L.tasksOn(T.getState(), a2).some((t) => t.title === 'Sort the recycling');`.replace('a2', `'${plus(-1)}'`), TODAY), '10 they start today, with no misses before');
  eq((await past(O, 'Feed the dog', DAYS)).join('|'), seen, '1 the past days keep Max’s name after he left'); eq((await past(N, 'Sort the recycling', [-3, -2, -1].map(plus))).join('|'), '||', '1 Nina doesn’t get his past chores');
  eq((await past(O, 'Sort the recycling', [-3, -2, -1].map(plus))).join('|'), 'done Max|done Max|done Max', '1 Olive sees who did them'); eq(await sums(O, 'Feed the dog'), before, '1 and the charts stay the same');
  await fullApp(O, '#today'); await O.evaluate((k) => { location.hash = '#today/' + k; }, plus(-1)); await O.waitForTimeout(900); await shot(O, 'h10-past'); console.log('   ' + (await text(O)).slice(0, 500)); await O.evaluate(() => { location.hash = '#today'; }); await O.waitForTimeout(900); await shot(O, 'h10-after');
  await guide(O); await pick(O, 'progress'); await pick(O, 'House'); console.log('   ' + (await text(O)).slice(0, 500)); await shot(O, 'h10-house');
  assert(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  await browser.close(); await mf.dispose();
})().catch((e) => { console.log('FAIL: crashed: ' + e.stack); process.exitCode = 1; }).finally(() => process.exit());
