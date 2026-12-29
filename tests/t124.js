const __ROOT = require('path').resolve(__dirname, '..');
// Deleting a repeating task asks: just this one, this and every one after, or the whole series (own and household tasks).
// C: un-checking a household task and checking it off again counts for whoever did it, in their Stats.
// Needs a real browser for the dialog and the household sync. Real Worker in Miniflare (port 8855); owner O, member M.
const { chromium } = require('playwright');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8855';
const RKEY = 'reg-key-for-sync-tests-1';
const PW = 'correct horse battery';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return keyOf(d); };
const TODAY = day(0);
const task = (id, title, o = {}) => ({ id, title, notes: '', date: TODAY, time: null, duration: null, priority: 0, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, createdAt: 1, ...o });
const daily = { type: 'daily', days: [], interval: 2 };
const data = (o = {}) => ({ version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1, notifications: false, timeFormat: '24' }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });

async function openApp(browser, profiles) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', colorScheme: 'light' });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
  await ctx.addInitScript(([profs, api, rkey]) => {
    if (localStorage.getItem('dailyTracker:pushConfig')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: profs[0][0], profiles: profs.map(([id, name]) => ({ id, name, avatar: { type: 'emoji', emoji: '', color: '#6366f1' } })) }));
    for (const [id, , d] of profs) localStorage.setItem('dailyTracker:data:' + id, JSON.stringify(d));
    localStorage.setItem('dailyTracker:pushConfig', JSON.stringify({ serverUrl: api, registerKey: rkey }));
  }, [profiles, API, RKEY]);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(m.text()); });
  await p.goto(APP); await p.waitForTimeout(500);
  return { ctx, p };
}
const syncSt = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:sync') || 'null'));
const syncNow = (p) => p.evaluate(async () => (await import('./js/sync.js')).syncNow());
/** Run code in the page with S (sync), H (household), F (family), T (store), A (actions), R (family rows). */
const H = (p, src, arg) => p.evaluate(async ([s, a]) => {
  const S = await import('./js/sync.js'); const HH = await import('./js/household.js'); const F = await import('./js/family.js'); const T = await import('./js/store.js'); const A = await import('./js/actions.js'); const R = await import('./js/views/familyRows.js');
  try { return await new Function('S', 'H', 'F', 'T', 'A', 'R', 'a', 'return (async () => {' + s + '})()')(S, HH, F, T, A, R, a); } catch (e) { return { err: e.message }; }
}, [src, arg]);
const dialogText = (p) => p.evaluate(() => document.querySelector('.sheet.dialog')?.textContent || '');
const pick = async (p, label) => { await p.locator('.sheet.dialog button', { hasText: label }).first().click(); await p.waitForTimeout(500); };
const toastText = (p) => p.evaluate(() => document.getElementById('toasts')?.textContent || '');
const undo = async (p) => { await p.click('.toast-action:last-child'); await p.waitForTimeout(400); };
const own = (p, id) => H(p, `return T.getState().tasks.find((t) => t.id === a) || null;`, id);
/** Starts a delete without waiting for the dialog's answer. */
const waitFor = async (fn, ms = 8000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await new Promise((r) => setTimeout(r, 150)); } };
const startDelete = (p, id, k) => p.evaluate(([id, k]) => { import('./js/actions.js').then((A) => { window.__del = A.deleteTask(id, k); }); }, [id, k]).then(() => p.waitForTimeout(400));

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR + '/..', scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8855, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: 'x', VAPID_PRIVATE_KEY: 'x', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' },
    outboundService: async () => new Response(null, { status: 201 }),
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();
  try {
    // ===== Own tasks =====
    const O = await openApp(browser, [['po', 'Olive', data({ tasks: [
      task('w1', 'Water plants', { date: day(-5), recur: daily, doneDates: { [day(-1)]: true, [day(2)]: true }, exceptions: [day(-3), day(4)] }),
      task('w2', 'Stretch', { date: day(-2), recur: daily, doneDates: { [TODAY]: true } }),
      task('w3', 'Read', { date: day(-2), recur: daily }),
    ] })]]);
    const { p } = O;
    await startDelete(p, 'w1', TODAY);
    const dt = await dialogText(p);
    assert(/Just \w{3}, \w{3} \d+/.test(dt) && /\w{3}, \w{3} \d+ and every one after/.test(dt) && /The whole series/.test(dt) && /past check-offs stay/i.test(dt), 'A1 the dialog offers three choices and says past check-offs stay: ' + dt);
    await pick(p, 'and every one after');
    let w1 = await own(p, 'w1');
    assert(w1.endsOn === day(-1) && w1.doneDates[day(-1)] === true && !w1.doneDates[day(2)] && w1.exceptions.join() === day(-3), 'A2 this and every one after: ends yesterday, keeps past check-offs, drops later ones');
    assert(await H(p, `const L = await import('./js/logic.js'); const s = T.getState(); return [L.tasksOn(s, '${TODAY}').some((t) => t.id === 'w1'), L.tasksOn(s, '${day(-1)}').some((t) => t.id === 'w1')];`).then((r) => r.join()) === 'false,true', 'A3 gone from today on, still on past days');
    assert(/Deleted “Water plants” from today on/.test(await toastText(p)), 'A4 toast says from when');
    await undo(p);
    w1 = await own(p, 'w1');
    assert(!w1.endsOn && w1.doneDates[day(2)] === true && w1.exceptions.length === 2, 'A5 Undo puts the series back as it was');

    await startDelete(p, 'w2', TODAY);
    await pick(p, 'and every one after');
    const w2 = await own(p, 'w2');
    assert(w2.endsOn === TODAY && w2.doneDates[TODAY] === true, 'A6 already done today: today’s check-off stays, it stops after today');

    await startDelete(p, 'w1', day(-2));
    assert(/Today, \w{3}, \w{3} \d+, and every one after/.test(await dialogText(p)), 'A7 from a past day, the middle choice starts today (and names it)');
    await pick(p, 'and every one after');
    assert((await own(p, 'w1')).endsOn === day(-1), 'A8 a past day never ends the series before today');

    await startDelete(p, 'w3', TODAY);
    await pick(p, 'Just ');
    assert((await own(p, 'w3')).exceptions.includes(TODAY) && !(await own(p, 'w3')).endsOn, 'A9 just this one skips only that day');
    await startDelete(p, 'w3', TODAY);
    await pick(p, 'The whole series');
    assert(await own(p, 'w3') === null, 'A10 the whole series deletes the task');
    const rem = await H(p, `const R2 = await import('./js/myReminders.js'); return R2.myReminderItems({ ...T.getState(), tasks: [{ ...T.getState().tasks.find((t) => t.id === 'w1'), time: '08:00', reminder: 0 }] }).length;`);
    assert(rem === 0, 'A11 an ended series is no longer listed under My Reminders');

    // ===== Household tasks =====
    const M = await openApp(browser, [['pm', 'Max', data()]]);
    for (const [X, u, pid] of [[O, 'rdowner', 'po'], [M, 'rdmember', 'pm']]) {
      await H(X.p, `await S.createAccount({ username: '${u}', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['${pid}']); await S.syncNow(); await S.syncNow();`);
    }
    const oid = (await syncSt(O.p)).accountId, mid = (await syncSt(M.p)).accountId;
    const syncAll = async (...ps) => { for (let i = 0; i < 3; i++) for (const x of ps) await syncNow(x); };
    await H(O.p, `return H.createHousehold({ name: 'Smiths' });`);
    await syncAll(O.p);
    const inv = await H(O.p, `return H.makeInvite({ name: 'Max', role: 'member' });`);
    await H(M.p, `return H.acceptInvite(a);`, inv.link);
    await syncAll(O.p); await H(O.p, `return H.refresh();`); await H(O.p, `return H.confirmJoin(a);`, inv.id);
    await syncAll(M.p, O.p, M.p, O.p);
    await H(O.p, `await F.saveItem({ kind: 'task', data: { title: 'Trash out', date: '${day(-4)}', recur: { type: 'daily' } }, who: ['${oid}', '${mid}'], mode: 'rotate' });
      await F.saveItem({ kind: 'task', data: { title: 'Dishes', date: '${day(-4)}', recur: { type: 'daily' } }, who: ['${oid}', '${mid}'], mode: 'everyone' });`);
    await syncAll(O.p, M.p, O.p);
    const entry = (X, title, k) => `const x = F.dayEntries('${k}'); return [...x.mine, ...x.group].find((y) => y.item.title === '${title}') || null;`;
    const turns = (X) => H(X.p, `const m = F.model(); const it = [...m.items.values()].find((i) => i.fields.title === 'Trash out'); return [-4, -3, -2, -1, 0].map((n) => { const d = new Date(); d.setDate(d.getDate() + n); const k = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); return F.turnOf(m, it, k); }).join();`);
    const before = await turns(O);
    const label = await H(O.p, `const e = (() => { ${entry(O, 'Trash out', TODAY)} })(); return R.familyMenu(e).items.find((i) => /Delete/.test(i.label)).label;`);
    assert(label === 'Delete…', 'B1 a repeating household task’s menu says Delete…');
    // Just this one, from the menu
    await O.p.evaluate(([t]) => { Promise.all([import('./js/family.js'), import('./js/views/familyRows.js')]).then(([F, R]) => { const x = F.dayEntries(t); const e = [...x.mine, ...x.group].find((y) => y.item.title === 'Trash out'); R.familyMenu(e).items.find((i) => /Delete/.test(i.label)).run(); }); }, [day(1)]);
    await O.p.waitForTimeout(400);
    assert(/stay in the household’s history/.test(await dialogText(O.p)), 'B2 the household dialog says past check-offs stay in its history');
    await pick(O.p, 'Just ');
    await syncAll(O.p, M.p);
    assert(await H(M.p, entry(M, 'Trash out', day(1))) === null && await H(M.p, entry(M, 'Trash out', day(2))) !== null, 'B3 just this one: gone that day for everyone, back the day after');
    assert(await turns(O) === before, 'B4 turns before that day are unchanged');
    // Move just this one, from the menu: the day after next goes a week later
    const ahead = (X) => H(X.p, `const m = F.model(), it = [...m.items.values()].find((i) => i.fields.title === 'Trash out' && i.mode === 'rotate'); return a.map((k) => F.turnOf(m, it, k)).join();`, [3, 4, 5, 6, 7].map(day));
    const copyOf = (X) => H(X.p, `const it = [...F.model().items.values()].find((i) => i.fields.title === 'Trash out' && i.fields.recur.type === 'none'); return it ? { date: it.fields.date, who: it.who, mode: it.mode, ex: it.fields.exceptions?.length || 0 } : null;`);
    const repeats = (X, k) => H(X.p, `const d = F.dayEntries(a); return [...d.mine, ...d.group].some((e) => e.item.title === 'Trash out' && e.item.recur.type === 'daily');`, k);
    const aheadWas = await ahead(O), whose = await H(O.p, `return F.turnOf(F.model(), [...F.model().items.values()].find((i) => i.fields.title === 'Trash out'), a);`, day(2));
    const startMove = async () => { await O.p.evaluate(([t]) => { Promise.all([import('./js/family.js'), import('./js/views/familyRows.js')]).then(([F, R]) => { const x = F.dayEntries(t); const e = [...x.mine, ...x.group].find((y) => y.item.title === 'Trash out'); R.familyMenu(e).items.find((i) => /^Move just/.test(i.label)).run(); }); }, [day(2)]); await O.p.waitForTimeout(400); };
    await startMove(); await O.p.fill('.sheet.dialog input[type=date]', day(9)); await O.p.locator('.sheet.dialog .btn.primary').click(); await O.p.waitForTimeout(500);
    await syncAll(O.p, M.p);
    for (const [X, n] of [[O, 'owner'], [M, 'member']]) {
      const c = await copyOf(X);
      assert(c && c.date === day(9) && c.who.join() === whose && c.mode === 'anyone' && !c.ex, `M1 ${n}: a one-time copy on the new day, for whose turn it was: ` + JSON.stringify({ ...c, whose }));
      assert(!(await repeats(X, day(2))) && await repeats(X, day(3)) && await repeats(X, day(9)), `M2 ${n}: only that day is skipped`);
      assert(await ahead(X) === aheadWas, `M3 ${n}: everyone keeps their other turns: ` + await ahead(X));
    }
    assert(await H(M.p, `const d = F.dayEntries(a), e = [...d.mine, ...d.group].find((y) => y.item.title === 'Dishes'); return !R.familyMenu(e).items.some((i) => /^Move/.test(i.label));`, day(2)), 'M4 a member isn’t offered it, as with every change to a household task');
    await undo(O.p); await syncAll(O.p, M.p);
    assert(await copyOf(M) === null && await repeats(M, day(2)) && await ahead(M) === aheadWas, 'M5 one Undo takes the copy back and brings the day back, for everyone');
    // M ticks today, then O deletes this and every one after from today
    const tickToday = (X, title) => H(X.p, `const x = F.dayEntries('${TODAY}'); const e = [...x.mine, ...x.group].find((y) => y.item.title === '${title}'); return await F.setCount(e, e.target);`);
    await tickToday(O, 'Dishes'); await tickToday(M, 'Dishes');
    await syncAll(M.p, O.p, M.p, O.p);
    const histBefore = await H(O.p, `await new Promise((r) => setTimeout(r, 300)); return F.history().filter((e) => e.title === 'Dishes').length;`);
    await O.p.evaluate(([t]) => { Promise.all([import('./js/family.js'), import('./js/repeatDelete.js')]).then(([F, D]) => { const x = F.dayEntries(t); D.deleteFamily([...x.mine, ...x.group].find((y) => y.item.title === 'Dishes')); }); }, [TODAY]);
    await O.p.waitForTimeout(400);
    await pick(O.p, 'and every one after');
    await syncAll(O.p, M.p, O.p);
    const dishes = await H(M.p, `const m = F.model(); return [...m.items.values()].find((i) => i.fields.title === 'Dishes')?.fields.endsOn || null;`);
    assert(dishes === TODAY, 'B5 everyone did it today, so it stops after today (' + dishes + ')');
    assert(await H(M.p, entry(M, 'Dishes', TODAY)) !== null && await H(M.p, entry(M, 'Dishes', day(1))) === null, 'B6 still on today with its check-offs, gone tomorrow');
    assert(await H(O.p, `await new Promise((r) => setTimeout(r, 300)); return F.history().filter((e) => e.title === 'Dishes' && !e.deleted).length;`) === histBefore && histBefore === 2, 'B7 the household history keeps both check-offs');
    // An edit keeps the end
    await H(O.p, `const e = F.itemById([...F.model().items.values()].find((i) => i.fields.title === 'Dishes').id); const { endsOn, ...rest } = e.item; return F.saveItem({ entry: e, kind: 'task', data: { ...rest, title: 'Dishes!' }, who: e.who, mode: e.mode });`);
    assert(await H(O.p, `return [...F.model().items.values()].find((i) => i.fields.title === 'Dishes!')?.fields.endsOn;`) === TODAY, 'B8 editing an ended task keeps its end');
    // Just this one on a checked-off day takes that check-off out of the history (and Stats)
    const tickOn = (X, title, k) => H(X.p, `const x = F.dayEntries('${k}'); const e = [...x.mine, ...x.group].find((y) => y.item.title === '${title}'); return await F.setCount(e, e.target, { day: e.date, at: null });`);
    await tickOn(O, 'Trash out', day(-1)); await syncAll(O.p, M.p, O.p);
    const trashY = () => H(O.p, `await new Promise((r) => setTimeout(r, 300)); return F.history().filter((e) => e.title === 'Trash out' && e.k === '${day(-1)}').length;`);
    assert(await trashY() === 1, 'B8b yesterday’s check-off is in the history');
    await O.p.evaluate(([t]) => { Promise.all([import('./js/family.js'), import('./js/repeatDelete.js')]).then(([F, D]) => { const x = F.dayEntries(t); D.deleteFamily([...x.mine, ...x.group].find((y) => y.item.title === 'Trash out')); }); }, [day(-1)]);
    await O.p.waitForTimeout(400);
    await pick(O.p, 'Just ');
    await syncAll(O.p, M.p, O.p);
    assert(await trashY() === 0, 'B8c just this one on a done day takes its check-off out of the history');
    // Deleted days in the details card: each comes back with Restore, its check-off with it (owners only)
    const openDetails = (X, title) => X.p.evaluate(([t]) => Promise.all([import('./js/family.js'), import('./js/familyDetails.js'), import('./js/householdItems.js')]).then(([F, D, I]) => { const it = I.visibleItems().find((i) => i.fields.title === t); D.openFamilyDetails({ ...F.itemById(it.id), done: false, n: 0, target: 1, doneBy: [], date: F.itemById(it.id).item.date }); }), [title]).then(() => X.p.waitForTimeout(400));
    const removedRows = (X) => X.p.evaluate(() => [...document.querySelectorAll('#fd-removed .fd-removed-row')].filter((r) => r.offsetParent).map((r) => r.dataset.day));
    await openDetails(O, 'Trash out');
    assert((await removedRows(O)).join() === [day(-1), day(1)].join(), 'B8d the details card lists both deleted days: ' + (await removedRows(O)).join());
    await O.p.click(`#fd-removed .fd-removed-row[data-day="${day(-1)}"] button`); await O.p.waitForTimeout(500);
    assert(/Brought back “Trash out”/.test(await toastText(O.p)) && (await removedRows(O)).join() === day(1), 'B8e Restore brings the day back and the list updates');
    await syncAll(O.p, M.p, O.p);
    assert(await trashY() === 1, 'B8f the restored day’s check-off is back in the history');
    assert(await H(M.p, entry(M, 'Trash out', day(-1))) !== null, 'B8g the restored day is back for everyone');
    await O.p.keyboard.press('Escape'); await O.p.waitForTimeout(300);
    await openDetails(O, 'Dishes!');
    assert((await removedRows(O)).join() === 'end', 'B8h an ended series offers its later days back');
    await O.p.click('#fd-removed .fd-removed-row[data-day="end"] button'); await O.p.waitForTimeout(500);
    await syncAll(O.p, M.p, O.p);
    assert(await H(M.p, entry(M, 'Dishes!', day(1))) !== null && await O.p.evaluate(() => getComputedStyle(document.getElementById('fd-removed')).display) === 'none', 'B8i restoring the end makes it repeat again, and the empty list hides');
    await O.p.keyboard.press('Escape'); await O.p.waitForTimeout(300);
    await openDetails(M, 'Trash out');
    assert(await M.p.evaluate(() => !document.getElementById('fd-removed')), 'B8j members don’t get the deleted-days list');
    await M.p.keyboard.press('Escape'); await M.p.waitForTimeout(300);
    // Whole series
    await O.p.evaluate(([t]) => { Promise.all([import('./js/family.js'), import('./js/repeatDelete.js')]).then(([F, D]) => { const x = F.dayEntries(t); D.deleteFamily([...x.mine, ...x.group].find((y) => y.item.title === 'Trash out')); }); }, [TODAY]);
    await O.p.waitForTimeout(400);
    await pick(O.p, 'The whole series');
    await syncAll(O.p, M.p);
    assert(await H(M.p, `return [...F.model().items.values()].some((i) => i.fields.title === 'Trash out');`) === false, 'B9 the whole series is gone for everyone');

    // ===== C. Un-check, then check off again: the doer's Stats count it =====
    const YDAY = day(-1);
    await H(O.p, `await F.saveItem({ kind: 'task', data: { title: 'Laundry', date: '${YDAY}', recur: { type: 'none' } }, who: ['${mid}'], mode: 'anyone', hh: true });`);
    await syncAll(O.p, M.p, O.p);
    const tickL = (X, n, as = null) => H(X.p, `const x = F.dayEntries('${YDAY}', a); const e = [...x.mine, ...x.group].find((y) => y.item.title === 'Laundry'); return await F.setCount(e, ${n} ? e.target : 0, { day: e.date, at: null });`, as);
    const laundry = (X) => H(X.p, `await new Promise((r) => setTimeout(r, 300)); return F.history().filter((e) => e.title === 'Laundry').map((e) => [e.k, e.aid, e.by || '']);`);
    const kpiTasks = (X) => X.p.evaluate(() => [document.querySelector('#kpi-tasks .stat-value')?.textContent ?? null, document.querySelector('#kpi-tasks .stat-sub')?.textContent ?? null].join('|'));
    const openStats = (X, who) => X.p.evaluate(async (w) => { const c = (await import('./js/ctx.js')).ctx; c.ui.statsPeriod = 'd14'; c.ui.statsWho = w; location.hash = '#stats'; c.rerender(); }, who);
    /** [Tasks done, household ones] on that Stats page, once it has loaded. */
    const counts = async (X, who) => { await openStats(X, who); const v = await waitFor(async () => { const t = await kpiTasks(X); return /^\d+\|/.test(t) && t; }); const [a, b] = v.split('|'); return [Number(a), Number((b.match(/\d+/) || [0])[0])]; };
    await tickL(O, 1); await syncAll(O.p, M.p);
    assert(JSON.stringify(await laundry(O)) === JSON.stringify([[YDAY, oid, '']]), 'C1 checked off from the owner’s own Today: the owner did it');
    const [maxBefore, ownBefore] = [await counts(O, mid), await counts(O, 'me')];
    await tickL(O, 0); await tickL(O, 1, mid); await syncAll(O.p, M.p, O.p);
    assert(JSON.stringify(await laundry(O)) === JSON.stringify([[YDAY, mid, '']]), 'C2 un-checked, then checked off from Max’s Today: Max did it, on its own day: ' + JSON.stringify(await laundry(O)));
    const maxAfter = await waitFor(async () => { const c = await counts(O, mid); return c[1] === maxBefore[1] + 1 && c; });
    assert(maxAfter && maxAfter[0] === maxBefore[0] + 1, 'C3 the owner sees it added to Max’s Tasks done: ' + JSON.stringify([maxBefore, maxAfter]));
    const ownAfter = await counts(O, 'me');
    assert(ownAfter[0] === ownBefore[0] - 1 && ownAfter[1] === ownBefore[1] - 1, 'C4 and taken out of the owner’s own: ' + JSON.stringify([ownBefore, ownAfter]));
    await tickL(M, 0); await syncAll(M.p);
    assert((await laundry(M)).length === 0, 'C5 Max un-checks it on his phone');
    await tickL(M, 1); await syncAll(M.p, O.p, M.p);
    assert(JSON.stringify(await laundry(M)) === JSON.stringify([[YDAY, mid, '']]), 'C6 and checks it off again');
    const mine = await counts(M, 'me');
    assert(mine[1] === maxAfter[1], 'C7 Max’s own Stats count it too: ' + JSON.stringify([mine, maxAfter]));
    await M.p.click('#st-line-hh'); await M.p.waitForTimeout(200);
    assert(/Laundry/.test(await M.p.evaluate(() => document.querySelector('ul.st-tasks[data-line="hh"]')?.textContent ?? '')), 'C8 the Household tasks done line lists it');
    await M.ctx.close(); await O.ctx.close();
  } finally {
    assert(errs.length === 0, 'no page errors: ' + errs.join(' | '));
    await browser.close(); await mf.dispose();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
