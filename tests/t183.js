const __ROOT = require('path').resolve(__dirname, '..');
// Household habits on Today, in the Guide and in Stats: whose past days, times a week, several times a day. Needs three signed-in phones. Real Worker in Miniflare (port 8863).
const { chromium } = require('playwright');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/', API = 'http://127.0.0.1:8863';
const RKEY = 'reg-key-for-sync-tests-1', PW = 'correct horse battery';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
const plus = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const TODAY = plus(0);
const habit = (name, o = {}) => ({ name, emoji: '📖', color: '#16a34a', schedule: { type: 'daily', days: [], times: 3 }, goal: { type: 'check', target: 1, unit: '' }, target: null, reminder: null, archived: false, createdAt: TODAY, ...o });
const data = (o = {}) => ({ version: 6, settings: { onboarded: true, theme: 'light', notifications: false, timeFormat: '12' }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });

async function openApp(browser, pid, name, d, { api = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', hasTouch: true, deviceScaleFactor: 1 });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
  await ctx.addInitScript(([pid, name, d, cfg]) => {
    if (localStorage.getItem('dailyTracker:profiles')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: pid, profiles: [{ id: pid, name, avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:' + pid, JSON.stringify(d));
    if (cfg) localStorage.setItem('dailyTracker:pushConfig', JSON.stringify(cfg));
  }, [pid, name, d, api ? { serverUrl: API, registerKey: RKEY } : null]);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.clock.install({ time: new Date(TODAY + 'T09:00') });
  await p.goto(APP); await p.waitForSelector('.view-today');
  return p;
}
const st = (p, src, arg) => p.evaluate(async ([s, a]) => { const T = await import('./js/store.js'), F = await import('./js/family.js'), S = await import('./js/sync.js'), H = await import('./js/household.js'), X = await import('./js/asks.js'); return new Function('T', 'F', 'S', 'H', 'X', 'a', `return (async () => {${s}})()`)(T, F, S, H, X, a); }, [src, arg]);

(async () => {
  const browser = await chromium.launch();
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({ modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }], modulesRoot: SERVER_DIR + '/..', scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8863, host: '127.0.0.1', d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' } });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const O = await openApp(browser, 'po', 'Olive', data(), { api: true }), M = await openApp(browser, 'pm', 'Max', data(), { api: true }), N = await openApp(browser, 'pn', 'Nia', data(), { api: true });
  const all = [O, M, N], syncAll = async (n = 3) => { for (let i = 0; i < n; i++) for (const q of all) await st(q, 'await S.syncNow();'); };
  for (const [q, u, pid] of [[O, 'hholive', 'po'], [M, 'hhmax', 'pm'], [N, 'hhnia', 'pn']]) await st(q, `await S.createAccount({ username: a[0], password: a[1], registerKey: a[2] }); await S.syncProfiles([a[3]]); await S.syncNow();`, [u, PW, RKEY, pid]);
  await st(O, `await H.createHousehold({ name: 'Smiths' }); await S.syncNow();`);
  for (const [q, name] of [[M, 'Max'], [N, 'Nia']]) {
    const inv = await st(O, `return H.makeInvite({ name: a, role: 'member' });`, name);
    await st(q, `await H.acceptInvite(a);`, inv.link); await syncAll(2);
    await st(O, `await H.refresh(); await H.confirmJoin(a);`, inv.id); await syncAll(2);
  }
  const max = await st(M, 'return F.model().me;'), nia = await st(N, 'return F.model().me;');
  const add = (d, who, mode) => st(O, `return F.saveItem({ kind: 'habit', data: a[0], who: a[1], mode: a[2] });`, [d, who, mode]);
  const pills = await add(habit('Vitamins', { goal: { type: 'count', target: 2, unit: '' }, target: '08:00', targets: ['08:00', '20:00'] }), [max], 'only');
  const swim = await add(habit('Swim', { schedule: { type: 'perWeek', days: [], times: 2 }, target: '09:00' }), [max, nia], 'everyone');
  const cat = await add(habit('Feed cat'), [max], 'only'), bed = await add(habit('Make bed'), [max, nia], 'everyone');
  await syncAll();
  // Move the phones on: people join on the server's real day, so nothing before it counts. The Wednesday after next has its whole week behind it.
  const wed = (() => { for (let i = 8; ; i++) if (new Date(plus(i) + 'T12:00').getDay() === 3) return i; })();
  for (const q of all) { await q.clock.setSystemTime(new Date(plus(wed) + 'T11:00')); await q.reload(); await q.waitForSelector('.view-today'); }
  const tick = (q, id, n, v = 1) => st(q, `const e = F.dayEntries(a[1]).mine.find((x) => x.id === a[0]); await F.setCount(e, a[2]);`, [id, plus(n), v]);
  for (let i = 0; i < wed; i++) { await tick(M, cat, i); await tick(M, bed, i); }
  await tick(M, swim, wed - 2); await tick(M, swim, wed - 1); await tick(M, pills, wed);
  await syncAll(2);
  const row = (q, t) => q.evaluate((x) => [...document.querySelectorAll('li.family-row')].find((l) => l.dataset.title === x)?.innerText.replace(/\s+/g, ' ') ?? '', t);
  await M.reload(); await M.waitForSelector('li.family-row');
  assert(/by 8 PM/.test(await row(M, 'Vitamins')) && !/Late/.test(await row(M, 'Vitamins')), 'A1 one of two done: the next time shows, not late: ' + await row(M, 'Vitamins'));
  assert(/Done for this week/.test(await row(M, 'Swim')) && !/Late/.test(await row(M, 'Swim')), 'A2 a week that is done is not late: ' + await row(M, 'Swim'));
  const guide = await st(M, `const { dayItems } = await import('./js/guide/data.js'); return dayItems().mine.map((x) => x.title + (x.late ? ' late' : '')).sort().join();`);
  assert(guide === 'Feed cat,Make bed,Vitamins', 'A3 nor on the Guide’s list: ' + guide);

  // Max is taken off both habits; Nia takes over the cat.
  const give = (id, who, mode) => st(O, `const e = F.itemById(a[0]); return F.saveItem({ entry: e, kind: 'habit', data: e.item, who: a[1], mode: a[2] });`, [id, who, mode]);
  await give(cat, [nia], 'only'); await give(bed, [nia], 'only'); await syncAll();
  const names = (q, n) => st(q, `return F.dayEntries(a).mine.filter((e) => e.item.name !== 'Swim' && e.item.name !== 'Vitamins').map((e) => e.item.name + (e.done ? ' done' : '')).sort().join();`, plus(n));
  assert(await names(M, 3) === 'Feed cat done,Make bed done', 'B1 a past day keeps what Max did: ' + await names(M, 3));
  assert(await names(N, 3) === 'Make bed', 'B2 and Nia’s has only Nia’s own: ' + await names(N, 3));
  assert(await names(M, wed) === '' && await names(N, wed) === 'Feed cat,Make bed', 'B3 from today they are Nia’s: ' + await names(N, wed));
  const count = (q, aid) => st(q, `const H2 = await import('./js/taskHistory.js'), P = await import('./js/pulseLogic.js'), get = async () => { for (let i = 0; i < 50; i++) { const x = H2.habitState(a[0]); if (x) return x; await new Promise((r) => setTimeout(r, 100)); } }, s = await get(); return P.pulse(s, { from: a[1], to: a[2] }).habits.rows.filter((r) => ['Feed cat', 'Make bed'].includes(r.hb.name)).map((r) => r.c.done + '/' + r.c.total).join();`, [aid, TODAY, plus(wed)]);
  assert(await count(M, max) === `${wed}/${wed},${wed}/${wed}` && await count(O, max) === await count(M, max), `B4 Max’s Stats keep both, on both phones: ${await count(M, max)} ${await count(O, max)}`);
  // A check-off made on Max's phone before it heard of the change, and a delete undone from a past day.
  await st(M, `await H.famWrite([{ space: 'own', k: 'fam/' + F.model().hid + '/done/' + a[0] + '/' + a[1], v: null }]);`, [cat, plus(4)]);
  await st(M, `const e = F.dayEntries(a[1]).mine.find((x) => x.id === a[0]); await F.setCount(e, 0);`, [cat, plus(4)]);
  await st(M, `await H.famWrite([{ space: 'own', k: 'fam/' + F.model().hid + '/done/' + a[0] + '/' + a[1], v: { n: 1, at: Date.now(), by: F.model().me } }]);`, [cat, plus(4)]); await syncAll();
  assert(await names(M, 4) === 'Feed cat done,Make bed done', 'B6 a late check-off still counts for Max: ' + await names(M, 4));
  await tick(M, cat, 4, 0); await syncAll();
  assert(await names(M, 4) === 'Feed cat,Make bed done', 'B7 and can be taken off: ' + await names(M, 4));
  await st(O, `const e = F.dayEntries(a[1], a[2]).mine.find((x) => x.id === a[0]); await F.deleteItem(e);`, [cat, plus(3), max]);
  await O.locator('.toast button', { hasText: 'Undo' }).last().click(); await syncAll();
  assert(await names(N, wed) === 'Feed cat,Make bed', 'B8 undoing a delete from a past day keeps whose it is now: ' + await names(N, wed));
  await give(cat, [max], 'only'); await syncAll();
  assert(await names(M, wed) === 'Feed cat' && await names(M, 3) === 'Feed cat done,Make bed done' && await names(N, wed) === 'Make bed', 'B5 given back: ' + await names(M, wed));

  // Olive makes shared habits her own: the others keep their days, from today nobody else has it.
  const own = async (id) => { await st(O, `const e = F.itemById(a); window.moved = F.moveToPersonal({ entry: e, data: e.item });`, id); await O.locator('.sheet button, .dialog button, button', { hasText: /^Move$/ }).last().click(); assert(await st(O, 'return window.moved;') === true, 'moved'); await syncAll(); };
  const olive = await st(O, 'return F.model().me;'), walk = await add(habit('Walk', { createdAt: plus(wed) }), [olive, max], 'everyone'), plants = await add(habit('Plants', { createdAt: plus(wed) }), [olive, max], 'anyone'), lone = await add(habit('Lone', { createdAt: plus(wed) }), [olive, max], 'everyone'); await syncAll();
  await tick(M, walk, wed); await tick(O, walk, wed); await tick(M, plants, wed);
  for (const q of all) { await q.clock.setSystemTime(new Date(plus(wed + 1) + 'T11:00')); await q.reload(); await q.waitForSelector('.view-today'); } await syncAll();
  const has = (q, n) => st(q, `const d = F.dayEntries(a), g = [...d.mine.map((e) => e.item.name + (e.done ? ' done' : '')), ...d.group.map((e) => 'other ' + e.item.name)]; return g.filter((x) => /Walk|Plants|Lone|Feed cat/.test(x)).sort().join();`, plus(n));
  const stats = (q, aid) => st(q, `const H2 = await import('./js/taskHistory.js'), P = await import('./js/pulseLogic.js'), get = async () => { for (let i = 0; i < 50; i++) { const x = H2.habitState(a[0]); if (x) return x; await new Promise((r) => setTimeout(r, 100)); } }, s = await get(); return P.pulse(s, { from: a[1], to: a[2] }).habits.rows.filter((r) => /Walk|Plants/.test(r.hb.name)).map((r) => r.hb.name + ' ' + r.c.done + '/' + r.c.total).sort().join();`, [aid, TODAY, plus(wed + 1)]);
  await own(walk); await own(plants); await own(lone); await own(cat);
  assert(await has(M, wed) === 'Feed cat,Plants done,Walk done' && await has(M, wed + 1) === '', 'C1 Max keeps the days before, and has nothing from today: ' + await has(M, wed) + ' | ' + await has(M, wed + 1));
  assert(await stats(M, max) === 'Plants 1/1,Walk 1/1' && await stats(O, max) === 'Plants 1/1,Walk 1/1', 'C2 and Max’s Stats, on both phones: ' + await stats(M, max) + ' | ' + await stats(O, max));
  assert(await has(O, wed + 1) === '' && await stats(O, olive) === 'Plants 1/1,Walk 1/1', 'C3 Olive has each once: ' + await has(O, wed + 1) + ' | ' + await stats(O, olive));
  assert(await st(O, `const { visibleItems } = await import('./js/householdItems.js'); return visibleItems().map((i) => i.fields.name).filter((x) => /Walk|Plants|Lone|Feed cat/.test(x)).join() + F.model().items.has(a);`, lone) === 'false', 'C4 no list of the household has them, and one nobody else did is gone');
  await O.locator('.toast button', { hasText: 'Undo' }).last().click(); await syncAll();
  assert(await has(M, wed + 1) === 'Feed cat' && !await st(O, `return T.getState().habits.some((h) => h.name === 'Feed cat');`), 'C5 Undo gives it back: ' + await has(M, wed + 1));
  assert(!errs.length, 'no page errors: ' + errs.join(' | '));
  await browser.close(); await mf.dispose();
})().catch((e) => { console.log('FAIL: ' + e.stack); process.exit(1); });
