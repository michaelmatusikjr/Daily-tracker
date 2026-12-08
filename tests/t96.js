const __ROOT = require('path').resolve(__dirname, '..');
// Households, stage 2 data/crypto layer (js/household.js; SYNC.md › Households, "Stage 2 as built"). Real Worker in
// Miniflare. Three accounts (owner O, member M, second owner P) and a sign-up by link (N). Covers: the householdReady
// guard; create → invite → peek → accept → confirm (member and owner); a tampered MAC rejected; a link whose role
// doesn't match refused; the owner sees and edits the member's task / log (writer = owner), never the journal; the
// member's own settings win over an owner's write (re-assert); external profiles never in the own profile index,
// exports or own sync; sign-out check counts pending edits to others' profiles; grant repair (the member's keyring reaches
// the second owner); role change (demote: rotations, copies dropped); remove with rotation (removed device wiped with a
// notice, its own keyring rotated by itself, the others read the new epoch); compaction of the household space and the
// member's own space; leave; delete.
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
/** Run code in the page with S (sync), H (household), C (crypto), T (store); errors come back as { err, code }. */
const H = (p, src, arg) => p.evaluate(async ([s, a]) => {
  const S = await import('./js/sync.js'); const H = await import('./js/household.js'); const C = await import('./js/syncCrypto.js'); const T = await import('./js/store.js');
  try { return await new Function('S', 'H', 'C', 'T', 'a', 'return (async () => {' + s + '})()')(S, H, C, T, a); } catch (e) { return { err: e.message, code: e.code || null, reason: e.reason || null }; }
}, [src, arg]);
const krIds = (p) => p.evaluate(async () => (await (await import('./js/syncCrypto.js')).idb('keys', 'readonly', (s) => s.getAllKeys())).filter((k) => String(k).startsWith('kr:')));
const hhDbProfiles = (p) => p.evaluate(() => new Promise((res) => {
  const r = indexedDB.open('dailyTracker-household', 1);
  r.onupgradeneeded = () => { for (const s of ['profiles', 'spaces', 'people']) r.result.createObjectStore(s); };
  r.onsuccess = () => { const db = r.result; const t = db.transaction('profiles', 'readonly'); const g = t.objectStore('profiles').getAllKeys(); g.onsuccess = () => { db.close(); res(g.result); }; };
  r.onerror = () => res(null);
}));

