const __ROOT = require('path').resolve(__dirname, '..');
// The Guide's household cards (js/guide/household.js): needs real taps, forms and three signed-in people. Real Worker in Miniflare (port 8870).
const { chromium } = require('playwright');
const fs = require('fs');
const { everyLook } = require('./guideLooks.js');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/', API = 'http://127.0.0.1:8870';
const RKEY = 'reg-key-for-sync-tests-1', PW = 'correct horse battery', PW2 = 'another horse battery';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [], looks = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
const plus = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const task = (title, o = {}) => ({ id: 'x', title, notes: '', date: plus(0), time: null, duration: null, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, createdAt: 1, ...o });
const data = () => ({ version: 6, settings: { onboarded: true, theme: 'light', notifications: false, timeFormat: '12' }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [] });
const waitFor = async (fn, ms = 10000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn().catch(() => false); if (v) return v; await sleep(120); } return v; };

const st = (p, src, arg) => p.evaluate(async ([s, a]) => { const F = await import('./js/family.js'), S = await import('./js/sync.js'), H = await import('./js/household.js'), W = await import('./js/watch.js'); return new Function('F', 'S', 'H', 'W', 'a', `return (async () => {${s}})()`)(F, S, H, W, a); }, [src, arg]);
async function person(browser, pid, name, user) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', hasTouch: true, deviceScaleFactor: process.env.SHOTS ? 2 : 1 });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
  await ctx.addInitScript(([pid, name, d, cfg]) => {
    if (localStorage.getItem('dailyTracker:profiles')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: pid, profiles: [{ id: pid, name, avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:' + pid, JSON.stringify(d)); localStorage.setItem('dailyTracker:pushConfig', JSON.stringify(cfg)); localStorage.setItem('dailyTracker:guide', '1');
  }, [pid, name, data(), { serverUrl: API, registerKey: RKEY }]);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(APP + '#guide'); await p.waitForSelector('.gd');
  await st(p, `await S.createAccount({ username: a[0], password: a[1], registerKey: a[2] }); await S.syncProfiles([a[3]]); await S.syncNow();`, [user, PW, RKEY, pid]);
  return p;
}
const shot = async (p, n) => { looks.push(...await everyLook(p, n)); };
const h1 = (p) => p.evaluate(() => document.querySelector('.gd h1')?.textContent ?? null);
const say = (p) => p.evaluate(() => document.querySelector('.gd-say')?.textContent ?? '');
const says = (p, t) => waitFor(async () => (await h1(p)) === t, 6000);
const texts = (p, s = '.gd-pick') => p.evaluate((q) => [...document.querySelectorAll(q)].map((b) => b.innerText.slice(0, -(b.querySelector('.gd-face')?.innerText.length || 0) || undefined).trim().replace(/\n+/g, ' | ')), s);
const has = (p, t) => waitFor(async () => (await texts(p)).includes(t));
const pick = async (p, t) => { await p.locator('.gd-pick', { hasText: t }).first().click(); await p.waitForFunction(() => !document.querySelector('.gd-flood:not(.over)')); }; // the flood before the next card
const tab = (p, t) => p.locator('.gd-tab', { hasText: t }).first().click();
const under = (p, t) => p.locator('.gd-tool', { hasText: t }).click();
const sheet = (p) => p.locator('.sheet-root.open').last();
const answer = async (p, t) => { await sheet(p).locator('button', { hasText: t }).first().click(); };
const noSheet = (p) => waitFor(async () => await p.locator('.sheet-root').count() === 0);
const toast = (p) => p.evaluate(() => document.querySelector('#toasts')?.textContent ?? '');
const house = async (p) => { await p.locator('.gd-home').click(); await says(p, 'What do you need?'); await p.locator('.gd-pill', { hasText: 'Settings' }).click(); await pick(p, 'Household'); };

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({ modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }], modulesRoot: SERVER_DIR + '/..', scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8870, host: '127.0.0.1', d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' } });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();
  const O = await person(browser, 'po', 'Olive', 'hgolive'), M = await person(browser, 'pm', 'Max', 'hgmax'), N = await person(browser, 'pn', 'Nora', 'hgnora');
  const all = [O, M, N], sync = async () => { for (let i = 0; i < 3; i++) for (const q of all) await st(q, 'await H.refresh();'); };

  // ===== Starting one, inviting, adding =====
  await house(O); assert(await says(O, 'Share with people you trust?'), 'A1 without a household, one card to start it: ' + await h1(O)); await shot(O, 'start');
  await pick(O, 'Start a household'); await sheet(O).locator('input').fill('Smiths <b>'); await answer(O, 'Start household');
  assert(await says(O, 'What about the household?') && await has(O, 'People | Just you'), 'A2 the same card turns into the household');
  await pick(O, 'People'); await says(O, 'Just you so far');
  const invite = async (name, role) => {
    await O.locator('.gd-next', { hasText: 'Invite someone' }).click(); await sheet(O).locator('input').first().fill(name);
    if (role) await sheet(O).locator('.seg button, [role=radio], [role=tab]', { hasText: role }).first().click();
    await answer(O, 'Make invite link'); await O.waitForSelector('#hh-link'); const link = await O.locator('#hh-link').inputValue();
    await answer(O, 'Done'); await noSheet(O); return link;
  };
  const link = await invite('Max'), link2 = await invite('Nora'); await invite('Nobody');
  assert(await has(O, 'Open invites | 3 not used yet'), 'A3 invites that are out sit behind one card'); await shot(O, 'people-alone');
  await pick(O, 'Open invites'); assert((await texts(O)).every((x) => /Member, expires in/.test(x)), 'A4 each with its role and its days: ' + (await texts(O)).join(' / ')); await shot(O, 'invites');
  await pick(O, 'Nobody'); await answer(O, 'Revoke'); assert(await waitFor(async () => (await texts(O)).length === 2), 'A5 one can be called off, after asking'); await tab(O, 'People');
  await st(M, 'await H.acceptInvite(a);', link); await st(N, 'await H.acceptInvite(a);', link2); await house(M);
  assert(await waitFor(async () => /^Waiting for/.test(await h1(M))), 'A6 who joins sees that they wait'); await shot(M, 'joining'); await sync();
  assert(await has(O, 'Max | Waiting to join'), 'A7 who waits comes first under People: ' + (await texts(O)).join(' / '));
  await pick(O, 'Max'); await waitFor(async () => /^Add /.test(await h1(O))); await shot(O, 'join'); await pick(O, 'Add them');
  assert(await waitFor(() => st(O, 'return H.status().people.length === 2;')) && await says(O, 'Who is it about?'), 'A8 Add them adds Max and goes back to People');
  await pick(O, 'Nora'); await pick(O, 'Not them'); assert(await waitFor(() => st(O, 'return H.status().waiting.length === 0 && H.status().people.length === 2;')), 'A9 Not them keeps someone out');
  await st(N, 'await H.refresh();'); const link3 = await invite('Nora'); await st(N, 'await H.acceptInvite(a);', link3); await sync(); await pick(O, 'Nora'); await pick(O, 'Add them'); await waitFor(() => st(O, 'return H.status().people.length === 3;')); await sync();
  assert((await texts(O)).length === 2 && await st(O, 'return !!F.model();'), 'A10 one card a person: ' + (await texts(O)).join(' / ')); await shot(O, 'people');
  const mid = await st(M, 'return F.model().me;');

  // ===== One person =====
  await pick(O, 'Max'); await waitFor(async () => (await texts(O)).length > 3); const max = await texts(O);
  assert(max.length <= 6 && ['Follow', 'Set Max as away', 'What they were sent', 'Make owner'].every((t) => max.some((x) => x.startsWith(t))), 'B1 what an owner can do for Max: ' + max.join(' / ')); await shot(O, 'person');
  await pick(O, 'Follow Max'); await pick(O, 'Max’s habits'); await answer(O, /^Late$/);
  assert(await has(O, 'Max’s habits | Late') && await st(O, 'const b = W.personBy(W.personWatch(a)); return b.habit.join() === "pastdue" && !b.task;', mid), 'B2 following is per kind, and says what you hear'); await shot(O, 'follow');
  await pick(O, 'Max’s habits'); await answer(O, 'Off'); assert(await has(O, 'Max’s habits | Off') && await st(O, 'return !W.personWatch(a);', mid), 'B3 and goes off again'); await tab(O, 'Max');
  await pick(O, 'What they were sent'); assert(await waitFor(() => sheet(O).count()) && await O.locator('.gd').count() === 1, 'B4 their notifications open over the Guide'); await O.keyboard.press('Escape'); await noSheet(O);
  await pick(O, 'Set Max as away'); assert(await says(O, 'Away until when?'), 'B5 their days away'); await O.locator('.gd-pill', { hasText: 'Cancel' }).click(); assert(await says(O, 'Max'), 'B6 Cancel goes back to Max');
  if (max.some((x) => x.startsWith('Sign-in'))) { await pick(O, 'Sign-in'); await says(O, 'How does Max sign in?'); await shot(O, 'signin'); }
  await pick(O, 'Reset password'); const pw = sheet(O).locator('input[type=password]'); await pw.nth(0).fill(PW2); await pw.nth(1).fill(PW2); await answer(O, 'Set password');
  assert(await waitFor(async () => /password was changed/.test(await toast(O))) && await noSheet(O), 'B7 a new password for Max'); await st(M, 'await S.signIn({ username: a[0], password: a[1] }).catch(() => null);', ['hgmax', PW2]).catch(() => null);
  await house(O); await pick(O, 'People'); await pick(O, 'Nora'); await pick(O, 'Make owner'); assert(/Owners can see the synced data/.test(await sheet(O).innerText()), 'B8 a new role explains itself first'); await answer(O, 'Make owner');
  assert(await has(O, 'Make member | Won’t see others’ data') && await st(O, 'return H.status().people.filter((p) => p.role === "owner").length === 2;'), 'B9 Nora is an owner'); assert(!(await texts(O)).some((x) => /password/i.test(x)), 'B10 no new password for another owner');
  await pick(O, 'Make member'); await answer(O, 'Cancel'); await noSheet(O); assert(await has(O, 'Make member | Won’t see others’ data'), 'B11 Cancel changes nothing'); await pick(O, 'Make member'); await answer(O, 'Make member'); await has(O, 'Make owner | Sees everyone’s data'); await noSheet(O);
  await tab(O, 'People'); await under(O, 'Change the order'); await says(O, 'Who comes first?'); await shot(O, 'order'); await O.locator('.gd-row', { hasText: 'Nora' }).locator('.drag-handle').focus(); await O.keyboard.press('ArrowUp'); await sleep(150);
  await tab(O, 'People'); assert(await waitFor(async () => /^Nora/.test((await texts(O))[0])), 'B12 your own order of people: ' + (await texts(O)).join(' / '));

  // ===== Shared tasks and history =====
  await st(O, 'for (const [d, who] of a) await F.saveItem({ kind: "task", data: d, who, mode: "anyone", hh: true, also: null });', [[task('Dishes'), [mid]], [task('Water <i>plants</i>', { date: plus(-3), recur: { type: 'daily', days: [], interval: 2 } }), [mid]], [task('Fix the gate', { date: plus(4) }), [mid]]]);
  await st(O, 'const e = F.entryById([...F.model().items.values()].find((i) => i.fields.title === "Dishes").id, a[0]); await F.setCount(F.dayEntries(a[0], a[1]).mine.find((x) => x.id === e.id), 1);', [plus(0), mid]); await sync();
  await house(O); await pick(O, 'Household tasks'); await says(O, 'Which ones?'); assert((await texts(O)).join() === 'Repeating tasks | 1,Coming up | 2', 'C1 shared items by kind: ' + (await texts(O)).join()); await shot(O, 'items');
  await pick(O, 'Repeating tasks'); await says(O, 'Repeating tasks'); assert(/^Water <i>plants<\/i> \| Max/.test((await texts(O, '.gd-row'))[0]), 'C2 text escaped, with whose it is'); await shot(O, 'item-list');
  await O.locator('.gd-row').first().click(); assert(await waitFor(() => O.locator('#fd-edit').count()) && await O.locator('.gd').count() === 1, 'C3 a tap opens its details, over the Guide'); await O.keyboard.press('Escape'); await noSheet(O);
  await tab(O, 'Household tasks'); await under(O, 'Add a task'); assert(await says(O, 'Who is it for?'), 'C4 one can be added from here'); await O.locator('.gd-pill', { hasText: 'Cancel' }).click(); assert(await says(O, 'Which ones?'), 'C5 and Cancel comes back');
  await tab(O, 'Household'); await pick(O, 'History'); await says(O, 'What got done?'); const log = async () => (await texts(O, '.gd-group, .gd-row')).join(' / ');
  assert(/^Today \/ \S+ \| Dishes \| Max \| \d[^/]*\/ Yesterday \/ .*Water <i>plants<\/i> \| Max \| Missed/.test(await log()), 'C6 history by day: who did what and when, and what was missed: ' + await log()); await shot(O, 'history');
  await O.locator('.gd-seg button', { hasText: 'You' }).click(); assert(await waitFor(async () => !/Dishes/.test(await log())), 'C7 by person: ' + await log()); await O.locator('.gd-seg button', { hasText: 'Everyone' }).click(); await waitFor(async () => /Dishes/.test(await log()));
  await O.locator('.gd-row').first().click(); assert(await waitFor(() => O.locator('.family-details').count()) && await O.locator('.gd').count() === 1, 'C8 a tap opens that task'); await O.keyboard.press('Escape'); await noSheet(O);

  // ===== The household itself =====
  await tab(O, 'Household'); await pick(O, 'This household'); assert(await says(O, 'Smiths <b>'), 'D1 its name, escaped'); assert(await has(O, 'Owners can nudge me | On'), 'D2 the nudge switch: ' + (await texts(O)).join(' / ')); await shot(O, 'this-household');
  await pick(O, 'Week starts on'); await answer(O, 'Monday'); assert(await has(O, 'Week starts on | Monday'), 'D3 the week starts on Monday for everyone');
  await pick(O, 'Picture'); assert(await waitFor(() => O.locator('#hh-pic-save').count()), 'D4 the picture editor'); await answer(O, 'Cancel'); await noSheet(O);
  await pick(O, 'Who follows me'); assert(await says(O, 'No one follows you'), 'D5 who follows you'); await shot(O, 'followers');
  await house(N); await waitFor(async () => (await texts(N)).length > 3); const mem = await texts(N); assert(mem.length <= 6 && mem.some((x) => x.startsWith('I’ll be away')), 'D6 a member’s cards: ' + mem.join(' / ')); await shot(N, 'member');
  await pick(N, 'This household'); assert(await waitFor(async () => /can see your synced data/.test(await say(N)) && /ask an owner to remove you/.test(await say(N))) && await N.locator('.gd-tool').count() === 0 && (await texts(N)).length === 1, 'D7 a member sees who sees their data, and can’t leave or delete: ' + await say(N)); await shot(N, 'member-household');
  await tab(N, 'Household'); await pick(N, 'People'); assert(await waitFor(async () => (await texts(N, '.gd-row')).some((x) => /Owner/.test(x))) && await N.locator('.gd-next').count() === 0, 'D8 and the people, with nothing to change'); await shot(N, 'member-people');

  // ===== Google’s page reloads the app: back to the same person =====
  await O.evaluate((a) => localStorage.setItem('dailyTracker:googleLink', JSON.stringify({ aid: a, name: 'Max', challengeId: 'c', state: 'zz', at: Date.now(), guide: true })), mid);
  await O.goto(APP + '?g=1#state=zz&error=access_denied'); assert(await says(O, 'Max') && await waitFor(async () => /canceled/.test(await toast(O))), 'E1 back from Google, on Max’s card');

  // ===== Removing, leaving, deleting =====
  await O.locator('.gd-tool', { hasText: 'Remove from household' }).click(); assert(await says(O, 'Who does Max’s 2 chores?') || /^Who does Max/.test(await h1(O)), 'F0 it asks who takes the chores: ' + await h1(O)); await pick(O, 'Anyone can take'); await answer(O, 'Continue'); await waitFor(async () => /copies of the household/.test(await sheet(O).innerText())); await answer(O, 'Remove');
  assert(await waitFor(() => st(O, 'return H.status().people.length === 2;')) && await says(O, 'Who is it about?'), 'F1 removing asks twice, then goes back to People');
  await house(O); await pick(O, 'This household'); await under(O, 'Leave the household'); await answer(O, 'Continue'); await waitFor(async () => /new invite/.test(await sheet(O).innerText())); await answer(O, 'Leave');
  assert(await waitFor(async () => (await toast(O)).length > 5) && await st(O, 'return !!H.status().household;'), 'F2 the only owner can’t leave, and is told why: ' + await toast(O)); await noSheet(O);
  await under(O, 'Delete the household'); await answer(O, 'Continue'); await waitFor(async () => /can’t be undone/.test(await sheet(O).innerText())); await answer(O, 'Delete household');
  assert(await says(O, 'Share with people you trust?') && !(await st(O, 'return H.status().household;')), 'F3 deleting asks twice, then offers to start one: ' + await h1(O));
  assert(looks.length === 0, 'every screen fits in all five looks:\n' + looks.join('\n'));
  assert(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  await browser.close(); await mf.dispose();
})().catch((e) => { console.log('FAIL: crashed: ' + e.stack); process.exitCode = 1; }).finally(() => process.exit());
