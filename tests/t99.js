const __ROOT = require('path').resolve(__dirname, '..');
// Households stage 3: family items (js/family.js, js/assignUi.js, js/views/familyRows.js, js/household.js; SYNC.md › Stage 3
// as built). Real Worker in Miniflare (port 8838). Owner O, members M and P. Covers: the "Assign to" section in the task and
// habit forms (owners only, current user first and checked, the Everyone / Anyone toggle at 2+ people); Only (record in the
// person's account, writer = owner), Anyone (items space + one completion record) and Everyone (a completion each); the member
// sees the item on Today with a Family tag, ticks it, can't edit or delete it; owners see items assigned to others in a
// "Family" group; the writer rules on receipt (an Everyone completion for <aid> only from <aid> or an owner, a person card
// only from its person, item records only from owners); converting personal ↔ family with confirm and Undo; and the schema:
// family records carry sv 19 (an app on 18 pauses on them), a newer record pauses this app.
const { chromium } = require('playwright');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8838';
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
  await ctx.route('**/api/sync/convert*', (r) => r.abort()); // encrypted rows and epochs: hold back the 2.9.0 switch (t120)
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
/** Stage 4a: items assigned to others live in the Household tab (was Today's "Family" group). */
const tabTo = async (p, t) => { await p.evaluate(async (v) => { localStorage.setItem('dailyTracker:todayTab', v); (await import('./js/ctx.js')).ctx.rerender(); }, t); await p.waitForTimeout(500); };
const hhRow = (p, title) => p.locator('li.hh-row[data-kind="family"]', { hasText: title });

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR, scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8838, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();
  const syncAll = async (...pages) => { for (let i = 0; i < 3; i++) for (const p of pages) await syncNow(p); };
  const count = async (space, extra = '') => (await db.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id = ?1 ' + extra).bind(space).first()).n;

  // ===== Setup: O owns a household with members M and P =====
  const O = await openApp(browser, { profiles: [['po', 'Olive', data({ tasks: [task('o1', 'owner chore')] })]] });
  const M = await openApp(browser, { profiles: [['pm', 'Max', data()]] });
  const P = await openApp(browser, { profiles: [['pp', 'Pat', data()]] });
  for (const [X, u, pid] of [[O, 'hhowner', 'po'], [M, 'hhmember', 'pm'], [P, 'hhpartner', 'pp']]) {
    await H(X.p, `await S.createAccount({ username: '${u}', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['${pid}']); await S.syncNow(); await S.ensureKeyPair(); await S.syncNow();`);
  }
  const oid = (await syncSt(O.p)).accountId, mid = (await syncSt(M.p)).accountId, pid_ = (await syncSt(P.p)).accountId;
  await H(O.p, `return H.createHousehold({ name: 'Smiths' });`);
  await syncAll(O.p);
  for (const [X, nm] of [[M, 'Max'], [P, 'Pat']]) {
    const inv = await H(O.p, `return H.makeInvite({ name: '${nm}', role: 'member' });`);
    const acc = await H(X.p, `return H.acceptInvite(a);`, inv.link);
    assert(acc.state === 'accepted', nm + ' accepted the invite');
    await syncAll(O.p);
    await H(O.p, `return H.refresh();`);
    const cf = await H(O.p, `return H.confirmJoin(a);`, inv.id);
    assert(cf.people?.length >= 2, 'O confirmed ' + nm);
    await syncAll(X.p, O.p, X.p);
  }
  await syncAll(O.p, M.p, P.p);
  const hh = await db.prepare('SELECT * FROM households').first();
  assert(hh && (await H(M.p, `return H.status().household.role;`)) === 'member' && (await H(P.p, `return H.status().household.role;`)) === 'member', 'M and P are members');

  // ===== Person cards =====
  await syncAll(O.p, M.p, P.p);
  const people = await H(O.p, `const m = F.model(); return m ? [...m.people.values()].map((p) => ({ aid: p.aid, name: p.name, me: p.me, role: p.role })) : null;`);
  assert(people && people.length === 3 && people.find((p) => p.me)?.aid === oid, 'O\'s family model knows all three people');
  assert((await count(hh.done_space)) >= 3, 'each person wrote a card (person/<aid>) into the done space');
  const mPeople = await H(M.p, `const m = F.model(); return m ? [...m.people.values()].map((p) => p.aid) : null;`);
  assert(mPeople && mPeople.length === 3, 'a member also sees everyone (names from the roster, avatars from the cards)');

  // ===== Assign to: owners only =====
  await go(O.p, '#today');
  await O.p.evaluate(async () => { (await import('./js/forms.js')).openTaskForm(null); });
  await O.p.waitForSelector('.sheet-root.open .assign-field');
  let rows = await O.p.locator('.sheet-root.open .assign-row').count();
  const firstChecked = await O.p.evaluate(() => { const r = document.querySelector('.sheet-root.open .assign-row'); return { aid: r.dataset.aid, checked: r.getAttribute('aria-checked') === 'true' }; });
  assert(rows === 3 && firstChecked.aid === oid && firstChecked.checked, 'A1 task form: "Assign to" lists everyone, the current user first and checked');
  assert(/hhowner \(you\)/.test(await text(O.p, '.sheet-root.open .assign-list')), 'A2 the current user is marked "(you)"');
  assert(await O.p.locator('.sheet-root.open .assign-mode').isHidden(), 'A3 no Everyone / Anyone toggle with one person checked');
  await O.p.click(`.sheet-root.open .assign-row[data-aid="${mid}"]`);
  assert(await O.p.locator('.sheet-root.open .assign-mode').isVisible(), 'A4 the toggle appears when two people are checked');
  await O.p.click(`.sheet-root.open .assign-row[data-aid="${mid}"]`);
  await O.p.click(`.sheet-root.open .assign-row[data-aid="${oid}"]`); // the last one can't be unchecked
  assert(await O.p.isChecked(`.sheet-root.open .assign-row[data-aid="${oid}"]`), 'A5 the last person stays checked');
  await O.p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());
  await M.p.evaluate(async () => { (await import('./js/forms.js')).openTaskForm(null); });
  await M.p.waitForSelector('.sheet-root.open .form');
  assert(await M.p.locator('.sheet-root.open .assign-field').count() === 0, 'A6 a member\'s task form has no "Assign to"');
  await M.p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());
  await O.p.evaluate(async () => { (await import('./js/forms.js')).openHabitForm(null); });
  await O.p.waitForSelector('.sheet-root.open .assign-field');
  assert(await O.p.locator('.sheet-root.open .assign-row').count() === 3, 'A7 the habit form has "Assign to" too');
  await O.p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());

  // ===== Only <M>: created in the task form =====
  const fillTask = async (X, title, aids, mode = null) => {
    await X.p.evaluate(async () => { (await import('./js/forms.js')).openTaskForm(null); });
    await X.p.waitForSelector('.sheet-root.open .assign-field');
    await X.p.locator('.sheet-root.open input[placeholder^="What do you need"]').fill(title);
    const cur = await X.p.evaluate(() => [...document.querySelectorAll('.sheet-root.open .assign-row')].filter((i) => i.getAttribute('aria-checked') === 'true').map((i) => i.dataset.aid));
    for (const a of aids) if (!cur.includes(a)) await X.p.click(`.sheet-root.open .assign-row[data-aid="${a}"]`); // check first: the last person can't be unchecked
    for (const a of cur) if (!aids.includes(a)) await X.p.click(`.sheet-root.open .assign-row[data-aid="${a}"]`);
    if (mode) await X.p.click(`.sheet-root.open .assign-mode button:has-text("${mode === 'anyone' ? 'Anyone' : 'Everyone'}")`);
    await clickDlg(X.p, 'Add task');
  };
  const wBefore = (await db.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id = ?1 AND writer = ?2').bind(mid, oid).first()).n;
  await fillTask(O, 'Take out trash', [mid]);
  await syncAll(O.p, M.p);
  const wAfter = (await db.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id = ?1 AND writer = ?2').bind(mid, oid).first()).n;
  assert(wAfter === wBefore + 1, 'B1 Only M: one record in M\'s account, written by O (writer = O)');
  assert(!(await O.p.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem('dailyTracker:data:po')).tasks)).then((x) => /Take out trash/.test(x))), 'B2 it is not a personal task of O');
  await go(M.p, '#today');
  assert(await waitFor(async () => /Take out trash/.test(await text(M.p))), 'B3 M sees it on Today');
  const mRow = M.p.locator('li.family-row', { hasText: 'Take out trash' });
  assert(/^Task/.test(((await mRow.textContent()) || '').trim()) && await mRow.locator('.type-bar.bar-task').count() === 1 && await mRow.locator('.family-tag').count() === 0, 'B4 an Only item looks like an ordinary task (Task bar, no Family tag; 2.1 #172 item 9)');
  assert(await M.p.locator('li.family-row .task-main[aria-disabled="true"]').count() === 1, 'B5 M can\'t open it for editing');
  const mMenu = await M.p.evaluate(async () => { const F = await import('./js/family.js'); const k = (await import('./js/dates.js')).todayKey(); const R = await import('./js/views/familyRows.js'); return R.familyMenu(F.dayEntries(k).mine[0]).items.map((i) => i.label); });
  assert(JSON.stringify(mMenu) === JSON.stringify(['Mark done', 'View details']), 'B6 M\'s menu only offers checking it off: ' + JSON.stringify(mMenu));
  const denied = await H(M.p, `try { await H.famWrite([{ space: 'items', k: 'item/zzz', v: {} }]); return 'wrote'; } catch (e) { return e.code; }`);
  assert(denied === 'NOT_ALLOWED', 'B7 M can\'t write family items (' + denied + ')');
  await mRow.locator('button.habit-check').click();
  await syncAll(M.p, O.p);
  assert(await M.p.locator('li.family-row.done', { hasText: 'Take out trash' }).count() === 1, 'B8 M ticks it: the row is done');
  const mOwnRows = (await db.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id = ?1 AND writer IS NULL').bind(mid).first()).n;
  assert(mOwnRows >= 3, 'B9 the tick is a record in M\'s own account (writer null)');
  await go(O.p, '#today');
  await tabTo(O.p, 'household');
  assert(await waitFor(async () => (await hhRow(O.p, 'Take out trash').filter({ has: O.p.locator('.habit-check.done') }).count()) === 1), 'B10 O sees it in the Household tab, done');
  assert(await O.p.locator('li.hh-row[data-kind="family"] .hh-who').count() >= 1, 'B11 the row shows who it is for (avatar)');
  await tabTo(O.p, 'mine');
  assert(await O.p.locator('.family-section').count() === 0, 'B11b Mine has no Family group any more');
  // The person card shows too.
  const oFam = await H(O.p, `const e = F.dayEntries((await import('./js/dates.js')).todayKey()); return { group: e.group.map((x) => x.item.title + ':' + x.mode + ':' + x.done), mine: e.mine.map((x) => x.item.title) };`);
  assert(oFam.group.includes('Take out trash:only:true'), 'B12 the entry is "only", done: ' + JSON.stringify(oFam));
  // Untick (back to not done) by M.
  await M.p.locator('li.family-row', { hasText: 'Take out trash' }).locator('button.habit-check').click();
  await syncAll(M.p, O.p);
  await tabTo(O.p, 'household');
  assert(await waitFor(async () => (await O.p.locator('li.hh-row[data-kind="family"].done').count()) === 0), 'B13 unticking reaches O');
  await tabTo(O.p, 'mine');
  await M.p.locator('li.family-row', { hasText: 'Take out trash' }).locator('button.habit-check').click(); // done again for later
  await syncAll(M.p, O.p);

  // ===== Anyone (M + P, not O) =====
  const itemsBefore = await count(hh.items_space);
  await fillTask(O, 'Feed the dog', [mid, pid_], 'anyone');
  await syncAll(O.p, M.p, P.p);
  assert(await count(hh.items_space) === itemsBefore + 1, 'C1 Anyone: one record in the items space (anyone can read it with the household key)');
  await go(M.p, '#today'); await go(P.p, '#today');
  assert(await waitFor(async () => /Feed the dog/.test(await text(M.p)) && /Feed the dog/.test(await text(P.p))), 'C2 M and P both see it');
  await tabTo(O.p, 'household');
  assert(await waitFor(async () => (await hhRow(O.p, 'Feed the dog').count()) === 1), 'C3 O (not assigned) sees it in the Household tab');
  await tabTo(O.p, 'mine');
  await M.p.locator('li.family-row', { hasText: 'Feed the dog' }).locator('button.habit-check').click();
  await syncAll(M.p, P.p, O.p);
  assert(await waitFor(async () => (await P.p.locator('li.family-row.done', { hasText: 'Feed the dog' }).count()) === 1), 'C4 one check by M completes it for P too');
  assert(await P.p.locator('li.family-row', { hasText: 'Feed the dog' }).locator('.done-avatars').count() === 1, 'C5 P sees who did it');
  const anyRows = await db.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id = ?1').bind(hh.done_space).first();
  assert(anyRows.n >= 4, 'C6 the completion is one record in the done space');

  // ===== Everyone (O + M) =====
  await fillTask(O, 'Brush teeth', [oid, mid], 'everyone');
  await syncAll(O.p, M.p, P.p);
  await go(O.p, '#today'); await go(M.p, '#today');
  assert(await waitFor(async () => (await O.p.locator('li.family-row', { hasText: 'Brush teeth' }).count()) === 1 && (await M.p.locator('li.family-row', { hasText: 'Brush teeth' }).count()) === 1), 'D1 both see it in their normal list');
  assert(await O.p.locator('.family-section').count() === 0 && await O.p.locator('li.family-row', { hasText: 'Brush teeth' }).count() === 1, 'D2 it stays in O\'s Mine list (O is assigned)');
  const eid = await H(O.p, `const k = (await import('./js/dates.js')).todayKey(); return F.dayEntries(k).mine.find((x) => x.item.title === 'Brush teeth').id;`);
  await M.p.locator('li.family-row', { hasText: 'Brush teeth' }).locator('button.habit-check').click();
  await syncAll(M.p, O.p, P.p);
  assert(await waitFor(async () => (await O.p.locator('li.family-row', { hasText: 'Brush teeth' }).locator('.done-avatars .avatar').count()) === 1), 'D3 O sees M\'s avatar on it (who has done it)');
  assert(await O.p.locator('li.family-row.done', { hasText: 'Brush teeth' }).count() === 0, 'D4 it is still not done for O');
  await O.p.locator('li.family-row', { hasText: 'Brush teeth' }).locator('button.habit-check').click();
  await syncAll(O.p, M.p);
  assert(await waitFor(async () => (await O.p.locator('li.family-row.done', { hasText: 'Brush teeth' }).locator('.done-avatars .avatar').count()) === 2), 'D5 each has their own check: now two avatars');
  const perRows = await H(O.p, `const m = F.model(); const d = m.done.get(a); const e = d.get((await import('./js/dates.js')).todayKey()); return Object.keys(e.per);`, eid);
  assert(perRows.length === 2 && perRows.includes(mid) && perRows.includes(oid), 'D6 two completion records, one per person');

  // ===== Writer rules on receipt =====
  const day = TODAY;
  // P (a member) writes an Everyone completion "for M" → ignored; the done space row exists on the server, but nobody applies it.
  await H(P.p, `await H.famWrite([{ space: 'done', k: 'done/${eid}/${day}/${mid}', v: { n: 1, at: Date.now(), by: '${mid}' } }]);`);
  // ... and a forged person card for P's neighbour M, plus a forged item record.
  await H(P.p, `await H.famWrite([{ space: 'done', k: 'person/${mid}', v: { name: 'hhmember', avatar: { type: 'emoji', emoji: '😈', color: '#ef4444' } } }]);`);
  await syncAll(P.p, M.p, O.p);
  const mSees = await H(M.p, `const e = F.model().done.get(a).get((await import('./js/dates.js')).todayKey()); return Object.keys(e.per).length + ':' + (e.per['${mid}'] ? e.per['${mid}'].author : 'x');`, eid);
  assert(mSees === '2:' + mid, 'E1 an Everyone completion for M written by P is not accepted (M\'s own stays): ' + mSees);
  const cardAvatar = await H(O.p, `return F.model().people.get('${mid}').avatar;`);
  assert(!cardAvatar || cardAvatar.emoji !== '😈', 'E2 a person card is accepted only from its person (forged avatar ignored): ' + JSON.stringify(cardAvatar));
  // An owner may write the Everyone completion for M (on behalf).
  await H(O.p, `await H.famWrite([{ space: 'done', k: 'done/${eid}/${day}/${pid_}', v: { n: 1, at: Date.now(), by: '${oid}' } }]);`);
  await syncAll(O.p, P.p);
  const pDone = await H(O.p, `const e = F.model().done.get(a).get((await import('./js/dates.js')).todayKey()); return e.per['${pid_}'] ? e.per['${pid_}'].author : null;`, eid);
  assert(pDone === oid, 'E3 an owner\'s Everyone completion for P is accepted (author = owner)');
  // A member's item record in the items space (the server refuses: members can't write that space).
  const forged = await H(P.p, `await H.famWrite([{ space: 'items', k: 'item/forged1', v: {} }]); return 'x';`);
  assert(forged.code === 'NOT_ALLOWED', 'E4 a member can\'t queue item records');
  // A forged item written to the done space (wrong space for the key) is never an item.
  await H(P.p, `await H.famWrite([{ space: 'done', k: 'item/forged2', v: { kind: 'task', mode: 'anyone', who: 'all', id: 'forged2', title: 'forged' } }]);`);
  await syncAll(P.p, O.p, M.p);
  const forgedSeen = await H(M.p, `return [...F.model().items.values()].some((i) => i.id === 'forged2');`);
  assert(forgedSeen === false, 'E5 an item record in the wrong space is ignored');
  // An item record from a non-owner in the items space can't exist (the server's rule), and a planted Only item in M's own account by M is shown only when from an owner or M itself (own account: accepted, never from P).
  const pOnly = await H(P.p, `try { await H.famWrite([{ space: '${mid}', k: 'fam/${hh.id}/item/forged3', v: {} }]); return 'wrote'; } catch (e) { return e.code; }`);
  assert(pOnly === 'NOT_ALLOWED', 'E6 a member can\'t write into another person\'s account');

  // ===== Editing a family item (owner), moving between people =====
  await go(O.p, '#today');
  await tabTo(O.p, 'household');
  await O.p.locator('li.hh-row[data-kind="family"]', { hasText: 'Take out trash' }).locator('button.task-main').click();
  await O.p.locator('.sheet-root.open .menu-item', { hasText: 'Edit' }).click();
  await O.p.waitForSelector('.sheet-root.open .assign-field');
  const ed = await O.p.evaluate(() => [...document.querySelectorAll('.sheet-root.open .assign-row')].filter((i) => i.getAttribute('aria-checked') === 'true').map((i) => i.dataset.aid));
  assert(ed.length === 1 && ed[0] === mid, 'F1 editing shows the current assignment (M only)');
  await O.p.click(`.sheet-root.open .assign-row[data-aid="${mid}"]`); // keep M checked: add P
  await O.p.click(`.sheet-root.open .assign-row[data-aid="${pid_}"]`);
  await O.p.click(`.sheet-root.open .assign-row[data-aid="${mid}"]`); // now only P
  await clickDlg(O.p, 'Save');
  await tabTo(O.p, 'mine');
  await syncAll(O.p, M.p, P.p);
  assert(await waitFor(async () => (await P.p.locator('li.family-row', { hasText: 'Take out trash' }).count()) === 1), 'F2 re-assigned to P: P sees it');
  await go(M.p, '#today');
  assert(await waitFor(async () => (await M.p.locator('li.family-row', { hasText: 'Take out trash' }).count()) === 0), 'F3 M no longer sees it (the Only record in M\'s account was deleted)');

  // ===== Conversion: personal → family, Undo =====
  await go(O.p, '#today');
  // o1 repeats daily and was done yesterday: that check-off must stay in the history after the move (H1).
  const yest = await O.p.evaluate(async () => { const T = await import('./js/store.js'); const D = await import('./js/dates.js'); const y = D.addDays(D.todayKey(), -1); T.update((s) => { const t = s.tasks.find((x) => x.id === 'o1'); t.date = y; t.recur = { type: 'daily', days: [], interval: 2 }; t.doneDates = { [y]: true }; t.doneAt = { [y]: Date.now() - 86400000 }; }); return y; });
  await O.p.evaluate(async () => { const T = await import('./js/store.js'); (await import('./js/forms.js')).openTaskForm(T.getState().tasks.find((t) => t.id === 'o1')); });
  await O.p.waitForSelector('.sheet-root.open .assign-field');
  await O.p.click(`.sheet-root.open .assign-row[data-aid="${mid}"]`);
  await O.p.click(`.sheet-root.open .assign-row[data-aid="${oid}"]`);
  await clickDlg(O.p, 'Save');
  await waitDlg(O.p, /Move “owner chore” to the family\?/);
  assert(/Undo is offered|Past check-offs|past check-offs come with it/.test(await dlg(O.p)), 'G1 the move asks first');
  await clickDlg(O.p, 'Move');
  const movedToast = await waitFor(async () => /Moved “owner chore” to the family/.test(await toastText(O.p))); // before a later "couldn’t notify" toast can replace it
  await syncAll(O.p, M.p);
  const histOf = () => O.p.evaluate(async ([y]) => { const T = await import('./js/store.js'); const L = await import('./js/logic.js'); const D = await import('./js/dates.js'); const CE = await import('./js/views/completed.js'); const st = T.getState(); const t = st.tasks.find((x) => x.id === 'o1'); return { archived: !!t?.archived, on: t?.archivedOn || null, today: L.tasksOn(st, D.todayKey()).some((x) => x.id === 'o1'), past: L.tasksOn(st, y).some((x) => x.id === 'o1'), completed: CE.completedEntries(st).some((e) => e.t.id === 'o1' && e.k === y), future: L.futureTasks(st).soon.some((e) => e.t.id === 'o1') }; }, [yest]);
  const hAfter = await histOf();
  assert(hAfter.archived && hAfter.on === TODAY && !hAfter.today && !hAfter.future && hAfter.past && hAfter.completed, 'G2/H1 the personal task is archived: gone from today on, its past check-off stays in the history ' + JSON.stringify(hAfter));
  assert(!/owner chore/.test(await text(O.p)) || await O.p.locator('li.family-row', { hasText: 'owner chore' }).count() === 1, 'G2b Today shows no personal copy');
  await go(M.p, '#today');
  assert(await waitFor(async () => (await M.p.locator('li.family-row', { hasText: 'owner chore' }).count()) === 1), 'G3 it is M\'s family item now');
  assert(movedToast, 'G4 a toast offers Undo');
  await O.p.locator('#toasts button:has-text("Undo")').click();
  await syncAll(O.p, M.p);
  const hBack = await histOf();
  assert(!hBack.archived && hBack.today && hBack.completed, 'G5 Undo un-archives the personal task ' + JSON.stringify(hBack));
  assert(await O.p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:po')).tasks.filter((t) => t.id === 'o1').length) === 1, 'G5b still exactly one personal task');
  await go(M.p, '#today');
  assert(await waitFor(async () => (await M.p.locator('li.family-row', { hasText: 'owner chore' }).count()) === 0), 'G6 and the family item is gone from M');

  // ===== Conversion: family → personal, Undo =====
  await go(O.p, '#today');
  await O.p.locator('li.family-row', { hasText: 'Brush teeth' }).locator('button.task-main').click();
  await O.p.waitForSelector('.sheet-root.open .assign-field');
  await O.p.click(`.sheet-root.open .assign-row[data-aid="${mid}"]`);
  await clickDlg(O.p, 'Save');
  await waitDlg(O.p, /Move “Brush teeth” to your own list\?/);
  await clickDlg(O.p, 'Move');
  await syncAll(O.p, M.p);
  const pers = await O.p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:po')).tasks.filter((t) => t.title === 'Brush teeth').map((t) => ({ done: t.done })));
  assert(pers.length === 1 && pers[0].done === true, 'H1 it is a personal task now, with O\'s own check-off');
  await go(M.p, '#today');
  assert(await waitFor(async () => (await M.p.locator('li.family-row', { hasText: 'Brush teeth' }).count()) === 0), 'H2 M no longer has the item');
  await O.p.locator('#toasts button:has-text("Undo")').click();
  await syncAll(O.p, M.p);
  assert((await O.p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:po')).tasks.filter((t) => t.title === 'Brush teeth').length)) === 0, 'H3 Undo removes the personal copy');
  await go(M.p, '#today');
  assert(await waitFor(async () => (await M.p.locator('li.family-row', { hasText: 'Brush teeth' }).count()) === 1), 'H4 and the family item is back for M');

  // ===== Habit: Everyone, count =====
  await O.p.evaluate(async () => { (await import('./js/forms.js')).openHabitForm(null); });
  await O.p.waitForSelector('.sheet-root.open .assign-field');
  await O.p.locator('.sheet-root.open input[placeholder^="e.g. Drink water"]').fill('Drink water');
  await O.p.click(`.sheet-root.open .assign-row[data-aid="${mid}"]`);
  await clickDlg(O.p, 'Create habit');
  await syncAll(O.p, M.p);
  await go(M.p, '#today');
  assert(await waitFor(async () => (await M.p.locator('li.family-row', { hasText: 'Drink water' }).count()) === 1), 'I1 a family habit shows up on M\'s Today');
  assert((await O.p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:po')).habits.length)) === 0, 'I2 it is not a habit of O\'s profile');
  await M.p.locator('li.family-row', { hasText: 'Drink water' }).locator('button.habit-check').click();
  await syncAll(M.p, O.p);
  assert(await M.p.locator('li.family-row.done', { hasText: 'Drink water' }).count() === 1, 'I3 M checks the habit off');


  // ===== M1: owners = the server's owners that the roster also names =====
  await db.prepare("UPDATE household_members SET role = 'owner' WHERE account_id = ?1").bind(pid_).run();
  await H(P.p, `return H.refresh();`);
  const pOwn = await H(P.p, `try { await H.famWrite([{ space: 'items', k: 'item/rogue1', v: { kind: 'task', mode: 'anyone', who: 'all', id: 'rogue1', title: 'rogue', date: '${TODAY}', recur: { type: 'none' } } }]); return 'queued'; } catch (e) { return e.code; }`);
  await syncAll(P.p, O.p, M.p);
  const rogue = await H(O.p, `return [...F.model().items.values()].some((i) => i.id === 'rogue1');`);
  assert(pOwn === 'queued' && rogue === false, 'M1 a row from someone the server lists as owner but the roster doesn\'t is ignored (' + pOwn + ')');
  await db.prepare("UPDATE household_members SET role = 'member' WHERE account_id = ?1").bind(pid_).run();
  await H(P.p, `return H.refresh();`);

  // ===== M3: the person card's avatar comes from synced profiles only, stable =====
  const cardT = async () => H(O.p, `const sp = await new Promise((res) => { const r = indexedDB.open('dailyTracker-household', 1); r.onsuccess = () => { const g = r.result.transaction('spaces').objectStore('spaces').get(a); g.onsuccess = () => { r.result.close(); res(g.result); }; }; }); const e = sp.recs['person/${oid}'] || sp.pending['person/${oid}']; return { t: e.t, color: e.v.avatar && e.v.avatar.color, pending: !!sp.pending['person/${oid}'] };`, hh.done_space);
  await O.p.evaluate(async () => { const T = await import('./js/store.js'); T.addProfile({ name: 'Scratch', avatar: { type: 'emoji', emoji: '', color: '#ef4444' } }); });
  await syncAll(O.p, M.p);
  const c1 = await cardT();
  await syncAll(O.p, M.p);
  const c2 = await cardT();
  assert(c1.color === '#6366f1' && c2.t === c1.t && !c2.pending, 'M3 the card uses the synced profile\'s avatar (not the device-only one) and isn\'t rewritten each sync: ' + JSON.stringify([c1, c2]));

  // ===== M2 + L5: a demoted owner's items are adopted by a remaining owner; editing your own Only item isn't a move =====
  const pr = await H(O.p, `return H.setRole('${mid}', 'owner');`);
  assert(!pr?.err, 'K0 M promoted to owner: ' + String(JSON.stringify(pr)));
  await syncAll(O.p, M.p, O.p, M.p);
  const mk = (title) => `{ title: '${title}', notes: '', date: '${TODAY}', time: null, duration: null, recur: { type: 'none', days: [], interval: 2 } }`;
  const made = await H(M.p, `const a1 = await F.saveItem({ entry: null, kind: 'task', data: ${mk('M made')}, who: ['${oid}', '${pid_}'], mode: 'anyone' }); const a2 = await F.saveItem({ entry: null, kind: 'task', data: ${mk('For Olive')}, who: ['${oid}'], mode: 'everyone' }); return [a1, a2];`);
  assert(Array.isArray(made), 'K1 M (now an owner) made an Anyone item and an Only-for-Olive item: ' + JSON.stringify(made));
  await syncAll(M.p, O.p, M.p, O.p);
  const authorOf = (id) => H(O.p, `const i = F.model().items.get(a); return i ? { author: i.author, mode: i.mode, loc: i.loc } : null;`, id);
  const k1 = await authorOf(made[0]), k2 = await authorOf(made[1]);
  assert(k1?.author === mid && k2?.mode === 'only' && k2?.loc === 'own', 'K2 O sees both, written by M: ' + JSON.stringify([k1, k2]));
  // L5: O edits the Only item assigned to O without touching Assign to → stays a family item, no "Move to your own list?".
  await go(O.p, '#today');
  await O.p.locator('li.family-row', { hasText: 'For Olive' }).locator('button.task-main').click();
  await O.p.waitForSelector('.sheet-root.open .assign-field');
  await clickDlg(O.p, 'Save');
  await sleep(500);
  assert(!/own list/.test(await dlg(O.p)) && await O.p.locator('.sheet-root.open').count() === 0, 'L5 saving without touching Assign to asks nothing and closes');
  assert((await authorOf(made[1]))?.mode === 'only' && await O.p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:po')).tasks.every((t) => t.title !== 'For Olive')), 'L5b it is still a family item, no personal copy');
  // M2: demote M; O adopts M's item rows.
  const dm = await H(O.p, `return H.setRole('${mid}', 'member');`);
  assert(!dm?.err, 'K3 M demoted: ' + String(JSON.stringify(dm)));
  await syncAll(O.p, M.p, P.p, O.p, M.p);
  const a1 = await authorOf(made[0]), a2 = await authorOf(made[1]);
  assert(a1?.author === oid && a2?.author === oid, 'M2 the demoted owner\'s item rows are now written by O (adopted from the accepted copy): ' + JSON.stringify([a1, a2]));
  await syncAll(O.p, P.p, O.p);
  const a1b = await authorOf(made[0]);
  assert(a1b?.author === oid && (await H(P.p, `return F.model().items.has(a);`, made[0])) === true, 'M2b stable after more syncs, and members still see the adopted item');

  // ===== Schema: family records carry sv 19; a newer one pauses =====
  const sv = await H(O.p, `const h = H.status(); const st = S.hhInternals.readState(); const keyring = await C.loadKeyring('hk:' + st.hh.id); const ek = keyring.epochs[Object.keys(keyring.epochs)[0]];
    const r = await S.hhInternals.authed('GET', '/api/sync/pull?space=' + st.hh.spaces.items + '&since=0&epochs=1');
    const out = []; for (const row of r.records) { const rec = await C.decryptRecord(ek.encKey, row.rid, row.blob); if (rec && /^item\\//.test(rec.k)) out.push(rec.sv); }
    return { sv: out, schema: T.SCHEMA_VERSION };`);
  assert(sv.schema === 27 && sv.sv.length >= 3 && sv.sv.every((x) => x === 27), 'J1 family item records carry sv 21 (an app on schema 19 pauses on them): ' + JSON.stringify(sv));
  assert(!(await syncSt(M.p)).skipped && (await syncSt(M.p)).paused === null || !(await syncSt(M.p)).paused, 'J2 the own sync of M is not paused or skipping with family records in its account');
  // A record from a newer schema in M's account (fam/): M's own sync pauses.
  const pausedBefore = (await syncSt(M.p)).paused;
  await H(O.p, `const st = S.hhInternals.readState(); const kr = await C.loadKeyring('${mid}'); const ek = kr.epochs[0] || null; return !!ek;`);
  const plant = await H(O.p, `
    const kr = await C.loadKeyring('${mid}'); const ek = kr.epochs[0];
    const k = 'fam/${hh.id}/item/future1', t = Date.now() + 5, dev = 'futuredevfuturedevfutu';
    const rid = await C.ridOf(ek.macKey, k);
    const blob = await C.encryptRecord(ek.encKey, rid, { k, v: { kind: 'task', mode: 'only', id: 'future1', title: 'x' }, t, dev, sv: T.SCHEMA_VERSION + 1 });
    return S.hhInternals.authed('POST', '/api/sync/push?space=${mid}', { epoch: 0, records: [{ rid, t, dev, blob }] }).then(() => 'ok');`);
  assert(plant === 'ok', 'J3 planted a newer-schema family record in M\'s account');
  await syncNow(M.p);
  const paused = (await syncSt(M.p)).paused;
  assert(paused && paused.sv === 28, 'J4 M\'s sync pauses on the newer family record: ' + JSON.stringify(paused));
  void pausedBefore;

  assert(errs.length === 0, 'no page errors: ' + errs.slice(0, 3).join(' | '));
  await browser.close();
  await mf.dispose();
})().catch((e) => { console.log('FAIL: ' + (e && e.stack || e)); process.exit(1); });
