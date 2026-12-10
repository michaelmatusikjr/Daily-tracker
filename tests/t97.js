const __ROOT = require('path').resolve(__dirname, '..');
// Households stage 2b: the UI (js/householdUi.js). Real Worker in Miniflare (port 8837). Owner O, member M, a third
// account P (rejected) and a signed-out visitor. Covers: Settings › Household in its three states (no household, owner,
// member); invite sheet (link, Copy, Share only when the browser has it); the #hh= link dialog (signed in: Join →
// "Waiting for … to confirm"; unverifiable link; signed out: asks to create an account and opens the wizard); Add / Not
// them; person page (Make owner / Make member, two-step Remove); members can't open person pages and see who can see
// their profiles; the profile menu's Household section; the header strip while another person's profile is open (Back to
// mine); read-only guards (journal, settings page) and an Undo that doesn't run after the profile closed; the sign-out
// confirm for edits that haven't synced; Leave / Delete household confirms; "You're no longer in the household".
const { chromium } = require('playwright');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8837';
const RKEY = 'reg-key-for-sync-tests-1';
const PW = 'correct horse battery';
const SHOTS = process.env.SHOT_DIR || '';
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
const syncNow = (p) => p.evaluate(async () => (await import('./js/sync.js')).syncNow());
const waitFor = async (fn, ms = 10000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn().catch(() => false); if (v) return v; await sleep(200); } return v; };
const H = (p, src, arg) => p.evaluate(async ([s, a]) => {
  const S = await import('./js/sync.js'); const HH = await import('./js/household.js'); const T = await import('./js/store.js');
  try { return await new Function('S', 'H', 'T', 'a', 'return (async () => {' + s + '})()')(S, HH, T, a); } catch (e) { return { err: e.message, code: e.code || null }; }
}, [src, arg]);
const go = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash).then(() => p.waitForTimeout(300));
const text = (p, sel = 'main') => p.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ')).catch(() => '');
const hasText = (p, re, sel = 'main') => waitFor(async () => re.test(await text(p, sel)), 10000);
const dlg = (p) => text(p, '.sheet-root.open .sheet');
const clickDlg = async (p, label) => { const b = p.locator(`.sheet-root.open button:text-is("${label}")`).last(); await b.waitFor({ timeout: 8000 }); await b.click(); await p.waitForTimeout(250); };
const waitDlg = (p, re) => waitFor(async () => re.test(await dlg(p)), 10000);
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }); };
const refresh = (p) => H(p, `return H.refresh();`);

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR, scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8837, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();

  const O = await openApp(browser, { profiles: [['po', 'Olive', data({ tasks: [task('o1', 'owner task')] })]] });
  const M = await openApp(browser, { profiles: [['pm', 'Max', data({ tasks: [task('m1', 'homework'), task('m2', 'tidy room')], journal: { [TODAY]: { note: 'private note' } } })]] });
  const P = await openApp(browser, { profiles: [['pp', 'Pat', data()]] });
  for (const [X, u, pid] of [[O, 'hhowner', 'po'], [M, 'hhmember', 'pm'], [P, 'hhpartner', 'pp']]) {
    await H(X.p, `await S.createAccount({ username: '${u}', password: '${PW}', registerKey: '${RKEY}' }); await S.syncProfiles(['${pid}']); await S.syncNow(); await S.ensureKeyPair(); await S.syncNow();`);
  }
  const syncAll = async (...ps) => { for (let i = 0; i < 2; i++) for (const p of ps) await syncNow(p); };

  // ===== A: no household =====
  await go(O.p, '#settings');
  assert(await O.p.locator('#set-household-row').count() === 1, 'A1 Settings home has a Household row when signed in');
  await O.p.click('#set-household-row');
  await hasText(O.p, /Start a household/);
  assert(/Household/.test(await text(O.p, '.app-head')) && await O.p.locator('#hh-start').count() === 1, 'A2 the Household page offers one "Start a household" button');
  assert(await O.p.locator('#hh-invite').count() === 0, 'A3 no Invite button yet');
  await shot(O.p, 'a-no-household');
  await O.p.click('#hh-start');
  await O.p.locator('.sheet-root.open input').fill('Smiths');
  await clickDlg(O.p, 'Start household');
  assert(await hasText(O.p, /Smiths/, '.hh-head'), 'A4 the household is started and named');
  assert(/hhowner · you/.test(await text(O.p)) && /Owner/.test(await text(O.p, '.hh-person')), 'A5 People lists you with the role');

  // ===== B: invite sheet =====
  await O.p.click('#hh-invite');
  await O.p.locator('.sheet-root.open input[aria-label="Their name"]').fill('Max');
  await O.p.click('#hh-invite-make');
  const link = await waitFor(async () => O.p.inputValue('#hh-link'));
  assert(/#hh=[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{22}\.m$/.test(link || ''), 'B1 the member invite link is shown');
  assert(await O.p.locator('#hh-copy').count() === 1, 'B2 Copy link button');
  const canShare = await O.p.evaluate(() => typeof navigator.share === 'function');
  assert((await O.p.locator('#hh-share').count()) === (canShare ? 1 : 0), 'B3 Share only when the browser can share');
  await shot(O.p, 'b-invite-sheet');
  await clickDlg(O.p, 'Done');
  assert(await hasText(O.p, /Open invites.*Max.*Member/), 'B4 the open invite is listed');
  // Revoke asks first
  await O.p.click('.hh-revoke');
  await waitDlg(O.p, /Revoke this invite/);
  await clickDlg(O.p, 'Cancel');
  assert(await O.p.locator('.hh-invite').count() === 1, 'B5 cancelling the revoke keeps it');

  // ===== C: the link, signed in (M) =====
  const frag = link.slice(link.indexOf('#'));
  const bad = frag.replace(/\.([A-Za-z0-9_-]{22})\.m$/, '.AAAAAAAAAAAAAAAAAAAAAA.m');
  await go(M.p, bad);
  await waitDlg(M.p, /can’t be verified/);
  await clickDlg(M.p, 'OK');
  await go(M.p, frag);
  await waitDlg(M.p, /Join hhowner’s household as a member\? Owners can see all your synced profiles \(including journal, sleep and workouts\)/);
  assert(!/#hh=/.test(await M.p.evaluate(() => location.href)), 'C3 the link is removed from the address');
  await shot(M.p, 'c-join-dialog');
  await clickDlg(M.p, 'Join');
  assert(await hasText(M.p, /Waiting for hhowner to confirm/), 'C4 after Join: "Waiting for hhowner to confirm" on the Household page');
  assert(await M.p.evaluate(() => /#settings\/household/.test(location.hash)), 'C5 lands on Settings › Household');

  // ===== D: waiting to join: Add / Not them =====
  await syncAll(O.p, M.p);
  await refresh(O.p);
  assert(await hasText(O.p, /hhmember accepted the invite for Max as member\. Add\?/), 'D1 the owner sees "hhmember accepted the invite for Max as member. Add?"');
  await shot(O.p, 'd-waiting');
  await O.p.click('.hh-add');
  assert(await hasText(O.p, /People.*hhmember.*Member/), 'D2 Add: hhmember appears under People');
  assert(await O.p.locator('.hh-waiting').count() === 0, 'D3 the waiting row is gone');
  // P: invite, accept, "Not them"
  await O.p.click('#hh-invite');
  await O.p.locator('.sheet-root.open input[aria-label="Their name"]').fill('Pat');
  await O.p.click('#hh-invite-make');
  const link2 = await waitFor(async () => O.p.inputValue('#hh-link'));
  await clickDlg(O.p, 'Done');
  await go(P.p, link2.slice(link2.indexOf('#')));
  await waitDlg(P.p, /Join hhowner’s household as a member/);
  await clickDlg(P.p, 'Decline');
  await syncAll(P.p);
  assert((await db.prepare("SELECT state FROM household_invites WHERE id = (SELECT id FROM household_invites ORDER BY created_at DESC LIMIT 1)").first()).state === 'declined', 'D4 Decline tells the server');
  // a second invite for P that is accepted, then rejected
  await O.p.click('#hh-invite');
  await O.p.locator('.sheet-root.open input[aria-label="Their name"]').fill('Pat again');
  await O.p.click('#hh-invite-make');
  const link3 = await waitFor(async () => O.p.inputValue('#hh-link'));
  await clickDlg(O.p, 'Done');
  await go(P.p, link3.slice(link3.indexOf('#')));
  await waitDlg(P.p, /Join hhowner’s household/);
  await clickDlg(P.p, 'Join');
  await hasText(P.p, /Waiting for hhowner/);
  await syncAll(O.p, P.p);
  await refresh(O.p);
  assert(await hasText(O.p, /hhpartner accepted the invite for Pat again as member/), 'D5 second acceptance is listed');
  await O.p.click('.hh-notthem');
  await waitFor(async () => (await O.p.locator('.hh-waiting').count()) === 0);
  assert(await O.p.locator('.hh-person').count() === 2 && !/hhpartner/.test(await text(O.p, '.set-group')), 'D6 Not them: P is not added');
  assert((await db.prepare("SELECT state FROM household_invites WHERE name = 'Pat again'").first()).state === 'rejected', 'D7 the server marks it rejected');

  // ===== E: the member's view =====
  await syncAll(M.p, O.p, M.p);
  await refresh(M.p);
  assert(await hasText(M.p, /Smiths/, '.hh-head'), 'E1 the member sees the household name');
  assert(await hasText(M.p, /These people can see your synced data: hhowner/), 'E2 "These people can see your synced profiles: hhowner"');
  assert(await M.p.locator('.hh-person.acct-nav').count() === 0 && await M.p.locator('#hh-invite').count() === 0 && await M.p.locator('#hh-delete').count() === 0, 'E3 members can’t open people, invite or delete');
  assert(await M.p.locator('#hh-leave').count() === 0 && /ask an owner to remove you/.test(await text(M.p, '#hh-member-note')), 'E4 (#165) members can’t leave: no Leave button, "ask an owner to remove you"');
  await shot(M.p, 'e-member-view');
  assert((await H(M.p, `return await H.leave().then(() => null).catch((e) => e.code || e.message);`)) !== null, 'E5 (#165) the server refuses a member leaving');
  assert(/Smiths/.test(await text(M.p, '.hh-head')), 'E5b still in the household');
  // #167: without a display name, the owner sees the name typed on the invite ("Max") with the username under it
  await refresh(O.p); await go(O.p, '#settings/household');
  assert(/Max/.test(await text(O.p, '.hh-person.acct-nav')) && /@hhmember/.test(await text(O.p, '.hh-person.acct-nav')), 'E6 (#167) the invite name shows for a person without a display name: ' + (await text(O.p, '.hh-person.acct-nav')).slice(0, 120));

  // ===== F: person page, roles =====
  await refresh(O.p);
  await O.p.click('.hh-person.acct-nav');
  await hasText(O.p, /Make owner/);
  assert(/hhmember/.test(await text(O.p)) && await O.p.locator('#hh-remove').count() === 1, 'F1 person page: Make owner and Remove');
  await shot(O.p, 'f-person');
  await O.p.click('#hh-role');
  await waitDlg(O.p, /Make hhmember an owner\?/);
  await clickDlg(O.p, 'Make owner');
  assert(await hasText(O.p, /Make member/), 'F2 role changed: the page now offers Make member');
  await O.p.click('#hh-role');
  await waitDlg(O.p, /Make hhmember a member\?/);
  await clickDlg(O.p, 'Make member');
  assert(await hasText(O.p, /Make owner/), 'F3 and back to member');
  assert((await db.prepare('SELECT role FROM household_members WHERE account_id = (SELECT id FROM accounts WHERE username = ?1)').bind('hhmember').first())?.role === 'member', 'F4 server: member');

  // ===== G: profile menu + other person's profile =====
  await syncAll(M.p, O.p);
  await refresh(O.p);
  await go(O.p, '#today');
  await O.p.click('.avatar-btn');
  await O.p.locator('.sheet-root.open .menu-heading').waitFor();
  assert(/Household/.test(await text(O.p, '.sheet-root.open .menu-heading')) && await O.p.locator('.hh-prof:not(.hh-prof-me)').count() === 1, 'G1 profile menu: Household heading with the member’s profile');
  assert(/Max/.test(await text(O.p, '.hh-prof:not(.hh-prof-me)')), 'G2 (#167) shown as the person’s name (here the invite name; no profile name)');
  await shot(O.p, 'g-profile-menu');
  await O.p.click('.hh-prof:not(.hh-prof-me)');
  await O.p.locator('#ext-strip').waitFor({ timeout: 8000 });
  assert(/Max.*’s account/.test(await text(O.p, '#ext-strip')) && await O.p.locator('#ext-close').count() === 1, 'G3 header strip names the person and has Back to mine');
  assert(await hasText(O.p, /homework/), 'G4 the other person’s tasks are shown');
  await shot(O.p, 'g-external-strip');
  // Read-only guards
  await H(O.p, `const J = await import('./js/journalForm.js'); J.openJournalForm(a);`, TODAY);
  await O.p.waitForTimeout(300);
  assert(!(await O.p.locator('.sheet-root.open .journal-note').count()) && /can’t be changed in another person’s day/.test(await text(O.p, '#toasts')), 'G5 the journal can’t be edited in another person’s profile');
  await go(O.p, '#settings/reminders');
  assert(await O.p.locator('.ext-note').count() === 1 && await O.p.locator('#ext-settings[inert] #set-my-reminders').count() === 1 && await O.p.locator('.rem-top, #set-hh-members').count() === 0, 'G6 (2.4.0) their Reminders page: My Reminders only, view-only, with a note');
  await go(O.p, '#settings');
  assert(/Max.*’s settings/.test(await text(O.p, '.app-head')) && await O.p.locator('#ext-settings .set-cat').count() === 5 && await O.p.locator('#set-home-account').count() === 0, 'G6b (2.4.0) Settings shows their own Settings home (their categories, no account card)');
  await go(O.p, '#settings/general');
  assert(await O.p.locator('#ext-settings[inert] .swatches').count() === 1, 'G6c their General page is shown view-only');
  await go(O.p, '#settings/household');
  assert(await O.p.locator('#ext-strip').count() === 1, 'G7 the strip stays on every screen');
  // Undo is dropped once the profile is closed
  await go(O.p, '#today');
  await H(O.p, `const A = await import('./js/actions.js'); await A.deleteTask('m2', a);`, TODAY);
  await O.p.locator('.toast-action:has-text("Undo")').last().waitFor({ timeout: 5000 });
  await O.p.click('#ext-close');
  await O.p.waitForTimeout(400);
  assert(await O.p.locator('#ext-strip').count() === 0, 'G8 Back to mine removes the strip');
  assert(await O.p.evaluate(() => (JSON.parse(localStorage.getItem('dailyTracker:profiles')).activeId)) === 'po' && await hasText(O.p, /owner task/), 'G9 back on the own profile');
  if (await O.p.locator('.toast-action:has-text("Undo")').count()) { await O.p.locator('.toast-action:has-text("Undo")').last().click(); await O.p.waitForTimeout(300); }
  assert(/can’t be undone from here any more/.test(await text(O.p, '#toasts')) || (await O.p.locator('.toast-action:has-text("Undo")').count()) === 0, 'G10 an Undo from the other profile doesn’t run in this one');
  assert(!((await O.p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:po')).tasks.map((t) => t.id))).includes('m2')), 'G11 nothing leaked into the own profile');
  // Opening again and closing through the profile menu's own profile row
  await O.p.click('.avatar-btn');
  await O.p.locator('.hh-prof:not(.hh-prof-me)').click();
  await O.p.locator('#ext-strip').waitFor();
  await O.p.click('.avatar-btn');
  assert(await O.p.locator('.hh-prof.active').count() === 1 && await O.p.locator('.profile-item.active:not(.hh-prof)').count() === 0, 'G12 menu marks the open household profile, not the own one');
  assert(await O.p.locator('.menu-items:has-text("Add profile")').count() === 0, 'G13 no Add / Edit / Delete profile while another person’s profile is open');
  await O.p.keyboard.press('Escape'); await O.p.waitForTimeout(300);
  await O.p.locator('#ext-close').click();
  await O.p.waitForTimeout(400);
  assert(await O.p.locator('#ext-strip').count() === 0, 'G14 Back to mine closes the other person’s day');

  // Turning on notifications is refused while another person's profile is open (the setting would be dropped).
  await O.p.click('.avatar-btn');
  await O.p.locator('.hh-prof:not(.hh-prof-me)').click();
  await O.p.locator('#ext-strip').waitFor();
  const en = await O.p.evaluate(async () => (await import('./js/push.js')).enablePush());
  assert(en.ok === false && /own day first/.test(en.message), 'G15 enablePush refuses while another profile is open: ' + JSON.stringify(en));
  await O.p.click('#ext-close');
  await O.p.waitForTimeout(300);

  // ===== H: sign-out with unsynced edits to another person's profile =====
  await O.p.click('.avatar-btn');
  await O.p.locator('.hh-prof:not(.hh-prof-me)').click();
  await O.p.locator('#ext-strip').waitFor();
  await O.ctx.setOffline(true);
  await H(O.p, `T.update((s) => { const t = s.tasks.find((x) => x.id === 'm1'); if (t) t.title = 'homework (offline edit)'; });`);
  await O.p.waitForTimeout(500);
  await O.p.click('#ext-close');
  await go(O.p, '#settings/account');
  await O.p.locator('.acct-bottom button:has-text("Sign out")').click();
  await clickDlg(O.p, 'Keep copies on this device');
  await waitDlg(O.p, /haven’t synced and will be lost|hasn’t synced and will be lost/);
  assert(/change/.test(await dlg(O.p)) && /Max’s data/.test(await dlg(O.p)), 'H1 the sign-out confirm names the person and the pending changes: ' + (await dlg(O.p)).slice(0, 160));
  await shot(O.p, 'h-signout-confirm');
  await clickDlg(O.p, 'Cancel');
  await O.p.waitForTimeout(300);
  assert((await lsJSON(O.p, 'dailyTracker:sync')).token, 'H2 Cancel: still signed in');
  await O.ctx.setOffline(false);
  await syncAll(O.p);

  // ===== I: signed-out visitor opens a link =====
  await O.p.click('#set-household-row').catch(() => {});
  await go(O.p, '#settings/household');
  await refresh(O.p);
  await O.p.click('#hh-invite');
  await O.p.locator('.sheet-root.open input[aria-label="Their name"]').fill('Newcomer');
  await O.p.click('#hh-invite-make');
  const link4 = await waitFor(async () => O.p.inputValue('#hh-link'));
  await clickDlg(O.p, 'Done');
  const Q = await openApp(browser, { profiles: [['pq', 'Quinn', data()]] });
  await Q.p.evaluate(() => { localStorage.setItem('dailyTracker:profiles', localStorage.getItem('dailyTracker:profiles')); });
  await go(Q.p, link4.slice(link4.indexOf('#')));
  await waitDlg(Q.p, /Join hhowner’s household as a member\?.*You’ll create an account first/);
  await clickDlg(Q.p, 'Create account and join');
  await Q.p.locator('.ob-wizard').waitFor({ timeout: 8000 });
  assert(/Create your account/.test(await text(Q.p, '.ob-wizard')) && /join hhowner’s household/.test(await text(Q.p, '.ob-wizard')), 'I2 the setup wizard opens at the account step, naming the household');
  await shot(Q.p, 'i-wizard');
  await Q.p.click('#setup-create');
  const sheetT = await text(Q.p, '.sheet-root.open');
  assert(/Create account/.test(sheetT) && !/Register key|invite code/i.test(sheetT), 'I3 no register key or invite code asked: the link is the invitation');
  await Q.p.locator('.sheet-root.open input[aria-label="Username"]').fill('hhnewbie');
  await Q.p.locator('.sheet-root.open input[aria-label="Password"]').fill(PW);
  await Q.p.locator('.sheet-root.open input[aria-label="Confirm password"]').fill(PW);
  await Q.p.click('.sheet-root.open .sheet-foot .btn.primary');
  // The account is created with the link (recovery key / passkey offers may follow); the join result shows in the wizard summary.
  const acctMade = await waitFor(async () => (await lsJSON(Q.p, 'dailyTracker:sync'))?.accountId, 15000);
  assert(!!acctMade, 'I4 the account was made through the link');
  // The create flow may ask for a recovery key / passkey / profile picker: step through whatever shows until the join is made.
  const accepted = await waitFor(async () => {
    const r = await db.prepare("SELECT state FROM household_invites WHERE name = 'Newcomer'").first();
    if (r?.state === 'accepted') return true;
    const sheetTxt = await text(Q.p, '.sheet-root.open');
    if (sheetTxt) {
      for (const label of ['I’ve saved it', 'Not now', 'Skip', 'Later', 'Continue', 'Done', 'Close']) {
        const b = Q.p.locator(`.sheet-root.open button:text-is("${label}")`).last();
        if (await b.count() && await b.isEnabled()) { await b.click().catch(() => {}); break; }
      }
      const cb = Q.p.locator('.sheet-root.open input[type=checkbox]');
      if (await cb.count()) await cb.first().check().catch(() => {});
    } else {
      const nb = Q.p.locator('.ob-wizard .btn.primary').last();
      if (await nb.count() && await nb.isEnabled()) await nb.click().catch(() => {});
    }
    return false;
  }, 60000);
  assert(accepted, 'I5 the new account accepted the invite through the wizard: ' + (await text(Q.p, '.sheet-root.open, .ob-wizard')).slice(0, 200));
  await syncAll(O.p);
  await refresh(O.p);
  assert(await hasText(O.p, /hhnewbie accepted the invite for Newcomer as member\. Add\?/), 'I6 the owner sees the new account waiting');
  await O.p.click('.hh-add');
  assert(await hasText(O.p, /People.*hhnewbie.*Member/), 'I7 the owner adds it: hhnewbie is a member');
  assert((await db.prepare("SELECT role FROM household_members WHERE account_id = (SELECT id FROM accounts WHERE username = 'hhnewbie')").first())?.role === 'member', 'I8 server: member');
  await Q.ctx.close();

  // ===== K (#158 QA H1): a household link pasted into Create account makes the account AND asks to join =====
  {
    await O.p.click('#hh-invite');
    await O.p.locator('.sheet-root.open input[aria-label="Their name"]').fill('Quinn');
    await O.p.click('#hh-invite-make');
    const linkQ = await waitFor(async () => O.p.inputValue('#hh-link'));
    await clickDlg(O.p, 'Done');
    const Q = await openApp(browser, { profiles: [['pq', 'Quinn', data()]] });
    await Q.p.evaluate(async () => { (await import('./js/account.js')).openCreateSheet(); });
    await Q.p.waitForSelector('#acct-use-invite', { timeout: 5000 });
    await Q.p.click('#acct-use-invite');
    const inputs = Q.p.locator('.sheet-root.open form input[type="text"]');
    await inputs.first().fill('hhquinn');
    const pws = Q.p.locator('.sheet-root.open input[type="password"]');
    await pws.nth(0).fill(PW); await pws.nth(1).fill(PW);
    await inputs.last().fill('Join my household: ' + linkQ + '.'); // trailing punctuation from a message (QA M2)
    await Q.p.click('.sheet-root.open .sheet-foot .btn.primary');
    // walk the sign-up steps (passkey offer, recovery key, picker) by declining each
    const joined = await waitFor(async () => {
      const b = Q.p.locator('.sheet-root.open button').filter({ hasText: /^(Cancel|Not now|Skip|Continue anyway|OK)$/ });
      if (await b.count()) { await b.last().click().catch(() => {}); await Q.p.waitForTimeout(200); }
      const r = await db.prepare("SELECT state FROM household_invites WHERE name = 'Quinn'").first();
      return r && r.state !== 'open' ? r.state : null;
    }, 20000).catch(() => null);
    const acc = await db.prepare("SELECT id, invited FROM accounts WHERE username = 'hhquinn'").first();
    assert(!!acc, 'K1 the account is created from a pasted household link (with trailing punctuation)');
    assert(joined === 'accepted', 'K2 the new account asks to join: invite state ' + joined);
    await syncAll(O.p);
    await refresh(O.p);
    assert(await hasText(O.p, /hhquinn accepted the invite for Quinn/), 'K3 the owner sees the pending join to confirm');
    await O.p.locator('.hh-waiting', { hasText: 'hhquinn' }).locator('.hh-notthem').click().catch(() => {});
    await Q.ctx.close();
  }

  // ===== J: remove (two steps), Leave elsewhere, Delete household =====
  await go(O.p, '#settings/household');
  await refresh(O.p);
  await O.p.locator(`.hh-person[data-aid]:has-text("hhmember")`).click();
  await hasText(O.p, /Remove from household/);
  await O.p.click('#hh-remove');
  await waitDlg(O.p, /Remove hhmember\?.*will no longer see the household; hhmember’s own data stays theirs/);
  await clickDlg(O.p, 'Continue');
  await waitDlg(O.p, /Remove hhmember from the household\?/);
  await clickDlg(O.p, 'Cancel');
  await O.p.waitForTimeout(300);
  assert(await O.p.locator('#hh-remove').count() === 1, 'J2 cancelling the second step keeps them');
  await O.p.click('#hh-remove');
  await clickDlg(O.p, 'Continue');
  await waitDlg(O.p, /Remove hhmember from the household\?/);
  await clickDlg(O.p, 'Remove');
  assert(await hasText(O.p, /People/) && await waitFor(async () => !/hhmember/.test(await text(O.p, '.set-group:has(.hh-person)'))), 'J3 removed: back on the list without them');
  await syncAll(M.p, O.p);
  await M.p.evaluate(async () => { await (await import('./js/sync.js')).syncNow(); await (await import('./js/household.js')).refresh(); });
  await waitDlg(M.p, /You’re no longer in the household/);
  await clickDlg(M.p, 'OK');
  await M.p.waitForTimeout(300);
  assert(!(await M.p.evaluate(() => (/hhowner/.test(document.body.textContent) && false))) && (await H(M.p, `return H.status().gone;`)) === null, 'J5 acknowledged: not shown again');
  // Delete household
  await O.p.click('#hh-delete');
  await waitDlg(O.p, /Delete Smiths\?/);
  await clickDlg(O.p, 'Continue');
  await waitDlg(O.p, /Are you absolutely sure\?/);
  await clickDlg(O.p, 'Delete household');
  await waitDlg(O.p, /Enter your password/);
  await O.p.locator('.sheet-root.open input[type=password]').fill('wrong wrong wrong');
  await clickDlg(O.p, 'Continue');
  assert(await waitFor(async () => (await text(O.p, '#hh-error')).length > 3), 'J6 a wrong password shows the error line');
  await O.p.click('#hh-delete');
  await clickDlg(O.p, 'Continue');
  await clickDlg(O.p, 'Delete household');
  await O.p.locator('.sheet-root.open input[type=password]').fill(PW);
  await clickDlg(O.p, 'Continue');
  await hasText(O.p, /Daily Tracker|Account/, '.set-home').catch(() => {});
  await waitFor(async () => /Household deleted/.test(await text(O.p, '#toasts')) || (await db.prepare('SELECT COUNT(*) AS n FROM households').first()).n === 0);
  await waitFor(async () => O.p.evaluate(() => location.hash === '#settings'));
  await go(O.p, '#settings/household');
  assert(await hasText(O.p, /Start a household/), 'J7 deleted: the page offers "Start a household" again');
  assert(await db.prepare('SELECT COUNT(*) AS n FROM households').first().then((r) => r.n === 0), 'J8 server: no household left');

  assert(errs.length === 0, 'no page errors: ' + errs.join(' | ').slice(0, 300));
  await browser.close();
  await mf.dispose();
})().catch((e) => { console.log('FAIL: crashed: ' + (e && e.stack || e)); process.exit(1); });
