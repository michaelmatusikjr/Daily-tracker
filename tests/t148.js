const __ROOT = require('path').resolve(__dirname, '..');
// The Guide tab (js/guide/): needs real taps, swipes, sheets and a household. Real Worker in Miniflare (port 8861).
// A: off by default, Settings, launch, Full app. B: check off, undo, Not today. C: the review and its swipe. D: tapped
// notifications. E: add. F: a household: nudge, did it, hand-off question, requests, thanks. SHOTS=dir saves pictures.
const { chromium } = require('playwright');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/', API = 'http://127.0.0.1:8861';
const RKEY = 'reg-key-for-sync-tests-1', PW = 'correct horse battery';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
const plus = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const TODAY = plus(0);
const task = (id, title, o = {}) => ({ id, title, notes: '', date: TODAY, time: null, duration: null, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, createdAt: 1, ...o });
const habit = (id, name, goal) => ({ id, name, emoji: '📖', color: '#16a34a', schedule: { type: 'daily' }, goal, target: null, reminder: null, order: 1, createdAt: plus(-5), archived: false });
const data = (o = {}) => ({ version: 6, settings: { onboarded: true, theme: 'light', notifications: false, timeFormat: '12' }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });
const waitFor = async (fn, ms = 10000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn().catch(() => false); if (v) return v; await sleep(120); } return v; };

