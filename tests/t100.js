const __ROOT = require('path').resolve(__dirname, '..');
// #151 one profile per account (js/combine.js: the planner import uses; SYNC.md › One profile per account). Port 8839 (kept).
// Since 1.42.0 the combine UI is gone (no account has more than one profile): this suite covers the planner (stable merged ids,
// a category per profile incl. the kept one, journal blocks, sleep, habit categories), import (a one-profile backup is added
// to the current profile, twice = once, or replaces it; a backup with 2+ profiles is refused), and habit category chips.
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
const waitFor = async (fn, ms = 8000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn().catch(() => false); if (v) return v; await sleep(200); } return v; };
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
  // M-a: with targetCategory:false the target's own items are untouched; sourceCategory:false gives the source items no category.
  const nc = await R(L.p, `
    const tgt = { pid: 'pa', meta: { name: 'Home' }, data: JSON.parse(T.rawProfileData('pa')) };
    const src = [{ pid: 'pb', meta: { name: 'Work' }, data: JSON.parse(T.rawProfileData('pb')) }];
    const a = CB.planCombine({ target: tgt, sources: src, settingsFrom: 'pa', id: 'x', at: 1, targetCategory: false, sourceCategory: false });
    return { d: a.data, orig: tgt.data, mid: CB.mergedId('pb', 'task', 't1') };`);
  const ot = nc.orig.tasks.find((t) => t.id === 't1');
  assert(JSON.stringify(nc.d.tasks.find((t) => t.id === 't1')) === JSON.stringify(ot) && nc.d.habits.every((x) => JSON.stringify(x) === JSON.stringify(nc.orig.habits.find((y) => y.id === x.id)) || !nc.orig.habits.some((y) => y.id === x.id)), 'M-a the target\'s own tasks and habits are not touched');
  assert(nc.d.tasks.find((t) => t.id === nc.mid).category === null && !nc.d.categories.some((c) => /^pc/.test(c.id)), 'M-a source items get no category and no profile categories are created');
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


  // ===== Import: single-profile backups are added to / replace the one profile; a multi-profile backup is refused =====
  const tmp = fs.mkdtempSync(require('os').tmpdir() + '/t100-');
  const multiPath = tmp + '/multi.json', onePath = tmp + '/one.json';
  const exported = await L.p.evaluate(async () => (await import('./js/store.js')).exportPayload());
  // (exports hold only the active profile now: the two-profile file is made by hand)
  fs.writeFileSync(multiPath, JSON.stringify({ ...exported, profiles: [exported.profiles[0], { ...exported.profiles[0], id: 'pextra', name: 'Extra' }] }));
  const one = { ...exported, profiles: [exported.profiles[0]] };
  fs.writeFileSync(onePath, JSON.stringify(one));
  await L.p.evaluate(() => { localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'pc', profiles: [{ id: 'pc', name: 'Solo', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] })); localStorage.removeItem('dailyTracker:data:pa'); localStorage.removeItem('dailyTracker:data:pb'); localStorage.setItem('dailyTracker:data:pc', JSON.stringify({ version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1, notifications: false, timeFormat: '24' }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [] })); });
  await L.p.reload(); await L.p.waitForTimeout(800);
  const importOnce = async (path, label) => {
    await L.p.evaluate(() => { location.hash = '#settings/all'; }); await L.p.waitForTimeout(400);
    await L.p.setInputFiles('input[type=file][accept*="json"]', path);
    await L.p.waitForTimeout(500);
    const t = await dlg(L.p);
    if (label) { await clickDlg(L.p, label); await L.p.waitForTimeout(600); }
    return t;
  };
  await L.p.evaluate(() => { location.hash = '#settings/all'; }); await L.p.waitForTimeout(400);
  // the toast is short-lived: record what it showed
  await L.p.evaluate(() => { window.__tl = []; new MutationObserver(() => { window.__tl.push(document.getElementById('toasts').textContent); }).observe(document.getElementById('toasts'), { childList: true, subtree: true, characterData: true }); });
  await importOnce(multiPath, null);
  assert(await waitFor(async () => (await L.p.evaluate(() => window.__tl)).some((t) => /more than one profile and can.t be imported/.test(t))), 'I0 a backup holding 2+ profiles is refused with a clear message');
  assert((await profData(L.p, 'pc')).tasks.length === 0 && JSON.stringify(await profiles(L.p)) === '["pc"]', 'I0b …and nothing was touched');
  const t1 = await importOnce(onePath, 'Add to my data');
  assert(/Add it to your data/.test(t1) && !/new profile/i.test(t1), 'I1 the import asks to add to or replace your data');
  const n1 = (await profData(L.p, 'pc')).tasks.length;
  await importOnce(onePath, 'Add to my data');
  const d2 = await profData(L.p, 'pc');
  assert(JSON.stringify(await profiles(L.p)) === '["pc"]' && n1 === 2 && d2.tasks.length === 2 && d2.habits.length === 1, 'I2 a one-profile backup is added into this one; the same backup twice adds nothing (' + n1 + '/' + d2.tasks.length + ')');
  await importOnce(onePath, 'Replace my data');
  const d3 = await profData(L.p, 'pc');
  assert(JSON.stringify(await profiles(L.p)) === '["pc"]' && d3.tasks.length === 2 && d3.settings.theme === 'light', 'I3 Replace: the backup\'s data and settings');


  // ===== Habit category chips =====
  await L.p.evaluate(() => { location.hash = '#habits'; }); await L.p.waitForTimeout(300);
  await L.p.evaluate(async () => { (await import('./js/forms.js')).openHabitForm(null); });
  await L.p.waitForSelector('.sheet-root.open .form');
  assert(await L.p.locator('.sheet-root.open .habit-cats button').count() > 0, 'H1 the habit form has category chips');
  await L.p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());
  await mutate(L.p, 'pc', `s.habits[0].category = s.categories[0].id;`); await L.p.reload(); await L.p.waitForTimeout(800); await L.p.evaluate(() => { location.hash = '#habits'; }); await L.p.waitForTimeout(400);
  assert(await L.p.locator('.habit-cat').count() > 0, 'H2 the habit list shows a category tag');
  // ===== A merge an older version left unfinished (2.4.4 removed the merge): sync stays held =====
  const g = await L.p.evaluate(async () => {
    const CB = await import('./js/combine.js');
    const set = (st) => localStorage.setItem('dailyTracker:combine', JSON.stringify({ v: 1, id: 'c1', ...st }));
    const out = [];
    set({ step: 'started' }); out.push(CB.combineGate(), localStorage.getItem('dailyTracker:combine'));
    set({ step: 'snapped' }); out.push(CB.combineGate());
    set({ step: 'written' }); out.push(CB.combineGate()); CB.markDone('c1'); out.push(JSON.parse(localStorage.getItem('dailyTracker:combine')).step);
    localStorage.removeItem('dailyTracker:combine'); out.push(CB.combineGate());
    return out;
  });
  assert(JSON.stringify(g) === '[false,null,true,false,"done",false]', 'G1 an old merge: started is dropped, snapped holds sync, written is marked done: ' + JSON.stringify(g));
  await L.ctx.close();

  assert(errs.length === 0, 'no page errors: ' + errs.slice(0, 3).join(' | '));
  await browser.close();
  await mf.dispose();
})().catch((e) => { console.log('FAIL: ' + (e && e.stack || e)); process.exit(1); });