const __ROOT = require('path').resolve(__dirname, '..');
// 2.6 task requests (docs/sync/households-asks.md). Real Worker in Miniflare (port 8853). Owner O, members M (Max), N (Nina).
// A: a member asks from the new-task form; the person asked answers first. B: after a no an owner picks someone, which adds the task on their
// phone once (not again after a delete). C: Hand off a repeating task, a yes is enough, the giver's copy retires.
// D: sent back. E: an owner passes a member's task straight on. F: forged and planted rows, a member's approve; cancel. G: habits, notice.
// P: I'm away.
const { chromium } = require('playwright');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8853';
const RKEY = 'reg-key-for-sync-tests-1';
const PW = 'correct horse battery';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const TODAY = keyOf(new Date());
const task = (id, title) => ({ id, title, notes: '', date: TODAY, time: null, duration: null, priority: 0, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, createdAt: 1 });
const data = (o = {}) => ({ version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1, notifications: false, timeFormat: '24' }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });

async function openApp(browser, { profiles = null } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', colorScheme: 'light', deviceScaleFactor: 1 });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
  await ctx.addInitScript(([profs, api, rkey]) => {
    if (localStorage.getItem('dailyTracker:pushConfig')) return;
    if (profs) {
      localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: profs[0][0], profiles: profs.map(([id, name]) => ({ id, name, avatar: { type: 'emoji', emoji: '', color: '#6366f1' } })) }));
      for (const [id, , d] of profs) localStorage.setItem('dailyTracker:data:' + id, JSON.stringify(d));
    }
    localStorage.setItem('dailyTracker:pushConfig', JSON.stringify({ serverUrl: api, registerKey: rkey }));
  }, [profiles, API, RKEY]);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(m.text()); });
  await p.goto(APP); await p.waitForTimeout(500);
  return { ctx, p };
}
const lsJSON = (p, k) => p.evaluate((x) => JSON.parse(localStorage.getItem(x) || 'null'), k);
const syncSt = (p) => lsJSON(p, 'dailyTracker:sync');
const profData = (p, id) => lsJSON(p, 'dailyTracker:data:' + id);
const syncNow = (p) => p.evaluate(async () => (await import('./js/sync.js')).syncNow());
const waitFor = async (fn, ms = 10000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn().catch(() => false); if (v) return v; await sleep(200); } return v; };
/** Run code in the page with S (sync), H (household), F (family), C (crypto), T (store); errors come back as { err, code }. */
const H = (p, src, arg) => p.evaluate(async ([s, a]) => {
  const S = await import('./js/sync.js'); const HH = await import('./js/household.js'); const F = await import('./js/family.js'); const C = await import('./js/syncCrypto.js'); const T = await import('./js/store.js');
  try { return await new Function('S', 'H', 'F', 'C', 'T', 'a', 'return (async () => {' + s + '})()')(S, HH, F, C, T, a); } catch (e) { return { err: e.message, code: e.code || null }; }
}, [src, arg]);
const go = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash).then(() => p.waitForTimeout(400));
const text = (p, sel = 'main') => p.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ')).catch(() => '');
const dlg = (p) => p.locator('.sheet-root.open .sheet').last().textContent().then((t) => (t || '').replace(/\s+/g, ' ')).catch(() => ''); // the top-most dialog
const clickDlg = async (p, label) => { const b = p.locator(`.sheet-root.open button:text-is("${label}")`).last(); await b.waitFor({ timeout: 8000 }); await b.click(); await p.waitForTimeout(250); };
const waitDlg = (p, re) => waitFor(async () => re.test(await dlg(p)), 10000);
const toastText = (p) => text(p, '#toasts');