const hhSpaceKeys = (p, id) => p.evaluate((sid) => new Promise((res) => {
  const r = indexedDB.open('dailyTracker-household', 1);
  r.onupgradeneeded = () => { for (const s of ['profiles', 'spaces', 'people']) r.result.createObjectStore(s); };
  r.onsuccess = () => { const db = r.result; const t = db.transaction('spaces', 'readonly'); const g = t.objectStore('spaces').get(sid); g.onsuccess = () => { db.close(); res(g.result ? Object.keys(g.result.recs || {}) : null); }; };
  r.onerror = () => res(null);
}), id);
const fakePub = () => Buffer.concat([Buffer.from([4]), require('crypto').randomBytes(64)]).toString('base64url');

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR, scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8836, host: '127.0.0.1',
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
  const M = await openApp(browser, { profiles: [['pm', 'Max', data({ tasks: [task('m1', 'homework')], habits: [habit('h1', 'Water')], journal: { [TODAY]: { note: 'private note' } } })]] });
  const P = await openApp(browser, { profiles: [['pp', 'Pat', data()]] });
  for (const [X, u, pid] of [[O, 'hhowner', 'po'], [M, 'hhmember', 'pm'], [P, 'hhpartner', 'pp']]) {
    await H(X.p, `await S.createAccount({ username: '${u}', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['${pid}']); await S.syncNow(); await S.ensureKeyPair(); await S.syncNow();`);
  }
  const oid = (await syncSt(O.p)).accountId, mid = (await syncSt(M.p)).accountId, pid_ = (await syncSt(P.p)).accountId;
  assert(oid && mid && pid_, 'three accounts');
  const rd = await H(O.p, `return H.ready();`);
  assert(rd.ok === true, 'ready() once the first full pull ran with the private keys and the key pair exists');

  // ===== Guard: householdReady refuses, nothing is sent =====
  {
    await O.ctx.route(API + '/api/sync/pull*', (r) => r.abort());
    await H(O.p, `const S2 = S.hhInternals; S2.patchState({ privPulled: null, full: true });`);
    O.p.__reqs = [];
    const r = await H(O.p, `return H.createHousehold({ name: 'Smiths' });`);
    assert(r.code === 'NOT_READY' && r.reason === 'NOT_PULLED', 'create is refused before a full pull with the private keys: ' + JSON.stringify(r));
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
  const ownersRows = await db.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id = ?1').bind(hh.owners_space).first();
  const itemsRows = await db.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id = ?1').bind(hh.items_space).first();
  assert(ownersRows.n >= 1 && itemsRows.n >= 2, 'roster in the owners space; roster + name in the items space');
  assert((await krIds(O.p)).includes('kr:hk:' + hh.id) && (await krIds(O.p)).includes('kr:ok:' + hh.id), 'O holds hk and ok');
  const again = await H(O.p, `return H.createHousehold({ name: 'Two' });`);
  assert(again.code === 'IN_HOUSEHOLD', 'a second household is refused: ' + JSON.stringify(again));

  // ===== Invite M (member), accept, confirm =====
  const inv = await H(O.p, `return H.makeInvite({ name: 'Max', role: 'member' });`);
  assert(inv.link && /#hh=[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{22}\.m$/.test(inv.link), 'invite link with the fragment');
  const invRow = await db.prepare('SELECT * FROM household_invites WHERE id = ?1').bind(inv.id).first();
  assert(invRow && invRow.state === 'open' && invRow.role === 'member', 'server: open member invite');
  const peek = await H(M.p, `return H.peekInvite(a);`, inv.link);
  assert(peek.role === 'member' && peek.inviter?.username === 'hhowner' && peek.name === 'Max', 'peek: role, inviter and name (inviter key checked against the link)');
  // A link whose fingerprint isn't the inviter's: refused before anything is sent.
  const badFpr = inv.link.replace(/\.([A-Za-z0-9_-]{22})\.m$/, '.AAAAAAAAAAAAAAAAAAAAAA.m');
  const pb = await H(M.p, `return H.peekInvite(a);`, badFpr);
  assert(pb.code === 'INVITE_UNVERIFIED', 'a link with another fingerprint can\'t be verified');
  const acc = await H(M.p, `return H.acceptInvite(a);`, inv.link);
  assert(acc.state === 'accepted', 'M accepted: ' + JSON.stringify(acc));
  assert((await db.prepare('SELECT state FROM household_invites WHERE id = ?1').bind(inv.id).first()).state === 'accepted', 'server: accepted');
  const mJoin = await H(M.p, `return H.status();`);
  assert(mJoin.joining && mJoin.joining.inviter === 'hhowner', 'M: waiting for hhowner to confirm');
  await syncAll(O.p);
  let os = await H(O.p, `return H.refresh();`);
  const w = os.waiting.find((x) => x.id === inv.id);
  assert(w && w.canConfirm && w.verified && w.username === 'hhmember', 'O sees the acceptance, MAC verified: ' + JSON.stringify(os.waiting));
  const cf = await H(O.p, `return H.confirmJoin(a);`, inv.id);
  assert(cf.people?.length === 2, 'O confirmed M: ' + JSON.stringify(cf).slice(0, 200));
  await syncAll(M.p, O.p, M.p);
  const ms = await H(M.p, `return H.refresh();`);
  assert(ms.household?.role === 'member' && ms.household.name === 'Smiths', 'M is a member and reads the household name (hk)');
  assert(ms.canSeeMine.length === 1 && ms.canSeeMine[0] === 'hhowner' && ms.unverified.length === 0, 'M: "these people can see your profiles" = the verified owner');
  os = await H(O.p, `return H.refresh();`);
  const mPerson = os.people.find((x) => x.accountId === mid);
  assert(mPerson && mPerson.verified && mPerson.profiles.some((x) => x.pid === 'pm' && x.name === 'Max'), 'O sees M\'s synced profile');
  const trustM = (await syncSt(M.p)).hhTrust;
  assert(trustM && trustM.v && trustM.v.trusted && trustM.v.trusted[oid], 'M\'s account trust record holds the inviter\'s key');
  const privTrust = await db.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id = ?1 AND private = 1').bind(mid).first();
  assert(privTrust.n >= 1, 'the trust record is an account-private record');

  // ===== Tampered MAC, role mismatch =====
  {
    const inv2 = await H(O.p, `return H.makeInvite({ name: 'Pat?', role: 'member' });`);
    const acc2 = await H(P.p, `return H.acceptInvite(a);`, inv2.link);
    assert(acc2.state === 'accepted', 'P accepted a member invite');
    await db.prepare('UPDATE household_invites SET mac = ?2 WHERE id = ?1').bind(inv2.id, 'A'.repeat(43)).run();
    await syncAll(O.p);
    const st = (await db.prepare('SELECT state FROM household_invites WHERE id = ?1').bind(inv2.id).first()).state;
    os = await H(O.p, `return H.refresh();`);
    assert(st === 'rejected' && os.notices.some((n) => /Couldn’t verify hhpartner/.test(n.text)), 'a MAC that doesn\'t verify: rejected at once, "Couldn\'t verify" notice');
    const cfBad = await H(O.p, `return H.confirmJoin(a);`, inv2.id);
    assert(cfBad.code === 'INVITE_STATE', 'it can\'t be confirmed');
    // Role mismatch: the server's invite says owner, the link says member.
    const inv3 = await H(O.p, `return H.makeInvite({ name: 'Pat', role: 'member' });`);
    await db.prepare("UPDATE household_invites SET role = 'owner' WHERE id = ?1").bind(inv3.id).run();
    const acc3 = await H(P.p, `return H.acceptInvite(a);`, inv3.link);
    assert(acc3.code === 'INVITE_UNVERIFIED', 'a role that differs from the link is refused before accepting');
    await H(O.p, `await H.revokeInvite(a);`, inv3.id);
    assert((await db.prepare('SELECT state FROM household_invites WHERE id = ?1').bind(inv3.id).first()).state === 'revoked', 'revoked');
    // P's trust record from the failed join is cleared later; reset P's pending state for the owner invite below.
  }

  // ===== Owner views and edits the member's profile =====
  {
    const opened = await H(O.p, `return H.openProfile(a, 'pm');`, mid);
    assert(opened === true, 'O opens M\'s profile');
    const view = await H(O.p, `const s = T.getState(); return { tasks: s.tasks.map((t) => t.title), journal: Object.keys(s.journal || {}), ext: T.getExternal(), notif: s.settings.notifications };`);
    assert(view.tasks.includes('homework') && view.journal.includes(TODAY) && view.ext.aid === mid, 'O sees M\'s tasks and journal (read)');
    // QA H3: Reset data / a single-profile import never write into the other person's profile.
    const rs = await H(O.p, `const before = JSON.stringify(T.getState()); const ok = T.replaceState(T.defaultState()); return { ok, same: JSON.stringify(T.getState()) === before, ext: !!T.getExternal() };`);
    assert(rs.ok === false && rs.same && rs.ext, 'replaceState is refused while another person\'s profile is open (nothing changes)');
    // Edits through actions.js and the store (Undo-able paths): a task title, a habit log, and a journal write (read-only kind).
    await H(O.p, `const A = await import('./js/actions.js'); A.setTaskDone('m1', a, true); T.update((s) => { s.tasks.find((t) => t.id === 'm1').title = 'homework (owner)'; s.logs.h1 = { [a]: 2 }; s.journal[a] = { note: 'owner wrote' }; });`, TODAY);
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
    assert(md.journal[TODAY]?.note === 'private note', 'the owner\'s journal write never reached M');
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
    assert(so.pending.length === 1 && so.pending[0].username === 'hhmember' && /hhmember’s profiles haven’t synced|hhmember’s profiles hasn’t synced/.test(so.text || ''), 'sign-out check: "N changes to hhmember\'s profiles haven\'t synced": ' + so.text);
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
      const kr = await C.loadKeyring(a.mid); const e = Math.max(...Object.keys(kr.epochs).map(Number)); const ek = kr.epochs[e];
      const t = Date.now() + 5000, dev = 'ownerdevownerdevowner1';
      const rid = await C.ridOf(ek.macKey, 'pm/set/theme');
      const blob = await C.encryptRecord(ek.encKey, rid, { k: 'pm/set/theme', v: 'dark', t, dev, sv: a.SV });
      const st = S.syncState();
      const res = await fetch(a.API + '/api/sync/push?space=' + a.mid, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + st.token }, body: JSON.stringify({ epoch: e, records: [{ rid, t, dev, blob }] }) });
      return { status: res.status, rid };`, { mid, SV, API });
    assert(r.status === 200, 'the server stores the owner\'s settings write (writer = O)');
    await syncAll(M.p);
    const row = await db.prepare('SELECT writer, t FROM records WHERE account_id = ?1 AND rid = ?2').bind(mid, r.rid).first();
    assert((await profData(M.p, 'pm')).settings.theme === 'light' && row.writer === null, 'M keeps its own setting and re-asserts it (its row wins, writer null)');
  }

  // ===== P joins as an owner; grant repair brings M's keyring to P =====
  {
    // QA M4: keys verified before (seen) survive a new acceptance.
    await H(P.p, `const v = S.syncState().hhTrust?.v || {}; S.setHhTrust({ ...v, seen: { ...(v.seen || {}), seenSEENseenSEENseen12: a } });`, fakePub());
    const invP = await H(O.p, `return H.makeInvite({ name: 'Pat', role: 'owner' });`);
    assert(/\.o$/.test(invP.link), 'owner invite link ends with .o');
    const a2 = await H(P.p, `return H.acceptInvite(a);`, invP.link);
    assert(a2.state === 'accepted', 'P accepted the owner invite: ' + JSON.stringify(a2));
    assert((await syncSt(P.p)).hhTrust?.v?.seen?.seenSEENseenSEENseen12, 'accepting keeps the keys verified before (seen merged)');
    await syncAll(O.p);
    const c2 = await H(O.p, `return H.confirmJoin(a);`, invP.id);
    assert(c2.people?.length === 3, 'O confirmed P as owner: ' + JSON.stringify(c2).slice(0, 160));
    await syncAll(P.p, O.p, M.p, P.p, O.p, P.p);
    const ps = await H(P.p, `return H.refresh();`);
    assert(ps.household?.role === 'owner' && ps.unverified.length === 0, 'P is an owner and verified everyone: ' + JSON.stringify(ps.unverified));
    const pm = ps.people.find((x) => x.accountId === mid);
    assert(pm && pm.profiles.some((x) => x.pid === 'pm'), 'grant repair: P (confirmed by O) reads M\'s profiles');
    const view = await H(P.p, `const r = await S.hhInternals.authed('GET', '/api/household'); return r.household.missing;`);
    assert(Array.isArray(view) && view.length === 0, 'nothing missing after repair');
    const mss = await H(M.p, `return H.refresh();`);
    assert(mss.canSeeMine.length === 2 && mss.canSeeMine.includes('hhpartner'), 'M: both owners can see the profiles');
    // QA M2: a stale trust-record entry never overrides the readable roster (and is rewritten from it).
    await H(O.p, `const v = S.syncState().hhTrust.v; S.setHhTrust({ ...v, trusted: { ...v.trusted, [a.pid]: { pub: a.fake, role: 'owner' } } });`, { pid: pid_, fake: fakePub() });
    const st2 = await H(O.p, `return H.refresh();`);
    const realP = (await db.prepare('SELECT pub FROM account_keys WHERE account_id = ?1').bind(pid_).first()).pub;
    assert(st2.unverified.length === 0 && (await syncSt(O.p)).hhTrust.v.trusted[pid_]?.pub === realP, 'the roster wins over a wrong trust-record key, and the record is rebuilt from the roster');
  }

  // ===== A server that swaps a public key or adds a ghost: "Couldn't verify", nothing is wrapped to it =====
  {
    const real = (await db.prepare('SELECT pub FROM account_keys WHERE account_id = ?1').bind(pid_).first()).pub;
    const fake = Buffer.concat([Buffer.from([4]), require('crypto').randomBytes(64)]).toString('base64url');
    await db.prepare('UPDATE account_keys SET pub = ?2 WHERE account_id = ?1').bind(pid_, fake).run();
    const st = await H(O.p, `return H.refresh();`);
    assert(st.unverified.includes('hhpartner') && !st.people.find((x) => x.accountId === pid_).verified, 'a swapped key: "Couldn\'t verify hhpartner"');
    await db.prepare('UPDATE account_keys SET pub = ?2 WHERE account_id = ?1').bind(pid_, real).run();
    // A ghost member the server adds (in no roster): unverified, and a rotation that would include it is refused.
    const ghost = 'ghostGHOSTghostGHOSTgh';
    await db.prepare("INSERT INTO accounts (id, username, auth_salt, auth_hash, rec_salt, rec_hash, wrapped_pw, wrapped_rec, created_at, updated_at, kdf) VALUES (?1, 'ghosty', 'x', 'x', 'x', 'x', 'x', 'x', 1, 1, 2)").bind(ghost).run().catch((e) => console.log('ghost insert: ' + e.message));
    const gok = await db.prepare('SELECT 1 FROM accounts WHERE id = ?1').bind(ghost).first();
    if (gok) {
      await db.prepare("INSERT INTO household_members (account_id, household_id, role, joined_at) VALUES (?1, ?2, 'member', 1)").bind(ghost, hh.id).run();
      const st2 = await H(O.p, `return H.refresh();`);
      const rm = await H(O.p, `return H.removeMember(a);`, mid);
      assert(st2.unverified.includes('ghosty') && rm.code === 'UNVERIFIED', 'a ghost member: unverified, and no new keys are wrapped to it: ' + JSON.stringify(rm));
      await db.prepare('DELETE FROM household_members WHERE account_id = ?1').bind(ghost).run();
      const st3 = await H(O.p, `return H.refresh();`);
      assert(st3.unverified.length === 0, 'back to verified');
    } else assert(false, 'could not insert the ghost account');
  }

  // ===== Role change: P demoted (rotations), copies dropped =====
  {
    const okBefore = (await db.prepare('SELECT ok_epoch FROM households').first()).ok_epoch;
    const mEpochBefore = (await db.prepare('SELECT epoch FROM accounts WHERE id = ?1').bind(mid).first()).epoch;
    const r = await H(O.p, `await H.setRole(a, 'member'); return H.status();`, pid_);
    assert(!r.err && r.people.find((x) => x.accountId === pid_)?.role === 'member', 'O made P a member: ' + JSON.stringify(r.err || ''));
    const hh2 = await db.prepare('SELECT ok_epoch FROM households').first();
    const mEpoch = (await db.prepare('SELECT epoch FROM accounts WHERE id = ?1').bind(mid).first()).epoch;
    assert(hh2.ok_epoch === okBefore + 1 && mEpoch === mEpochBefore + 1, 'owner key and M\'s keyring rotated');
    await syncAll(P.p);
    const ps = await H(P.p, `return H.refresh();`);
    assert(ps.household?.role === 'member' && ps.people.every((x) => !x.profiles.length), 'P is a member and keeps no copies of others\' profiles');
    const pk = await krIds(P.p), pp = await hhDbProfiles(P.p);
    assert((pp || []).length === 0 && !pk.some((k) => k.startsWith('kr:ok:') || k === 'kr:' + mid), 'P dropped the owner key and M\'s keyring: ' + JSON.stringify([pk, pp]));
    // QA H2: a server that makes P an owner on its own: P is unverified and gets no owner key or account keyring.
    await db.prepare("UPDATE household_members SET role = 'owner' WHERE account_id = ?1").bind(pid_).run();
    await syncAll(O.p, M.p, O.p);
    const sH2 = await H(O.p, `return H.refresh();`);
    const gP = (await db.prepare("SELECT keyring FROM key_grants WHERE grantee = ?1 AND (keyring LIKE 'ok:%' OR keyring = ?2 OR keyring = ?3)").bind(pid_, mid, oid).all()).results;
    assert(sH2.unverified.includes('hhpartner') && gP.length === 0, 'a role the roster doesn\'t confirm: unverified, no owner key or account keyring wrapped to it: ' + JSON.stringify(gP));
    await db.prepare("UPDATE household_members SET role = 'member' WHERE account_id = ?1").bind(pid_).run();
    await syncAll(M.p, O.p);
    // M (new epoch made by O) still syncs; O reads M's newest edit.
    await H(M.p, `T.mutateProfileData('pm', (s) => { s.tasks.find((t) => t.id === 'm1').title = 'after rotation'; });`);
    await syncAll(M.p, O.p);
    const mrow = (await db.prepare('SELECT MAX(epoch) AS e FROM records WHERE account_id = ?1 AND writer IS NULL').bind(mid).first()).e;
    assert(mrow === mEpoch, 'M writes under its new epoch (from O\'s grant)');
    await H(O.p, `await H.openProfile(a, 'pm');`, mid);
    const t = await H(O.p, `const s = T.getState(); return s.tasks.find((x) => x.id === 'm1').title;`);
    assert(t === 'after rotation', 'O reads M after the rotation');
    // QA H1: a member (P) plants an own-keyring epoch for M with a lying server: M never takes or writes under it.
    {
      const mPub = (await db.prepare('SELECT pub FROM account_keys WHERE account_id = ?1').bind(mid).first()).pub;
      const w = await H(P.p, `const k = await C.loadKeys(); return C.grantWrap({ senderPriv: k.priv, senderId: k.accountId, granteeId: a.mid, granteePub: a.mPub, keyring: a.mid, epoch: a.e, es: C.newEpochSecret() });`, { mid, mPub, e: mEpoch + 1 });
      await db.prepare('INSERT INTO key_grants (keyring, epoch, grantee, sender, wrapped, created_at) VALUES (?1, ?2, ?1, ?3, ?4, 1)').bind(mid, mEpoch + 1, pid_, w).run();
      await db.prepare('UPDATE accounts SET epoch = ?2 WHERE id = ?1').bind(mid, mEpoch + 1).run();
      await H(M.p, `T.mutateProfileData('pm', (s) => { s.tasks.find((t) => t.id === 'm1').notes = 'planted?'; });`);
      await syncNow(M.p);
      const krM = await H(M.p, `const kr = await C.loadKeyring(a); return Object.keys(kr?.epochs || {});`, mid);
      const planted = (await db.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id = ?1 AND epoch = ?2').bind(mid, mEpoch + 1).first()).n;
      assert(!krM.includes(String(mEpoch + 1)) && planted === 0, 'an own-keyring grant from a member is never taken, nothing is written under it');
      await db.prepare('DELETE FROM key_grants WHERE keyring = ?1 AND epoch = ?2').bind(mid, mEpoch + 1).run();
      await db.prepare('UPDATE accounts SET epoch = ?2 WHERE id = ?1').bind(mid, mEpoch).run();
      await H(M.p, `S.hhInternals.patchState((x) => ({ hh: { ...x.hh, maxSeen: { ...x.hh.maxSeen, [a.mid]: a.e } } }));`, { mid, e: mEpoch });
      await syncAll(M.p, O.p);
      assert(!(await syncSt(M.p)).error, 'M syncs normally again');
    }
    // O edits under M's new epoch (a row of another writer at epoch 1: compaction by M leaves it, a new device of M reads it).
    await H(O.p, `T.update((s) => { s.tasks.find((x) => x.id === 'm2').title = 'owner at epoch 1'; }); H.closeProfile();`);
    await syncAll(O.p, M.p);
    const r1 = await db.prepare('SELECT epoch FROM records WHERE account_id = ?1 AND writer = ?2 ORDER BY epoch DESC').bind(mid, oid).first();
    assert(r1.epoch === mEpoch, 'O wrote under M\'s new epoch');
    // A photo on M's task uploads under the current epoch.
    await M.p.evaluate(async () => {
      const a = await import('./js/attachments.js'); const T = await import('./js/store.js');
      const blob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/jpeg' });
      await a.putFile({ id: 'ph1', profileId: 'pm', taskId: 'm1', blob, thumbBlob: blob, type: 'image/jpeg', w: 1, h: 1, createdAt: Date.now() });
      T.mutateProfileData('pm', (s) => { s.tasks.find((t) => t.id === 'm1').attachments = [{ id: 'ph1', w: 1, h: 1, type: 'image/jpeg' }]; });
    });
    await syncAll(M.p);
    await M.p.evaluate(async () => (await import('./js/fileSync.js')).runFilePass());
    const f1 = (await db.prepare('SELECT epoch FROM files WHERE account_id = ?1').bind(mid).all()).results;
    assert(f1.length === 1 && f1[0].epoch === mEpoch, 'a photo uploads under the account\'s current epoch: ' + JSON.stringify(f1));
  }

  // ===== Promote P again (grants only: the owner key and every account keyring, every epoch held) =====
  {
    const okE = (await db.prepare('SELECT ok_epoch FROM households').first()).ok_epoch;
    const r = await H(O.p, `await H.setRole(a, 'owner'); return H.status();`, pid_);
    assert(!r.err && r.people.find((x) => x.accountId === pid_)?.role === 'owner', 'O made P an owner again: ' + JSON.stringify(r.err || ''));
    assert((await db.prepare('SELECT ok_epoch FROM households').first()).ok_epoch === okE, 'a promotion rotates nothing');
    await syncAll(P.p, O.p, P.p);
    const ps = await H(P.p, `return H.refresh();`);
    const pm = ps.people.find((x) => x.accountId === mid);
    assert(ps.household?.role === 'owner' && pm?.profiles.some((x) => x.pid === 'pm') && ps.unverified.length === 0, 'P reads M\'s profiles again (all epochs granted)');
    await H(P.p, `await H.openProfile(a, 'pm');`, mid);
    const t = await H(P.p, `const s = T.getState(); H.closeProfile(); return s.tasks.find((x) => x.id === 'm2').title;`);
    assert(t === 'owner at epoch 1', 'P reads rows of both of M\'s epochs');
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

  // ===== Remove M: hk rotates, M's device cleans up and rotates its own keyring =====
  {
    const hkBefore = (await db.prepare('SELECT hk_epoch FROM households').first()).hk_epoch;
    const r = await H(O.p, `await H.removeMember(a); return H.status();`, mid);
    assert(!r.err && r.people.length === 2, 'O removed M: ' + JSON.stringify(r.err || ''));
    const hk = (await db.prepare('SELECT hk_epoch FROM households').first()).hk_epoch;
    assert(hk === hkBefore + 1, 'hk rotated in the same request');
    assert((await db.prepare('SELECT rotate_due FROM accounts WHERE id = ?1').bind(mid).first()).rotate_due === 1, 'M\'s keyring is due');
    assert(!(await hhDbProfiles(O.p) || []).some((k) => k.startsWith(mid + '/')), 'O dropped M\'s copies');
    await syncAll(O.p);
    assert(!(await syncSt(O.p)).hhTrust.v.trusted[mid], 'the removed person leaves O\'s trust record (built from the roster)');
    const eBefore = (await db.prepare('SELECT epoch FROM accounts WHERE id = ?1').bind(mid).first()).epoch;
    await H(M.p, `T.mutateProfileData('pm', (s) => { s.tasks.find((t) => t.id === 'm1').title = 'after removal'; });`);
    await syncAll(M.p);
    const ms = await H(M.p, `return H.refresh();`);
    const acct = await db.prepare('SELECT epoch, rotate_due FROM accounts WHERE id = ?1').bind(mid).first();
    assert(!ms.household && ms.gone, 'M: no household, "You\'re no longer in the household" once');
    assert(acct.epoch === eBefore + 1 && acct.rotate_due === null, 'M\'s own device rotated its keyring (self-made)');
    const grants = (await db.prepare('SELECT grantee FROM key_grants WHERE keyring = ?1 AND epoch = ?2').bind(mid, acct.epoch).all()).results;
    assert(grants.length === 1 && grants[0].grantee === mid, 'the new epoch is granted to M only');
    assert((await profData(M.p, 'pm')).tasks.find((t) => t.id === 'm1').title === 'after removal' && !(await syncSt(M.p)).error, 'M\'s own profile is untouched and syncs under the new epoch');
    assert(!(await krIds(M.p)).some((k) => k.startsWith('kr:hk:')) && (await hhDbProfiles(M.p) || []).length === 0, 'M\'s household keys and data are wiped');
    // A second photo after M's own rotation: the new epoch; the first one is found under its epoch (not uploaded again).
    await M.p.evaluate(async () => {
      const a = await import('./js/attachments.js'); const T = await import('./js/store.js');
      const blob = new Blob([new Uint8Array([5, 6, 7])], { type: 'image/jpeg' });
      await a.putFile({ id: 'ph2', profileId: 'pm', taskId: 'm1', blob, thumbBlob: blob, type: 'image/jpeg', w: 1, h: 1, createdAt: Date.now() });
      T.mutateProfileData('pm', (s) => { s.tasks.find((t) => t.id === 'm1').attachments.push({ id: 'ph2', w: 1, h: 1, type: 'image/jpeg' }); });
    });
    await syncAll(M.p);
    await M.p.evaluate(async () => (await import('./js/fileSync.js')).runFilePass());
    const f2 = (await db.prepare('SELECT epoch FROM files WHERE account_id = ?1 ORDER BY epoch').bind(mid).all()).results.map((x) => x.epoch);
    assert(f2.length === 2 && f2[1] === acct.epoch && f2[0] < acct.epoch, 'the second photo uses the new epoch, the first stays under its own: ' + JSON.stringify(f2));
    await H(M.p, `H.ackGone();`);
    // QA H1: after leaving, a former owner's grant of a later epoch (a lying server) is never taken.
    {
      const tr = (await syncSt(M.p)).hhTrust?.v;
      assert(tr && tr.hid === null && tr.seen?.[oid] && tr.outEpoch >= 1 && tr.outEpoch < acct.epoch, 'the trust record keeps seen keys and the epoch the account left at: ' + JSON.stringify({ out: tr?.outEpoch, e: acct.epoch }));
      const mPub = (await db.prepare('SELECT pub FROM account_keys WHERE account_id = ?1').bind(mid).first()).pub;
      const e2 = acct.epoch + 1;
      const w = await H(O.p, `const k = await C.loadKeys(); return C.grantWrap({ senderPriv: k.priv, senderId: k.accountId, granteeId: a.mid, granteePub: a.mPub, keyring: a.mid, epoch: a.e, es: C.newEpochSecret() });`, { mid, mPub, e: e2 });
      await db.prepare('INSERT INTO key_grants (keyring, epoch, grantee, sender, wrapped, created_at) VALUES (?1, ?2, ?1, ?3, ?4, 1)').bind(mid, e2, oid, w).run();
      await db.prepare('UPDATE accounts SET epoch = ?2 WHERE id = ?1').bind(mid, e2).run();
      await syncNow(M.p);
      const krM = await H(M.p, `const kr = await C.loadKeyring(a); return Object.keys(kr?.epochs || {});`, mid);
      assert(!krM.includes(String(e2)) && (await db.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id = ?1 AND epoch = ?2').bind(mid, e2).first()).n === 0, 'a former owner\'s grant past the leaving epoch is refused');
      await db.prepare('DELETE FROM key_grants WHERE keyring = ?1 AND epoch = ?2').bind(mid, e2).run();
      await db.prepare('UPDATE accounts SET epoch = ?2 WHERE id = ?1').bind(mid, acct.epoch).run();
      await H(M.p, `S.hhInternals.patchState((x) => ({ hh: { ...x.hh, maxSeen: { ...x.hh.maxSeen, [a.mid]: a.e } } }));`, { mid, e: acct.epoch });
      await syncAll(M.p);
      assert(!(await syncSt(M.p)).error, 'M syncs normally again');
    }
    assert(!(await H(M.p, `return H.status();`)).gone, 'the notice is shown once');
    // The others still read the household after the new hk epoch (P got it in the rotation).
    await syncAll(P.p, O.p, P.p);
    const ps = await H(P.p, `return H.refresh();`);
    assert(ps.household?.name === 'Smiths' && ps.people.length === 2 && ps.unverified.length === 0, 'P reads the household under the new epoch');
    // Compaction: M's own rows of older epochs it wrote itself are re-encrypted; rows O wrote stay.
    await syncAll(M.p, M.p);
    const old = (await db.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id = ?1 AND epoch < ?2 AND writer IS NULL AND private = 0').bind(mid, acct.epoch).first()).n;
    assert(old === 0, 'compaction: M\'s own older-epoch rows were re-encrypted (' + old + ' left)');
    assert((await profData(M.p, 'pm')).tasks.find((t) => t.id === 'm1').title === 'after removal', 'nothing changed by compaction');
    // Household space compaction (owner): no roster row of an older hk epoch left in the items space.
    await syncAll(O.p, O.p);
    const oldItems = (await db.prepare('SELECT COUNT(*) AS n FROM records WHERE account_id = ?1 AND epoch < ?2').bind(hh.items_space, hk).first()).n;
    assert(oldItems === 0, 'compaction: the items space is all under the new epoch (' + oldItems + ' left)');
    const os2 = await H(O.p, `return H.refresh();`);
    assert(os2.household.name === 'Smiths', 'and still reads');
    // QA M3: a roster row planted under an older hk epoch (someone removed still holds it) is never taken or compacted.
    {
      const ghost = 'ghostOLDghostOLDghostO';
      const row = await H(O.p, `const kr = await C.loadKeyring('hk:' + a.hid); const ek = kr.epochs[a.e]; const k = 'roster/' + a.ghost; const rid = await C.ridOf(ek.macKey, k);
        const t = Date.now() + 1000, dev = 'ghostdevghostdevghostd'; return { rid, t, dev, blob: await C.encryptRecord(ek.encKey, rid, { k, v: { pub: a.pub, role: 'owner', addedBy: a.ghost, addedAt: 1 }, t, dev, sv: 18 }) };`, { hid: hh.id, e: hk - 1, ghost, pub: fakePub() });
      const { seq } = await db.prepare('SELECT seq FROM hh_spaces WHERE id = ?1').bind(hh.items_space).first();
      await db.prepare('INSERT INTO records (account_id, rid, seq, t, dev, blob, epoch, writer) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)').bind(hh.items_space, row.rid, seq + 1, row.t, row.dev, row.blob, hk - 1, mid).run();
      await db.prepare('UPDATE hh_spaces SET seq = seq + 1 WHERE id = ?1').bind(hh.items_space).run();
      await H(O.p, `S.hhInternals.patchState({ hhCompact: null });`);
      await syncAll(O.p, P.p);
      const ko = await hhSpaceKeys(O.p, hh.items_space), kp = await hhSpaceKeys(P.p, hh.items_space);
      const still = (await db.prepare('SELECT epoch FROM records WHERE account_id = ?1 AND rid = ?2').bind(hh.items_space, row.rid).first());
      assert(ko && kp && !ko.includes('roster/' + ghost) && !kp.includes('roster/' + ghost) && still?.epoch === hk - 1, 'a planted old-epoch roster row: not taken by O or P, not re-encrypted by compaction');
    }
    // QA L2: an old-epoch roster row whose key is what the account already verified for that person IS taken, with the
    // verified role (never raised by the row): P is a verified owner; the row claims 'member' with P's real key.
    {
      const pPub = (await db.prepare('SELECT pub FROM account_keys WHERE account_id = ?1').bind(pid_).first()).pub;
      const t = Date.now() + 5000, dev = 'oldrosterdevoldrosterd';
      const row = await H(O.p, `const kr = await C.loadKeyring('hk:' + a.hid); const ek = kr.epochs[a.e]; const k = 'roster/' + a.who; const rid = await C.ridOf(ek.macKey, k);
        return { rid, blob: await C.encryptRecord(ek.encKey, rid, { k, v: { pub: a.pub, role: 'member', addedBy: a.who, addedAt: 1 }, t: a.t, dev: a.dev, sv: 18 }) };`, { hid: hh.id, e: hk - 1, who: pid_, pub: pPub, t, dev });
      const { seq } = await db.prepare('SELECT seq FROM hh_spaces WHERE id = ?1').bind(hh.items_space).first();
      await db.prepare('INSERT INTO records (account_id, rid, seq, t, dev, blob, epoch, writer) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)').bind(hh.items_space, row.rid, seq + 1, t, dev, row.blob, hk - 1, mid).run();
      await db.prepare('UPDATE hh_spaces SET seq = seq + 1 WHERE id = ?1').bind(hh.items_space).run();
      await syncAll(O.p);
      const taken = await O.p.evaluate(([sid, who]) => new Promise((res) => {
        const r = indexedDB.open('dailyTracker-household', 1);
        r.onsuccess = () => { const db2 = r.result; const g = db2.transaction('spaces', 'readonly').objectStore('spaces').get(sid); g.onsuccess = () => { db2.close(); const x = g.result?.recs?.['roster/' + who]; res(x ? { dev: x.dev, role: x.v?.role } : null); }; };
        r.onerror = () => res(null);
      }), [hh.items_space, pid_]);
      assert(taken && taken.dev === dev && taken.role === 'owner', 'QA L2: an old-epoch roster row with the verified key is taken, keeping the verified role: ' + JSON.stringify(taken));
      assert(!(await H(O.p, `return H.status();`)).unverified.length, 'and nobody becomes unverified');
    }
    // A new device of M (after leaving the household): every epoch's rows and photos are readable (the owner's grant of
    // epoch 1 is opened with the key M's account verified while in the household).
    const M2 = await openApp(browser, {});
    await H(M2.p, `await S.signIn({ username: 'hhmember', password: a }); await S.syncNow(); await S.ensureKeyPair(); await S.syncNow(); await S.syncNow();`, PW);
    const d2 = await profData(M2.p, 'pm');
    const t2 = d2 && d2.tasks.find((t) => t.id === 'm2');
    assert(t2 && t2.title === 'owner at epoch 1' && d2.tasks.find((t) => t.id === 'm1').title === 'after removal', 'a new device reads the rows of every epoch, the owner\'s too');
    await M2.p.evaluate(async () => (await import('./js/fileSync.js')).runFilePass());
    const got = await M2.p.evaluate(async () => [...(await (await import('./js/attachments.js')).fileIds())].sort());
    assert(got.join() === 'ph1,ph2', 'and downloads the photos of both epochs: ' + got.join());
    const ro = await H(M2.p, `const kr = await C.loadKeyring(a); return Object.entries(kr.epochs).map(([e, k]) => [Number(e), !!k.ro]);`, mid);
    const byOwner = (await db.prepare('SELECT epoch FROM key_grants WHERE keyring = ?1 AND grantee = ?1 AND sender = ?2').bind(mid, oid).all()).results.map((x) => x.epoch);
    assert(byOwner.length && ro.filter(([e]) => byOwner.includes(e)).every(([, r]) => r) && ro.filter(([e]) => !byOwner.includes(e)).every(([, r]) => !r), 'epochs from a former owner are kept read-only, self-made ones writable: ' + JSON.stringify(ro));
    // QA M1: the read-only path also covers an epoch older than the own keyring's CURRENT one for an account that never left
    // (no outEpoch): drop those epochs and the leaving epoch from this device, sync again: they come back read-only; the
    // current epoch stays writable.
    {
      await H(M2.p, `const kr = await C.loadKeyring(a.mid); const epochs = Object.fromEntries(Object.entries(kr.epochs).filter(([e]) => Number(e) === 0));
        await C.saveKeyring(a.mid, { ...kr, epochs });
        S.hhInternals.patchState((x) => { const v = { ...x.hhTrust.v }; delete v.outEpoch; return { hhTrust: { ...x.hhTrust, v } }; });`, { mid, by: byOwner });
      const rows0 = await H(M2.p, `const kr = await C.loadKeyring(a); return Object.keys(kr.epochs).map(Number);`, mid);
      assert(!byOwner.some((e) => rows0.includes(e)) && !rows0.includes(acct.epoch), 'M1 setup: the epochs are gone from the device: ' + JSON.stringify(rows0));
      await H(M2.p, `S.hhInternals.patchState({ full: true });`);
      await syncAll(M2.p, M2.p);
      const ro2 = await H(M2.p, `const kr = await C.loadKeyring(a); return Object.entries(kr.epochs).map(([e, k]) => [Number(e), !!k.ro]);`, mid);
      assert(byOwner.every((e) => ro2.some(([x, r]) => x === e && r)), 'M1: older former-owner epochs are opened again, read-only, without outEpoch: ' + JSON.stringify(ro2));
      assert(ro2.filter(([e]) => e >= acct.epoch).every(([, r]) => !r), 'M1: the current epoch is never read-only');
      const d3 = await profData(M2.p, 'pm');
      assert(d3?.tasks.find((t) => t.id === 'm2')?.title === 'owner at epoch 1', 'M1: the former owner\'s rows under that epoch are readable again');
    }
    await M2.ctx.close();
  }

  // ===== Leave (P, an owner), then delete (O) =====
  {
    const pe = (await db.prepare('SELECT epoch FROM accounts WHERE id = ?1').bind(pid_).first()).epoch;
    const h0 = await db.prepare('SELECT hk_epoch, ok_epoch FROM households').first();
    const oe = (await db.prepare('SELECT epoch FROM accounts WHERE id = ?1').bind(oid).first()).epoch;
    const r = await H(P.p, `await H.leave(); return H.status();`);
    assert(!r.err && !r.household && !r.gone, 'P left (no "removed" notice for leaving): ' + JSON.stringify(r.err || ''));
    assert((await db.prepare('SELECT epoch FROM accounts WHERE id = ?1').bind(pid_).first()).epoch === pe + 1, 'P\'s keyring rotated in the request');
    const due = await db.prepare('SELECT hk_rotate_due, ok_rotate_due FROM households').first();
    assert(due.hk_rotate_due === 1 && due.ok_rotate_due === 1, 'an owner leaving: hk and ok are due');
    await syncAll(P.p, O.p);
    assert(!(await syncSt(P.p)).error, 'P keeps syncing its own account');
    const h1 = await db.prepare('SELECT hk_epoch, ok_epoch, hk_rotate_due, ok_rotate_due FROM households').first();
    const o1 = await db.prepare('SELECT epoch, rotate_due FROM accounts WHERE id = ?1').bind(oid).first();
    assert(h1.hk_epoch === h0.hk_epoch + 1 && h1.ok_epoch === h0.ok_epoch + 1 && !h1.hk_rotate_due && !h1.ok_rotate_due, 'O\'s device made the due household rotations');
    assert(o1.epoch === oe + 1 && !o1.rotate_due && !(await syncSt(O.p)).error, 'and rotated its own keyring (P could read it)');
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
    assert(!(await krIds(O.p)).some((k) => k.startsWith('kr:hk:') || k.startsWith('kr:ok:')), 'O\'s household keys are gone');
  }

  // ===== A device that signed in long ago (no dataKey of its own, keys from before 1.37): the password typed at the
  // prompt derives the private keys, the full pull runs, and the household starts (1.38.1 fix) =====
  {
    const Q = await openApp(browser, { profiles: [['pq', 'Quinn', data()]] });
    await H(Q.p, `await S.createAccount({ username: 'hhold', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['pq']); await S.syncNow();`);
    await H(Q.p, `const k = await C.loadKeys(); delete k.pEnc; delete k.pMac; delete k.approve; delete k.setup; await C.saveKeys(k); S.hhInternals.patchState({ privPulled: null, setupPending: null });`);
    await Q.p.reload(); await Q.p.waitForTimeout(500);
    const pre = await H(Q.p, `return [!!(await S.hhInternals.keyOnHand()), !!(await C.loadKeys()).pEnc, (await H.ready()).reason];`);
    assert(pre[0] === false && pre[1] === false && pre[2] === 'NO_PRIVATE_KEYS', 'set-up: no dataKey on hand, no private keys: ' + JSON.stringify(pre));
    const nu = await H(Q.p, `return H.createHousehold({ name: 'Q' });`);
    assert(nu.code === 'NEED_UNLOCK', 'without the password: asks for it ' + JSON.stringify(nu));
    const qc = await H(Q.p, `return H.createHousehold({ name: 'Q', unlockWith: { password: a } });`, PW);
    assert(qc.household && qc.household.role === 'owner', 'with the password: the household starts ' + JSON.stringify(qc).slice(0, 200));
    // A device whose private keys came in 1.37 (before privPulled existed): never full-pulled since; Start asks for one.
    const lv = await H(Q.p, `await H.deleteHousehold({ password: a }); S.hhInternals.patchState({ privPulled: null, full: false }); await S.syncNow(); return [(await H.ready()).reason, !!(await C.loadKeys()).pEnc, (await H.status()).household];`, PW);
    assert(lv[0] === 'NOT_PULLED' && lv[1] === true && !lv[2], 'set-up: private keys, no full pull since, syncing alone doesn’t fix it ' + JSON.stringify(lv));
    const q37 = await H(Q.p, `return H.createHousehold({ name: 'Q37', unlockWith: { password: a } });`, PW);
    assert(q37.household && q37.household.role === 'owner', 'a 1.37 device: Start runs the full pull and the household starts ' + JSON.stringify(q37).slice(0, 200));
    const msg = await H(Q.p, `S.hhInternals.patchState({ skipped: true }); await H.deleteHousehold({ password: a }); return H.createHousehold({ name: 'Q2', unlockWith: { password: a } });`, PW);
    assert(msg.code === 'NOT_READY' && /can’t be read/.test(msg.err) && /UNREADABLE/.test(msg.err), 'unreadable records: their own message ' + JSON.stringify(msg));
    await Q.ctx.close();
  }

  assert(errs.length === 0, 'no page errors: ' + errs.slice(0, 3).join(' | '));
  await browser.close();
  await mf.dispose();
})().catch((e) => { console.log('FAIL: crashed ' + (e?.stack || e)); process.exitCode = 1; process.exit(1); });
