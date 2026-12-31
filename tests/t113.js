const __ROOT = require('path').resolve(__dirname, '..');
// 2.0 (#171 items 8-11): rotation, household reminders on the server, thanks, follow. Real Worker in Miniflare (port 8849).
// (helpers copied from t101) Households stage 4a: the Household tab on Today (js/householdTab.js; SYNC.md › Stage 4a as built). Real Worker in Miniflare
// (port 8840). Owner O (two devices), members M and P. Covers: the Mine | Household switch (only in a household, last tab kept
// per device), the combined schedule of the household's items (#169: family tasks and habits only; avatars, who it is for, status
// done / not yet / past due, time order then anytime, the Family tag), a member sees the items assigned to them, swipe and
// press-and-hold actions (check off / un-check under the family rules, Edit, Hide / Show hidden), hide and show syncing to a second
// device of the same account (account-private record acct/hh/hidden, latest edit wins), and that Mine has no temporary Family group.
// (Stage 4b added Watch and Nudge to the menu: t103; #169 removed the personal rows and "Choose people": t109.)
const { chromium } = require('playwright');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8849';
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

const swipe = async (p, sel, dx, steps = 5) => {
  await p.evaluate(({ sel, dx, steps }) => {
    const el = document.querySelector(sel); const r = el.getBoundingClientRect();
    const x0 = r.left + r.width * 0.5, y0 = r.top + r.height / 2;
    const mk = (x, y) => new Touch({ identifier: 7, target: el, clientX: x, clientY: y });
    const fire = (type, x, y, list = true) => el.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: list ? [mk(x, y)] : [], targetTouches: list ? [mk(x, y)] : [], changedTouches: [mk(x, y)] }));
    fire('touchstart', x0, y0);
    for (let i = 1; i <= steps; i++) fire('touchmove', x0 + (dx * i) / steps, y0);
    fire('touchend', x0 + dx, y0, false);
  }, { sel, dx, steps });
  await p.waitForTimeout(450);
};
const hold = async (p, sel, ms = 650) => {
  const fire = (type) => p.evaluate(([s, t]) => { const el = document.querySelector(s); const r = el.getBoundingClientRect(); el.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerType: 'touch', isPrimary: true, pointerId: 3, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 })); }, [sel, type]);
  await fire('pointerdown'); await p.waitForTimeout(ms); await fire('pointerup'); await p.waitForTimeout(300);
};
const menuItems = (p) => p.locator('.sheet-root.open .menu-item').allInnerTexts().then((a) => a.map((x) => x.trim()));
const tabBtn = (p, name) => p.locator(`.hh-switch button[role="tab"]:text-is("${name}")`);
const showTab = async (p) => { await p.waitForTimeout(400); }; // one Today list since the tabs went
const row = (p, title) => p.locator('li.hh-row', { hasText: title });
const rowSel = (title) => `li.family-row[data-title="${title}"] .task-main`; // other people's rows and your own (one Today list)
const statusOf = (p, title) => row(p, title).first().getAttribute('data-status');

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR + '/..', scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8849, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();
  const syncAll = async (...pages) => { for (let i = 0; i < 3; i++) for (const p of pages) await syncNow(p); };

  // ===== Setup: O owns a household with members M and P; M and P have their own tasks and habits =====
  const habit = (id, name) => ({ id, name, color: '#6366f1', icon: '', goal: { type: 'check' }, schedule: { type: 'daily' }, createdAt: '2026-01-01', order: 1, archived: false });
  const O = await openApp(browser, { profiles: [['po', 'Olive', data({ tasks: [task('o1', 'Owner chore')], habits: [habit('oh1', 'Owner run')] })]] });
  const M = await openApp(browser, { profiles: [['pm', 'Max', data({
    tasks: [{ ...task('m1', 'Late task'), time: '00:01' }, { ...task('m2', 'Evening task'), time: '23:59' }, task('m3', 'Sweep'), { ...task('m4', 'Done early'), done: true }, { ...task('m6', 'Skipped job'), missedDates: { [TODAY]: true } }],
    habits: [habit('mh1', 'Max read')],
  })]] });
  const P = await openApp(browser, { profiles: [['pp', 'Pat', data({ tasks: [task('p1', 'Pat chore')] })]] });
  for (const [X, u, pid] of [[O, 'hhowner', 'po'], [M, 'hhmember', 'pm'], [P, 'hhpartner', 'pp']]) {
    await H(X.p, `await S.createAccount({ username: '${u}', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['${pid}']); await S.syncNow(); await S.syncNow();`);
  }
  const oid = (await syncSt(O.p)).accountId, mid = (await syncSt(M.p)).accountId, pid_ = (await syncSt(P.p)).accountId;
  await H(O.p, `return H.createHousehold({ name: 'Smiths' });`);
  await syncAll(O.p);
  for (const [X, nm] of [[M, 'Max'], [P, 'Pat']]) {
    const inv = await H(O.p, `return H.makeInvite({ name: '${nm}', role: 'member' });`);
    await H(X.p, `return H.acceptInvite(a);`, inv.link);
    await syncAll(O.p);
    await H(O.p, `return H.refresh();`);
    await H(O.p, `return H.confirmJoin(a);`, inv.id);
    await syncAll(X.p, O.p, X.p);
  }
  await syncAll(O.p, M.p, P.p, O.p);
  await syncAll(O.p, M.p, P.p, O.p);

  // ===== #9 Take turns =====
  const rid = await H(O.p, `return F.saveItem({ kind: 'task', data: { title: 'Dishes', date: '${TODAY}', recur: { type: 'daily' } }, who: ['${mid}', '${pid_}'], mode: 'rotate' });`);
  await syncAll(O.p, M.p, P.p, O.p);
  const itm = await H(M.p, `const it = F.itemById(a); return it && { mode: it.mode, who: it.who, rot: it.rot };`, rid);
  assert(itm && itm.mode === 'rotate' && itm.who[0] === mid && itm.rot && itm.rot.from === TODAY, 'R1 a Take turns item syncs with mode, order and anchor: ' + JSON.stringify(itm));
  const turns = await H(M.p, `const m = F.model(), it = m.items.get(a); const d = (n) => { const x = new Date(); x.setDate(x.getDate() + n); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); }; return [0, 1, 2].map((n) => F.turnOf(m, it, d(n)));`, rid);
  assert(turns[0] === mid && turns[1] === pid_ && turns[2] === mid, 'R2 the turn goes round by occurrence: ' + JSON.stringify(turns));
  const mineM = await H(M.p, `const e = F.dayEntries('${TODAY}'); return [e.mine.map((x) => x.id), e.group.map((x) => x.id)];`);
  const mineP = await H(P.p, `const e = F.dayEntries('${TODAY}'); return [e.mine.map((x) => x.id), e.group.map((x) => x.id)];`);
  assert(mineM[0].includes(rid) && !mineP[0].includes(rid) && mineP[1].includes(rid), 'R3 only the turn person has it in their own day; the other sees it in the group: ' + JSON.stringify([mineM, mineP]));
  // P (not the turn person today) checks it off: the record keeps whose turn it was and who did it
  await H(P.p, `const d = F.dayEntries('${TODAY}'); const e = d.group.concat(d.mine).find((x) => x.id === a); return F.setCount(e, 1);`, rid);
  await syncAll(P.p, O.p, M.p);
  const hist = await H(O.p, `return F.history().filter((r) => r.id === a).map((r) => ({ turn: r.turn, aid: r.aid }));`, rid);
  assert(hist.length === 1 && hist[0].turn === mid && hist[0].aid === pid_, 'R7 the done record stores turn and doer: ' + JSON.stringify(hist));

  // QA L5b: changing the order keeps past days' turns (the old rotation stays as `prev`)
  const d3 = await H(O.p, `const x = new Date(); x.setDate(x.getDate() - 3); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');`);
  const rid3 = await H(O.p, `return F.saveItem({ kind: 'task', data: { title: 'Laundry', date: '${d3}', recur: { type: 'daily' } }, who: ['${mid}', '${pid_}'], mode: 'rotate' });`);
  await syncAll(O.p, M.p, O.p);
  const before = await H(O.p, `const m = F.model(), it = m.items.get(a); const out = []; for (let n = 3; n >= 0; n--) { const x = new Date(); x.setDate(x.getDate() - n); out.push(F.turnOf(m, it, x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'))); } return out;`, rid3);
  await H(O.p, `const e = F.itemById(a); return F.saveItem({ entry: e, kind: 'task', data: e.item, who: ['${pid_}', '${mid}'], mode: 'rotate' });`, rid3);
  const after = await H(O.p, `const m = F.model(), it = m.items.get(a); const out = []; for (let n = 3; n >= 0; n--) { const x = new Date(); x.setDate(x.getDate() - n); out.push(F.turnOf(m, it, x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'))); } return out;`, rid3);
  assert(JSON.stringify(before.slice(0, 3)) === JSON.stringify(after.slice(0, 3)) && after[3] === pid_, 'R8 reordering keeps the past turns and the new order starts today: ' + JSON.stringify([before, after]));

  // ===== #8 household reminders scheduled by the owner's device =====
  const rid2 = await H(O.p, `return F.saveItem({ kind: 'task', data: { title: 'Pills', date: '${TODAY}', time: '08:00', reminder: 15, recur: { type: 'daily' } }, who: ['${mid}'] });`);
  await syncAll(O.p, M.p, O.p);
  await O.p.evaluate(async () => { const mod = await import('./js/hhRemind.js'); await mod.sync({ force: true }); });
  const cnt = async (w = '1=1') => (await db.prepare('SELECT COUNT(*) AS n FROM hh_reminders WHERE ' + w).first()).n;
  assert(await waitFor(async () => (await cnt()) >= 1), 'S1 the owner device uploaded the reminder rows: ' + (await cnt()));
  const rows = (await db.prepare('SELECT recipient FROM hh_reminders').all()).results;
  assert(rows.every((r) => r.recipient === mid), 'S2 the rows are for the assignee only (not the owner)');
  await H(O.p, `const d = F.dayEntries('${TODAY}'); return F.deleteItem(d.mine.concat(d.group).find((x) => x.id === a));`, rid2);
  await syncAll(O.p);
  await O.p.evaluate(async () => { const mod = await import('./js/hhRemind.js'); await mod.sync({ force: true }); });
  assert(await waitFor(async () => (await cnt()) === 0), 'S3 deleting the item clears its server rows: ' + (await cnt()));

  // ===== #10 Thank you =====
  const aid = await H(O.p, `return F.saveItem({ kind: 'task', data: { title: 'Feed the dog', date: '${TODAY}', recur: { type: 'none' } }, who: ['${mid}'], mode: 'anyone', also: ['${pid_}'] });`);
  await syncAll(O.p, M.p, P.p, O.p);
  await H(P.p, `const d = F.dayEntries('${TODAY}'); const e = d.mine.concat(d.group).find((x) => x.id === a); return F.setCount(e, 1);`, aid);
  await syncAll(P.p, M.p, O.p);
  const pend = await M.p.evaluate(async () => (await import('./js/thanks.js')).pending().map((x) => ({ id: x.id, aid: x.aid, forYou: x.forYou })));
  assert(pend.some((x) => x.id === aid && x.aid === pid_ && x.forYou), 'T1 a completion by someone else of my assigned task is pending thanks: ' + JSON.stringify(pend));
  await waitFor(() => M.p.evaluate(async () => (await import('./js/watch.js')).available()), 10000); // a thanks can only be sent once notices are on
  const chips = await M.p.evaluate(async () => { const t = await import('./js/thanks.js'); t.showPending(); await new Promise((r) => setTimeout(r, 300)); return [...document.querySelectorAll('.thanks-chip')].map((b) => b.textContent); });
  assert(chips.length === 3 && chips[0] === 'Thank you!', 'T2 the card offers the three quick replies: ' + JSON.stringify(chips));
  await M.p.locator('.thanks-chip', { hasText: 'Lifesaver!' }).click();
  assert(await waitFor(async () => (await M.p.evaluate(async () => (await import('./js/thanks.js')).pending().length)) === 0), 'T3 one thanks per completion: none pending after replying');
  const lg = await waitFor(async () => { const l = await M.p.evaluate(async () => (await (await import('./js/notifyLog.js')).listNotifications()).map((e) => e.tag + '|' + e.title)); return l.some((x) => /^thanks-sent:/.test(x)) && l; });
  assert(lg && lg.some((x) => /You thanked/.test(x)), 'T4 the sent thanks is logged in Notification history: ' + JSON.stringify(lg));
  await M.p.evaluate(() => { location.hash = '#open/notifs/thanks%3Aabc'; });
  assert(await waitDlg(M.p, /Notifications/), 'T5 #open/notifs opens Notification history');
  await M.p.keyboard.press('Escape'); await M.p.waitForTimeout(300);

  // 2.2.0: the card only for tasks assigned to me (following an item, or being a helper, never prompts).
  await H(O.p, `return F.setFollow(a, true);`, aid);
  const opend = await O.p.evaluate(async () => (await import('./js/thanks.js')).pending().map((x) => x.id));
  assert(!opend.includes(aid), 'T6 an owner who only follows the item gets no thank-you prompt: ' + JSON.stringify(opend));
  const hid2 = await H(O.p, `return F.saveItem({ kind: 'task', data: { title: 'Water the plants', date: '${TODAY}', recur: { type: 'none' } }, who: ['${pid_}'], mode: 'anyone', also: ['${mid}'] });`);
  await syncAll(O.p, M.p, P.p, O.p);
  const t7 = await H(O.p, `const d = F.dayEntries('${TODAY}'); const e = d.mine.concat(d.group).find((x) => x.id === a); return e ? F.setCount(e, 1) : 'no entry';`, hid2);
  assert(t7 !== 'no entry' && !t7?.err, 'T7 the owner checks off the helper task: ' + JSON.stringify(t7));
  await syncAll(O.p, M.p, P.p);
  const ppend = await P.p.evaluate(async () => (await import('./js/thanks.js')).pending().map((x) => x.id));
  const mpend = await M.p.evaluate(async () => (await import('./js/thanks.js')).pending().map((x) => x.id));
  assert(ppend.includes(hid2), 'T8 the assigned person is prompted when someone else did it: ' + JSON.stringify(ppend));
  assert(!mpend.includes(hid2), 'T9 a helper ("others who can complete") is not prompted: ' + JSON.stringify(mpend));
  // 2.2.0: the automatic card asks about a completion only once; closing it unanswered doesn't bring it back.
  const once1 = await P.p.evaluate(async () => { const t = await import('./js/thanks.js'); return !!t.showPending({ auto: true }); });
  assert(once1, 'T9a the automatic card shows the new completion');
  await P.p.keyboard.press('Escape'); await P.p.waitForTimeout(400);
  const once2 = await P.p.evaluate(async (id) => { const t = await import('./js/thanks.js');
    return { auto: !!t.showPending({ auto: true }), autoList: t.pending(Date.now(), { prompted: false }).map((x) => x.id), all: t.pending().map((x) => x.id) }; }, hid2);
  assert(!once2.auto && !once2.autoList.includes(hid2), 'T9b closed unanswered: not prompted again automatically: ' + JSON.stringify(once2));
  assert(once2.all.includes(hid2), 'T9c still unanswered (the long-press Send a thank you still offers it): ' + JSON.stringify(once2));
  const tapAgain = await P.p.evaluate(async () => { const t = await import('./js/thanks.js'); const sh = t.showPending(); if (sh) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); return !!sh; });
  await P.p.keyboard.press('Escape'); await P.p.waitForTimeout(300);
  assert(!tapAgain, '2.4.1 T9d a notification tap doesn\'t bring back a card that was already shown once');

  // 2.2.0 (QA 1): an owner checking off someone's Only task, or their share of an Everyone task, is credited to the owner.
  const onlyId = await H(O.p, `return F.saveItem({ kind: 'task', data: { title: 'Mow the lawn', date: '${TODAY}', recur: { type: 'none' } }, who: ['${mid}'] });`);
  const evId = await H(O.p, `return F.saveItem({ kind: 'task', data: { title: 'Make your bed', date: '${TODAY}', recur: { type: 'none' } }, who: ['${mid}', '${pid_}'], mode: 'everyone' });`);
  await syncAll(O.p, M.p, P.p, O.p);
  const t15 = await H(O.p, `const d = F.dayEntries('${TODAY}'); const all = d.mine.concat(d.group); const o = all.find((x) => x.id === a[0]); const ev = all.find((x) => x.id === a[1]);
    if (!o || !ev) return 'missing'; await F.setCount(o, 1); return F.setCountFor(ev, '${mid}', 1);`, [onlyId, evId]);
  assert(t15 !== 'missing' && !t15?.err, 'T15 the owner checks off for Max: ' + JSON.stringify(t15));
  await syncAll(O.p, M.p);
  const mp2 = await waitFor(async () => { const l = await M.p.evaluate(async () => (await import('./js/thanks.js')).pending().map((x) => x.id + '|' + x.aid)); return l.includes(onlyId + '|' + oid) && l.includes(evId + '|' + oid) && l; });
  assert(mp2, 'T16 Max is prompted to thank the owner for his Only task and his Everyone share');
  const omenu = await O.p.evaluate(async ([a, today]) => { const F = await import('./js/family.js'); const T = await import('./js/thanks.js'); const d = F.dayEntries(today); return T.thanksFor(d.mine.concat(d.group).find((x) => x.id === a)).length; }, [onlyId, TODAY]);
  assert(omenu === 0, 'T17 the owner is not offered to thank Max for work the owner did: ' + omenu);
  const mmenu = await M.p.evaluate(async ([a, today]) => { const F = await import('./js/family.js'); const T = await import('./js/thanks.js'); const d = F.dayEntries(today); return T.thanksFor(d.mine.concat(d.group).find((x) => x.id === a)).map((x) => x.name); }, [onlyId, TODAY]);
  assert(mmenu.length === 1, 'T18 Max can thank the owner from the menu: ' + JSON.stringify(mmenu));
  await M.p.evaluate(async () => { const t = await import('./js/thanks.js'); const l = t.pending(); if (l.length) await t.sendThanks(l, 'Thank you!'); });

  // 2.4.1: an owner checking off from Max's own Today does it AS Max: no thank-you prompt, Max is the doer.
  const asOnly = await H(O.p, `return F.saveItem({ kind: 'task', data: { title: 'Feed the fish', date: '${TODAY}', recur: { type: 'none' } }, who: ['${mid}'] });`);
  const asEv = await H(O.p, `return F.saveItem({ kind: 'task', data: { title: 'Brush teeth', date: '${TODAY}', recur: { type: 'none' } }, who: ['${mid}', '${pid_}'], mode: 'everyone' });`);
  await syncAll(O.p, M.p, O.p);
  const asRes = await H(O.p, `const d = F.dayEntries('${TODAY}', '${mid}'); const all = d.mine.concat(d.group); const o = all.find((x) => x.id === a[0]); const ev = all.find((x) => x.id === a[1]);
    if (!o || !ev || o.as !== '${mid}') return 'missing ' + JSON.stringify([!!o, !!ev, o && o.as]); const r1 = await F.setCount(o, 1); const r2 = await F.setCount(ev, 1); return [r1, r2];`, [asOnly, asEv]);
  assert(Array.isArray(asRes) && asRes[0] === true && asRes[1] === true, 'T19 the owner checks off from Max\'s Today: ' + JSON.stringify(asRes));
  await syncAll(O.p, M.p, O.p, M.p);
  const asDoers = await M.p.evaluate(async ([a, b, today]) => { const F = await import('./js/family.js'); const d = F.dayEntries(today); const all = d.mine.concat(d.group);
    return [a, b].map((id) => { const e = all.find((x) => x.id === id); return e ? F.doersOf(e).map((x) => x.aid + '>' + x.by) : 'missing'; }); }, [asOnly, asEv, TODAY]);
  assert(JSON.stringify(asDoers) === JSON.stringify([[mid + '>' + mid], [mid + '>' + mid]]), 'T20 both count as done by Max himself: ' + JSON.stringify(asDoers));
  const asPend = await M.p.evaluate(async (ids) => (await import('./js/thanks.js')).pending().filter((x) => ids.includes(x.id)).length, [asOnly, asEv]);
  assert(asPend === 0, 'T21 Max is not prompted to thank anyone for them: ' + asPend);
  const asMenu = await M.p.evaluate(async ([a, today]) => { const F = await import('./js/family.js'); const T = await import('./js/thanks.js'); const d = F.dayEntries(today); return T.thanksFor(d.mine.concat(d.group).find((x) => x.id === a)).length; }, [asOnly, TODAY]);
  assert(asMenu === 0, 'T22 no Send a thank you for it either: ' + asMenu);

  // 3.51.0: "did it for you" and its card only when the job was really that person's: their turn, or theirs alone.
  const sent = [];
  for (const [w, x] of [['O', O], ['M', M], ['P', P]]) x.p.on('request', (q) => { if (q.method() === 'POST' && /\/api\/household\/thanks$/.test(q.url())) { const b = JSON.parse(q.postData() || '{}'); if (b.kind === 'dofor') sent.push(`${w}>${b.to === mid ? 'M' : b.to === pid_ ? 'P' : b.to === oid ? 'O' : '?'}`); } });
  const YDAY = await O.p.evaluate(async (k) => (await import('./js/dates.js')).addDays(k, -1), TODAY);
  for (const x of [O, M, P]) assert(await waitFor(() => x.p.evaluate(async () => (await import('./js/watch.js')).available()), 10000), 'U0 notices are available');
  const mk = (title, who, mode, date = TODAY, recur = { type: 'none' }) => H(O.p, `return F.saveItem(a);`, { kind: 'task', data: { title, date, recur }, who, mode });
  const uAny = await mk('Sweep', [mid, pid_, oid], 'anyone'), uRot = await mk('Dishes', [mid, pid_], 'rotate', YDAY, { type: 'daily' }), uSwap = await mk('Trash', [mid, pid_], 'rotate', YDAY, { type: 'daily' }),
    uOnly = await mk('Rake', [mid], 'only'), uEvery = await mk('Floss', [mid, pid_], 'everyone');
  // Yesterday was Max's turn and today is Pat's; for Trash today's turn is handed to Max.
  const sw = await H(O.p, `const X = await import('./js/famHandOff.js'); await X.swapTurns(F.itemById(a), { '${TODAY}': '${mid}' }); return F.turnOf(F.model(), F.model().items.get(a), '${TODAY}') === '${mid}';`, uSwap);
  assert(sw === true, 'U1 today\'s turn on Trash is handed to Max: ' + JSON.stringify(sw));
  await syncAll(O.p, M.p, P.p, O.p, M.p, P.p);
  const uDo = async (x, id, day = TODAY) => { sent.length = 0; const ok = await H(x.p, `const e = F.entryById(a, '${day}'); return e ? F.setCount(e, 1, e.date < '${TODAY}' ? { day: e.date, at: null } : null) : 'missing';`, id); await sleep(1500); return JSON.stringify([ok, ...sent]); };
  const u = { any: await uDo(P, uAny), late: await uDo(P, uRot, YDAY), turn: await uDo(M, uRot), swap: await uDo(P, uSwap), only: await uDo(O, uOnly), own: await uDo(P, uEvery) };
  sent.length = 0; await H(O.p, `return F.setCountFor(F.entryById(a, '${TODAY}'), '${mid}', 1);`, uEvery); await sleep(1500); u.share = JSON.stringify(sent);
  assert(u.any === '[true]', 'U2 anyone could do it: nobody is told it was done for them: ' + u.any);
  assert(u.late === '[true,"P>M"]', 'U3 a late check-off goes to the person whose turn that day was: ' + u.late);
  assert(u.turn === '[true,"M>P"]', 'U4 someone else does today\'s turn: the turn person is told: ' + u.turn);
  assert(u.swap === '[true,"P>M"]', 'U5 a handed-off turn belongs to the person who took it: ' + u.swap);
  assert(u.only === '[true,"O>M"]', 'U6 a chore that is theirs alone: they are told: ' + u.only);
  assert(u.own === '[true]' && u.share === '["O>M"]', 'U7 Everyone: your own check-off tells nobody, an owner doing your share tells you: ' + JSON.stringify([u.own, u.share]));
  // The owner marks it complete and says Pat did it: the notice names Pat.
  const uSay = await H(O.p, `return F.saveItem(a);`, { kind: 'task', data: { title: 'Mop', date: TODAY, recur: { type: 'none' } }, who: [mid], mode: 'anyone', also: [pid_] });
  const named = O.p.waitForRequest((q) => q.method() === 'POST' && /\/api\/household\/thanks$/.test(q.url()), { timeout: 10000 }).then((q) => JSON.parse(q.postData()), () => null);
  await H(O.p, `const X = await import('./js/whoDid.js'); return X.completeAs(F.entryById(a, '${TODAY}'), '${pid_}');`, uSay);
  const nb = await named;
  assert(nb?.kind === 'dofor' && nb.to === mid && nb.by === pid_, 'U7b the owner says Pat did Max\'s task: Max is told it was Pat: ' + JSON.stringify(nb && [nb.kind, nb.to === mid, nb.by === pid_]));
  await syncAll(O.p, M.p, P.p, O.p, M.p, P.p);
  const uPend = async (x) => (await x.p.evaluate(async (ids) => (await import('./js/thanks.js')).pending().map((q) => ids[q.id] && ids[q.id] + '|' + q.k).filter(Boolean).sort(), { [uAny]: 'any', [uRot]: 'rot', [uSwap]: 'swap', [uOnly]: 'only', [uEvery]: 'every' })).join();
  const pm = await uPend(M), pp = await uPend(P), po = await uPend(O);
  assert(pm === [`every|${TODAY}`, `only|${TODAY}`, `rot|${YDAY}`, `swap|${TODAY}`].join() && pp === `rot|${TODAY}` && po === '', 'U8 the thank-you card follows the same rule: ' + JSON.stringify([pm, pp, po]));

  // 2.2.0: long-press "Send a thank you" on any household task someone else completed (the owner here only follows it).
  assert(await waitFor(() => O.p.evaluate(async () => (await import('./js/watch.js')).available()), 10000), 'T10a notices are available on the owner device');
  const menu = await O.p.evaluate(async ([a, b, today]) => {
    const F = await import('./js/family.js'); const R = await import('./js/views/familyRows.js');
    const d = F.dayEntries(today); const all = d.mine.concat(d.group);
    const labels = (e) => (R.familyMenu(e)?.items || []).map((x) => x.label);
    return { done: labels(all.find((x) => x.id === a)), mine: labels(all.find((x) => x.id === b)) };
  }, [aid, hid2, TODAY]);
  assert(menu.done.includes('Send a thank you'), 'T10 the menu of a task someone else completed offers Send a thank you: ' + JSON.stringify(menu));
  assert(!menu.mine.includes('Send a thank you'), 'T11 not on a task the owner completed themselves: ' + JSON.stringify(menu));
  await O.p.evaluate(async ([a, today]) => {
    const F = await import('./js/family.js'); const R = await import('./js/views/familyRows.js');
    const d = F.dayEntries(today); R.familyMenu(d.mine.concat(d.group).find((x) => x.id === a)).items.find((x) => x.label === 'Send a thank you').run();
  }, [aid, TODAY]);
  assert(await waitDlg(O.p, /Thank Pat/), 'T12 the thank-you card opens for the doer: ' + (await dlg(O.p)));
  assert(/Not now/.test(await dlg(O.p)), 'T13 the card has Not now');
  const card = await O.p.evaluate(() => { const sh = [...document.querySelectorAll('.sheet-root.open .sheet')].pop();
    return { tiles: [...sh.querySelectorAll('.thanks-tile')].map((t) => ({ label: t.textContent.trim(), art: !!t.querySelector('svg.thanks-art') })),
      what: sh.querySelector('.thanks-task')?.textContent || '', when: sh.querySelector('.thanks-when')?.textContent || '',
      msgHidden: sh.querySelector('.thanks-custom').hidden, emoji: /\p{Extended_Pictographic}/u.test(sh.textContent) }; });
  assert(card.tiles.length === 3 && card.tiles.every((t) => t.art) && card.tiles[0].label === 'Thank you!', 'T13a three reply tiles with drawings: ' + JSON.stringify(card));
  assert(/Feed the dog/.test(card.what) && /^(today|yesterday|[A-Z][a-z]{2} \d+), /.test(card.when), 'T13b the card names the task and when it was done: ' + JSON.stringify(card));
  assert(card.msgHidden && !card.emoji, 'T13c the message box opens on demand; no emoji: ' + JSON.stringify(card));
  await O.p.locator('.thanks-chip', { hasText: 'Thank you!' }).click();
  assert(await waitFor(async () => /Thanks sent/.test(await toastText(O.p)), 10000), 'T14 the thanks is sent: ' + (await toastText(O.p)));

  // ===== #11 Follow works on household habits =====
  const hb = await H(O.p, `return F.saveItem({ kind: 'habit', data: { name: 'Walk', goal: { type: 'check' }, schedule: { type: 'daily' }, color: '#6366f1', icon: '' }, who: ['${mid}'] });`);
  assert(!!hb && typeof hb === 'string', 'F1 a household habit saves: ' + JSON.stringify(hb));
  assert(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  await browser.close(); await mf.dispose();
})().catch((e) => { console.log('FAIL: ' + (e.stack || e)); process.exit(1); });
