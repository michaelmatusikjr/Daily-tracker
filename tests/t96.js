const __ROOT = require('path').resolve(__dirname, '..');
// Households data layer (js/household.js; docs/sync households). Real Worker in Miniflare. Three accounts (owner O,
// member M, second owner P) and a sign-up by link (N). Covers: the householdReady guard; create → invite → peek →
// accept → confirm (member and owner); a link whose role doesn't match refused; the owner sees and edits the member's
// task / log (writer = owner); the member's own settings win over an owner's write (re-assert); external profiles never
// in the own profile index, exports or own sync; sign-out check counts pending edits to others' profiles; role change
// (demote: copies dropped; promote: read again); remove (the removed device wiped with a notice, its own data kept);
// leave; delete; the unreadable-records message.
const { chromium } = require('playwright');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8836';
const RKEY = 'reg-key-for-sync-tests-1';
const PW = 'correct horse battery';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const TODAY = keyOf(new Date());
const task = (id, title) => ({ id, title, notes: '', date: TODAY, time: null, duration: null, priority: 0, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, createdAt: 1 });
const habit = (id, name) => ({ id, name, icon: '💧', color: '#0ea5e9', goal: { type: 'count', target: 3 }, schedule: { type: 'daily', days: [] }, order: 1, createdAt: 1 });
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
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
    localStorage.setItem('dailyTracker:pushConfig', JSON.stringify({ serverUrl: api, registerKey: rkey }));
  }, [profiles, API, RKEY]);
  const p = await ctx.newPage();
  p.__reqs = [];
  p.on('request', (r) => { if (r.url().startsWith(API)) p.__reqs.push({ url: r.url(), method: r.method(), body: r.postData() }); });
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(m.text()); });
  await p.goto(APP); await p.waitForTimeout(500);
  return { ctx, p };
}
const lsJSON = (p, k) => p.evaluate((x) => JSON.parse(localStorage.getItem(x) || 'null'), k);
const syncSt = (p) => lsJSON(p, 'dailyTracker:sync');
const profData = (p, id) => lsJSON(p, 'dailyTracker:data:' + id);
const syncNow = (p) => p.evaluate(async () => (await import('./js/sync.js')).syncNow());
const waitFor = async (fn, ms = 10000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn(); if (v) return v; await sleep(200); } return v; };
/** Run code in the page with S (sync), H (household), C (records), T (store); errors come back as { err, code }. */
const H = (p, src, arg) => p.evaluate(async ([s, a]) => {
  const S = await import('./js/sync.js'); const H = await import('./js/household.js'); const C = await import('./js/syncCrypto.js'); const T = await import('./js/store.js');
  try { return await new Function('S', 'H', 'C', 'T', 'a', 'return (async () => {' + s + '})()')(S, H, C, T, a); } catch (e) { return { err: e.message, code: e.code || null, reason: e.reason || null }; }
}, [src, arg]);
const hhDbProfiles = (p) => p.evaluate(() => new Promise((res) => {
  const r = indexedDB.open('dailyTracker-household', 1);
  r.onupgradeneeded = () => { for (const s of ['profiles', 'spaces', 'people']) r.result.createObjectStore(s); };
  r.onsuccess = () => { const db = r.result; const t = db.transaction('profiles', 'readonly'); const g = t.objectStore('profiles').getAllKeys(); g.onsuccess = () => { db.close(); res(g.result); }; };
  r.onerror = () => res(null);
}));