/** Run the REAL sw.js push handler in the page (its indexedDB is the page's: it reads the keys the app published). → shown notifications. */
const SW_SRC = fs.readFileSync(__ROOT + '/sw.js', 'utf8');
const swPush = (p, payload) => p.evaluate(async ([src, payload]) => {
  const listeners = {}; const shown = [];
  const self = { location: new URL('./sw.js', location.href), registration: { scope: location.origin + '/', showNotification: async (title, opts) => { shown.push({ title, body: opts.body, tag: opts.tag, url: opts.data.url }); } }, clients: { matchAll: async () => [], openWindow: async () => {}, claim: async () => {} }, addEventListener: (t, fn) => { listeners[t] = fn; }, skipWaiting() {} };
  new Function('self', 'caches', 'fetch', 'Request', 'Response', src)(self, {}, () => {}, class {}, class {});
  let pr; listeners.push({ data: { json: () => payload, text: () => JSON.stringify(payload) }, waitUntil: (x) => { pr = x; } }); await pr;
  return shown;
}, [SW_SRC, payload]);
const sel = (p, s) => p.locator('.sheet-root.open ' + s);
(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR + '/..', scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8853, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();
  const syncAll = async (...pages) => { for (let i = 0; i < 3; i++) for (const p of pages) await syncNow(p); };

  // ===== Setup: O owns a household with members M and N =====
  const O = await openApp(browser, { profiles: [['po', 'Olive', data()]] });
  const M = await openApp(browser, { profiles: [['pm', 'Max', data()]] });
  const N = await openApp(browser, { profiles: [['pn', 'Nina', data()]] });
  for (const [X, u, pid] of [[O, 'hhowner', 'po'], [M, 'hhmax', 'pm'], [N, 'hhnina', 'pn']]) {
    await H(X.p, `await S.createAccount({ username: '${u}', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['${pid}']); await S.syncNow(); await S.syncNow();`);
  }
  const oid = (await syncSt(O.p)).accountId, mid = (await syncSt(M.p)).accountId, nid = (await syncSt(N.p)).accountId;
  await H(O.p, `return H.createHousehold({ name: 'Smiths' });`);
  await syncAll(O.p);
  for (const [X, nm] of [[M, 'Max'], [N, 'Nina']]) {
    const inv = await H(O.p, `return H.makeInvite({ name: '${nm}', role: 'member' });`);
    await H(X.p, `return H.acceptInvite(a);`, inv.link);
    await syncAll(O.p);
    await H(O.p, `return H.refresh();`);
    await H(O.p, `return H.confirmJoin(a);`, inv.id);
    await syncAll(X.p, O.p, X.p);
  }
  const ALL = [O.p, M.p, N.p];
  await syncAll(...ALL, O.p);
  await syncAll(...ALL, O.p);
  const ppl = await H(O.p, `return F.model() ? F.model().people.size : 0;`);
  assert(ppl === 3, 'setup: three people in the household: ' + ppl);

  const A = (p, src, arg) => p.evaluate(async ([s, a]) => {
    const X = await import('./js/asks.js'); const F = await import('./js/family.js'); const T = await import('./js/store.js'); const HH = await import('./js/household.js'); const IM = await import('./js/itemMenu.js');
    try { return await new Function('X', 'F', 'T', 'HH', 'IM', 'a', 'return (async () => {' + s + '})()')(X, F, T, HH, IM, a); } catch (e) { return { err: e.message }; }
  }, [src, arg]);
  const asksOf = (p) => A(p, `return [...(F.model()?.asks?.values() || [])].map((x) => ({ id: x.id, to: x.to, from: x.from, author: x.author, src: x.src, state: x.state, by: x.by, made: x.made, title: x.task.title, start: x.start }));`);
  const findAsk = async (p, title) => (await asksOf(p)).find((x) => x.title === title);
  const tasksOf = (p) => A(p, `return T.getState().tasks.map((t) => ({ id: t.id, title: t.title, archived: !!t.archived, archivedOn: t.archivedOn || null, passedTo: t.passedTo || null, forWho: t.forWho || null, handedOff: !!t.handedOff, clearedBefore: t.clearedBefore || null, recur: t.recur.type, category: t.category, attachments: t.attachments || null, date: t.date }));`);
  const card = (p) => p.evaluate(() => (document.querySelector('.asks-card')?.textContent || '').replace(/\s+/g, ' '));
  const askRow = (p, id) => p.locator(`li.ask-row[data-id="${id}"]`);
  const addTask = (p, t) => A(p, `T.update((s) => { s.tasks.push(a); });`, t);
  const runAsks = (p) => A(p, `await X.processAsks();`);
  const oName = await H(O.p, `return F.personOf(a).name;`, oid);
  const has = (re) => (t) => new RegExp(re.replace('OWNER', oName)).test(t);
  for (const X of [O, M, N]) await go(X.p, '#today');
  const TOMORROW = keyOf(new Date(Date.now() + 86400000));
  const AGO = keyOf(new Date(Date.now() - 10 * 86400000));

  // ===== A. A member asks from the new-task form =====
  await O.p.evaluate(async () => { (await import('./js/forms.js')).openTaskForm(null); });
  await O.p.waitForSelector('.sheet-root.open .assign-field');
  assert(await sel(O.p, '#task-who').count() === 0, 'A1 an owner has Assign to, not "Who does it"');
  await O.p.keyboard.press('Escape'); await O.p.waitForTimeout(300);
  await M.p.evaluate(async () => { (await import('./js/forms.js')).openTaskForm(null); });
  await M.p.waitForSelector('.sheet-root.open #task-who');
  const opts = await sel(M.p, '#task-who option').allInnerTexts();
  assert(opts[0] === 'Me' && opts.includes('Nina') && opts.includes(oName) && !opts.includes('Max'), 'A2 "Who does it": Me and the others: ' + opts.join(','));
  assert(await sel(M.p, '.ask-field .field-hint').isHidden(), 'A3 no hint while it is for me');
  await sel(M.p, 'input[placeholder^="What do you need"]').fill('Take out bins');
  await sel(M.p, '#task-who').selectOption(nid);
  assert(await sel(M.p, '.ask-field .field-hint').isVisible(), 'A4 the hint shows once someone else is picked');
  await clickDlg(M.p, 'Add task');
  assert(await waitFor(async () => /Request sent/.test(await toastText(M.p))), 'A5 toast: request sent');
  assert(!(await tasksOf(M.p)).some((t) => t.title === 'Take out bins'), 'A6 not on Max’s own list');
  await syncAll(...ALL);
  const r1 = await findAsk(N.p, 'Take out bins');
  assert(r1 && r1.state === 'open' && r1.to === nid && r1.from === mid && r1.author === mid, 'A7 Nina’s phone sees the open request: ' + JSON.stringify(r1));
  await go(N.p, '#today'); await go(M.p, '#today'); await go(O.p, '#today');
  assert(await waitFor(async () => /Waiting for Nina/.test(await card(M.p)) && (await askRow(M.p, r1.id).locator('button:text-is("Cancel")').count()) === 1), 'A10 Max sees it waiting for Nina, with Cancel, once the form closes: ' + await card(M.p));
  assert(await waitFor(async () => /Max asks if you can help/.test(await card(N.p))), 'A8 Nina is asked: ' + await card(N.p));
  assert(await askRow(O.p, r1.id).count() === 0, 'A11 the owner isn’t: ' + await card(O.p));

  // ===== B. Nina says no; an owner picks someone, here Nina after all =====
  await askRow(N.p, r1.id).locator('button:text-is("I can’t")').click();
  assert(await waitFor(async () => (await askRow(N.p, r1.id).count()) === 0), 'B0 answered: gone from Nina’s card');
  await syncAll(N.p, O.p, M.p);
  assert(await waitFor(async () => /Nina can’t do this for Max/.test(await card(O.p))), 'B0b it goes to the owner: ' + await card(O.p));
  assert(await waitFor(async () => /Nina can’t. Waiting for an owner to decide/.test(await card(M.p))), 'B0c Max sees where it is: ' + await card(M.p));
  await askRow(O.p, r1.id).locator('button:text-is("Pick someone")').click();
  await waitDlg(O.p, /Who takes it/);
  assert((await sel(O.p, '.handoff-person').count()) === 2 && /\(you\)/.test(await dlg(O.p)) && /NinaSaid no/.test(await dlg(O.p)), 'B0d anyone but Max, Nina too: ' + await dlg(O.p));
  await O.p.click(`.sheet-root.open .handoff-person[data-aid="${nid}"]`);
  await syncAll(O.p, N.p);
  assert(await waitFor(async () => { await syncNow(N.p); return (await tasksOf(N.p)).some((t) => t.id === r1.id); }, 15000), 'B1 the owner’s pick puts it on Nina’s list');
  const got = (await tasksOf(N.p)).find((t) => t.id === r1.id);
  assert(got.title === 'Take out bins' && got.category === null && !got.archived && got.forWho === mid, 'B2 the copy: ' + JSON.stringify(got));
  await runAsks(N.p); await runAsks(N.p);
  assert((await tasksOf(N.p)).filter((t) => t.title === 'Take out bins').length === 1, 'B3 once, however often it runs');
  await syncAll(...ALL);
  assert((await findAsk(O.p, 'Take out bins')).made === true, 'B4 the made marker reached everyone');
  await go(M.p, '#today'); await go(O.p, '#today');
  assert(await waitFor(async () => has('OWNER gave it to Nina')(await card(M.p))), 'B5 Max is told: ' + await card(M.p));
  assert(await O.p.locator('.asks-card').count() === 0, 'B6 nothing left for the owner');
  await askRow(M.p, r1.id).locator('button:text-is("OK")').click();
  assert(await waitFor(async () => (await M.p.locator('.asks-card').count()) === 0), 'B7 OK clears it');
  await A(N.p, `T.update((s) => { s.tasks = s.tasks.filter((t) => t.id !== a); });`, r1.id);
  await runAsks(N.p);
  assert(!(await tasksOf(N.p)).some((t) => t.id === r1.id), 'B8 a deleted copy is not made again');

  // ===== C. Hand off a repeating task; Nina’s yes is enough =====
  await addTask(M.p, { ...task('catM', 'Feed the cat'), date: AGO, recur: { type: 'daily', days: [], interval: 2 }, category: 'home' });
  const menu = await A(M.p, `return IM.taskMenu('catM', a).items.filter(Boolean).map((x) => x.label);`, TODAY);
  assert(menu.includes('Hand off…'), 'C1 the task menu has Hand off: ' + menu.join(','));
  await A(M.p, `X.openHandOff('catM');`);
  await waitDlg(M.p, /Hand off/);
  const people = await sel(M.p, '.handoff-person .assign-name').allInnerTexts();
  assert(people.map((x) => x.trim()).sort().join(',') === ['Nina', oName].sort().join(','), 'C2 the others, not me: ' + people.join(','));
  assert(/They’re asked first. If they say no, an owner decides/.test(await dlg(M.p)), 'C3 a member is told who answers');
  await M.p.click(`.sheet-root.open .handoff-person[data-aid="${nid}"]`);
  assert(await waitFor(async () => /Asked Nina/.test(await toastText(M.p))), 'C4 toast');
  assert(!(await tasksOf(M.p)).find((t) => t.id === 'catM').archived, 'C5 still Max’s until it’s answered');
  await syncAll(...ALL);
  const r2 = await findAsk(O.p, 'Feed the cat');
  assert(r2 && r2.src === 'catM' && r2.state === 'open', 'C6 the request names the task: ' + JSON.stringify(r2));
  await go(N.p, '#today');
  assert(await waitFor(async () => /Max asks if you can take over/.test(await card(N.p))), 'C7 Nina sees it: ' + await card(N.p));
  await askRow(N.p, r2.id).locator('button:text-is("I’ll do it")').click();
  await waitFor(async () => (await findAsk(N.p, 'Feed the cat')).state === 'accepted');
  await syncAll(...ALL, M.p, N.p);
  const nCat = await waitFor(async () => (await tasksOf(N.p)).find((t) => t.id === r2.id));
  assert(nCat && nCat.recur === 'daily' && nCat.clearedBefore === TODAY && nCat.category === null, 'C8 Nina gets it from today on: ' + JSON.stringify(nCat));
  const mCat = await waitFor(async () => { await syncAll(N.p, M.p); const t = (await tasksOf(M.p)).find((x) => x.id === 'catM'); return t?.archived && t; }, 20000);
  assert(mCat && mCat.archivedOn === TODAY && mCat.passedTo === nid, 'C9 Max’s copy retires from today: ' + JSON.stringify(mCat));
  await go(N.p, '#today'); await go(M.p, '#today');
  assert(/Feed the cat/.test(await text(N.p, '#view')) || /Feed the cat/.test(await text(N.p)), 'C10 on Nina’s Today');
  assert(!/Feed the cat/.test((await text(M.p)).replace(await card(M.p), '')), 'C12 gone from Max’s Today');
  assert(await waitFor(async () => /Nina said yes/.test(await card(M.p))), 'C13 Max is told: ' + await card(M.p));
  const arch = await M.p.evaluate(async () => (await import('./js/archivedTasks.js')).archivedTasks().map((t) => t.title));
  assert(arch.includes('Feed the cat'), 'C14 Max keeps it under Archived tasks');
  assert(nCat.handedOff === true && nCat.forWho === mid, 'C15 Nina’s copy is marked handed off (2.7.7)');
  const catDid = (p) => A(p, `return (F.model().did || []).filter((x) => x.task === a).map((x) => ({ for: x.for, ho: !!x.ho }));`, r2.id);
  await A(N.p, `T.update((s) => { const t = s.tasks.find((x) => x.id === a[0]); t.doneDates = { ...(t.doneDates || {}), [a[1]]: true }; });`, [r2.id, TODAY]);
  assert(await waitFor(async () => { const d = await catDid(N.p); return d.length === 1 && d[0].for === mid && d[0].ho; }, 15000), 'C16 Nina doing it counts for Max, tagged handed off: ' + JSON.stringify(await catDid(N.p)));
  await A(N.p, `T.update((s) => { const t = s.tasks.find((x) => x.id === a); t.doneDates = {}; });`, r2.id);
  await waitFor(async () => (await catDid(N.p)).length === 0, 15000);

  // ===== D. Decline =====
  const idD = await A(M.p, `return X.sendRequest({ to: a, task: { title: 'Wash the car', date: '${TOMORROW}', recur: { type: 'none' } } });`, nid);
  await syncAll(M.p, N.p);
  await go(N.p, '#today');
  await waitFor(async () => (await askRow(N.p, idD).count()) === 1);
  await askRow(N.p, idD).locator('button:text-is("I can’t")').click();
  await waitFor(async () => (await askRow(N.p, idD).count()) === 0);
  await syncAll(N.p, O.p);
  await go(O.p, '#today');
  await waitFor(async () => (await askRow(O.p, idD).count()) === 1);
  await askRow(O.p, idD).locator('button:text-is("Send it back")').click();
  await syncAll(O.p, M.p, N.p);
  await go(M.p, '#today');
  assert(await waitFor(async () => has('OWNER sent it back to you')(await card(M.p))), 'D1 Max is told it came back: ' + await card(M.p));
  await runAsks(N.p);
  assert(!(await tasksOf(N.p)).some((t) => t.id === idD), 'D2 nothing was added');

  // ===== E. An owner passes a member's task straight on =====
  await addTask(N.p, { ...task('mowN', 'Mow the lawn'), date: TOMORROW });
  await syncAll(N.p, O.p);
  const nTask = (await tasksOf(N.p)).find((t) => t.id === 'mowN');
  const idE = await A(O.p, `return X.sendRequest({ to: a.to, task: a.t, src: 'mowN', from: a.from });`, { to: mid, from: nid, t: { ...task('mowN', 'Mow the lawn'), date: nTask.date } });
  assert((await findAsk(O.p, 'Mow the lawn')).state === 'approved', 'E1 an owner’s request needs no yes');
  await syncAll(O.p, M.p, N.p, M.p, N.p);
  assert(await waitFor(async () => (await tasksOf(M.p)).some((t) => t.id === idE && t.date === TOMORROW)), 'E2 Max has it');
  const nMow = await waitFor(async () => { await syncAll(M.p, N.p); const t = (await tasksOf(N.p)).find((x) => x.id === 'mowN'); return t?.archived && t; }, 20000);
  assert(nMow && nMow.archivedOn === TOMORROW, 'E3 Nina’s copy retires: ' + JSON.stringify(nMow));
  await go(N.p, '#today');
  assert(await waitFor(async () => has('OWNER passed your task to Max')(await card(N.p))), 'E4 Nina is told: ' + await card(N.p));

  // ===== F. Forged rows; cancel =====
  const fake = 'F'.repeat(22);
  const fv = { to: mid, from: nid, src: 'mowN', start: TODAY, exp: TOMORROW, at: Date.now(), task: { title: 'Forged', date: TODAY, recur: { type: 'none' } } };
  await A(M.p, `await HH.famWrite([{ space: 'done', k: 'ask/' + a.mid + '/' + a.fake, v: a.fv }, { space: 'done', k: 'ask/' + a.oid + '/' + a.fake2, v: { ...a.fv, from: a.mid, to: a.nid } }]);`, { mid, oid, nid, fake, fake2: 'G'.repeat(22), fv });
  await syncAll(M.p, O.p, N.p);
  const fAsks = (await asksOf(O.p)).map((x) => x.id);
  assert(!fAsks.includes(fake), 'F1 a member cannot pass someone else’s task');
  assert(!fAsks.includes('G'.repeat(22)), 'F1b a row planted under an owner’s key is ignored');
  const idF = await A(M.p, `return X.sendRequest({ to: a, task: { title: 'Sweep up', date: '${TOMORROW}', recur: { type: 'none' } } });`, nid);
  await A(M.p, `const x = F.model().asks.get(a); await HH.famWrite([{ space: 'done', k: 'ask/' + x.author + '/' + x.id + '/a/' + F.model().me, v: { a: 'approve', day: '${TODAY}', at: Date.now(), h: x.t } }]);`, idF);
  await syncAll(M.p, N.p);
  assert((await findAsk(N.p, 'Sweep up')).state === 'open', 'F2 a member’s approve is ignored');
  await go(M.p, '#today');
  await waitFor(async () => (await askRow(M.p, idF).count()) === 1);
  await askRow(M.p, idF).locator('button:text-is("Cancel")').click();
  await syncAll(M.p, N.p);
  assert((await findAsk(N.p, 'Sweep up')).state === 'cancelled', 'F3 cancelled');
  await go(N.p, '#today');
  assert(await askRow(N.p, idF).count() === 0, 'F4 a cancelled request leaves the card');

  // ===== H. An owner's answer beats a member's, even a later one =====
  const idH = await A(M.p, `return X.sendRequest({ to: a, task: { title: 'Wash car', date: '${TOMORROW}', recur: { type: 'none' } } });`, nid);
  await syncAll(M.p, N.p, O.p);
  const answerRow = (p, a) => A(p, `const x = F.model().asks.get(a.id); await HH.famWrite([{ space: 'done', k: 'ask/' + x.author + '/' + x.id + '/a/' + F.model().me, v: { a: a.a, day: '${TODAY}', at: Date.now(), h: x.t } }]);`, { id: idH, a });
  await answerRow(N.p, 'accept');
  assert(await waitFor(async () => (await tasksOf(N.p)).some((t) => t.id === idH && !t.archived)), 'H1 Nina accepts and it goes on her list');
  await answerRow(O.p, 'decline');
  await syncAll(N.p, O.p, M.p); await syncAll(N.p, O.p, M.p);
  const h2 = await findAsk(M.p, 'Wash car');
  assert(h2 && h2.state === 'declined' && h2.by === oid, 'H2 the owner’s later decline wins: ' + JSON.stringify(h2));
  await runAsks(N.p);
  assert(await waitFor(async () => (await tasksOf(N.p)).find((t) => t.id === idH)?.archived === true), 'H3 Nina’s untouched copy is archived');

  // ===== I. A check-off done for someone else reaches the household =====
  const didOf = (p) => A(p, `return (F.model().did || []).filter((x) => x.task === 'did1').map((x) => ({ by: x.by, for: x.for, title: x.title, day: x.day, at: x.at }));`);
  const notices = [];
  N.p.on('request', (r) => { if (/\/api\/household\/thanks/.test(r.url())) { try { notices.push(JSON.parse(r.postData() || '{}')); } catch { /* ignore */ } } });
  await addTask(N.p, { id: 'did1', title: 'Take out bins', notes: '', date: TODAY, time: null, duration: null, category: null, reminder: null, reminderAt: null, recur: { type: 'none', days: [], interval: 1 }, done: true, completedAt: Date.now(), doneDates: {}, exceptions: [], order: 50, createdAt: 1, forWho: mid });
  assert(await waitFor(async () => (await didOf(N.p)).length === 1, 15000), 'I0 Nina’s phone writes the row: ' + JSON.stringify(await didOf(N.p)));
  await syncAll(N.p, O.p, M.p);
  assert(await waitFor(async () => notices.some((b) => b.kind === 'dofor' && b.to === mid), 10000), 'I1b Max, who asked, is told it is done: ' + JSON.stringify(notices.map((b) => [b.kind, b.to])));
  const d1 = await didOf(O.p);
  assert(d1.length === 1 && d1[0].by === nid && d1[0].for === mid && d1[0].title === 'Take out bins' && d1[0].at > 0, 'I1 the owner sees Nina did it for Max: ' + JSON.stringify(d1));
  // The notice's link opens the thank-you card for Max, who asked; an answer goes to Nina and it isn't asked again.
  const didKey = `did1|${TODAY}|${nid}`, sealed = notices.find((b) => b.kind === 'dofor' && b.to === mid);
  const link = JSON.parse(Buffer.from(sealed.enc, 'base64url').toString()).url;
  assert(link === '#open/notifs/' + encodeURIComponent('did:' + didKey), 'I1c the notice links to its own thank-you: ' + link);
  const pend = (p) => p.evaluate(async () => (await import('./js/thanks.js')).pending().map((x) => x.key));
  assert((await pend(M.p)).includes(didKey) && !(await pend(O.p)).includes(didKey) && !(await pend(N.p)).includes(didKey), 'I1d only Max is asked to thank Nina');
  await M.p.evaluate(() => { document.querySelectorAll('.sheet-root.open .thanks-skip').forEach((b) => b.click()); });
  // With the Guide on, the tap opens its card.
  await M.p.evaluate(async (l) => { (await import('./js/guide/index.js')).setGuide(true); (await import('./js/ctx.js')).ctx.openDeepLink(l); }, link);
  assert(await waitFor(() => M.p.evaluate(() => /Nina did it for you/i.test(document.querySelector('.gd-kicker')?.textContent || '') && /Take out bins/.test(document.body.innerText)), 12000), 'I1h in the Guide it opens the card about Nina: ' + await M.p.evaluate(() => document.querySelector('.gd-kicker')?.textContent ?? null));
  await M.p.evaluate(async () => { (await import('./js/guide/index.js')).setGuide(false); location.hash = '#today'; });
  await sleep(500);
  await M.p.evaluate(async (l) => { document.querySelectorAll('.sheet-root.open .thanks-skip').forEach((b) => b.click()); (await import('./js/ctx.js')).ctx.openDeepLink(l); }, link);
  assert(await waitFor(() => M.p.evaluate(() => /Nina covered for you/.test(document.querySelector('.sheet-root.open .thanks-sheet')?.textContent || document.querySelector('.sheet-root.open')?.textContent || '')), 12000), 'I1e tapping it opens the thank-you card');
  const back = M.p.waitForRequest((q) => q.method() === 'POST' && /\/api\/household\/thanks$/.test(q.url()), { timeout: 10000 }).then((q) => JSON.parse(q.postData()), () => null);
  await M.p.locator('.sheet-root.open .thanks-tile').first().click({ timeout: 5000 });
  const rep = await back;
  assert(rep?.kind === 'thanks' && rep.to === nid && /^#open\/notifs\/thanks%3A/.test(JSON.parse(Buffer.from(rep.enc, 'base64url').toString()).url), 'I1f the thanks goes to Nina');
  assert(await waitFor(async () => !(await pend(M.p)).includes(didKey)), 'I1g answered once is enough');
  await A(N.p, `T.update((s) => { const t = s.tasks.find((x) => x.id === 'did1'); t.done = false; delete t.completedAt; });`);
  await waitFor(async () => (await didOf(N.p)).length === 0, 15000);
  await syncAll(N.p, O.p, M.p);
  assert((await didOf(O.p)).length === 0, 'I2 un-checking takes it back');
  await A(M.p, `await HH.famWrite([{ space: 'done', k: 'did/' + a.nid + '/forged1/${TODAY}', v: { for: a.mid, at: Date.now(), title: 'Forged' } }]);`, { nid, mid });
  await syncAll(M.p, O.p);
  assert(!(await A(O.p, `return (F.model().did || []).some((x) => x.task === 'forged1');`)), 'I3 a row planted under Nina’s key is ignored');

  // ===== J. Household stats (2.7.0) =====
  await A(N.p, `T.update((s) => { const t = s.tasks.find((x) => x.id === 'did1'); t.done = true; t.completedAt = Date.now(); });`);
  await waitFor(async () => (await didOf(N.p)).length === 1, 15000);
  await syncAll(N.p, O.p, M.p);
  await O.p.evaluate(() => { location.hash = '#stats'; }); await O.p.waitForTimeout(500);
  assert(await O.p.locator('.st-faces .st-face').count() === 4, 'J1 an owner sees Me, both members and Everyone on Stats');
  await O.p.click('.st-face[data-who="all"]'); await O.p.waitForTimeout(300);
  const nRow = await O.p.locator(`#hh-pitched .hh-who[data-aid="${nid}"] .hh-n`).textContent();
  assert(nRow === '1', 'J2 Everyone shows Nina pitched in once: ' + nRow);
  assert(/1/.test(await O.p.locator('#hh-grid tbody').textContent()), 'J3 the who-for-whom grid has the count');
  await O.p.click(`#hh-pitched .hh-who[data-aid="${nid}"]`); await O.p.waitForTimeout(300);
  assert(/Take out bins\s*for Max\s*1×/.test(await O.p.locator('#hh-pitched .hh-pp-list').textContent()), 'J4 tapping a name lists their tasks with a count, right under the name');
  await O.p.click('#hh-pitched .hh-pp-list .hh-task'); await O.p.waitForTimeout(200);
  assert(await O.p.locator('#hh-pitched .hh-times li').count() === 1, 'J4b tapping a task opens each time under it');
  assert(await O.p.locator('#hh-pitched .hh-task .hh-tpic').count() === 1 && await O.p.locator('#hh-pitched .hh-pp-list .hh-task .avatar').count() === 0, 'J4e the task row shows the task’s picture, not a person’s');
  assert(/Max\s*1×/.test(await O.p.locator(`#hh-pitched .hh-grp[data-aid="${mid}"] .hh-grp-head`).textContent()) && await O.p.locator('#hh-pitched .hh-grp-head .avatar').count() === 1, 'J4f the times are grouped under the person they were for, with their picture, name and count');
  assert(await O.p.locator('#hh-pitched .hh-ho').count() === 0, 'J4c a plain check-off for someone has no Handed off tag');
  assert(await O.p.locator('#hh-pitched .hh-open').count() === 0, 'J4d a request’s task lives on its owner’s phone: no Open task here');
  await O.p.click('#hh-per-btn'); await O.p.waitForTimeout(350); await O.p.click('#hh-per-custom'); await O.p.waitForTimeout(400);
  assert(await O.p.locator('.range-sheet #rp-scroll').count() === 1, 'J5 Custom opens the calendar');
  const days = await O.p.$$eval('.rp-day:not(:disabled)', (e) => e.slice(-3).map((x) => x.dataset.k));
  await O.p.click(`.rp-day[data-k="${days[2]}"]`); await O.p.click(`.rp-day[data-k="${days[0]}"]`); await O.p.click('#rp-done'); await O.p.waitForTimeout(400);
  assert(/–/.test(await O.p.locator('#hh-per-btn').textContent()) && /–/.test(await O.p.locator('#hh-pitched .section-head').textContent()), 'J5b Done shows the range on the button and the cards');
  await O.p.click(`.st-face[data-who="${mid}"]`); await O.p.waitForTimeout(900);
  assert(await O.p.locator('#stats-body[data-who="' + mid + '"] #kpi-pitched').count() === 1, 'J6 tapping a face opens that person’s stats');
  assert(/1\s*Others did theirs/.test(await O.p.locator('#hh-person-pitch').textContent()), 'J7 Max’s page shows Nina covered for him');
  await O.p.click('#hh-pp-got'); await O.p.waitForTimeout(300);
  assert(await O.p.locator('#hh-pp-got[aria-selected="true"]').count() === 1 && /by Nina\s*1×/.test(await O.p.locator('#hh-person-pitch .hh-pp-list').textContent()), 'J7b the Others did theirs tab lists the task and who did it');
  await O.p.click('#hh-person-pitch .hh-task'); await O.p.waitForTimeout(200);
  assert(await O.p.locator('#hh-person-pitch .hh-times li').count() === 1, 'J7c tapping the task opens each time under it');
  assert(/Nina\s*1×/.test(await O.p.locator(`#hh-person-pitch .hh-grp[data-aid="${nid}"] .hh-grp-head`).textContent()), 'J7d on Others did theirs the times are grouped under who did them');
  await M.p.evaluate(() => { location.hash = '#stats'; }); await M.p.waitForTimeout(500);
  assert(await M.p.locator('.st-faces .st-face').count() === 2, 'J8 a member sees only Me and Everyone');
  await O.p.evaluate(() => { location.hash = '#today'; }); await M.p.evaluate(() => { location.hash = '#today'; });

  // ===== K. Covers: a repeating task handed off for a while, then back (2.7.3) =====
  const D2 = keyOf(new Date(Date.now() + 2 * 86400000)), D3 = keyOf(new Date(Date.now() + 3 * 86400000));
  const YDAY = keyOf(new Date(Date.now() - 86400000)), D5AGO = keyOf(new Date(Date.now() - 5 * 86400000));
  const tOf = (p, id) => A(p, `const t = T.getState().tasks.find((x) => x.id === a); return t ? { archived: !!t.archived, endsOn: t.endsOn || null, ex: t.exceptions, cb: t.clearedBefore || null, title: t.title } : null;`, id);
  await addTask(M.p, { ...task('plantM', 'Water plants'), date: AGO, recur: { type: 'daily', days: [], interval: 2 } });
  await A(M.p, `X.openHandOff('plantM', a);`, TODAY);
  await waitDlg(M.p, /For how long/);
  await sel(M.p, '#handoff-how').selectOption('while');
  await sel(M.p, 'input[aria-label="Until"]').fill(D2);
  await M.p.click(`.sheet-root.open .handoff-person[data-aid="${nid}"]`);
  assert(await waitFor(async () => /Asked Nina/.test(await toastText(M.p))), 'K1 a cover is sent');
  await syncAll(M.p, N.p, O.p);
  const k1 = await waitFor(async () => (await asksOf(O.p)).find((x) => x.title === 'Water plants'));
  await go(N.p, '#today');
  assert(await waitFor(async () => /Max asks if you can cover/.test(await card(N.p))) && /\d to \w/.test(await card(N.p)), 'K2 Nina is asked about the cover, with the dates: ' + await card(N.p));
  await askRow(N.p, k1.id).locator('button:text-is("I’ll do it")').click();
  await waitFor(async () => (await findAsk(N.p, 'Water plants')).state === 'accepted');
  await syncAll(O.p, N.p, M.p, N.p, M.p);
  const nPlant = await waitFor(async () => tOf(N.p, k1.id));
  assert(nPlant && nPlant.endsOn === D2 && nPlant.cb === TODAY && !nPlant.archived, 'K3 Nina’s copy runs today until the end: ' + JSON.stringify(nPlant));
  const mPlant = await waitFor(async () => { await syncAll(N.p, M.p); const t = await tOf(M.p, 'plantM'); return t && t.ex.includes(D2) && t; }, 20000);
  assert(mPlant && !mPlant.archived && [TODAY, TOMORROW, D2].every((d) => mPlant.ex.includes(d)) && !mPlant.ex.includes(D3), 'K4 Max keeps it; only the covered days are skipped: ' + JSON.stringify(mPlant));
  const occ = await A(N.p, `const L = await import('./js/logic.js'); const t = T.getState().tasks.find((x) => x.id === a.id); return [L.occursOn(t, a.d2), L.occursOn(t, a.d3)];`, { id: k1.id, d2: D2, d3: D3 });
  assert(occ[0] && !occ[1], 'K5 it stops on Nina’s list after the end: ' + occ);
  await go(M.p, '#today');
  assert(await waitFor(async () => /Water plants\s*Nina’s covering/.test(await text(M.p, '.covered-section'))), 'K6 Max sees a dimmed “Nina’s covering” line: ' + await text(M.p, '.covered-section'));
  const giveRows = await A(M.p, `return [...(F.model().asks.values())].filter((x) => x.id === a).map((x) => x.gave);`, k1.id);
  assert(giveRows[0] === true, 'K7 Max’s phone marks the days as given once');
  // A cover that has already ended (an owner’s, so no answer is needed): both are told, and it’s back.
  await addTask(M.p, { ...task('binsM', 'Bins out'), date: AGO, recur: { type: 'daily', days: [], interval: 2 } });
  await syncAll(M.p, O.p);
  const kEnd = await A(O.p, `return X.sendRequest({ to: a.to, task: a.t, src: 'binsM', from: a.from, cover: { start: a.s, end: a.e } });`, { to: nid, from: mid, t: { ...task('binsM', 'Bins out'), date: AGO, recur: { type: 'daily', days: [], interval: 2 } }, s: D5AGO, e: YDAY });
  await syncAll(O.p, N.p, M.p, N.p, M.p);
  await go(M.p, '#today'); await go(N.p, '#today');
  assert(await waitFor(async () => { await syncAll(N.p, M.p); await go(M.p, '#today'); return /Nina’s cover ended/.test(await card(M.p)); }, 20000), 'K8 Max is told the cover ended: ' + await card(M.p));
  assert(await waitFor(async () => /Your cover for Max ended/.test(await card(N.p))), 'K9 Nina is told too: ' + await card(N.p));
  const mBins = await tOf(M.p, 'binsM');
  assert(mBins && !mBins.archived && !mBins.ex.includes(TODAY), 'K10 Bins are Max’s again today: ' + JSON.stringify(mBins));
  await askRow(M.p, kEnd).locator('button:text-is("OK")').click();
  assert(await waitFor(async () => !/Nina’s cover ended/.test(await card(M.p))), 'K11 OK dismisses it');

  // ===== L. An owner hands a household task from one person to another (2.7.3) =====
  const famId = await A(O.p, `return await F.saveItem({ kind: 'task', data: { title: 'Sweep porch', date: a.d, recur: { type: 'daily', days: [], interval: 2 } }, who: [a.mid], mode: 'only' });`, { d: YDAY, mid });
  await syncAll(O.p, M.p);
  const yE = await waitFor(async () => A(M.p, `const e = F.dayEntries(a.d).mine.find((x) => x.id === a.id); return e ? (await F.setCount(e, 1, { day: e.date, at: null }), true) : false;`, { d: YDAY, id: famId }), 15000);
  assert(yE === true, 'L0 Max checked it off yesterday');
  await syncAll(M.p, O.p);
  const menuL = await A(O.p, `const R = await import('./js/views/familyRows.js'); const e = F.dayEntries(a.d, a.mid).mine.find((x) => x.id === a.id); return e ? R.familyMenu(e).items.map((x) => x.label) : [];`, { d: TODAY, mid, id: famId });
  assert(menuL.includes('Hand off…'), 'L1 an owner’s menu on Max’s household task has Hand off: ' + menuL.join(','));
  await A(O.p, `const e = F.dayEntries(a.d, a.mid).mine.find((x) => x.id === a.id); X.openFamilyHandOff(e);`, { d: TODAY, mid, id: famId });
  await waitDlg(O.p, /For how long/);
  await sel(O.p, '#handoff-how').selectOption('all');
  await waitDlg(O.p, /From Max/);
  await O.p.click(`.sheet-root.open .handoff-person[data-aid="${nid}"]`);
  assert(await waitFor(async () => /Handed off to Nina/.test(await toastText(O.p))), 'L2 handed off');
  await syncAll(O.p, N.p, M.p);
  const nL = await waitFor(async () => A(N.p, `const e = F.dayEntries(a.t).mine.find((x) => x.item.title === 'Sweep porch'); return e ? { today: !e.done, yday: F.dayEntries(a.y).mine.some((x) => x.item.title === 'Sweep porch') } : null;`, { t: TODAY, y: YDAY }), 15000);
  const yL = await A(O.p, `const e = F.entryById(a.id, a.y); return e && e.done && F.doersOf(e).map((x) => F.personOf(x.aid).name).join();`, { id: famId, y: YDAY });
  assert(nL && nL.today && !nL.yday && yL === 'Max', 'L3 Nina has it from today on, and yesterday stays Max’s (4.30): ' + JSON.stringify([nL, yL]));
  assert(!(await A(M.p, `return F.dayEntries(a.d).mine.some((x) => x.id === a.id);`, { d: TODAY, id: famId })), 'L4 gone from Max’s day');
  await A(O.p, `const D = await import('./js/familyDetails.js'); D.openFamilyDetails(F.dayEntries(a.d, a.nid).mine.find((x) => x.item.title === 'Sweep porch'));`, { d: TODAY, nid });
  await O.p.waitForTimeout(400);
  assert(await O.p.locator('.task-view-sheet #fd-delete').count() === 1, 'L5 an owner’s household task details have Delete next to Edit');
  await O.p.keyboard.press('Escape'); await O.p.waitForTimeout(350);

  // ===== M. Up for grabs (2.7.5) =====
  await addTask(M.p, { ...task('fishM', 'Feed fish'), date: AGO, recur: { type: 'daily', days: [], interval: 2 } });
  await A(M.p, `X.openHandOff('fishM', a);`, TODAY);
  await waitDlg(M.p, /Up for grabs/);
  await M.p.click('.sheet-root.open .handoff-grab');
  assert(await waitFor(async () => /Up for grabs/.test(await toastText(M.p))), 'M1 put up for grabs');
  await syncAll(M.p, N.p, O.p);
  const g1 = await waitFor(async () => (await asksOf(N.p)).find((x) => x.title === 'Feed fish'));
  assert(g1 && g1.to === null && g1.state === 'open', 'M2 nobody has it yet: ' + JSON.stringify(g1));
  await go(N.p, '#today'); await go(O.p, '#today'); await go(M.p, '#today');
  assert(await waitFor(async () => /Max put this up for grabs/.test(await card(N.p))) && await askRow(N.p, g1.id).locator('button:text-is("I’ll take it")').count() === 1, 'M3 Nina can take it: ' + await card(N.p));
  assert(await waitFor(async () => await askRow(O.p, g1.id).locator('button:text-is("Remove")').count() === 1), 'M4 an owner can take it or remove it');
  assert(await waitFor(async () => /Up for grabs, waiting/.test(await card(M.p))), 'M5 Max sees it waiting');
  await askRow(N.p, g1.id).locator('button:text-is("I’ll take it")').click();
  await syncAll(N.p, M.p, O.p, N.p, M.p);
  const gN = await waitFor(async () => (await tasksOf(N.p)).find((t) => t.id === g1.id));
  assert(gN && gN.title === 'Feed fish' && !gN.archived, 'M6 it’s on Nina’s list: ' + JSON.stringify(gN));
  const gM = await waitFor(async () => { await syncAll(N.p, M.p); const t = (await tasksOf(M.p)).find((x) => x.id === 'fishM'); return t?.archived && t; }, 20000);
  assert(gM && gM.passedTo === nid, 'M7 Max’s copy retires: ' + JSON.stringify(gM));
  assert(await waitFor(async () => { await go(M.p, '#today'); return /Nina took it/.test(await card(M.p)); }), 'M8 Max is told Nina took it: ' + await card(M.p));
  const g2 = await A(M.p, `return X.sendRequest({ to: '*', task: a });`, task('mopM', 'Mop kitchen'));
  await syncAll(M.p, O.p);
  await go(O.p, '#today');
  await waitFor(async () => await askRow(O.p, g2).count() === 1);
  await askRow(O.p, g2).locator('button:text-is("Remove")').click();
  await syncAll(O.p, M.p, N.p);
  assert(await waitFor(async () => { await go(M.p, '#today'); return /Olivia removed it|removed it/.test(await card(M.p)); }), 'M9 an owner removes one: ' + await card(M.p));
  assert(!(await tasksOf(N.p)).some((t) => t.title === 'Mop kitchen'), 'M10 nobody got it');

  // ===== N. Take turns: give one turn, trade turns (2.7.5) =====
  const rotId = await A(O.p, `return await F.saveItem({ kind: 'task', data: { title: 'Feed dogs', date: a.d, recur: { type: 'daily', days: [], interval: 2 } }, who: [a.mid, a.nid], mode: 'rotate' });`, { d: TODAY, mid, nid });
  await syncAll(O.p, M.p, N.p);
  const DAYS = [0, 1, 2, 3, 4, 5].map((i) => keyOf(new Date(Date.now() + i * 86400000)));
  const turns = (p) => A(p, `const m = F.model(); const it = m.items.get(a.id); return a.days.map((d) => F.turnOf(m, it, d));`, { id: rotId, days: DAYS });
  const t0 = await waitFor(async () => { const t = await turns(O.p); return t[0] && t; });
  const maxDay = t0[0] === mid ? TODAY : TOMORROW;
  const eMax = await A(O.p, `return !!F.dayEntries(a.d, a.mid).mine.find((x) => x.id === a.id);`, { d: maxDay, mid, id: rotId });
  assert(eMax, 'N0 it’s Max’s turn on ' + maxDay);
  await A(O.p, `const e = F.dayEntries(a.d, a.mid).mine.find((x) => x.id === a.id); X.openFamilyHandOff(e);`, { d: maxDay, mid, id: rotId });
  await waitDlg(O.p, /Just this turn/);
  assert(await O.p.locator(`.sheet-root.open .handoff-person[data-aid="${nid}"]`).count() === 1, 'N1 Nina, who takes turns with Max, can be picked (Mick’s report)');
  await O.p.click(`.sheet-root.open .handoff-person[data-aid="${nid}"]`);
  assert(await waitFor(async () => /Handed off to Nina/.test(await toastText(O.p))), 'N2 one turn handed off');
  await syncAll(O.p, N.p, M.p);
  const t1 = await waitFor(async () => { const t = await turns(N.p); return t[t0.indexOf(mid)] === nid && t; });
  assert(t1 && t1.every((a, i) => i === t0.indexOf(mid) || a === t0[i]), 'N3 Nina does Max’s turn, the rest stay the same: ' + JSON.stringify([t0, t1]));
  assert(await waitFor(async () => A(N.p, `return !!F.dayEntries(a.d).mine.find((x) => x.id === a.id);`, { d: maxDay, id: rotId })), 'N4 it’s on Nina’s day');
  const hoTurn = (d) => A(O.p, `const X2 = await import('./js/famHandOff.js'); const l = X2.handOffsOf(a.id, { day: a.d, who: a.who, recurring: true, done: false, mode: 'rotate' }); return (X2.handOffSection(l, true)?.textContent || '').replace(/\\s+/g, ' ');`, { id: rotId, d, who: [mid, nid] });
  assert(/You ?Gave Max’s turn to Nina · /.test(await hoTurn(maxDay)) && (await hoTurn(DAYS[t1.indexOf(mid)])) === '', 'N4b that day says who gave the turn away, other days don’t: ' + await hoTurn(maxDay));
  // Trade: Nina does Max's next turn, Max does Nina's next one after it.
  const mNext = t1.indexOf(mid);
  await A(O.p, `const e = F.dayEntries(a.d, a.mid).mine.find((x) => x.id === a.id); X.openFamilyHandOff(e);`, { d: DAYS[mNext], mid, id: rotId });
  await waitDlg(O.p, /Trade turns/);
  await sel(O.p, '#handoff-how').selectOption('trade');
  await O.p.click(`.sheet-root.open .handoff-person[data-aid="${nid}"]`);
  assert(await waitFor(async () => /Nina takes .* Max takes/.test(await toastText(O.p))), 'N5 turns traded: ' + await toastText(O.p));
  await syncAll(O.p, N.p);
  const t2 = await waitFor(async () => { const t = await turns(N.p); return t[mNext] === nid && t; });
  assert(t2 && t2.indexOf(mid, mNext) > mNext && t1[t2.indexOf(mid, mNext)] === nid, 'N6 Max does Nina’s next turn instead: ' + JSON.stringify([t1, t2]));

  // An owner gives a turn to someone who doesn't take turns.
  const outId = await A(O.p, `return await F.saveItem({ kind: 'task', data: { title: 'Evening feed', date: a.d, recur: { type: 'daily', days: [], interval: 2 } }, who: [F.model().me, a.mid], mode: 'rotate' });`, { d: TODAY, mid });
  const outTurns = (p) => A(p, `const m = F.model(), it = m.items.get(a.id); return it ? a.days.map((d) => F.turnOf(m, it, d)) : [];`, { id: outId, days: DAYS });
  await A(O.p, `X.openFamilyHandOff(F.dayEntries(a.d).mine.find((x) => x.id === a.id));`, { d: TODAY, id: outId });
  await waitDlg(O.p, /Just this turn/);
  const offered = () => O.p.evaluate(() => [...document.querySelectorAll('.sheet-root.open .handoff-person')].map((x) => x.dataset.aid));
  assert((await offered()).includes(nid) && (await offered()).includes(mid), 'N7 an owner can give a turn to anyone: ' + await offered());
  await sel(O.p, '#handoff-how').selectOption('trade');
  assert(!(await offered()).includes(nid) && (await offered()).includes(mid), 'N8 a trade stays with the people taking turns');
  await sel(O.p, '#handoff-how').selectOption('one');
  await O.p.click(`.sheet-root.open .handoff-person[data-aid="${nid}"]`);
  assert(await waitFor(async () => /Handed off to Nina/.test(await toastText(O.p))), 'N9 given to Nina: ' + await toastText(O.p));
  await syncAll(O.p, N.p, M.p);
  assert(await waitFor(async () => (await outTurns(N.p))[0] === nid), 'N10 it is Nina’s turn on Nina’s phone');
  assert((await outTurns(M.p)).join() === [nid, mid, oid, mid, oid, mid].join(), 'N11 the turns after it carry on as before: ' + await outTurns(M.p));
  assert(await A(M.p, `return !F.canTick(F.entryById(a.id, a.d)) || F.entryById(a.id, a.d).turn === a.nid;`, { id: outId, d: TODAY, nid }), 'N11b Max sees Nina’s turn');
  assert(await A(N.p, `const e = F.dayEntries(a.d).mine.find((x) => x.id === a.id); const X2 = await import('./js/famHandOff.js'); return !!e && F.canTick(e) && X2.canFamHandOff(e) && await F.setCount(e, 1);`, { id: outId, d: TODAY }) === true, 'N12 it is on Nina’s list, and Nina checks it off');
  await syncAll(N.p, O.p, M.p);
  assert(await waitFor(async () => A(O.p, `const e = F.entryById(a.id, a.d); return e.done && e.doneBy[0] === a.nid && F.coverOf(F.model(), F.model().items.get(a.id), a.d) === F.model().me;`, { id: outId, d: TODAY, nid })), 'N13 the owner sees Nina did the owner’s turn: ' + await A(O.p, `const e = F.entryById(a.id, a.d); return JSON.stringify([e?.done, e?.doneBy, e?.turn, F.coverOf(F.model(), F.model().items.get(a.id), a.d), [...(F.model().done.get(a.id) || [])]]);`, { id: outId, d: TODAY }));
  // Nina, only given a turn, asks Max to take it; the yes is written by the owner's phone.
  await A(O.p, `const X2 = await import('./js/famHandOff.js'); await X2.applyHandOff(F.itemById(a.id), F.model().me, F.personOf(a.nid), 'one', { first: a.d });`, { id: outId, nid, d: DAYS[2] });
  await syncAll(O.p, N.p, M.p);
  await waitFor(async () => (await outTurns(N.p))[2] === nid);
  await A(N.p, `X.openFamilyHandOff(F.dayEntries(a.d).mine.find((x) => x.id === a.id));`, { d: DAYS[2], id: outId });
  await waitDlg(N.p, /Just this turn/);
  assert(!/From now on|Trade turns/.test(await N.p.textContent('#handoff-how')), 'N14 a turn someone was only given: this turn or a while');
  await N.p.click(`.sheet-root.open .handoff-person[data-aid="${mid}"]`);
  await waitFor(async () => /Asked Max/.test(await toastText(N.p)));
  await syncAll(N.p, M.p, O.p);
  const outAsk = await waitFor(async () => A(M.p, `return [...F.model().fasks.values()].find((x) => x.item === a && x.state === 'open')?.id;`, outId));
  assert(await A(M.p, `const X2 = await import('./js/famHandOff.js'); return await X2.answerFamAsk(a, 'accept');`, outAsk) === true, 'N14b Max says yes');
  await syncAll(M.p, O.p, N.p);
  assert(await waitFor(async () => { await syncAll(O.p, N.p); return (await outTurns(N.p))[2] === mid && A(N.p, `return F.model().items.get(a.id).rot.swaps[a.d] === a.mid && !F.model().due.size;`, { id: outId, d: DAYS[2], mid }); }), 'N15 Max said yes and has the turn: ' + await A(O.p, `return JSON.stringify([F.model().items.get(a)?.rot, [...F.model().fasks.values()].filter((x) => x.item === a)]);`, outId));
  await A(O.p, `await F.deleteItem(F.itemById(a), { quiet: true });`, outId); await syncAll(O.p, M.p, N.p);

  // ===== P. I'm away (2.8.1) =====
  const D5 = keyOf(new Date(Date.now() + 5 * 86400000)), D6 = keyOf(new Date(Date.now() + 6 * 86400000));
  await addTask(M.p, { ...task('bookM', 'Return library book'), date: D2 });
  await addTask(M.p, { ...task('walkM', 'Walk the dog'), date: AGO, recur: { type: 'daily', days: [], interval: 2 } });
  await syncAll(O.p, M.p, N.p);
  await go(M.p, '#settings/household');
  await M.p.click('#hh-away'); await waitDlg(M.p, /I’m away/);
  await sel(M.p, '#away-to').fill(D5); await sel(M.p, '#away-to').dispatchEvent('change'); await M.p.waitForTimeout(200);
  const picks = await M.p.evaluate(() => Object.fromEntries([...document.querySelectorAll('.sheet-root.open .away-pick')].map((x) => [x.dataset.id, x.value])));
  assert(picks.bookM === 'move' && picks.walkM === 'skip' && picks[rotId] === 'ask', 'P1 a one-time task moves, a repeating one skips, a household turn asks an owner: ' + JSON.stringify(picks));
  await sel(M.p, '.away-pick[data-id="walkM"]').selectOption('ask');
  await M.p.click('#away-save');
  assert(await waitFor(async () => /You’re away/.test(await toastText(M.p))), 'P2 saved: ' + await toastText(M.p));
  assert(await A(M.p, `return T.getState().tasks.find((x) => x.id === 'bookM').date;`) === D6, 'P3 the book moves to the day after');
  await syncAll(M.p, O.p, N.p);
  const aw = await waitFor(async () => A(O.p, `const x = F.model().away?.get(a); return x ? { end: x.end, fam: x.fam } : null;`, mid));
  assert(aw && aw.end === D5 && aw.fam.includes(rotId), 'P4 the owner sees Max’s away dates and the household task: ' + JSON.stringify(aw));
  await go(O.p, '#today');
  assert(await waitFor(async () => /Max is away and asks you to find someone/.test(await card(O.p))), 'P5 the owner is asked to find someone for Walk the dog: ' + await card(O.p));
  await go(N.p, '#today');
  assert(!/asks you to find someone/.test(await text(N.p)), 'P6 another member isn’t asked');
  assert(await waitFor(async () => /Max is away and asks you to cover/.test(await text(O.p, '.away-card'))), 'P7 the owner’s Away card lists the take-turns task');
  const wAsk = (await asksOf(O.p)).find((x) => x.title === 'Walk the dog' && x.state === 'open');
  await askRow(O.p, wAsk.id).locator('button:text-is("Find someone")').click();
  await waitDlg(O.p, /Find someone/);
  await O.p.click(`.sheet-root.open .handoff-person[data-aid="${nid}"]`);
  assert(await waitFor(async () => /Handed off to Nina/.test(await toastText(O.p))), 'P8 the owner hands it to Nina');
  await syncAll(O.p, N.p, M.p);
  assert(await waitFor(async () => (await asksOf(N.p)).some((x) => x.title === 'Walk the dog' && x.state === 'approved' && x.to === nid)), 'P9 Nina gets the cover, approved');
  await go(O.p, '#settings/household');
  assert(/Away /.test(await text(O.p, `.hh-person[data-aid="${mid}"]`)), 'P10 Settings › Household shows Max is away');
  await go(M.p, '#settings/household'); await M.p.click('#hh-away'); await waitDlg(M.p, /I’m away/);
  await M.p.click('#away-back');
  await syncAll(M.p, O.p);
  const awayNow = (p, aid) => p.evaluate(async (a) => { const x = (await import('./js/away.js')).awayOf(a); return x ? { end: x.end, by: x.by } : null; }, aid);
  assert(await waitFor(async () => !(await awayNow(O.p, mid))), 'P11 I’m back ends it');
  await go(O.p, '#today'); await go(M.p, '#today');

  // ===== Q. An owner sets someone else as away (3.25.0) =====
  await addTask(N.p, { ...task('stretchN', 'Stretch'), date: AGO, recur: { type: 'daily', days: [], interval: 2 } });
  await syncAll(N.p, O.p, N.p, O.p);
  await go(O.p, '#settings/household/' + nid);
  await O.p.click('#hh-set-away'); await waitDlg(O.p, /Nina is away/);
  await sel(O.p, '#away-to').fill(D2); await sel(O.p, '#away-to').dispatchEvent('change'); await O.p.waitForTimeout(300);
  const qPicks = await O.p.evaluate(() => Object.fromEntries([...document.querySelectorAll('.sheet-root.open .away-pick')].map((x) => [x.dataset.id, x.value])));
  assert(qPicks.stretchN === 'skip' && (qPicks[rotId] === undefined || qPicks[rotId] === 'skip') && !Object.values(qPicks).includes('ask'), 'Q1 the owner sees Nina’s tasks with their choices: ' + JSON.stringify(qPicks));
  await O.p.click('#away-save');
  assert(await waitFor(async () => /Nina is away/.test(await toastText(O.p))), 'Q2 saved: ' + await toastText(O.p));
  const q3 = await awayNow(O.p, nid);
  assert(q3 && q3.end === D2 && q3.by === oid, 'Q3 Nina is away until the end, set by the owner: ' + JSON.stringify(q3));
  const nStretch = await waitFor(async () => { await syncAll(O.p, N.p); const t = await tOf(N.p, 'stretchN'); return t && t.ex.includes(D2) && t; }, 20000);
  assert(nStretch && [TODAY, TOMORROW, D2].every((d) => nStretch.ex.includes(d)), 'Q4 Nina’s own task is skipped on those days, on her phone: ' + JSON.stringify(nStretch));
  assert((await awayNow(N.p, nid))?.by === oid, 'Q5 Nina’s phone knows she’s away');
  await go(N.p, '#settings/household'); await N.p.click('#hh-away'); await waitDlg(N.p, /I’m away/);
  assert(new RegExp('set by ' + oName).test(await dlg(N.p)), 'Q6 Nina sees who set it: ' + await dlg(N.p));
  await N.p.click('#away-back');
  await syncAll(N.p, O.p);
  assert(await waitFor(async () => !(await awayNow(O.p, nid))), 'Q7 Nina’s I’m back ends it, though the owner set it');
  await go(O.p, '#today'); await go(N.p, '#today');

  // ===== R. A member asks to hand off a household task; one owner approves (3.25.0) =====
  const famR = await A(O.p, `return await F.saveItem({ kind: 'task', data: { title: 'Water garden', date: a.d, recur: { type: 'daily', days: [], interval: 2 } }, who: [a.mid], mode: 'only' });`, { d: TODAY, mid });
  await syncAll(O.p, M.p);
  const menuR = await waitFor(async () => A(M.p, `const R = await import('./js/views/familyRows.js'); const e = F.dayEntries(a.d).mine.find((x) => x.id === a.id); return e ? R.familyMenu(e).items.map((x) => x.label) : null;`, { d: TODAY, id: famR }), 15000);
  assert(menuR && menuR.includes('Hand off…'), 'R1 a member’s own household task has Hand off: ' + JSON.stringify(menuR));
  await A(M.p, `const e = F.dayEntries(a.d).mine.find((x) => x.id === a.id); X.openFamilyHandOff(e);`, { d: TODAY, id: famR });
  await waitDlg(M.p, /They’re asked first/);
  await sel(M.p, '#handoff-how').selectOption('all');
  await M.p.click(`.sheet-root.open .handoff-person[data-aid="${nid}"]`);
  assert(await waitFor(async () => /Asked Nina/.test(await toastText(M.p))), 'R2 Nina is asked');
  assert((await A(M.p, `return F.itemById(a).who;`, famR)).join() === mid, 'R3 still Max’s until she answers');
  await syncAll(M.p, O.p, N.p);
  const fq = await waitFor(async () => A(O.p, `return [...(F.model().fasks?.values() || [])].find((x) => x.item === a && x.state === 'open') || null;`, famR));
  assert(fq && fq.to === nid && fq.author === mid, 'R4 the owner’s phone sees the request: ' + JSON.stringify(fq));
  await go(N.p, '#today'); await go(M.p, '#today'); await go(O.p, '#today');
  assert(await askRow(O.p, fq.id).count() === 0 && await waitFor(async () => /Max asks if you can help/.test(await card(N.p))), 'R5 Nina is asked, not the owner: ' + await card(N.p));
  assert(await waitFor(async () => /Waiting for Nina/.test(await card(M.p))), 'R6 Max sees it waiting: ' + await card(M.p));
  await askRow(N.p, fq.id).locator('button:text-is("I’ll do it")').click();
  assert(await waitFor(async () => A(N.p, `return !!F.dayEntries(a.d).mine.find((x) => x.id === a.id);`, { d: TODAY, id: famR })), 'R6b on Nina’s day at once, before any owner’s phone has it');
  await syncAll(N.p, M.p);
  assert(await waitFor(async () => A(M.p, `return !F.dayEntries(a.d).mine.find((x) => x.id === a.id);`, { d: TODAY, id: famR })), 'R6c and off Max’s');
  await syncAll(O.p);
  assert(await waitFor(async () => (await A(O.p, `return F.itemById(a).who;`, famR)).join() === nid), 'R7 the owner’s phone writes it, with nothing to tap');
  await waitFor(async () => A(O.p, `return F.model().fasks.get(a).state === 'approved';`, fq.id));
  await syncAll(O.p, M.p, N.p);
  assert(await waitFor(async () => A(N.p, `const m = F.model(); return m.fasks.get(a.q).state === 'approved' && F.dayEntries(a.d).mine.filter((x) => x.id === a.id).length === 1;`, { d: TODAY, id: famR, q: fq.id })), 'R8 still once on Nina’s day');
  await go(M.p, '#today');
  assert(await waitFor(async () => /Nina said yes/.test(await card(M.p))), 'R9 Max is told: ' + await card(M.p));
  const fForged = await A(N.p, `await HH.famWrite([{ space: 'done', k: 'hask/' + a.mid + '/' + 'H'.repeat(22), v: { item: a.id, to: a.nid, how: 'all', start: a.d, exp: a.d, at: Date.now(), title: 'x' } }]); return true;`, { mid, nid, id: famR, d: TODAY });
  await syncAll(N.p, O.p);
  assert(fForged && !(await A(O.p, `return F.model().fasks.has('${'H'.repeat(22)}');`)), 'R10 a request planted under someone else’s key is ignored');

  // ===== T. A repeating task that is one person’s: hand off just one day (3.29.0) =====
  const famT = await A(O.p, `return await F.saveItem({ kind: 'task', data: { title: 'Feed fish', date: a.d, recur: { type: 'daily', days: [], interval: 2 } }, who: [a.mid], mode: 'only' });`, { d: AGO, mid });
  await syncAll(O.p, M.p);
  await A(O.p, `const e = F.dayEntries(a.d, a.mid).mine.find((x) => x.id === a.id); X.openFamilyHandOff(e);`, { d: TODAY, mid, id: famT });
  await waitDlg(O.p, /For how long/);
  assert(await sel(O.p, '#handoff-how').inputValue() === 'one' && /Every other day stays with Max/.test(await dlg(O.p)), 'T1 it starts on just that day: ' + await dlg(O.p));
  await O.p.click(`.sheet-root.open .handoff-person[data-aid="${nid}"]`);
  assert(await waitFor(async () => /Handed off to Nina for/.test(await toastText(O.p))), 'T2 handed off for one day: ' + await toastText(O.p));
  const tDay = (d, aid) => A(O.p, `return F.dayEntries(a.d, a.aid).mine.filter((x) => x.item.title === 'Feed fish').map((x) => x.id === a.id ? 'orig' : 'copy');`, { d, aid, id: famT });
  assert(await waitFor(async () => (await tDay(TODAY, nid)).join() === 'copy'), 'T3 Nina has it today: ' + JSON.stringify(await tDay(TODAY, nid)));
  assert((await tDay(TODAY, mid)).length === 0, 'T4 not on Max’s day today');
  assert((await tDay(TOMORROW, mid)).join() === 'orig' && (await tDay(TOMORROW, nid)).length === 0, 'T5 tomorrow is still Max’s');
  await syncAll(O.p, N.p, M.p);
  assert(await waitFor(async () => A(N.p, `return F.dayEntries(a).mine.some((x) => x.item.title === 'Feed fish');`, TODAY)), 'T6 on Nina’s own phone');

  // ===== S. An owner hands off one person’s part from the details sheet (3.25.0) =====
  const famS = await A(O.p, `return await F.saveItem({ kind: 'task', data: { title: 'Set table', date: a.d, recur: { type: 'daily', days: [], interval: 2 } }, who: [a.mid, a.nid], mode: 'everyone' });`, { d: TODAY, mid, nid });
  await A(O.p, `const D = await import('./js/familyDetails.js'); D.openFamilyDetails({ ...F.itemById(a.id), done: false, n: 0, target: 1, doneBy: [], date: a.d });`, { id: famS, d: TODAY });
  await O.p.locator('.task-view-sheet #fd-handoff').click();
  await waitDlg(O.p, /Whose part/);
  await O.p.click(`.sheet-root.open .handoff-whose[data-aid="${mid}"]`);
  await waitDlg(O.p, /Max’s part/);
  await O.p.click(`.sheet-root.open .handoff-person[data-aid="${oid}"]`);
  assert(await waitFor(async () => (await A(O.p, `return F.itemById(a).who.slice().sort().join();`, famS)) === [oid, nid].sort().join()), 'S1 Max’s part went to the owner, Nina keeps hers');
  await go(O.p, '#today');

  // ===== U. Your own task's card has Hand off as a button (3.52.0) =====
  const btnU = (p) => p.locator('.sheet-root.open .task-view-sheet .tv-handoff');
  const cardU = (p, id, k = TODAY) => p.evaluate(async ([i, k]) => { (await import('./js/taskView.js')).openTaskView(i, k); }, [id, k]);
  await addTask(O.p, task('ownU', 'Call the vet'));
  await cardU(O.p, 'ownU');
  assert(await waitFor(async () => (await btnU(O.p).count()) === 1) && await btnU(O.p).isVisible(), 'U1 an owner’s own task card shows Hand off');
  const wU = await O.p.evaluate(() => { const r = (s) => document.querySelector('.sheet-root.open ' + s).getBoundingClientRect(); const a = r('.tv-done'), b = r('.tv-handoff'), c = r('.tv-actions'); return [a.width - b.width, b.top - a.bottom, c.top - b.bottom, b.height]; });
  assert(Math.abs(wU[0]) < 1 && wU[1] >= 4 && wU[2] >= 4 && wU[3] >= 40, 'U2 full width, clear of the buttons above and below: ' + JSON.stringify(wU));
  await O.p.locator('.sheet-root.open button[aria-label="More actions"]').click();
  await O.p.waitForSelector('.sheet-root.open .action-menu .menu-item');
  const moreU = await O.p.locator('.sheet-root.open .action-menu .menu-item').allInnerTexts();
  assert(moreU.length > 2 && !moreU.some((x) => /Hand off/.test(x)), 'U3 not listed again under More: ' + moreU.join(','));
  await O.p.keyboard.press('Escape'); await O.p.waitForTimeout(300);
  await btnU(O.p).click();
  await waitDlg(O.p, /straight onto their list/);
  await O.p.click(`.sheet-root.open .handoff-person[data-aid="${nid}"]`);
  assert(await waitFor(async () => /Handed off to Nina/.test(await toastText(O.p))), 'U4 it hands the task off: ' + await toastText(O.p));
  await syncAll(O.p, N.p);
  assert(await waitFor(async () => { await syncNow(N.p); return (await tasksOf(N.p)).some((t) => t.title === 'Call the vet'); }, 15000), 'U5 Nina has it');
  await O.p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());
  await addTask(M.p, task('ownV', 'Wash bike'));
  await cardU(M.p, 'ownV');
  assert(await waitFor(async () => (await btnU(M.p).count()) === 1), 'U6 a member’s own card has it too');
  await A(M.p, `await X.sendRequest({ to: a.nid, task: T.getState().tasks.find((t) => t.id === 'ownV'), src: 'ownV', from: a.mid, cover: null });`, { nid, mid });
  assert(await waitFor(async () => (await btnU(M.p).count()) === 0), 'U7 the open card drops it once the task is waiting for an owner');
  await M.p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());

  // ===== V. No Hand off once it's done, and the open card follows (3.52.0) =====
  const famMenu = (p, k, id, aid = null) => A(p, `const R = await import('./js/views/familyRows.js'), D = F.dayEntries(a.k, a.aid); const e = [...D.mine, ...D.group].find((x) => x.id === a.id); return e ? R.familyMenu(e).items.map((x) => x.label) : null;`, { k, id, aid });
  const famV = await A(O.p, `return await F.saveItem({ kind: 'task', data: { title: 'Wash car', date: a.d, recur: { type: 'daily', days: [], interval: 2 } }, who: [a.mid], mode: 'only' });`, { d: TODAY, mid });
  await syncAll(O.p, M.p);
  assert((await famMenu(O.p, TODAY, famV)).includes('Hand off…'), 'V1 still to do: Hand off is in the menu');
  await A(O.p, `const H = await import('./js/householdTab.js'); await H.openHhLink('#open/hhf/' + a.id + '/' + a.d);`, { id: famV, d: TODAY });
  const fdV = () => O.p.evaluate(() => { const s = document.querySelector('.sheet-root.open .family-details'); return s ? { state: s.querySelector('.tv-state').textContent, hand: !!s.querySelector('#fd-handoff'), nudge: !!document.querySelector('.sheet-root.open #fd-nudge') } : null; });
  assert(await waitFor(async () => { const x = await fdV(); return x && x.state === 'Not done' && x.hand; }), 'V2 its card, before the check-off arrives: ' + JSON.stringify(await fdV()));
  assert(await waitFor(async () => A(M.p, `const e = F.dayEntries(a.d).mine.find((x) => x.id === a.id); return e ? (await F.setCount(e, 1), true) : false;`, { d: TODAY, id: famV }), 15000), 'V3 Max checks it off');
  await syncAll(M.p, O.p);
  assert(await waitFor(async () => { const x = await fdV(); return x && x.state === 'Done' && !x.hand && !x.nudge; }), 'V4 the open card turns to Done and drops Hand off and Nudge: ' + JSON.stringify(await fdV()));
  await O.p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());
  assert(!(await famMenu(O.p, TODAY, famV)).includes('Hand off…') && !(await famMenu(O.p, TODAY, famV, mid)).includes('Hand off…') && !(await famMenu(M.p, TODAY, famV)).includes('Hand off…'), 'V5 no Hand off in the menus of the finished day, for owners or Max');
  assert((await famMenu(O.p, TOMORROW, famV)).includes('Hand off…'), 'V6 tomorrow, still to do, has it');
  const famW = await A(O.p, `return await F.saveItem({ kind: 'task', data: { title: 'Make bed', date: a.d, recur: { type: 'daily', days: [], interval: 2 } }, who: [a.mid, a.nid], mode: 'everyone' });`, { d: TODAY, mid, nid });
  await syncAll(O.p, M.p, N.p);
  await waitFor(async () => A(M.p, `const e = F.dayEntries(a.d).mine.find((x) => x.id === a.id); return e ? (await F.setCount(e, 1), true) : false;`, { d: TODAY, id: famW }), 15000);
  await syncAll(M.p, O.p);
  await waitFor(async () => A(O.p, `return F.entryById(a).doneBy.length === 1;`, famW));
  await A(O.p, `const e = F.entryById(a); X.openFamilyHandOff(e);`, famW);
  assert(await waitFor(async () => /Nina’s part/.test(await dlg(O.p))), 'V7 Everyone does it: only the part still to do can go: ' + await dlg(O.p));
  await O.p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());
  assert(!(await famMenu(O.p, TODAY, famW, mid)).includes('Hand off…') && (await famMenu(O.p, TODAY, famW, nid)).includes('Hand off…'), 'V8 not on Max’s day, still on Nina’s');
  await addTask(O.p, { ...task('ownW', 'Make coffee'), date: AGO, recur: { type: 'daily', days: [], interval: 2 }, doneDates: { [TODAY]: true } });
  const ownMenu = (k) => A(O.p, `return IM.taskMenu('ownW', a).items.filter(Boolean).map((x) => x.label);`, k);
  assert(!(await ownMenu(TODAY)).includes('Hand off…') && (await ownMenu(TOMORROW)).includes('Hand off…'), 'V9 your own repeating task: not on the finished day, still on the next');
  await cardU(O.p, 'ownW');
  assert(await waitFor(async () => (await O.p.locator('.sheet-root.open .tv-done').count()) === 1) && await btnU(O.p).count() === 0, 'V10 nor on its card');
  await O.p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());

  // ===== W. The card says who handed it off and who approved it (3.53.0) =====
  const hoText = (p) => p.evaluate(() => [...document.querySelectorAll('.sheet-root.open .ho-by .ho-row')].map((r) => r.textContent.replace(/\s+/g, ' ')));
  // Nina was away (part Q), so her tasks skip the next days: look four days on.
  const ownCard = async (p, title) => { await p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets()); const t = (await tasksOf(p)).find((x) => x.title === title && !x.archived); if (!t) return null; await cardU(p, t.id, DAYS[4]); await waitFor(async () => (await p.locator('.sheet-root.open .tv-done').count()) === 1); return hoText(p); };
  const famCard = async (p, title, d, aid = null) => { await p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets()); const ok = await A(p, `const D = F.dayEntries(a.d, a.aid); const e = [...D.mine, ...D.group].find((x) => x.item.title === a.title && (!a.aid || x.mine)); if (!e) return false; (await import('./js/familyDetails.js')).openFamilyDetails(e); return true;`, { title, d, aid }); if (ok !== true) return ok; await waitFor(async () => (await p.locator('.sheet-root.open .family-details').count()) === 1); return hoText(p); };
  await syncAll(...ALL, O.p);
  const w1 = await ownCard(N.p, 'Feed the cat');
  assert(w1?.length === 2 && /Max ?Handed it to you · /.test(w1[0]) && /You ?Took it · /.test(w1[1]), 'W1 Nina’s card: Max handed it, she took it: ' + JSON.stringify(w1));
  const w2 = await ownCard(N.p, 'Call the vet');
  assert(w2?.length === 1 && w2[0].includes(oName) && /Handed it to you · /.test(w2[0]), 'W2 an owner’s own hand-off has no approval line: ' + JSON.stringify(w2));
  const w3 = await famCard(O.p, 'Feed fish', TODAY, nid);
  assert(w3?.length === 1 && /You ?Gave Max’s task to Nina · /.test(w3[0]), 'W3 a household task an owner gave for one day: ' + JSON.stringify(w3));
  const head3 = await O.p.locator('.sheet-root.open .ho-by .tv-head').innerText();
  assert(/Handed off · \w+ \d+$/i.test(head3.trim()), 'W3b with its day: ' + head3);
  const w4 = await ownCard(N.p, 'Feed fish');
  assert(w4?.length === 2 && /Max ?Put it up for grabs · /.test(w4[0]) && /You ?Took it · /.test(w4[1]), 'W4 up for grabs: who put it up and who took it: ' + JSON.stringify(w4));
  const titleR = await A(O.p, `return F.itemById(a).item.title;`, famR);
  const w5 = await famCard(N.p, titleR, TODAY);
  assert(w5?.length === 2 && /Max ?Handed it to you · /.test(w5[0]) && /Took it · /.test(w5[1]), 'W5 a household task Max asked to hand off: ' + JSON.stringify(w5));
  assert(JSON.stringify(await famCard(O.p, 'Wash car', TODAY)) === '[]', 'W6 a task never handed off has no such section');
  // The request itself goes after a month; the card still knows.
  await A(M.p, `const rows = []; for (const x of F.model().asks.values()) if (x.author === a) rows.push({ space: 'done', k: 'ask/' + a + '/' + x.id, v: null }); for (const x of F.model().fasks.values()) if (x.author === a) rows.push({ space: 'done', k: 'hask/' + a + '/' + x.id, v: null }); await HH.famWrite(rows);`, mid);
  await syncAll(M.p, N.p);
  assert(await waitFor(async () => A(N.p, `return ![...F.model().asks.values()].some((x) => x.author === a);`, mid)), 'W7 (the requests are gone)');
  assert(JSON.stringify(await ownCard(N.p, 'Feed the cat')) === JSON.stringify(w1) && JSON.stringify(await famCard(N.p, titleR, TODAY)) === JSON.stringify(w5), 'W8 both cards still say who');
  // ===== Y. Times a week: handed off for a number of days, with one count (4.22.0) =====
  for (const X of [O, M, N]) await X.p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());
  const wk = (o) => ({ date: AGO, recur: { type: 'perWeek', times: 5, days: [], interval: 2 }, ...o });
  const count = (p, id) => A(p, `const L = await import('./js/logic.js'); const t = T.getState().tasks.find((x) => x.id === a[0]); return t && L.ownWeek(t, a[1]).count;`, [id, TODAY]);
  await addTask(M.p, { ...task('bella', 'Walk Bella'), ...wk(), doneDates: { [YDAY]: true } });
  const base = await count(M.p, 'bella');
  await A(M.p, `X.openHandOff('bella', a, { oneDay: true });`, TODAY);
  await waitDlg(M.p, /How many days/);
  await sel(M.p, 'button[aria-label="One day more"]').click();
  assert(/2 days/.test(await dlg(M.p)) && new RegExp(`It’s at ${base} of 5 this week`).test(await dlg(M.p)), 'Y1 it asks for how many days, and says where the week stands: ' + await dlg(M.p));
  await sel(M.p, '#handoff-how').selectOption('all');
  assert(await sel(M.p, '.handoff-days').isHidden(), 'Y1b not for good');
  await sel(M.p, '#handoff-how').selectOption('days');
  await M.p.waitForTimeout(300);
  await M.p.screenshot({ path: '/tmp/y1.png' });
  await M.p.click(`.sheet-root.open .handoff-person[data-aid="${nid}"]`);
  await waitFor(async () => /Asked Nina/.test(await toastText(M.p)));
  await syncAll(M.p, N.p); await go(N.p, '#today');
  const y1 = await waitFor(() => findAsk(N.p, 'Walk Bella'));
  await waitFor(async () => (await askRow(N.p, y1.id).count()) === 1);
  await N.p.screenshot({ path: '/tmp/y2.png' });
  await askRow(N.p, y1.id).locator('button:text-is("I’ll do it")').click();
  assert(await waitFor(async () => (await count(N.p, y1.id)) === base), 'Y2 Nina goes on from Max’s count: ' + await count(N.p, y1.id));
  await syncAll(N.p, M.p);
  await A(N.p, `(await import('./js/actions.js')).toggleTask(a[0], a[1]);`, [y1.id, TODAY]);
  assert((await count(N.p, y1.id)) === base + 1, 'Y3 and adds hers');
  assert(await waitFor(async () => { await syncAll(N.p, M.p); return (await count(M.p, 'bella')) === base + 1; }, 20000), 'Y4 which counts for Max: ' + await count(M.p, 'bella'));
  const yT = await A(M.p, `const t = T.getState().tasks.find((x) => x.id === 'bella'); return { ex: t.exceptions, also: t.alsoDone, lent: t.lentDays };`);
  assert(yT.ex.join() === [TODAY, TOMORROW].join() && yT.also.join() === TODAY && yT.lent.join() === [TODAY, TOMORROW].join(), 'Y5 two days are Nina’s, then it’s back: ' + JSON.stringify(yT));
  await A(N.p, `(await import('./js/actions.js')).toggleTask(a[0], a[1]);`, [y1.id, TODAY]);
  assert(await waitFor(async () => { await syncAll(N.p, M.p); return (await count(M.p, 'bella')) === base; }, 20000), 'Y6 undone, it goes away again');
  // A household one: the yes counts at once, the owner's phone writes it later, and the count stays one.
  const famY = await A(O.p, `return await F.saveItem({ kind: 'task', data: { title: 'Clean litter', date: a.d, recur: { type: 'perWeek', times: 5, days: [], interval: 2 } }, who: [a.mid], mode: 'only' });`, { d: AGO, mid });
  await syncAll(O.p, M.p);
  const weekF = (p, title, d = TODAY) => A(p, `const D = F.dayEntries(a.d); const e = D.mine.find((x) => x.item.title === a.t); return e ? { id: e.id, n: e.week.count, warn: e.week.catchUp } : null;`, { t: title, d });
  await waitFor(() => weekF(M.p, 'Clean litter', YDAY));
  await A(M.p, `await F.setCount(F.dayEntries(a.d).mine.find((x) => x.id === a.id), 1, { day: a.d, at: null });`, { d: YDAY, id: famY });
  await A(M.p, `X.openFamilyHandOff(F.dayEntries(a.d).mine.find((x) => x.id === a.id));`, { d: TODAY, id: famY });
  await waitDlg(M.p, /How many days/);
  await M.p.click(`.sheet-root.open .handoff-person[data-aid="${nid}"]`);
  await waitFor(async () => /Asked Nina/.test(await toastText(M.p)));
  await syncAll(M.p, N.p); await go(N.p, '#today');
  const yq = await waitFor(async () => A(N.p, `return [...F.model().fasks.values()].find((x) => x.title === 'Clean litter') || null;`));
  await waitFor(async () => (await askRow(N.p, yq.id).count()) === 1);
  await askRow(N.p, yq.id).locator('button:text-is("I’ll do it")').click();
  const y7 = await waitFor(() => weekF(N.p, 'Clean litter'));
  assert(y7 && y7.id === yq.id && y7.n === base, 'Y7 Nina has it at once, with Max’s count: ' + JSON.stringify(y7));
  await A(N.p, `await F.setCount(F.dayEntries(a.d).mine.find((x) => x.id === a.id), 1);`, { d: TODAY, id: yq.id });
  await syncAll(N.p, M.p);
  assert(await waitFor(async () => (await weekF(M.p, 'Clean litter', TODAY)) === null), 'Y8 not Max’s today');
  await syncAll(O.p);
  await waitFor(async () => A(O.p, `return F.model().fasks.get(a).state === 'approved';`, yq.id));
  await syncAll(O.p, N.p, M.p);
  const y9 = await A(O.p, `const m = F.model(), c = m.items.get(a.q), o = m.items.get(a.i); return { who: c.who, one: c.fields.date === c.fields.endsOn, ex: o.fields.exceptions, also: o.fields.alsoDone, due: m.due.size };`, { q: yq.id, i: famY });
  assert(y9.who.join() === nid && y9.one && y9.ex.join() === TODAY && y9.also.join() === TODAY && y9.due === 0, 'Y9 the owner’s phone wrote it, Nina’s day still counts: ' + JSON.stringify(y9));
  assert(await waitFor(async () => (await weekF(N.p, 'Clean litter'))?.n === base + 1), 'Y10 and Nina’s own phone still agrees');
  const saved = await A(O.p, `const C = await import('./js/household/core.js'); return (await C.hall('spaces')).flatMap(([, sp]) => Object.entries(sp.recs || {})).filter(([k, r]) => /item/.test(k) && r.v && (r.v.alsoDone || r.v.lentDays)).length;`);
  assert(saved === 0, 'Y11 the shared count is never stored in an item');

  // A phone that synced past those rows with an older app reads them once it has this version.
  const hoffs = (p) => A(p, `const C = await import('./js/household/core.js'); return (await C.hall('spaces')).reduce((n, [, sp]) => n + Object.keys(sp.recs || {}).filter((k) => k.startsWith('hoff/')).length, 0);`);
  const had = await hoffs(N.p);
  await A(N.p, `const C = await import('./js/household/core.js'); for (const [id, sp] of await C.hall('spaces')) if (sp.kind === 'done') await C.editSpace(id, (x) => { for (const k of Object.keys(x.recs)) if (k.startsWith('hoff/')) delete x.recs[k]; for (const k of Object.keys(x.pending)) if (k.startsWith('hoff/')) delete x.pending[k]; delete x.gen; return x; });`);
  const gone = await hoffs(N.p);
  await syncAll(N.p, N.p);
  assert(had >= 4 && gone === 0 && await waitFor(async () => (await hoffs(N.p)) === had), 'W9 the rows come back: ' + had + ' / ' + await hoffs(N.p));
  for (const X of [O, M, N]) await X.p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());

  // ===== G. Habits, notices =====
  await A(M.p, `T.update((s) => { s.habits.push({ id: 'hb1', name: 'Read', emoji: '📖', color: '#6366f1', goal: { type: 'check' }, schedule: { type: 'daily', days: [] }, createdAt: 1, order: 1 }); });`);
  const hm = await A(M.p, `const m = IM.habitMenu('hb1'); return m ? m.items.filter(Boolean).map((x) => x.label) : [];`);
  assert(!hm.some((x) => /Hand off/.test(x)), 'G1 habits cannot be handed off: ' + hm.join(','));
  const shown = await swPush(N.p, { hh: { kr: 'hk:x', e: 0, id: 'q'.repeat(22), enc: 'AAAA', kind: 'ask', from: mid }, tag: 'ask:x' });
  assert(shown.length === 1 && /task request/.test(shown[0].title), 'G2 an unreadable request notice still says what it is: ' + JSON.stringify(shown));

  assert(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  await browser.close(); await mf.dispose();
})().catch((e) => { console.log('FAIL: ' + (e.stack || e)); process.exit(1); });