async function openApp(browser, pid, name, d, { api = false, dark = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', hasTouch: true, colorScheme: dark ? 'dark' : 'light', deviceScaleFactor: process.env.SHOTS ? 2 : 1 });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
  if (dark) d.settings.theme = 'dark';
  await ctx.addInitScript(([pid, name, d, cfg]) => {
    if (localStorage.getItem('dailyTracker:profiles')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: pid, profiles: [{ id: pid, name, avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:' + pid, JSON.stringify(d));
    if (cfg) localStorage.setItem('dailyTracker:pushConfig', JSON.stringify(cfg));
  }, [pid, name, d, api ? { serverUrl: API, registerKey: RKEY } : null]);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(APP); await p.waitForSelector('.view-today');
  return p;
}
const shot = async (p, n) => { if (process.env.SHOTS) { await sleep(700); await p.screenshot({ path: `${process.env.SHOTS}/${n}.png` }); } };
const h1 = (p) => p.evaluate(() => document.querySelector('.gd h1')?.textContent ?? null);
const says = (p, t) => waitFor(async () => (await h1(p)) === t, 4000);
const pick = (p, t) => p.locator('.gd-pick', { hasText: t }).first().click();
const pill = (p, t) => p.locator('.gd-pill', { hasText: t }).click();
const picks = (p) => p.evaluate(() => [...document.querySelectorAll('.gd-pick')].map((b) => b.innerText.replace(/\n/g, ' | ')));
const cardBtn = (p, t) => p.locator('.gd-card button', { hasText: t }).first().click();
const toast = (p) => p.evaluate(() => document.querySelector('#toasts')?.textContent ?? '');
const st = (p, src, arg) => p.evaluate(async ([s, a]) => { const T = await import('./js/store.js'), F = await import('./js/family.js'), S = await import('./js/sync.js'), H = await import('./js/household.js'), X = await import('./js/asks.js'); return new Function('T', 'F', 'S', 'H', 'X', 'a', `return (async () => {${s}})()`)(T, F, S, H, X, a); }, [src, arg]);
const link = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash);
const turnOn = async (p) => { await link(p, '#settings/general'); await p.locator('.switch[aria-label="Guide tab"]').click(); await p.waitForSelector('.gd'); };

(async () => {
  const browser = await chromium.launch();
  // ===== On one device, no household =====
  const p = await openApp(browser, 'p1', 'Sam', data({
    tasks: [task('t1', 'Call the dentist', { date: plus(-1) }), task('t2', 'Trash <b>out</b>', { time: '00:00', duration: 1 }), task('t3', 'Buy stamps'), task('t4', 'Stretch', { recur: { type: 'daily', days: [], interval: 2 } })],
    habits: [habit('h1', 'Water', { type: 'count', target: 3, unit: 'cups' }), habit('h2', 'Read', { type: 'check' })],
  }));
  assert(await p.locator('.nav-item[data-tab="guide"]').count() === 0 && await p.locator('.gd').count() === 0, 'A1 off by default: no tab, Today opens');
  await turnOn(p);
  assert(await says(p, 'What do you need?'), 'A2 turning it on opens it');
  assert(!(await p.locator('.nav').isVisible()) && !(await p.locator('.fab').isVisible()), 'A3 the Guide has the whole screen');
  const m0 = await picks(p);
  assert(m0.length === 6 && !m0.some((x) => /house/i.test(x)) && /What’s next for me\? \| 1 late/.test(m0[0]) && /2 things/.test(m0[1]), 'A4 no household: six cards: ' + m0.join(' / '));
  await shot(p, 'home-alone');
  await p.goto(APP + '?launch'); await p.waitForSelector('.gd');
  assert(await h1(p) === 'What do you need?', 'A5 a plain launch opens the Guide');
  await pill(p, 'Full app'); await p.waitForSelector('.view-today');
  assert(await p.locator('.nav-item[data-tab="guide"]').isVisible() && await p.locator('.fab').isVisible(), 'A6 Full app shows Today, with a Guide tab to come back');
  await p.locator('.nav-item[data-tab="guide"]').click(); await p.waitForSelector('.gd');

  await pick(p, 'What’s next'); await says(p, 'Which one did you do?');
  const l0 = await picks(p);
  assert(l0[0] === 'Trash <b>out</b> | Late · 12 AM' && /Call the dentist \| From /.test(l0[1]) && l0.some((x) => x === 'Water | 0 of 3 cups'), 'B1 late, earlier, then the rest; text is escaped: ' + l0.join(' / '));
  assert((await p.locator('.gd-pick small.warn').allInnerTexts()).length === 2, 'B1b an item left from an earlier day has a tag like a late one');
  await shot(p, 'mine');
  await pick(p, 'Buy stamps');
  assert(await waitFor(() => st(p, `return T.getState().tasks.find((t) => t.id === 't3').done;`)) && /Done: Buy stamps/.test(await toast(p)), 'B2 one tap checks it off, with Undo');
  await p.locator('.toast-action').click();
  assert(await waitFor(() => st(p, `return !T.getState().tasks.find((t) => t.id === 't3').done;`)), 'B3 Undo brings it back');
  await pick(p, 'Water');
  assert(await waitFor(async () => (await picks(p)).includes('Water | 1 of 3 cups')), 'B4 a counted habit goes up by one');
  await p.locator('.gd-home').click(); await says(p, 'What do you need?');
  await pick(p, 'I can’t do'); await says(p, 'Which one can’t you do?');
  await pick(p, 'Buy stamps'); await says(p, 'What should happen to it?');
  assert((await p.locator('.gd-tab').allInnerTexts()).join() === 'Start,Can’t do,Not today', 'B5 tabs for the cards behind');
  await pick(p, 'Move to tomorrow');
  assert(await waitFor(() => st(p, `return T.getState().tasks.find((t) => t.id === 't3').date === a;`, plus(1))) && await says(p, 'Which one can’t you do?'), 'B6 moved to tomorrow, back to the card before');
  await pick(p, 'Stretch'); await pick(p, 'Skip it this time');
  assert(await waitFor(() => st(p, `return T.getState().tasks.find((t) => t.id === 't4').exceptions.includes(a);`, TODAY)), 'B7 a repeating task skips one day');
  await p.locator('.gd-tab', { hasText: 'Start' }).click();
  assert(await says(p, 'What do you need?'), 'B8 a tab steps back');

  await pill(p, 'Needs you 2'); await p.waitForSelector('.gd-card');
  assert(await h1(p) === 'Trash <b>out</b>' && /1 more after this/.test(await p.locator('.gd-count').innerText()), 'C1 the late task comes first, one card at a time');
  await shot(p, 'review');
  const box = await p.locator('.gd-card h1').boundingBox();
  const drag = async (dx) => { await p.mouse.move(box.x + 220, box.y + 10); await p.mouse.down(); await p.mouse.move(box.x + 220 + dx, box.y + 14, { steps: 6 }); await p.mouse.up(); await sleep(400); };
  await drag(-50);
  assert(await h1(p) === 'Trash <b>out</b>', 'C2 a short drag snaps back');
  await drag(-180);
  assert(await h1(p) === 'Call the dentist', 'C3 a swipe sets it aside');
  await cardBtn(p, 'Later');
  assert(await waitFor(async () => /reviewed everything/.test(await p.locator('.gd-done').innerText())), 'C4 then: all reviewed, on the canvas');
  assert(!(await st(p, `return T.getState().tasks.find((t) => t.id === 't2').done;`)), 'C5 setting aside changes nothing');
  await p.locator('.gd-done button').click(); await pill(p, 'Needs you 2');
  assert(await says(p, 'Trash <b>out</b>'), 'C6 set-aside cards return at the next review');
  await cardBtn(p, 'Done');
  assert(await says(p, 'Call the dentist'), 'C7 Done brings up the next one');
  await cardBtn(p, 'Look closer'); await p.waitForSelector('.sheet-root.open');
  await p.locator('.sheet-root.open .sheet-head .icon-btn').click();
  assert(await waitFor(async () => await p.locator('.sheet-root').count() === 0) && await h1(p) === 'Call the dentist', 'C8 one tap on X closes it, back on the same card');

  await link(p, `#open/habit/p1/h2/${TODAY}`);
  assert(await says(p, 'Read') && await p.locator('.sheet-root.open').count() === 0, 'D1 a tapped reminder is the first card');
  await cardBtn(p, 'Done'); await waitFor(() => st(p, `return !!T.getState().logs.h2?.[a];`, TODAY));
  await link(p, `#open/task/p1/t3/${plus(1)}`);
  assert(await waitFor(() => p.locator('.sheet-root.open').count()) && await p.locator('.gd').count() === 1, 'D2 an item that isn’t due opens its own sheet, over the Guide');
  await p.keyboard.press('Escape'); await waitFor(async () => await p.locator('.sheet-root').count() === 0);
  await link(p, `#open/day/${TODAY}`); await p.waitForSelector('.day-card'); await p.locator('.dc-open').click();
  assert(await waitFor(() => p.locator('.view-today').count()), 'D3 the day card’s Open Today leaves for Today');

  await link(p, '#guide'); await p.waitForSelector('.gd'); await pill(p, 'Add'); await says(p, 'What are you adding?');
  await pick(p, 'A task'); await p.waitForSelector('.sheet-root.open input[placeholder^="What do you need"]');
  await p.fill('.sheet-root.open input[placeholder^="What do you need"]', 'New one'); await p.keyboard.press('Enter');
  assert(await waitFor(() => st(p, `return T.getState().tasks.some((t) => t.title === 'New one' && t.date === a);`, TODAY)), 'E1 without a household, Add opens the form at once');
  await turnOff(p);
  assert(await p.locator('.nav-item[data-tab="guide"]').count() === 0, 'E2 turned off: the tab is gone');
  await link(p, `#open/task/p1/t1/${plus(-1)}`);
  assert(await waitFor(() => p.locator('.sheet-root.open').count()) && await p.locator('.view-today').count() === 1, 'E3 with it off, a tapped reminder works as before');

  // ===== A household =====
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({ modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }], modulesRoot: SERVER_DIR + '/..', scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8861, host: '127.0.0.1', d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' } });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const O = await openApp(browser, 'po', 'Olive', data({ tasks: [task('own1', 'Pay the bill')] }), { api: true, dark: true });
  const M = await openApp(browser, 'pm', 'Max', data({ tasks: [task('walk', 'Walk the dog')] }), { api: true });
  const syncAll = async () => { for (let i = 0; i < 4; i++) for (const q of [O, M]) await st(q, 'await S.syncNow();'); };
  for (const [q, u, pid] of [[O, 'gdowner', 'po'], [M, 'gdmax', 'pm']]) await st(q, `await S.createAccount({ username: a[0], password: a[1], registerKey: a[2] }); await S.syncProfiles([a[3]]); await S.syncNow();`, [u, PW, RKEY, pid]);
  await st(O, `await H.createHousehold({ name: 'Smiths' }); await S.syncNow();`);
  const inv = await st(O, `return H.makeInvite({ name: 'Max', role: 'member' });`);
  await st(M, `await H.acceptInvite(a);`, inv.link); await syncAll();
  await st(O, `await H.refresh(); await H.confirmJoin(a);`, inv.id); await syncAll();
  const oid = await st(O, 'return F.model().me;'), mid = await st(M, 'return F.model().me;');
  const fields = (title, time = null) => ({ ...task('x', title), time });
  await st(O, `for (const [d, who, mode] of a) await F.saveItem({ kind: 'task', data: d, who, mode, hh: true, also: null });`, [[fields('Feed the dogs', '00:00'), [mid], 'anyone'], [fields('Dishes'), [mid], 'anyone'], [fields('Water plants'), [oid], 'anyone']]);
  await syncAll();
  await turnOn(O); await turnOn(M);
  const m1 = await picks(O);
  assert(m1.length === 7 && m1.some((x) => x === 'How’s the house doing? | 1 late'), 'F1 with a household: seven cards: ' + m1.join(' / '));
  await shot(O, 'home-household');
  await pick(O, 'How’s the house'); await says(O, 'Who are you checking on?'); await pick(O, 'Max');
  assert(await says(O, 'Max has 2 left'), 'F2 what Max still has');
  await shot(O, 'person');
  await pick(O, 'Dishes'); await says(O, 'Dishes');
  assert((await picks(O)).some((x) => x === 'Max did it') && (await picks(O)).some((x) => x === 'I did it'), 'F3 an owner’s choices: ' + (await picks(O)).join(' / '));
  await pick(O, 'Max did it');
  assert(await waitFor(() => st(O, `return [...F.model().items.values()].some((it) => it.fields.title === 'Dishes' && F.doneDays(it.id, a).length === 1);`, mid)) && await says(O, 'Max has 1 left'), 'F4 checked off as Max');
  await pill(O, 'Needs you'); await says(O, 'Feed the dogs');
  assert(/Max/.test(await O.locator('.gd-kicker').innerText()), 'F5 someone else’s late chore comes to an owner, with whose it is');
  await shot(O, 'review-household');
  await cardBtn(O, 'I did it'); await waitFor(async () => /reviewed everything/.test(await O.locator('.gd-done').innerText()));
  // A member's request, answered from the Guide
  await st(M, `await X.sendRequest({ to: a, task: T.getState().tasks.find((t) => t.id === 'walk'), src: 'walk' });`, oid); await syncAll();
  assert(!(await M.locator('.gd-pill', { hasText: 'Needs you' }).count()) || !/Walk the dog/.test((await st(M, `return (await import('./js/guide/data.js')).cards().map((c) => c.ask?.li.textContent || '').join();`))), 'F6 the asker isn’t shown their own waiting request');
  await link(O, '#open/notifs');
  assert(await says(O, 'Walk the dog'), 'F7 a tapped request notice opens it in the Guide');
  await shot(O, 'request');
  await cardBtn(O, 'Accept'); 
  assert(await waitFor(() => st(O, `return [...F.model().asks.values()].every((x) => x.state !== 'open');`)), 'F8 Accept answers it');
  await syncAll();
  // Max hears that Olive fed the dogs, and says thanks
  await link(M, '#guide'); await M.waitForSelector('.gd');
  const dogs = await st(M, `return [...F.model().items.values()].find((it) => it.fields.title === 'Feed the dogs').id;`);
  await link(M, `#open/hhf/${encodeURIComponent(dogs)}/${TODAY}`);
  assert(await says(M, 'Feed the dogs') && /did it for you/.test(await M.locator('.gd-kicker').innerText()), 'F9 “did it for you” is a card');
  await cardBtn(M, 'No need');
  assert(await waitFor(async () => await h1(M) !== 'Feed the dogs'), 'F10 No need clears it');
  assert(!(await M.locator('.gd-pick', { hasText: 'did it' }).count()), 'F11 a member can’t check off as someone else');
  // Adding for someone
  await pill(O, 'Add'); await pick(O, 'A task'); await says(O, 'Who is it for?');
  await shot(O, 'who');
  await pick(O, 'Max'); await O.waitForSelector('.sheet-root.open .assign-field');
  assert(await O.locator(`.sheet-root.open .assign-row[data-aid="${mid}"]`).getAttribute('aria-checked') === 'true' && await O.locator(`.sheet-root.open .assign-row[data-aid="${oid}"]`).getAttribute('aria-checked') === 'false', 'F12 the form opens with Max already picked');
  await O.locator('.sheet-root.open .sheet-head .icon-btn').click(); await waitFor(async () => await O.locator('.sheet-root').count() === 0);
  await pick(O, 'The household'); await O.waitForSelector('.sheet-root.open .assign-field');
  assert(await O.locator('.sheet-root.open #assign-help').getAttribute('aria-checked') === 'true', 'F13 The household starts as a household task');

  // Progress, with a household
  await O.locator('.sheet-root.open .sheet-head .icon-btn').click(); await waitFor(async () => await O.locator('.sheet-root').count() === 0);
  await O.locator('.gd-home').click(); await pick(O, 'check progress');
  assert(await waitFor(async () => { const l = await picks(O); return l.some((x) => x === '2 | House | ▲ 2' || /^2 \| House/.test(x)) && l.includes('1 | Pitched in | 1 by you'); }), 'G1 progress has House and Pitched in: ' + (await picks(O)).join(' / '));
  await shot(O, 'progress-household');
  await pick(O, 'Pitched in'); assert(await waitFor(async () => (await picks(O)).join() === 'You for Max | 1 task'), 'G2 who did it for whom'); await shot(O, 'pitched');
  await pick(O, 'You for Max'); await waitFor(async () => await O.locator('.gd-row').count() === 1);
  assert(/Feed the dogs/.test(await O.locator('.gd-row').innerText()), 'G3 and which task'); await shot(O, 'pitched-pair');
  await O.locator('.gd-row').click(); assert(await waitFor(() => O.locator('.sheet-root.open').count()), 'G4 the task opens');

  assert(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  await browser.close(); await mf.dispose();
})().catch((e) => { console.log('FAIL: crashed: ' + e.stack); process.exitCode = 1; }).finally(() => process.exit());

async function turnOff(p) { await link(p, '#settings/general'); await p.locator('.switch[aria-label="Guide tab"]').click(); await p.waitForTimeout(200); }
