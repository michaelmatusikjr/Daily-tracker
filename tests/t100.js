const __ROOT = require('path').resolve(__dirname, '..');
// #151 one profile per account (js/combine.js, js/combineUi.js, SYNC.md › One profile per account). Real Worker in Miniflare
// (port 8839). Covers: the planner (stable merged ids, a category per profile incl. the kept one, journal blocks, sleep, habit
// categories); the signed-out guided sheet (card on Today, backup first, preview, Combine, Undo restores byte-for-byte); crash
// safety (a reload after "snapped" or mid-write finishes the combine exactly once); the menu has no "Add profile"; an import
// adds to the current profile (twice = once) or replaces it, never a new profile; habit category chips; and synced: A combines,
// B follows (sources retired, ids and times preserved, B's offline edit to a source is redirected into the combined profile).
const { chromium } = require('playwright');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8839';
const RKEY = 'reg-key-for-sync-tests-1';
const PW = 'correct horse battery';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const TODAY = keyOf(new Date());
const task = (id, title, o = {}) => ({ id, title, notes: '', date: TODAY, time: null, duration: null, priority: 0, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, createdAt: 1, ...o });
const habit = (id, name, o = {}) => ({ id, name, icon: '✅', color: '#6366f1', schedule: { type: 'daily' }, createdAt: 1, ...o });
const data = (o = {}) => ({ version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1, notifications: false, timeFormat: '24' }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });
const HOME = () => data({ tasks: [task('t1', 'home task'), task('t2', 'home other')], habits: [habit('h1', 'Read')], journal: { '2026-12-01': { note: 'home note' } } });
const WORK = () => data({ settings: { onboarded: true, theme: 'dark', weekStart: 0, notifications: false, timeFormat: '12' }, tasks: [task('t1', 'work task')], habits: [habit('h1', 'Standup')], journal: { '2026-12-01': { note: 'work note' }, '2026-12-02': { note: 'only work' } } });