(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR + '/..', scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8836, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();
  const syncAll = async (...pages) => { for (let i = 0; i < 2; i++) for (const p of pages) await syncNow(p); };

  // ===== Accounts =====
  const O = await openApp(browser, { profiles: [['po', 'Olive', data({ tasks: [task('o1', 'owner task')] })]] });
  const M = await openApp(browser, { profiles: [['pm', 'Max', data({ tasks: [task('m1', 'homework')], habits: [habit('h1', 'Water')] })]] });
  const P = await openApp(browser, { profiles: [['pp', 'Pat', data()]] });
  for (const [X, u, pid] of [[O, 'hhowner', 'po'], [M, 'hhmember', 'pm'], [P, 'hhpartner', 'pp']]) {
    await H(X.p, `await S.createAccount({ username: '${u}', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['${pid}']); await S.syncNow(); await S.syncNow();`);
  }
  const oid = (await syncSt(O.p)).accountId, mid = (await syncSt(M.p)).accountId, pid_ = (await syncSt(P.p)).accountId;
  assert(oid && mid && pid_, 'three accounts');
  const rd = await H(O.p, `return H.ready();`);
  assert(rd.ok === true, 'ready() once the first full pull ran: ' + JSON.stringify(rd));

  // ===== Guard: householdReady refuses, nothing is sent =====
  {
    await O.ctx.route(API + '/api/sync/pull*', (r) => r.abort());
    await H(O.p, `S.hhInternals.patchState({ privPulled: null, full: true });`);
    O.p.__reqs = [];
    const r = await H(O.p, `return H.createHousehold({ name: 'Smiths' });`);
    assert(r.code === 'NOT_READY' && r.reason === 'NOT_PULLED', 'create is refused before a full pull: ' + JSON.stringify(r));
    assert(!O.p.__reqs.some((x) => x.method === 'POST' && /\/api\/household$/.test(x.url)), 'nothing was sent');
    await O.ctx.unroute(API + '/api/sync/pull*');
    await syncNow(O.p);
  }

  // ===== Create =====
  const cr = await H(O.p, `const s = await H.createHousehold({ name: 'Smiths' }); return s;`);
  assert(cr.household && cr.household.role === 'owner', 'owner created the household: ' + JSON.stringify(cr).slice(0, 200));
  const hh = await db.prepare('SELECT * FROM households').first();
  assert(hh && hh.created_by === oid, 'server: one household, made by O');
  await syncAll(O.p);
  const st0 = await H(O.p, `return H.refresh();`);
  assert(st0.household?.name === 'Smiths' && st0.people.length === 1 && st0.people[0].me, 'status: name and people');
  const itemsRows = await db.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id = ?1').bind(hh.items_space).first();
  assert(itemsRows.n >= 1, 'the name is in the items space');
  const again = await H(O.p, `return H.createHousehold({ name: 'Two' });`);
  assert(again.code === 'IN_HOUSEHOLD', 'a second household is refused: ' + JSON.stringify(again));

  // ===== Invite M (member), accept, confirm =====
  const inv = await H(O.p, `return H.makeInvite({ name: 'Max', role: 'member' });`);
  assert(inv.link && /#hh=[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\.m$/.test(inv.link), 'invite link with the fragment: ' + inv.link);
  const invRow = await db.prepare('SELECT * FROM household_invites WHERE id = ?1').bind(inv.id).first();
  assert(invRow && invRow.state === 'open' && invRow.role === 'member', 'server: open member invite');
  const peek = await H(M.p, `return H.peekInvite(a);`, inv.link);
  assert(peek.role === 'member' && peek.inviter?.username === 'hhowner' && peek.name === 'Max', 'peek: role, inviter and name');
  // A link whose role isn't the invite's: refused before anything is sent.
  const pb = await H(M.p, `return H.peekInvite(a);`, inv.link.replace(/\.m$/, '.o'));
  assert(pb.code === 'INVITE_INVALID', 'a link with another role is refused: ' + JSON.stringify(pb));
  const acc = await H(M.p, `return H.acceptInvite(a);`, inv.link);
  assert(acc.state === 'accepted', 'M accepted: ' + JSON.stringify(acc));
  assert((await db.prepare('SELECT state FROM household_invites WHERE id = ?1').bind(inv.id).first()).state === 'accepted', 'server: accepted');
  const mJoin = await H(M.p, `return H.status();`);
  assert(mJoin.joining && mJoin.joining.inviter === 'hhowner', 'M: waiting for hhowner to confirm');
  await syncAll(O.p);
  let os = await H(O.p, `return H.refresh();`);
  const w = os.waiting.find((x) => x.id === inv.id);
  assert(w && w.canConfirm && w.username === 'hhmember', 'O sees the acceptance: ' + JSON.stringify(os.waiting));
  const cf = await H(O.p, `return H.confirmJoin(a);`, inv.id);
  assert(cf.people?.length === 2, 'O confirmed M: ' + JSON.stringify(cf).slice(0, 200));
  await syncAll(M.p, O.p, M.p);
  const ms = await H(M.p, `return H.refresh();`);
  assert(ms.household?.role === 'member' && ms.household.name === 'Smiths', 'M is a member and reads the household name');
  assert(ms.canSeeMine.length === 1 && ms.canSeeMine[0] === 'hhowner', 'M: "these people can see your profiles" = the owner');
  os = await H(O.p, `return H.refresh();`);
  const mPerson = os.people.find((x) => x.accountId === mid);
  assert(mPerson && mPerson.profiles.some((x) => x.pid === 'pm' && x.name === 'Max'), 'O sees M\'s synced profile');

  // ===== Role mismatch on the server; revoke =====
  {
    const inv3 = await H(O.p, `return H.makeInvite({ name: 'Pat', role: 'member' });`);
    await db.prepare("UPDATE household_invites SET role = 'owner' WHERE id = ?1").bind(inv3.id).run();
    const acc3 = await H(P.p, `return H.acceptInvite(a);`, inv3.link);
    assert(acc3.code === 'INVITE_INVALID', 'a role that differs from the link is refused before accepting: ' + JSON.stringify(acc3));
    assert((await db.prepare('SELECT state FROM household_invites WHERE id = ?1').bind(inv3.id).first()).state === 'open', 'nothing was accepted');
    await H(O.p, `await H.revokeInvite(a);`, inv3.id);
    assert((await db.prepare('SELECT state FROM household_invites WHERE id = ?1').bind(inv3.id).first()).state === 'revoked', 'revoked');
  }

  // ===== Owner views and edits the member's profile =====
  {
    const opened = await H(O.p, `return H.openProfile(a, 'pm');`, mid);
    assert(opened === true, 'O opens M\'s profile');
    const view = await H(O.p, `const s = T.getState(); return { tasks: s.tasks.map((t) => t.title), ext: T.getExternal(), notif: s.settings.notifications };`);
    assert(view.tasks.includes('homework') && view.ext.aid === mid, 'O sees M\'s tasks (read)');
    // QA H3: Reset data / a single-profile import never write into the other person's profile.
    const rs = await H(O.p, `const before = JSON.stringify(T.getState()); const ok = T.replaceState(T.defaultState()); return { ok, same: JSON.stringify(T.getState()) === before, ext: !!T.getExternal() };`);
    assert(rs.ok === false && rs.same && rs.ext, 'replaceState is refused while another person\'s profile is open (nothing changes)');
    // Edits through actions.js and the store (Undo-able paths): a task title and a habit log.
    await H(O.p, `const A = await import('./js/actions.js'); A.setTaskDone('m1', a, true); T.update((s) => { s.tasks.find((t) => t.id === 'm1').title = 'homework (owner)'; s.logs.h1 = { [a]: 2 }; });`, TODAY);
    const ownIdx = await lsJSON(O.p, 'dailyTracker:profiles');
    assert(!ownIdx.profiles.some((x) => x.id === 'pm') && ownIdx.activeId === 'po', 'the other person\'s profile is never in the own profile index');
    const exp = await H(O.p, `return T.exportPayload().profiles.map((x) => x.id);`);
    assert(exp.length === 1 && exp[0] === 'po', 'exports never include it');
    const before = (await db.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id = ?1').bind(oid).first()).n;
    await syncAll(O.p);
    const after = (await db.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id = ?1').bind(oid).first()).n;
    const ownPo = await profData(O.p, 'po');
    assert(ownPo.tasks.length === 1 && ownPo.tasks[0].title === 'owner task' && after <= before + 1, 'O\'s own profile and account are untouched while M\'s profile is open');
    const wrote = (await db.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id = ?1 AND writer = ?2').bind(mid, oid).first()).n;
    assert(wrote === 2, 'O wrote exactly the task and the log into M\'s account (writer = O): ' + wrote);
    await syncAll(M.p);
    const md = await profData(M.p, 'pm');
    assert(md.tasks.find((t) => t.id === 'm1').title === 'homework (owner)' && md.tasks.find((t) => t.id === 'm1').done === true && md.logs?.h1?.[TODAY] === 2, 'M sees the owner\'s task edit and log');
    // M edits; O (profile open) sees it arrive.
    await H(M.p, `T.mutateProfileData('pm', (s) => { s.tasks.push({ ...s.tasks[0], id: 'm2', title: 'from Max', done: false, doneDates: {} }); });`);
    await syncAll(M.p, O.p);
    const v2 = await H(O.p, `return T.getState().tasks.map((t) => t.title);`);
    assert(v2.includes('from Max'), 'the open profile shows M\'s new task (synced)');
    // Sign-out check: an edit that can't be sent is counted.
    await O.ctx.route(API + '/api/sync/push*', (r) => r.abort());
    await H(O.p, `T.update((s) => { s.tasks.find((t) => t.id === 'm2').title = 'pending owner edit'; });`);
    await sleep(200);
    const so = await H(O.p, `return H.signOutCheck();`);
    assert(so.pending.length === 1 && so.pending[0].username === 'Max' && /Max’s data hasn’t synced/.test(so.text || ''), 'sign-out check: "N changes to Max’s data haven\'t synced": ' + so.text);
    await O.ctx.unroute(API + '/api/sync/push*');
    await syncAll(O.p);
    const so2 = await H(O.p, `return H.signOutCheck();`);
    assert(so2.pending.length === 0, 'after syncing nothing is pending');
    await H(O.p, `H.closeProfile();`);
    const back = await H(O.p, `return { ext: T.getExternal(), titles: T.getState().tasks.map((t) => t.title) };`);
    assert(!back.ext && back.titles.length === 1 && back.titles[0] === 'owner task', 'closing: back to the own profile');
  }

  // ===== The member's settings win over an owner's write (re-assert) =====
  {
    const SV = await O.p.evaluate(async () => (await import('./js/store.js')).SCHEMA_VERSION);
    // O writes pm/set/theme into M's account directly (as a buggy or old owner app might).
    const r = await H(O.p, `
      const t = Date.now() + 5000, dev = 'ownerdevownerdevowner1';
      const rid = await C.ridOf(C.PLAIN, 'pm/set/theme');
      const blob = await C.encryptRecord(C.PLAIN, rid, { k: 'pm/set/theme', v: 'dark', t, dev, sv: a.SV });
      const st = S.syncState();
      const res = await fetch(a.API + '/api/sync/push?space=' + a.mid, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-App-Api': '3', Authorization: 'Bearer ' + st.token }, body: JSON.stringify({ records: [{ rid, t, dev, blob }] }) });
      return { status: res.status, rid };`, { mid, SV, API });
    assert(r.status === 200, 'the server stores the owner\'s settings write (writer = O): ' + r.status);
    await syncAll(M.p);
    const row = await db.prepare('SELECT writer, t FROM records WHERE account_id = ?1 AND rid = ?2').bind(mid, r.rid).first();
    assert((await profData(M.p, 'pm')).settings.theme === 'light' && row.writer === null, 'M keeps its own setting and re-asserts it (its row wins, writer null)');
  }

  // ===== P joins as an owner =====
  {
    const invP = await H(O.p, `return H.makeInvite({ name: 'Pat', role: 'owner' });`);
    assert(/\.o$/.test(invP.link), 'owner invite link ends with .o');
    const a2 = await H(P.p, `return H.acceptInvite(a);`, invP.link);
    assert(a2.state === 'accepted', 'P accepted the owner invite: ' + JSON.stringify(a2));
    await syncAll(O.p);
    const c2 = await H(O.p, `return H.confirmJoin(a);`, invP.id);
    assert(c2.people?.length === 3, 'O confirmed P as owner: ' + JSON.stringify(c2).slice(0, 160));
    await syncAll(P.p, O.p, M.p, P.p);
    const ps = await H(P.p, `return H.refresh();`);
    assert(ps.household?.role === 'owner', 'P is an owner');
    const pm = ps.people.find((x) => x.accountId === mid);
    assert(pm && pm.profiles.some((x) => x.pid === 'pm'), 'P reads M\'s profiles');
    const mss = await H(M.p, `return H.refresh();`);
    assert(mss.canSeeMine.length === 2 && mss.canSeeMine.includes('hhpartner'), 'M: both owners can see the profiles');
  }

  // ===== Role change: P demoted, copies dropped =====
  {
    const r = await H(O.p, `await H.setRole(a, 'member'); return H.status();`, pid_);
    assert(!r.err && r.people.find((x) => x.accountId === pid_)?.role === 'member', 'O made P a member: ' + JSON.stringify(r.err || ''));
    await syncAll(P.p);
    const ps = await H(P.p, `return H.refresh();`);
    assert(ps.household?.role === 'member' && ps.people.every((x) => !x.profiles.length), 'P is a member and keeps no copies of others\' profiles');
    const pp = await hhDbProfiles(P.p);
    assert((pp || []).length === 0, 'P dropped the copies: ' + JSON.stringify(pp));
    const pull = await H(P.p, `try { await S.hhInternals.authed('GET', '/api/sync/pull?space=' + a + '&since=0'); return 'read'; } catch (e) { return e.status || e.message; }`, mid);
    assert(pull !== 'read', 'a member can\'t pull another member\'s account: ' + pull);
    // M still syncs; O reads M's newest edit.
    await H(M.p, `T.mutateProfileData('pm', (s) => { s.tasks.find((t) => t.id === 'm1').title = 'after demote'; });`);
    await syncAll(M.p, O.p);
    await H(O.p, `await H.openProfile(a, 'pm');`, mid);
    const t = await H(O.p, `const s = T.getState(); return s.tasks.find((x) => x.id === 'm1').title;`);
    assert(t === 'after demote', 'O reads M\'s newest edit');
    await H(O.p, `T.update((s) => { s.tasks.find((x) => x.id === 'm2').title = 'owner edit'; }); H.closeProfile();`);
    await syncAll(O.p, M.p);
    assert((await profData(M.p, 'pm')).tasks.find((x) => x.id === 'm2').title === 'owner edit', 'M gets the owner\'s edit');
  }

  // ===== Promote P again =====
  {
    const r = await H(O.p, `await H.setRole(a, 'owner'); return H.status();`, pid_);
    assert(!r.err && r.people.find((x) => x.accountId === pid_)?.role === 'owner', 'O made P an owner again: ' + JSON.stringify(r.err || ''));
    await syncAll(P.p, O.p, P.p);
    const ps = await H(P.p, `return H.refresh();`);
    const pm = ps.people.find((x) => x.accountId === mid);
    assert(ps.household?.role === 'owner' && pm?.profiles.some((x) => x.pid === 'pm'), 'P reads M\'s profiles again');
    await H(P.p, `await H.openProfile(a, 'pm');`, mid);
    const t = await H(P.p, `const s = T.getState(); H.closeProfile(); return s.tasks.find((x) => x.id === 'm2').title;`);
    assert(t === 'owner edit', 'P reads the rows O wrote');
  }

  // ===== New account by link (N), then the owner rejects =====
  {
    const invN = await H(O.p, `return H.makeInvite({ name: 'Nia', role: 'member' });`);
    const N = await openApp(browser, { profiles: [['pn', 'Nia', data()]] });
    const r = await H(N.p, `await S.createAccount({ username: 'hhnew', password: a.pw, householdInvite: a.link }); await S.syncProfiles(['pn']); return H.acceptInvite(a.link);`, { pw: PW, link: invN.link });
    assert(r.state === 'accepted', 'a new account made by the link accepts it: ' + JSON.stringify(r));
    const acct = await db.prepare("SELECT invited FROM accounts WHERE username = 'hhnew'").first();
    const row = await db.prepare('SELECT state, signup_account FROM household_invites WHERE id = ?1').bind(invN.id).first();
    assert(acct?.invited === 1 && row.state === 'accepted', 'the sign-up counted as an invited account');
    await syncAll(O.p);
    await H(O.p, `await H.rejectJoin(a);`, invN.id);
    assert((await db.prepare('SELECT state FROM household_invites WHERE id = ?1').bind(invN.id).first()).state === 'rejected', 'O rejected');
    await N.ctx.close();
  }

  // ===== Remove M: M's device cleans up, its own data stays =====
  {
    const r = await H(O.p, `await H.removeMember(a); return H.status();`, mid);
    assert(!r.err && r.people.length === 2, 'O removed M: ' + JSON.stringify(r.err || ''));
    assert(!(await hhDbProfiles(O.p) || []).some((k) => k.startsWith(mid + '/')), 'O dropped M\'s copies');
    const pull = await H(O.p, `try { await S.hhInternals.authed('GET', '/api/sync/pull?space=' + a + '&since=0'); return 'read'; } catch (e) { return e.status || e.message; }`, mid);
    assert(pull !== 'read', 'O can no longer read M\'s account: ' + pull);
    await H(M.p, `T.mutateProfileData('pm', (s) => { s.tasks.find((t) => t.id === 'm1').title = 'after removal'; });`);
    await syncAll(M.p);
    const ms2 = await H(M.p, `return H.refresh();`);
    assert(!ms2.household && ms2.gone, 'M: no household, "You\'re no longer in the household" once');
    assert((await profData(M.p, 'pm')).tasks.find((t) => t.id === 'm1').title === 'after removal' && !(await syncSt(M.p)).error, 'M\'s own profile is untouched and syncs');
    assert((await hhDbProfiles(M.p) || []).length === 0, 'M\'s household data is wiped');
    await H(M.p, `H.ackGone();`);
    assert(!(await H(M.p, `return H.status();`)).gone, 'the notice is shown once');
    await syncAll(P.p, O.p, P.p);
    const ps = await H(P.p, `return H.refresh();`);
    assert(ps.household?.name === 'Smiths' && ps.people.length === 2, 'P still reads the household');
    // A new device of M reads every row, the owner's too.
    const M2 = await openApp(browser, {});
    await H(M2.p, `await S.signIn({ username: 'hhmember', password: a }); await S.syncNow(); await S.syncNow(); await S.syncNow();`, PW);
    const d2 = await profData(M2.p, 'pm');
    assert(d2 && d2.tasks.find((t) => t.id === 'm2')?.title === 'owner edit' && d2.tasks.find((t) => t.id === 'm1').title === 'after removal', 'a new device reads every row, the owner\'s too');
    await M2.ctx.close();
  }

  // ===== Leave (P, an owner), then delete (O) =====
  {
    const r = await H(P.p, `await H.leave(); return H.status();`);
    assert(!r.err && !r.household && !r.gone, 'P left (no "removed" notice for leaving): ' + JSON.stringify(r.err || ''));
    await syncAll(P.p, O.p);
    assert(!(await syncSt(P.p)).error, 'P keeps syncing its own account');
    const os3 = await H(O.p, `return H.refresh();`);
    assert(os3.household?.name === 'Smiths' && os3.people.length === 1, 'O still reads the household');
    const lo = await H(O.p, `await H.leave(); return H.status();`);
    assert(!lo.err && !lo.household, 'O (alone) may leave = delete: ' + JSON.stringify(lo).slice(0, 200));
    assert(!(await db.prepare('SELECT 1 FROM households').first()), 'the household is gone');
    // A new household, deleted with the password.
    const c3 = await H(O.p, `return H.createHousehold({ name: 'Again' });`);
    assert(c3.household, 'O starts another household');
    const del = await H(O.p, `await H.deleteHousehold({ password: a }); return H.status();`, PW);
    assert(!del.err && !del.household && !(await db.prepare('SELECT 1 FROM households').first()), 'deleted with the password');
    // Unreadable records: their own message.
    const msg = await H(O.p, `S.hhInternals.patchState({ skipped: true }); return H.createHousehold({ name: 'Q2' });`);
    assert(msg.code === 'NOT_READY' && /can’t be read/.test(msg.err), 'unreadable records: their own message ' + JSON.stringify(msg));
    await H(O.p, `S.hhInternals.patchState({ skipped: false });`);
  }

  assert(errs.length === 0, 'no page errors: ' + errs.slice(0, 3).join(' | '));
  await browser.close();
  await mf.dispose();
})().catch((e) => { console.log('FAIL: crashed ' + (e?.stack || e)); process.exitCode = 1; process.exit(1); });