async function openApp(browser, { profiles = null } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', colorScheme: 'light', deviceScaleFactor: 1, acceptDownloads: true });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
  await ctx.addInitScript(([profs, api, rkey]) => {
    if (localStorage.getItem('dailyTracker:pushConfig')) return;
    if (profs) {
      localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: profs[0][0], profiles: profs.map(([id, name]) => ({ id, name, avatar: { type: 'emoji', emoji: '', color: '#6366f1' } })) }));
      for (const [id, , d] of profs) localStorage.setItem('dailyTracker:data:' + id, JSON.stringify(d));
    }
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
    localStorage.setItem('dailyTracker:pushConfig', JSON.stringify({ serverUrl: api, registerKey: rkey }));
  }, [profiles, API, RKEY]);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|crash test/.test(m.text())) errs.push(m.text()); });
  await p.goto(APP); await p.waitForTimeout(500);
  return { ctx, p };
}
const lsJSON = (p, k) => p.evaluate((x) => JSON.parse(localStorage.getItem(x) || 'null'), k);
const lsRaw = (p, k) => p.evaluate((x) => localStorage.getItem(x), k);
const syncSt = (p) => lsJSON(p, 'dailyTracker:sync');
const profData = (p, id) => lsJSON(p, 'dailyTracker:data:' + id);
const profiles = (p) => lsJSON(p, 'dailyTracker:profiles').then((x) => x.profiles.map((y) => y.id));
const syncNow = (p) => p.evaluate(async () => (await import('./js/sync.js')).syncNow());
/** Run code in the page with S (sync), CB (combine), T (store); errors come back as { err }. */
const R = (p, src, arg) => p.evaluate(async ([s, a]) => {
  const S = await import('./js/sync.js'); const CB = await import('./js/combine.js'); const T = await import('./js/store.js');
  try { return await new Function('S', 'CB', 'T', 'a', 'return (async () => {' + s + '})()')(S, CB, T, a); } catch (e) { return { err: e.message }; }
}, [src, arg]);
const mutate = (p, id, src) => p.evaluate(async ([id, s]) => (await import('./js/store.js')).mutateProfileData(id, new Function('s', s)), [id, src]);
const text = (p, sel = 'main') => p.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ')).catch(() => '');
const dlg = (p) => p.locator('.sheet-root.open .sheet').last().textContent().then((t) => (t || '').replace(/\s+/g, ' ')).catch(() => '');
const clickDlg = async (p, label) => { const b = p.locator(`.sheet-root.open button:text-is("${label}")`).last(); await b.waitFor({ timeout: 8000 }); await b.click(); await p.waitForTimeout(300); };

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR, scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8839, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();

  // ===== Planner =====
  const L = await openApp(browser, { profiles: [['pa', 'Home', HOME()], ['pb', 'Work', WORK()]] });
  const plan = await R(L.p, `
    const tgt = { pid: 'pa', meta: { name: 'Home' }, data: T.rawProfileData('pa') && JSON.parse(T.rawProfileData('pa')) };
    const src = [{ pid: 'pb', meta: { name: 'Work' }, data: JSON.parse(T.rawProfileData('pb')) }];
    const a = CB.planCombine({ target: tgt, sources: src, settingsFrom: 'pa', id: 'x', at: 1 });
    const b = CB.planCombine({ target: tgt, sources: src, settingsFrom: 'pa', id: 'x', at: 1 });
    return { same: JSON.stringify(a.data) === JSON.stringify(b.data), d: a.data, mid: CB.mergedId('pb', 'task', 't1'), mid2: CB.mergedId('pb', 'task', 't1'), mid3: CB.mergedId('pc', 'task', 't1') };`);
  assert(plan.same && plan.mid === plan.mid2 && plan.mid !== plan.mid3 && /^m[0-9a-z]{14}$/.test(plan.mid), 'P1 the plan is deterministic; merged ids are stable per (profile, kind, id)');
  const catName = (d, id) => d.categories?.find((c) => c.id === id)?.name;
  const wt = plan.d.tasks.find((t) => t.id === plan.mid), ht = plan.d.tasks.find((t) => t.id === 't1');
  assert(wt && wt.title === 'work task' && catName(plan.d, wt.category) === 'Work', 'P2 a source task gets a new id and the category named after its profile');
  assert(ht && ht.title === 'home task' && catName(plan.d, ht.category) === 'Home', 'P3 the kept profile\'s own tasks get its category too (C3)');
  const hw = plan.d.habits.find((x) => x.name === 'Standup'), hr = plan.d.habits.find((x) => x.name === 'Read');
  assert(hw && catName(plan.d, hw.category) === 'Work' && hr && catName(plan.d, hr.category) === 'Home', 'P4 habits get categories (U3)');
  const j1 = plan.d.journal['2026-12-01']?.note || '';
  assert(/home note/.test(j1) && /work note/.test(j1) && /Work/.test(j1) && /— Work —\nonly work$/.test(plan.d.journal['2026-12-02']?.note || ''), 'P5 a shared journal day is joined with a block per profile; a source day is always labelled: ' + JSON.stringify(plan.d.journal).slice(0, 200));
  assert(plan.d.settings.theme === 'light', 'P6 settings come from the chosen profile');
  // QA H2 / H3 / L1: short notes, edited blocks, labels used twice, no cut at the cap.
  const qa = await R(L.p, `
    const mk = (pid, name, journal) => ({ pid, meta: { name }, data: T.normalize({ ...T.defaultState(), journal }) });
    const r1 = CB.planCombine({ target: mk('T', 'Me', { '2026-12-01': { note: 'Felt good, looked ok' } }), sources: [mk('A', 'Work', { '2026-12-01': { note: 'ok' } })], settingsFrom: 'T' });
    const r2 = CB.planCombine({ target: mk('T', 'Michael', {}), sources: [mk('A', 'Me', { '2026-12-01': { note: 'first device note' } }), mk('B', 'Me', { '2026-12-01': { note: 'second device note' } })], settingsFrom: 'T' });
    const r3 = CB.planCombine({ target: mk('T', 'Home', { '2026-12-01': { note: 'mine\\n\\n— Work —\\nedited by me' } }), sources: [mk('import', 'Work', { '2026-12-01': { note: 'original' } })], settingsFrom: 'T' });
    const r4 = CB.planCombine({ target: mk('T', 'Home', { '2026-12-01': { note: 'mine\\n\\n— Work —\\noriginal' } }), sources: [mk('import', 'Work', { '2026-12-01': { note: 'original' } })], settingsFrom: 'T' });
    const big = 'x'.repeat(25000), big2 = 'y'.repeat(25000);
    const r5 = CB.planCombine({ target: mk('T', 'Home', { '2026-12-01': { note: big } }), sources: [mk('A', 'Work', { '2026-12-01': { note: big2 } })], settingsFrom: 'T' });
    return { n1: r1.data.journal['2026-12-01'].note, n2: r2.data.journal['2026-12-01'].note, l2: [r2.markers.A.label, r2.markers.B.label], n3: r3.data.journal['2026-12-01'].note, n4: r4.data.journal['2026-12-01'].note, n5: r5.data.journal['2026-12-01'].note.length, ok5: r5.data.journal['2026-12-01'].note.includes(big) && r5.data.journal['2026-12-01'].note.includes(big2) };`);
  assert(/— Work —\nok$/.test(qa.n1), 'Q1 (H2) a short note ("ok") contained in T\'s text is still added: ' + JSON.stringify(qa.n1));
  assert(/first device note/.test(qa.n2) && /second device note/.test(qa.n2) && JSON.stringify(qa.l2) === '["Me","Me 2"]', 'Q2 (H3) two sources with the same name get their own blocks ("Me", "Me 2"), stored in the markers: ' + JSON.stringify(qa));
  assert(/edited by me/.test(qa.n3) && /— Work 2 —\noriginal/.test(qa.n3), 'Q3 (H2) an import never reverts an edited block: its text goes into a new block');
  assert(qa.n4 === 'mine\n\n— Work —\noriginal', 'Q4 the same block text again adds nothing (re-import)');
  assert(qa.ok5 && qa.n5 > 50000, 'Q5 (L1) notes past 25 000 characters are put together whole, never cut: ' + qa.n5);

  // ===== Signed out: the guided sheet =====
  await L.p.evaluate(() => { location.hash = '#today'; }); await L.p.waitForTimeout(300);
  assert(await L.p.locator('.combine-card').count() === 1, 'U1 a card on Today offers combining (2+ profiles)');
  const before = { a: await lsRaw(L.p, 'dailyTracker:data:pa'), b: await lsRaw(L.p, 'dailyTracker:data:pb'), idx: (await lsJSON(L.p, 'dailyTracker:profiles')).profiles.map((x) => x.id) };
  await L.p.click('#combine-card-go'); await L.p.waitForTimeout(300);
  assert(await L.p.locator('#combine-next').isDisabled(), 'U2 step 1: Next waits for the backup');
  const dl = L.p.waitForEvent('download', { timeout: 8000 }).catch(() => null);
  await L.p.click('#combine-backup');
  const file = await dl;
  assert(file && /daily-tracker-backup/.test(file.suggestedFilename()), 'U3 the backup file is saved');
  const backupPath = file ? await file.path() : null;
  await L.p.waitForTimeout(300);
  await L.p.click('#combine-next'); await L.p.waitForTimeout(200);
  assert(await L.p.locator('.sheet-root.open input[data-pid]').count() === 2 && await L.p.isChecked('.sheet-root.open input[data-pid="pb"]'), 'U4 step 2 lists both profiles, checked');
  await L.p.click('#combine-next'); await L.p.waitForTimeout(200);
  const prev = await dlg(L.p);
  assert(/Everything goes into Home/.test(prev) && /category “Work”/.test(prev) && /category “Home”/.test(prev) && /journal day is in more than one profile/.test(prev), 'U5 step 3 previews counts and categories: ' + prev.slice(0, 160));
  await L.p.click('#combine-next'); await L.p.waitForTimeout(200);
  await L.p.click('#combine-go'); await L.p.waitForTimeout(1000);
  assert(/Combined into Home/.test(await dlg(L.p)), 'U6 the sheet shows the result');
  assert(JSON.stringify(await profiles(L.p)) === '["pa"]' && await lsRaw(L.p, 'dailyTracker:data:pb') === null, 'U7 one profile is left; the other\'s data is gone from localStorage');
  const after = await profData(L.p, 'pa');
  assert(after.tasks.length === 3 && after.habits.length === 2, 'U8 the combined profile holds everything');
  assert(await text(L.p, 'main').then((t) => /work task/.test(t) && /home task/.test(t)), 'U9 Today shows both profiles\' tasks');
  await L.p.click('#combine-undo'); await L.p.waitForTimeout(800);
  assert(await lsRaw(L.p, 'dailyTracker:data:pa') === before.a && await lsRaw(L.p, 'dailyTracker:data:pb') === before.b && JSON.stringify(await profiles(L.p)) === JSON.stringify(before.idx), 'U10 Undo restores both profiles exactly');
  assert(await lsRaw(L.p, 'dailyTracker:combine') === null, 'U11 …and clears the combine state');

  // The profile menu has no "Add profile" any more; Settings offers combining.
  await L.p.evaluate(() => { location.hash = '#settings/all'; }); await L.p.waitForTimeout(400);
  assert(await L.p.locator('#prof-combine').count() === 1 && await L.p.locator('#prof-add').count() === 0, 'U12 Settings offers "Combine profiles", not "Add profile"');

  // ===== Crash safety =====
  for (const at of ['snapped', 'midWrite']) {
    await L.p.evaluate((x) => { window.__combineCrashAt = x; }, at);
    const r = await R(L.p, `return await CB.startCombine({ include: ['pa', 'pb'], settingsFrom: 'pb' });`);
    assert(r.err && /crash test/.test(r.err), 'C1 crash injected at ' + at);
    const st = await lsJSON(L.p, 'dailyTracker:combine');
    assert(st && st.step === 'snapped', 'C2 the state says snapped after a crash at ' + at);
    await L.p.reload(); await L.p.waitForTimeout(1500);
    const st2 = await lsJSON(L.p, 'dailyTracker:combine');
    const d = await profData(L.p, 'pb');
    assert(st2 && st2.step === 'done' && JSON.stringify(await profiles(L.p)) === '["pb"]' && d.tasks.length === 3 && d.settings.theme === 'dark', 'C3 the next start finishes the combine exactly once (' + at + ')');
    // Put it back for the next round (restore the two profiles as they were).
    await L.p.evaluate(([a, b]) => {
      localStorage.removeItem('dailyTracker:combine');
      localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'pa', profiles: [{ id: 'pa', name: 'Home', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }, { id: 'pb', name: 'Work', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
      localStorage.setItem('dailyTracker:data:pa', a); localStorage.setItem('dailyTracker:data:pb', b);
    }, [before.a, before.b]);
    await L.p.reload(); await L.p.waitForTimeout(800);
  }
  // An edit that slipped in between snapshot and write: nothing is written.
  await L.p.evaluate(() => { window.__combineCrashAt = 'snapped'; });
  await R(L.p, `return await CB.startCombine({ include: ['pa', 'pb'], settingsFrom: 'pa' });`);
  await L.p.evaluate(() => { const k = 'dailyTracker:data:pb'; const d = JSON.parse(localStorage.getItem(k)); d.tasks[0].title = 'late edit'; localStorage.setItem(k, JSON.stringify(d)); });
  await L.p.reload(); await L.p.waitForTimeout(1200);
  assert((await profiles(L.p)).length === 2 && (await profData(L.p, 'pb')).tasks[0].title === 'late edit' && await lsRaw(L.p, 'dailyTracker:combine') === null, 'C4 a change after the snapshot: nothing is combined, nothing lost');

  // ===== Import: added to the current profile, never a new profile =====
  if (backupPath) {
    await L.p.evaluate(() => { localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'pc', profiles: [{ id: 'pc', name: 'Solo', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] })); localStorage.removeItem('dailyTracker:data:pa'); localStorage.removeItem('dailyTracker:data:pb'); localStorage.setItem('dailyTracker:data:pc', JSON.stringify({ version: 6, settings: { onboarded: true }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [] })); });
    await L.p.reload(); await L.p.waitForTimeout(800);
    const importOnce = async (label) => {
      await L.p.evaluate(() => { location.hash = '#settings/all'; }); await L.p.waitForTimeout(400);
      await L.p.setInputFiles('input[type=file][accept*="json"]', backupPath);
      await L.p.waitForTimeout(500);
      const t = await dlg(L.p);
      await clickDlg(L.p, label);
      await L.p.waitForTimeout(600);
      return t;
    };
    const t1 = await importOnce('Add to Solo');
    assert(/Add it to Solo/.test(t1) && !/new profile/i.test(t1), 'I1 the import asks to add to or replace the current profile');
    const n1 = (await profData(L.p, 'pc')).tasks.length;
    await importOnce('Add to Solo');
    const d2 = await profData(L.p, 'pc');
    assert(JSON.stringify(await profiles(L.p)) === '["pc"]' && n1 === 3 && d2.tasks.length === 3 && d2.habits.length === 2, 'I2 two profiles in a backup are added into this one; the same backup twice adds nothing (' + n1 + '/' + d2.tasks.length + ')');
    await importOnce('Replace Solo’s data');
    const d3 = await profData(L.p, 'pc');
    assert(JSON.stringify(await profiles(L.p)) === '["pc"]' && d3.tasks.length === 3 && d3.settings.theme === 'light', 'I3 Replace: the backup\'s profiles combined, first one\'s settings');
  } else assert(false, 'I0 no backup file to import');

  // ===== Habit category chips =====
  await L.p.evaluate(() => { location.hash = '#habits'; }); await L.p.waitForTimeout(300);
  await L.p.evaluate(async () => { (await import('./js/forms.js')).openHabitForm(null); });
  await L.p.waitForSelector('.sheet-root.open .form');
  assert(await L.p.locator('.sheet-root.open .habit-cats button').count() > 0, 'H1 the habit form has category chips');
  await L.p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());
  assert(await L.p.locator('.habit-cat').count() > 0, 'H2 the habit list shows a category tag');
  await L.ctx.close();

  // ===== Synced: A combines, B follows =====
  const A = await openApp(browser, { profiles: [['pa', 'Home', HOME()], ['pb', 'Work', WORK()]] });
  await R(A.p, `await S.createAccount({ username: 'combo', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['pa', 'pb']); await S.syncNow();`);
  assert(JSON.stringify((await syncSt(A.p)).synced.sort()) === '["pa","pb"]', 'S0 A synced both profiles');
  const B = await openApp(browser, { profiles: null });
  await R(B.p, `await S.signIn({ username: 'combo', password: '${PW}' }); await S.syncNow();`);
  const bIds = await R(B.p, `return T.getProfiles().map((p) => p.id);`);
  assert(bIds.includes('pa') && bIds.includes('pb'), 'S1 B has both profiles: ' + JSON.stringify(bIds));
  await R(B.p, `T.switchProfile('pa');`);
  await syncNow(B.p);
  // B goes offline and edits a task in Work (pending).
  await B.ctx.setOffline(true);
  await mutate(B.p, 'pb', `s.tasks.find((t) => t.id === 't1').title = 'edited offline on B';`);
  await R(B.p, `await S.syncNow();`);
  // A combines into Home.
  const res = await R(A.p, `return await CB.startCombine({ include: ['pa', 'pb'], settingsFrom: 'pa' });`);
  assert(res.ok === true, 'S2 A combines (synced): ' + JSON.stringify(res).slice(0, 120));
  await syncNow(A.p); await syncNow(A.p);
  const ast = await syncSt(A.p);
  assert(JSON.stringify(ast.synced) === '["pa"]' && !(ast.retiredOut && Object.keys(ast.retiredOut).length), 'S3 A: the marker was accepted, only Home is synced');
  assert((await lsJSON(A.p, 'dailyTracker:combine')).step === 'done', 'S4 A: the combine is done');
  const mid = await R(A.p, `return CB.mergedId('pb', 'task', 't1');`);
  // B comes back.
  await B.ctx.setOffline(false);
  for (let i = 0; i < 3; i++) await syncNow(B.p);
  const bAfter = await R(B.p, `return T.getProfiles().map((p) => p.id);`);
  assert(bAfter.includes('pa') && !bAfter.includes('pb'), 'S5 B: the Work profile is retired into Home: ' + JSON.stringify(bAfter));
  const bpa = await profData(B.p, 'pa');
  const moved = bpa.tasks.find((t) => t.id === mid);
  assert(moved && moved.title === 'edited offline on B', 'S6 B\'s offline edit to Work was redirected into Home\'s merged task');
  assert(bpa.tasks.length === 3 && bpa.habits.length === 2, 'S7 B: Home holds everything');
  for (let i = 0; i < 2; i++) { await syncNow(A.p); await syncNow(B.p); }
  const apa = await profData(A.p, 'pa');
  assert(apa.tasks.find((t) => t.id === mid)?.title === 'edited offline on B', 'S8 A gets B\'s redirected edit');
  const und = await R(A.p, `return await CB.undoCombine();`);
  assert(und.ok === false && /Another device changed this profile/.test(und.reason || ''), 'S8b (M4) Undo is refused once another device\'s edit reached the combined profile: ' + JSON.stringify(und));
  assert(JSON.stringify(await profiles(A.p)) === '["pa"]', 'S8c …and nothing was restored');
  const retired = (await lsJSON(B.p, 'dailyTracker:profiles')).retired || {};
  assert(retired.pb?.into === 'pa', 'S9 B remembers pb was combined into pa (deep links, photos)');
  // A fresh device signing in sees one profile.
  const C = await openApp(browser, { profiles: null });
  await R(C.p, `await S.signIn({ username: 'combo', password: '${PW}' }); await S.syncNow(); await S.syncNow();`);
  const cIds = await R(C.p, `return T.getProfiles().map((p) => p.id);`);
  assert(!cIds.includes('pb') && cIds.includes('pa'), 'S10 a new device sees only the combined profile: ' + JSON.stringify(cIds));

  // ===== QA H1: combine → sync → Undo → combine again (tombstones in T's shadow) =====
  const A2 = await openApp(browser, { profiles: [['pa', 'Home', HOME()], ['pb', 'Work', WORK()]] });
  await R(A2.p, `await S.createAccount({ username: 'combo2', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['pa', 'pb']); await S.syncNow();`);
  const B2 = await openApp(browser, { profiles: null });
  await R(B2.p, `await S.signIn({ username: 'combo2', password: '${PW}' }); await S.syncNow();`);
  const c1 = await R(A2.p, `return await CB.startCombine({ include: ['pa', 'pb'], settingsFrom: 'pa' });`);
  await syncNow(A2.p); await syncNow(A2.p);
  const u1 = await R(A2.p, `return await CB.undoCombine();`);
  assert(c1.ok && u1.ok, 'H1a combined, synced, undone: ' + JSON.stringify(u1));
  for (let i = 0; i < 2; i++) { await syncNow(A2.p); await syncNow(B2.p); }
  const mid2 = await R(A2.p, `return CB.mergedId('pb', 'task', 't1');`);
  const afterUndo = await profData(A2.p, 'pa');
  assert(!afterUndo.tasks.some((t) => t.id === mid2) && (await profiles(A2.p)).length === 2, 'H1b after Undo: two profiles again, the moved copies gone from Home');
  const c2 = await R(A2.p, `return await CB.startCombine({ include: ['pa', 'pb'], settingsFrom: 'pa' });`);
  assert(c2.ok, 'H1c combined again: ' + JSON.stringify(c2).slice(0, 120));
  for (let i = 0; i < 3; i++) { await syncNow(A2.p); await syncNow(B2.p); }
  const a2 = await profData(A2.p, 'pa'), b2 = await profData(B2.p, 'pa');
  assert(a2.tasks.length === 3 && a2.habits.length === 2 && a2.tasks.some((t) => t.id === mid2), 'H1d A: nothing lost after combining again (' + a2.tasks.length + ' tasks)');
  assert(b2 && b2.tasks.length === 3 && b2.habits.length === 2 && !(await R(B2.p, `return T.getProfiles().map((p) => p.id);`)).includes('pb'), 'H1e the other device too: ' + (b2 && b2.tasks.length));
  const C2 = await openApp(browser, { profiles: null });
  await R(C2.p, `await S.signIn({ username: 'combo2', password: '${PW}' }); await S.syncNow(); await S.syncNow();`);
  assert((await profData(C2.p, 'pa'))?.tasks.length === 3, 'H1f the account holds everything (a new device)');

  // ===== QA M1: a source unreadable on the other device never yields tombstones =====
  const A3 = await openApp(browser, { profiles: [['pa', 'Home', HOME()], ['pb', 'Work', WORK()]] });
  await R(A3.p, `await S.createAccount({ username: 'combo3', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['pa', 'pb']); await S.syncNow();`);
  const B3 = await openApp(browser, { profiles: null });
  await R(B3.p, `await S.signIn({ username: 'combo3', password: '${PW}' }); await S.syncNow();`);
  await R(B3.p, `T.switchProfile('pa');`);
  await B3.p.evaluate(() => localStorage.setItem('dailyTracker:data:pb', '{"broken'));
  assert((await R(A3.p, `return await CB.startCombine({ include: ['pa', 'pb'], settingsFrom: 'pa' });`)).ok, 'M1a A combines');
  await syncNow(A3.p); await syncNow(A3.p);
  for (let i = 0; i < 3; i++) { await syncNow(B3.p); await syncNow(A3.p); }
  const a3 = await profData(A3.p, 'pa'), b3 = await profData(B3.p, 'pa');
  assert(a3.tasks.length === 3 && a3.habits.length === 2, 'M1b nothing deleted in the account by the device that couldn\'t read Work (' + a3.tasks.length + ')');
  assert(b3.tasks.length === 3, 'M1c that device gets the combined profile from the account (' + b3.tasks.length + ')');

  // ===== QA M2: Undo re-checks (an edit after combining refuses it) =====
  const L2 = await openApp(browser, { profiles: [['pa', 'Home', HOME()], ['pb', 'Work', WORK()]] });
  assert((await R(L2.p, `return await CB.startCombine({ include: ['pa', 'pb'], settingsFrom: 'pa' });`)).ok, 'M2a combined (signed out)');
  await mutate(L2.p, 'pa', `s.tasks[0].title = 'edited after combining';`);
  const u2 = await R(L2.p, `return await CB.undoCombine();`);
  assert(u2.ok === false && /edited since/.test(u2.reason) && (await profiles(L2.p)).length === 1, 'M2b Undo is refused after an edit, nothing restored: ' + JSON.stringify(u2));

  assert(errs.length === 0, 'no page errors: ' + errs.slice(0, 3).join(' | '));
  await browser.close();
  await mf.dispose();
})().catch((e) => { console.log('FAIL: ' + (e && e.stack || e)); process.exit(1); });
