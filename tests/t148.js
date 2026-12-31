const __ROOT = require('path').resolve(__dirname, '..');
// The Guide tab (js/guide/): needs real taps, swipes, sheets and a household. Real Worker in Miniflare (port 8861).
// A: off by default, Settings, launch, Full app. B: check off, undo, Not today. C: the review and its swipe. D: tapped
// notifications. E: add. F: a household: nudge, did it, hand-off question, requests, thanks. G: away. SHOTS=dir saves pictures.
const { chromium } = require('playwright');
const fs = require('fs');
const { everyLook } = require('./guideLooks.js');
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
const looks = []; // what the five looks get wrong on the screens below
const shot = async (p, n) => { looks.push(...await everyLook(p, n)); };
const h1 = (p) => p.evaluate(() => document.querySelector('.gd h1')?.textContent ?? null);
const says = (p, t) => waitFor(async () => (await h1(p)) === t, 4000);
const pick = async (p, t) => { await p.locator(/^(Add|Get help|Move or skip|Did it for)$/.test(t) ? '.gd-tool' : '.gd-pick', { hasText: t }).first().click(); await p.waitForFunction(() => !document.querySelector('.gd-flood:not(.over)')); }; // the flood before the next card
const pill = async (p, t) => { if (t !== 'Cancel' && !(await p.locator('.gd-pill', { hasText: t }).count())) { await p.locator('.gd-home').click(); await says(p, 'What do you need?'); } await p.locator('.gd-pill', { hasText: t }).click(); }; // Full app and Settings are on the first screen only
const topicsOf = async (p) => { const back = p.locator('.gd-tab', { hasText: 'Settings' }); if (await back.count()) await back.click(); else await pill(p, 'Settings'); };
const fromStart = async (p, t) => { await p.locator('.gd-home').click(); await says(p, 'What do you need?'); await pick(p, t); };
const badge = (p) => p.evaluate(() => document.querySelector('.gd-needs')?.textContent ?? null);
const needsMe = async (p) => { await p.locator('.gd-home').click(); await says(p, 'What do you need?'); await p.locator('.gd-needs').click({ timeout: 4000 }); };
const pills = (p) => p.evaluate(() => [...document.querySelectorAll('.gd-pill')].map((b) => b.textContent).join());
const picks = (p) => p.evaluate(() => [...document.querySelectorAll('.gd-pick')].map((b) => b.innerText.slice(0, -(b.querySelector('.gd-face')?.innerText.length || 0) || undefined).trim().replace(/\n/g, ' | ')));
const cardBtn = (p, t) => p.locator('.gd-card button', { hasText: t }).first().click();
const cardHas = async (p, t) => await p.locator('.gd-card button', { hasText: t }).count() > 0;
const toast = (p) => p.evaluate(() => document.querySelector('#toasts')?.textContent ?? '');
const st = (p, src, arg) => p.evaluate(async ([s, a]) => { const T = await import('./js/store.js'), F = await import('./js/family.js'), S = await import('./js/sync.js'), H = await import('./js/household.js'), X = await import('./js/asks.js'); return new Function('T', 'F', 'S', 'H', 'X', 'a', `return (async () => {${s}})()`)(T, F, S, H, X, a); }, [src, arg]);
const link = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash);
// What's on a card scrolls while the card itself stays put, inside the screen and clear of the tabs.
const stays = (p) => p.evaluate(() => {
  const c = document.querySelector('.split > .gd-lead, .gd-scene.one, .gd-card'), s = document.querySelector('.split > .gd-rest') || c, a = c.getBoundingClientRect();
  s.scrollTop = 80; const still = c.getBoundingClientRect().top === a.top; s.scrollTop = 0;
  return still && a.top >= document.querySelector('.gd-tabs').getBoundingClientRect().bottom && s.getBoundingClientRect().bottom <= (document.querySelector('.gd-pills')?.getBoundingClientRect().top ?? innerHeight) + 1;
});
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
  assert(m0.length === 4 && !m0.some((x) => /house|needs me/i.test(x)) && /^Today \| 2 late/.test(m0[0]) && m0[1] === 'Yesterday | 3 to check' && await badge(p) === '2', 'A4 no household: three cards and what was missed, and the number on the name: ' + m0.join(' / '));
  await shot(p, 'home-alone');
  const was = await st(p, `const old = JSON.stringify(T.getState().tasks); T.update((s) => { s.tasks.forEach((t) => { t.date = a; t.time = null; }); }); (await import('./js/ctx.js')).ctx.rerender(); return old;`, TODAY);
  assert(await waitFor(async () => await badge(p) === null), 'A4b nothing needs you: no number');
  await st(p, `T.update((s) => { s.tasks = JSON.parse(a); }); (await import('./js/ctx.js')).ctx.rerender();`, was); await waitFor(async () => await badge(p) === '2');
  await p.goto(APP + '?launch'); await p.waitForSelector('.gd');
  assert(await h1(p) === 'What do you need?', 'A5 a plain launch opens the Guide');
  await pill(p, 'Full app'); await p.waitForSelector('.view-today');
  assert(await p.locator('.nav-item[data-tab="guide"]').isVisible() && await p.locator('.fab').isVisible(), 'A6 Full app shows Today, with a Guide tab to come back');
  await p.locator('.nav-item[data-tab="guide"]').click(); await p.waitForSelector('.gd');
  assert(await pills(p) === 'Full app,Settings', 'A7 only two buttons at the bottom: ' + await pills(p));
  // Settings: six topics (five without a household), each a small screen; changes land in the app's own settings.
  await pill(p, 'Settings');
  assert(await says(p, 'What do you want to change?') && (await picks(p)).join() === 'Look | Color fields,Reminders | Off,My day | Sleep, habits, categories,Workouts | lbs, miles,Account and data | On this device only', 'S1 the topics with what is set now: ' + (await picks(p)).join(' / '));
  const set = (src) => st(p, `return T.getState().settings${src};`);
  const small = (p, t) => p.evaluate((x) => [...document.querySelectorAll('.gd-pick')].find((b) => b.querySelector('span').textContent === x)?.querySelector('small')?.textContent ?? null, t);
  const answer = async (p, t) => { await p.locator('.sheet-root.open button', { hasText: t }).first().click(); await waitFor(async () => await p.locator('.sheet-root').count() === 0); };
  await shot(p, 'settings');
  await pick(p, 'Look'); await says(p, 'How should it look?');
  await pick(p, 'Clock');
  assert(await set('.timeFormat') === '24' && await small(p, 'Clock') === '24-hour', 'S2 a two-way card flips in place'); await pick(p, 'Clock');
  assert(await pills(p) === '', 'K3 neither button past the first screen: ' + await pills(p));
  assert((await picks(p)).map((x) => x.split(' | ')[0]).join() === 'Guide look,Clock,Opens to', 'S4 nothing under Look that only changes the full app: ' + (await picks(p)).join(' / '));
  await topicsOf(p); await pick(p, 'Reminders'); const warn = await set('.habitWarnDefault');
  await pick(p, 'Habit warning'); await answer(p, 'Cancel'); assert(await set('.habitWarnDefault') === warn, 'K4 Cancel in a list of choices keeps the setting');
  await pick(p, 'Habit warning'); await shot(p, 'form-choices'); await answer(p, '30 min before');
  assert(await set('.habitWarnDefault') === 30 && await small(p, 'Habit warning') === '30 min before', 'S3 more choices come up in a sheet'); await st(p, `T.update((s) => { s.settings.habitWarnDefault = a; });`, warn);
  await topicsOf(p); await pick(p, 'My day'); await says(p, 'How should your day work?');
  assert(!(await picks(p)).some((x) => /swipe/i.test(x)), 'S5 nor the swipes, which only Today has');
  await p.locator('.gd-tab', { hasText: 'My day' }).click(); await pick(p, 'Sleep check-in'); await says(p, 'Ask how you slept?');
  assert((await picks(p)).length === 1, 'S6 sleep off: only its switch'); await pick(p, 'Morning check-in'); await waitFor(async () => (await picks(p)).length === 3);
  await pick(p, 'Ask after'); await shot(p, 'form-time'); await p.fill('.sheet-root.open input[type="time"]', '07:30'); await answer(p, 'Save');
  assert(await set('.sleep.askTime') === '07:30' && await small(p, 'Ask after') === '7:30 AM', 'S7 a time is set in its sheet'); await pick(p, 'Morning check-in');
  await link(p, '#settings/today'); await p.waitForSelector('.view-settings'); assert(await p.locator('.head-back').getAttribute('aria-label') === 'Back to Settings', 'S9 a settings page opened the usual way goes back to Settings (from the Guide: H5)');
  assert(await p.locator('.swipe-mock').count() === 1, 'S9b and there the page has everything');
  await link(p, '#guide'); await p.waitForSelector('.gd'); await topicsOf(p); await pick(p, 'Workouts'); await pick(p, 'Weight');
  assert(await set('.weightUnit') === 'kg' && /kg/.test(await small(p, 'Barbell')), 'S10 units flip, the bar with them'); await pick(p, 'Weight');
  await pick(p, 'Records'); await pick(p, '1-rep max'); assert(!(await st(p, `const W = await import('./js/workouts.js'); return W.recordPrefs(T.getState()).strength.includes('1rm');`)), 'S11 a record type turns off'); await pick(p, '1-rep max');
  await topicsOf(p); await pick(p, 'Reminders'); assert((await picks(p)).length === 4 && await p.locator('.gd-say').count() === 1, 'S12 no account: no daily lists, and why reminders are off: ' + (await picks(p)).join(' / ')); await shot(p, 'settings-reminders');
  await topicsOf(p); await p.locator('.gd-next').click(); assert(/^ToozDaily \d/.test(await h1(p)), 'S13 About has the version');
  const guideWords = () => p.evaluate(() => document.querySelector('.view-settings').innerText.match(/.*\bguide\b.*/gi) || []);
  await pick(p, 'Install the app'); assert(await says(p, 'Use your browser’s menu') && await p.locator('.gd').count() === 1, 'S13b how to install stays in the Guide'); await shot(p, 'install');
  await p.evaluate(() => { Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true }); Object.defineProperty(navigator, 'maxTouchPoints', { value: 5, configurable: true }); return import('./js/ctx.js').then((m) => m.ctx.rerender()); });
  assert(await says(p, 'Add it to your Home Screen') && await p.locator('.gd-row').count() === 3, 'S13d on an iPhone or iPad: three steps'); await shot(p, 'install-ios');
  await p.evaluate(() => { delete navigator.platform; delete navigator.maxTouchPoints; });
  const standalone = (on) => p.evaluate((v) => { if (v) Object.defineProperty(navigator, 'standalone', { value: true, configurable: true }); else delete navigator.standalone; }, on);
  const installs = () => p.evaluate(() => /install/i.test(document.querySelector('.view-settings').innerText));
  const full = async (h) => { await link(p, h); await p.waitForSelector('.view-settings'); await sleep(150); return installs(); };
  assert(await full('#settings') && await full('#settings/general') && await p.locator('#set-install').count() === 1, 'S13e in a browser the full Settings offer the install');
  await standalone(true);
  assert(!(await full('#settings')) && !(await full('#settings/general')) && await p.locator('#set-install').count() === 0, 'S13f in the installed app they don’t mention it');
  await link(p, '#guide'); await p.waitForSelector('.gd'); await topicsOf(p); await p.locator('.gd-next').click(); await waitFor(async () => /^ToozDaily/.test(await h1(p)));
  assert(/^ToozDaily \d/.test(await h1(p)) && !(await picks(p)).some((x) => /install/i.test(x)) && (await picks(p)).length === 1, 'S13g nor does About in the Guide: ' + (await picks(p)).join(' / '));
  await standalone(false);
  for (const c of ['', '/general', '/today', '/reminders', '/workouts', '/sleep', '/account', '/data', '/advanced']) { await link(p, '#settings' + c); await sleep(150); const w = await guideWords(); assert(c === '/general' ? w.length === 2 : !w.length, `S13c the full Settings${c} mention the Guide only in its switch: ${w.join(' / ')}`); }
  await link(p, '#guide'); await p.waitForSelector('.gd');
  await topicsOf(p); await pick(p, 'Account and data'); await pick(p, 'Backup');
  const [dl] = await Promise.all([p.waitForEvent('download'), pick(p, 'Save a backup')]); assert(/^toozdaily-backup-/.test(dl.suggestedFilename()), 'S14 a backup saves');
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), pick(p, 'Bring in a backup')]); await fc.setFiles(await dl.path()); await p.waitForSelector('.sheet-root.open .dialog-actions'); await answer(p, 'Add to my data');
  assert(await waitFor(async () => /Backup added/.test(await toast(p))) && await st(p, 'return T.getState().tasks.length;') === 4, 'S15 and comes back in without copies');
  await topicsOf(p); await pick(p, 'Look'); await pick(p, 'Opens to'); await answer(p, 'Today'); await p.waitForSelector('.view-today');
  assert(await p.locator('.nav-item[data-tab="guide"]').count() === 0, 'S16 Opens to Today turns the Guide off'); await p.locator('.toast-action:last-child').click();
  assert(await waitFor(() => p.locator('.gd').count()) && await says(p, 'What do you need?'), 'S17 Undo brings it back');
  // The look: five, chosen only here, kept on this device, and never in the synced settings.
  const look = () => p.evaluate(() => [...document.querySelector('.gd').classList].filter((c) => /^gd-/.test(c) && c !== 'gd-first').join());
  assert(await look() === 'gd-fields', 'L1 Color fields is the default');
  // Color fields: the tapped card's color stays behind the next screen, and no card there has it.
  const paint = () => p.evaluate(() => { const c = (el) => getComputedStyle(el).backgroundColor, gd = document.querySelector('.gd'); return { page: c(gd), body: c(document.body), bar: document.querySelector('meta[name="theme-color"]').content, cards: [...document.querySelectorAll('.gd-pick')].map(c) }; });
  await p.locator('.gd-home').click(); await says(p, 'What do you need?');
  await sleep(500); const c0 = await paint(), addAt = await p.evaluate(() => getComputedStyle(document.querySelector('.gd-tool')).backgroundColor);
  await pick(p, 'Add'); await says(p, 'What are you adding?'); await sleep(500); const c1 = await paint();
  assert(c1.page === addAt && c1.body === c1.page && c1.bar !== c0.bar && !c1.cards.includes(c1.page), 'C10 the tapped color is the next page, up to the status bar, and on none of its cards: ' + JSON.stringify(c1));
  await p.locator('.gd-tab', { hasText: 'Start' }).click(); await says(p, 'What do you need?'); await sleep(500); const c2 = await paint();
  assert(JSON.stringify(c2) === JSON.stringify(c0), 'C11 going back brings the first colors back');
  await pill(p, 'Settings'); await pick(p, 'Look'); await pick(p, 'Guide look');
  assert((await picks(p)).join() === 'Color fields | Bold bands,Bento | Rounded tiles,Editorial | A magazine page,Conversation | It asks, you reply,Orbit | Choices in a circle' && await p.locator('.gd-pick[aria-pressed="true"]').innerText().then((x) => /^Color fields/.test(x)), 'L2 the five looks, the current one marked'); await shot(p, 'look-choice');
  await pick(p, 'Orbit'); assert(await waitFor(async () => await look() === 'gd-orbit') && await says(p, 'What do you need?') && await p.evaluate(() => document.querySelector('meta[name="theme-color"]').content) === '#071a1c', 'L3 a tap changes it at once, the status bar with it, and goes to the start screen');
  await p.goto(APP + '?launch'); await p.waitForSelector('.gd'); assert(await look() === 'gd-orbit' && !/orbit/i.test(await st(p, 'return JSON.stringify(T.getState().settings);')), 'L4 kept on this device, not in the synced settings');
  await pill(p, 'Settings'); await pick(p, 'Look'); await pick(p, 'Guide look'); await pick(p, 'Conversation'); await waitFor(async () => await look() === 'gd-talk'); await sleep(900);
  await p.locator('.gd-home').click(); await p.waitForSelector('.gd-dots', { state: 'detached' }); await pick(p, 'Add');
  const skipped = await p.evaluate(async () => { for (let i = 0; i < 50 && !document.querySelector('.gd-dots'); i++) await new Promise((r) => setTimeout(r, 20)); const was = !!document.querySelector('.gd-dots'); document.querySelector('.gd-pick').click(); return was && !document.querySelector('.gd-dots') && !document.querySelector('.sheet-root'); });
  assert(skipped && await h1(p) === 'What are you adding?', 'L5 a tap during the typing dots only skips them');
  await st(p, "(await import('./js/guide/looks.js')).setGuideLook('fields');"); await p.locator('.gd-home').click(); await says(p, 'What do you need?');
  await link(p, '#today'); await p.waitForSelector('.view-today');
  await p.locator('.nav-item[data-tab="guide"]').click(); await p.waitForSelector('.gd');

  await pick(p, /^Today/); await says(p, 'Which one did you do?');
  const pics = await p.evaluate(async () => { const { taskEmoji } = await import('./js/taskEmoji.js'), all = [...document.querySelectorAll('.gd-pick')]; return all.map((b) => { const m = b.querySelector('.gd-mark'), t = b.querySelector('span').textContent; return m && [t, m.dataset.mark, m.classList.contains('none'), taskEmoji({ title: t }) || '']; }); });
  assert(pics.length && pics.every((x) => x && x[2] === !x[1] && (x[1] === '📖' || x[1] === x[3])), 'A8 every item has its own picture, or an empty circle: ' + JSON.stringify(pics));
  const l0 = await picks(p);
  assert(l0[0] === 'Trash <b>out</b> | Late · 12 AM' && /Call the dentist \| From /.test(l0[1]) && l0.some((x) => x === 'Water | 0 of 3 cups'), 'B1 late, earlier, then the rest; text is escaped: ' + l0.join(' / '));
  assert((await p.locator('.gd-pick small.warn').allInnerTexts()).length === 2, 'B1b an item left from an earlier day has a tag like a late one');
  await shot(p, 'mine'); assert(await waitFor(() => stays(p), 3000), 'B1c the card stays put while its items scroll');
  await pick(p, 'Buy stamps');
  assert(await waitFor(() => st(p, `return T.getState().tasks.find((t) => t.id === 't3').done;`)) && /Done: Buy stamps/.test(await toast(p)), 'B2 one tap checks it off, with Undo');
  await p.locator('.toast-action:last-child').click();
  assert(await waitFor(() => st(p, `return !T.getState().tasks.find((t) => t.id === 't3').done;`)), 'B3 Undo brings it back');
  await pick(p, 'Water');
  assert(await waitFor(async () => (await picks(p)).includes('Water | 1 of 3 cups')), 'B4 a counted habit goes up by one');
  await p.locator('.gd-home').click(); await says(p, 'What do you need?');
  await pick(p, 'Move or skip'); await says(p, 'Which one can’t you do today?');
  await pick(p, 'Buy stamps'); await says(p, 'What should happen to it?');
  assert((await p.locator('.gd-tab').allInnerTexts()).join() === 'Start,Another day,Not today', 'B5 tabs for the cards behind');
  assert(await pills(p) === 'Cancel', 'K1 questions under way: only Cancel at the bottom: ' + await pills(p)); await shot(p, 'cancel-move');
  await pill(p, 'Cancel');
  assert(await says(p, 'Which one can’t you do today?') && await pills(p) === '' && await st(p, `return T.getState().tasks.find((t) => t.id === 't3').date;`) === TODAY, 'K2 Cancel goes back to the list and changes nothing');
  await pick(p, 'Buy stamps'); await says(p, 'What should happen to it?');
  await pick(p, 'Move to tomorrow');
  assert(await waitFor(() => st(p, `return T.getState().tasks.find((t) => t.id === 't3').date === a;`, plus(1))) && await says(p, 'Which one can’t you do today?'), 'B6 moved to tomorrow, back to the card before');
  await pick(p, 'Water'); assert(await says(p, 'Mark Water as missed?') && (await picks(p)).join() === 'Mark as missed' && await pills(p) === 'Cancel', 'B6b a habit has one answer, so it isn’t asked what should happen: ' + (await picks(p)).join()); await shot(p, 'habit-missed');
  await pill(p, 'Cancel'); await says(p, 'Which one can’t you do today?');
  await pick(p, 'Stretch'); await says(p, 'What should happen to it?'); await shot(p, 'move-repeating'); await pick(p, 'Move just this one');
  const mv = p.locator('.sheet-root.open'), t4 = () => st(p, `const s = T.getState(), t = s.tasks.find((x) => x.id === 't4'), c = s.tasks.filter((x) => x.title === t.title && x.id !== 't4'); return [t.recur.type, t.exceptions.includes(a), c.map((x) => x.date + x.recur.type).join()].join();`, TODAY), t4was = await t4();
  await mv.locator('input[type="date"]').fill(TODAY); await mv.locator('.btn.primary').click(); assert(/on that day already/.test(await mv.locator('.form-error').innerText()), 'B6c the same day is refused'); await shot(p, 'move-date');
  await mv.locator('input[type="date"]').fill(plus(2)); await mv.locator('.btn.primary').click();
  assert(await waitFor(async () => await t4() === `${t4was.split(',')[0]},true,${plus(2)}none`) && await says(p, 'Which one can’t you do today?') && !(await picks(p)).some((x) => /^Stretch/.test(x)), 'B6d just this one goes to the new day, the repeat stays: ' + await t4());
  assert(/^Moved “Stretch” from /.test(await toast(p)), 'B6e it says so: ' + await toast(p)); await p.locator('.toast-action:last-child').click(); assert(await waitFor(async () => await t4() === t4was && (await picks(p)).some((x) => /^Stretch/.test(x))), 'B6f one Undo puts both back: ' + await t4());
  await pick(p, 'Stretch'); await pick(p, 'Skip it this time');
  assert(await waitFor(() => st(p, `return T.getState().tasks.find((t) => t.id === 't4').exceptions.includes(a);`, TODAY)), 'B7 a repeating task skips one day');
  await p.locator('.gd-tab', { hasText: 'Start' }).click();
  assert(await says(p, 'What do you need?'), 'B8 a tab steps back');

  await needsMe(p); await p.waitForSelector('.gd-card');
  assert(await h1(p) === 'Trash <b>out</b>' && /1 more after this/.test(await p.locator('.gd-count').innerText()), 'C1 the late task comes first, one card at a time');
  await shot(p, 'review'); assert(await waitFor(() => stays(p), 3000), 'C1b so does a review card');
  const box = await p.locator('.gd-card h1').boundingBox();
  const drag = async (dx) => { await p.mouse.move(box.x + 220, box.y + 10); await p.mouse.down(); await p.mouse.move(box.x + 220 + dx, box.y + 14, { steps: 6 }); await p.mouse.up(); await sleep(400); };
  await drag(-50);
  assert(await h1(p) === 'Trash <b>out</b>', 'C2 a short drag snaps back');
  await drag(-180);
  assert(await h1(p) === 'Call the dentist', 'C3 a swipe sets it aside');
  await cardBtn(p, 'Later');
  assert(await waitFor(async () => /reviewed everything/.test(await p.locator('.gd-done').innerText())), 'C4 then: all reviewed, on the canvas');
  assert(!(await st(p, `return T.getState().tasks.find((t) => t.id === 't2').done;`)), 'C5 setting aside changes nothing');
  await p.locator('.gd-done button').click(); await needsMe(p);
  assert(await says(p, 'Trash <b>out</b>'), 'C6 set-aside cards return at the next review');
  await cardBtn(p, 'Done');
  assert(await says(p, 'Call the dentist'), 'C7 Done brings up the next one');
  await cardBtn(p, 'Look closer'); await p.waitForSelector('.sheet-root.open'); await shot(p, 'form-task-view');
  await p.locator('.sheet-root.open .sheet-head .icon-btn').click();
  assert(await waitFor(async () => await p.locator('.sheet-root').count() === 0) && await h1(p) === 'Call the dentist', 'C8 one tap on X closes it, back on the same card');

  await link(p, `#open/habit/p1/h2/${TODAY}`);
  assert(await says(p, 'Read') && await p.locator('.sheet-root.open').count() === 0, 'D1 a tapped reminder is the first card');
  await cardBtn(p, 'Done'); await waitFor(() => st(p, `return !!T.getState().logs.h2?.[a];`, TODAY));
  await link(p, `#open/task/p1/t3/${plus(1)}`);
  assert(await says(p, 'Buy stamps') && /^Due /.test(await p.locator('.gd-say').innerText()), 'D2 an item for a later day has its own card: ' + await p.locator('.gd-say').innerText());
  await link(p, `#open/habit/p1/h2/${TODAY}`);
  assert(await says(p, 'Read') && await p.locator('.gd-say').innerText() === 'Done', 'D2b a finished one too');
  await pick(p, 'It’s not done yet');
  assert(await waitFor(() => st(p, `return !T.getState().logs.h2?.[a];`, TODAY)), 'D2c and it can be put back');
  await link(p, `#open/day/${TODAY}`); assert(await says(p, 'Which one did you do?') && await p.locator('.day-card').count() === 0, 'D3 the day’s list notice opens your list');
  await link(p, `#open/day/${plus(1)}`); await waitFor(() => p.locator('.gd-next', { hasText: 'Add a task on this day' }).count());
  assert(await p.locator('.gd').count() === 1 && await p.locator('.day-card').count() === 0, 'D4 a later day’s notice opens that day in the Guide');
  await st(p, `T.update((s) => { s.settings.sleep = { ...s.settings.sleep, on: true }; });`);
  await link(p, `#open/journal/p1/sr/${TODAY}`);
  assert(await waitFor(() => p.locator('.sheet-root.open').count()) && await p.locator('.gd').count() === 1, 'D5 the sleep check-in opens over the Guide'); await shot(p, 'form-sleep');
  await p.keyboard.press('Escape'); await waitFor(async () => await p.locator('.sheet-root').count() === 0);
  await st(p, `T.update((s) => { s.settings.sleep.on = false; });`);

  await link(p, '#guide'); await p.waitForSelector('.gd'); await fromStart(p, 'Add'); await says(p, 'What are you adding?');
  await pick(p, 'A task'); await p.waitForSelector('.sheet-root.open input[placeholder^="What do you need"]'); await shot(p, 'form-task');
  await p.fill('.sheet-root.open input[placeholder^="What do you need"]', 'New one'); await p.keyboard.press('Enter');
  await waitFor(async () => await p.locator('.sheet-root').count() === 0);
  for (const [t, n] of [['A habit', 'habit'], ['A workout', 'workout']]) { await pick(p, t); await p.waitForSelector('.sheet-root.open'); await shot(p, 'form-' + n); await p.keyboard.press('Escape'); await waitFor(async () => await p.locator('.sheet-root').count() === 0); }
  assert(await waitFor(() => st(p, `return T.getState().tasks.some((t) => t.title === 'New one' && t.date === a);`, TODAY)), 'E1 without a household, Add opens the form at once');
  await pick(p, 'A task'); await p.waitForSelector('.sheet-root.open'); await p.fill('.sheet-root.open input[placeholder^="What do you need"]', 'Buy milk'); await p.keyboard.press('Enter');
  assert(await waitFor(async () => /^Added: Buy milk/.test(await p.locator('.toast').innerText({ timeout: 500 }))) && await st(p, `return T.getState().tasks.some((t) => t.title === 'Buy milk');`), 'E1b the Guide says what was added'); await shot(p, 'added');
  await p.locator('.toast-action:last-child', { hasText: 'Undo' }).click();
  assert(await waitFor(() => st(p, `const s = T.getState(); return !s.tasks.some((t) => t.title === 'Buy milk') && s.tasks.some((t) => t.title === 'New one');`)), 'E1c Undo takes only that task out');
  await waitFor(async () => await p.locator('.sheet-root').count() === 0); await pick(p, 'A habit'); await p.waitForSelector('.sheet-root.open'); await p.fill('.sheet-root.open input[placeholder^="e.g. Drink"]', 'Floss'); await p.locator('.sheet-root.open .btn.primary', { hasText: 'Create habit' }).click();
  assert(await waitFor(async () => /^Added: Floss/.test(await p.locator('.toast').innerText({ timeout: 500 }))), 'E1d a new habit too');
  await p.locator('.toast-action:last-child', { hasText: 'Undo' }).click(); assert(await waitFor(() => st(p, `return !T.getState().habits.some((x) => x.name === 'Floss');`)), 'E1e and its Undo');
  // Forms take the look only over the Guide.
  const colors = () => p.evaluate(() => { const c = getComputedStyle(document.querySelector('.sheet')); return [c.backgroundColor, c.colorScheme, document.documentElement.dataset.look || ''].join(); });
  const open = async () => { await p.evaluate(async () => (await import('./js/forms.js')).openTaskForm()); await p.waitForSelector('.sheet-root.open'); const c = await colors(); await p.keyboard.press('Escape'); await waitFor(async () => await p.locator('.sheet-root').count() === 0); return c; };
  const overGuide = await open(); await pill(p, 'Full app'); await p.waitForSelector('.view-today'); const overApp = await open();
  assert(overGuide === 'rgb(246, 239, 228),light,fields' && overApp === 'rgb(255, 255, 255),light,', 'L6 a form has the look over the Guide and the theme over the full app: ' + overGuide + ' / ' + overApp);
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
  const M = await openApp(browser, 'pm', 'Max', data({ tasks: [task('walk', 'Walk the dog', { notes: 'Bring the leash' })] }), { api: true });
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
  assert(m1.length === 4 && m1.some((x) => x === 'House | 1 late'), 'F1 with a household: four cards: ' + m1.join(' / '));
  await shot(O, 'home-household');
  const tools = (q) => q.evaluate(() => [...document.querySelectorAll('.gd-tool span')].map((b) => b.firstChild.textContent).join());
  assert(await tools(O) === 'Add,Get help,Did it for someone' && await tools(M) === await tools(O), 'F1a the shortcuts, for owners and members: ' + await tools(O));
  assert(await pills(O) === 'Full app,Settings', 'F1b the same two with a household: ' + await pills(O));
  // Settings with an account and a household; no screen has more than six cards.
  const topics = async (q) => { const out = {}; for (const [t, sub] of [['Look'], ['Reminders'], ['My day'], ['Workouts'], ['Household'], ['Account and data'], ['Account and data', 'Backup'], ['Account and data', 'Server and invites'], ['Account and data', 'Sign out or erase']]) { await topicsOf(q); await says(q, 'What do you want to change?'); await pick(q, t); if (sub) await pick(q, sub); await sleep(60); out[sub || t] = (await picks(q)).map((x) => x.split(' | ')[0]); await shot(q, `set-${q === O ? 'owner' : 'member'}-${sub || t}`); } return out; };
  await pill(O, 'Settings'); assert((await picks(O)).length === 6 && (await picks(O)).some((x) => x === 'Household | 2 people'), 'H1 all six topics: ' + (await picks(O)).join(' / ')); await shot(O, 'settings-household');
  const own = await topics(O), mem = await topics(M);
  assert([...Object.values(own), ...Object.values(mem)].every((l) => l.length >= 2 && l.length <= 6), 'H2 two to six cards on each: ' + JSON.stringify(own));
  assert(own.Household.includes('Someone’s away') && !mem.Household.includes('Someone’s away') && mem.Household.includes('I’ll be away'), 'H3 owners and members get their own household cards: ' + mem.Household.join());
  await topicsOf(O); await pick(O, 'Household'); await pick(O, 'This household'); await waitFor(async () => (await picks(O)).some((x) => x === 'Owners can nudge me | On')); await pick(O, 'Owners can nudge me');
  assert(await waitFor(() => st(O, `const W = await import('./js/watch.js'); return (await W.whoWatches()).muteNudges;`)) && await waitFor(async () => (await picks(O)).some((x) => x === 'Owners can nudge me | Off')), 'H4 the nudge switch reaches the server'); await pick(O, 'Owners can nudge me'); await waitFor(async () => (await picks(O)).some((x) => x === 'Owners can nudge me | On'));
  await O.locator('.gd-tab', { hasText: 'Household' }).first().click(); await pick(O, 'What I hear about'); assert(await says(O, 'Which ones do you want to hear about?'), 'H5 owners choose what they hear about here too');
  await topicsOf(M); await pick(M, 'Household'); await pick(M, 'What I hear about'); await says(M, 'Which ones do you want to hear about?'); await shot(M, 'hear');
  const kinds = async () => (await picks(M)).join(' / '); assert(/^One-time \| None of \d$/.test(await kinds()), 'H7 household tasks to hear about, by kind: ' + await kinds()); await pick(M, 'One-time'); await shot(M, 'hear-list');
  await M.locator('.gd-row', { hasText: 'Feed the dogs' }).click(); await says(M, 'Feed the dogs'); await shot(M, 'hear-item'); await pick(M, 'Done'); await waitFor(async () => (await picks(M)).includes('Done | On')); await pick(M, 'Late');
  assert(await waitFor(async () => await kinds() === 'Done | On / Late | On') && await st(M, `const { householdFollows } = await import('./js/myReminders.js'); return householdFollows()[0].list.find((x) => x.title === 'Feed the dogs').kinds.join();`) === 'done,pastdue', 'H8 done and late turn on for one task'); await pick(M, 'Late'); await waitFor(async () => (await picks(M)).includes('Late | Off')); await pick(M, 'Done'); await waitFor(async () => (await picks(M)).includes('Done | Off')); await M.locator('.gd-tab', { hasText: 'I hear about' }).click();
  assert(await waitFor(async () => /None of/.test(await kinds())), 'H9 and off again');
  await topicsOf(O); await pick(O, 'Reminders'); await pick(O, 'Morning list'); await answer(O, 'Save');
  assert(await st(O, `return T.getState().settings.dayLists.am;`) === '06:00' && (await picks(O)).some((x) => x === 'Morning list | 6 AM'), 'H6 the morning list has its time'); await pick(O, 'Morning list'); await answer(O, 'Turn off');
  await O.locator('.gd-home').click(); await M.locator('.gd-home').click(); await says(O, 'What do you need?');
  await pick(O, /^House/); await says(O, 'Who are you checking on?');
  assert((await picks(O)).join() === 'Max | 1 late' && (await O.locator('.gd-tool').allInnerTexts()).map((x) => x.split('\n')[0]).join() === 'Today’s household tasks,Needs attention,Someone’s away', 'F1b only people are cards; the rest are shortcuts: ' + (await picks(O)).join()); await shot(O, 'house');
  await O.locator('.gd-tool', { hasText: 'Needs attention' }).click(); assert(await says(O, 'Feed the dogs') && /Max/.test(await O.locator('.gd-kicker').innerText()), 'F1c everyone’s late cards, with whose each is');
  await cardBtn(O, 'Later'); await O.locator('.gd-done button', { hasText: 'Back to House' }).click(); assert(await says(O, 'Who are you checking on?'), 'F1d and back to House');
  await st(O, `F.model().people.get(a).avatar = { type: 'photo', data: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' }; (await import('./js/ctx.js')).ctx.rerender();`, mid);
  await O.locator('.gd-pick .gd-face img').click({ timeout: 3000 });
  assert(await waitFor(async () => /^Max has 3 left/.test(await h1(O))) && !(await O.locator('.avatar-viewer').count()), 'F2 what Max still has, also from a tap on Max’s photo: ' + await h1(O) + ' / ' + (await picks(O)).join(' / '));
  assert(await O.locator('.gd-lead > .gd-face').count() === 1 && await O.locator('.gd-pick .gd-face').count() === 0, 'F2b Max’s picture is by the title, not on every item');
  await shot(O, 'person');
  await pick(O, 'Dishes'); await says(O, 'Dishes');
  assert((await picks(O)).join().includes('Mark complete') && !/did it/.test((await picks(O)).join()), 'F3 an owner’s choices: ' + (await picks(O)).join(' / '));
  await pick(O, 'Mark complete'); assert(await says(O, 'Who did it?') && (await picks(O)).join() === 'Me,Max' && await pills(O) === 'Cancel', 'F3a Mark complete asks who did it: ' + (await picks(O)).join()); await shot(O, 'who-did-it');
  await pill(O, 'Cancel'); assert(await says(O, 'Dishes'), 'F3a2 Cancel goes back to the task'); await pick(O, 'Mark complete'); await says(O, 'Who did it?');
  await pick(O, 'Max'); assert(await waitFor(async () => /Max did it/i.test(await O.evaluate(() => document.querySelector('.gd-cheer')?.textContent ?? '')), 3000), 'F3b the big moment says who did it');
  assert(await waitFor(() => st(O, `return [...F.model().items.values()].some((it) => it.fields.title === 'Dishes' && F.doneDays(it.id, a).length === 1);`, mid)) && await says(O, 'Max has 2 left'), 'F4 checked off as Max: ' + await h1(O));
  assert(await O.locator('.gd-needs').count() === 0, 'F5a someone else’s late chore isn’t in the number on the name');
  await O.locator('.gd-tool', { hasText: 'Needs attention' }).click(); await says(O, 'Feed the dogs');
  assert(/Max/.test(await O.locator('.gd-kicker').innerText()), 'F5 someone else’s late chore comes to an owner, with whose it is');
  await shot(O, 'review-household');
  await cardBtn(O, 'Mark complete'); assert(await says(O, 'Who did it?'), 'F5c a late card asks too'); await pick(O, 'Me'); await waitFor(async () => /reviewed everything/.test(await O.locator('.gd-done').innerText()));
  await O.locator('.gd-done button', { hasText: 'Back to Max' }).click(); assert(await says(O, 'Max has 1 left') && !(await O.locator('.gd-tool', { hasText: 'Needs attention' }).count()), 'F5b back on Max’s day, with nothing late left: ' + await h1(O) + ' / ' + (await picks(O)).join(' / '));
  // A member's request, answered from the Guide
  await st(M, `await X.sendRequest({ to: a, task: T.getState().tasks.find((t) => t.id === 'walk'), src: 'walk' });`, oid); await syncAll();
  assert(!/Walk the dog/.test((await st(M, `return (await import('./js/guide/data.js')).cards().map((c) => c.ask?.li.textContent || '').join();`))), 'F6 the asker isn’t shown their own waiting request');
  await link(O, '#open/notifs');
  assert(await says(O, 'Walk the dog'), 'F7 a tapped request notice opens it in the Guide');
  await shot(O, 'request');
  assert(/Bring the leash/.test(await O.locator('.gd-card').innerText()), 'F7b with the task’s own notes');
  // What a sync brings in meanwhile waits its turn.
  await st(O, `const N = await import('./js/notifyLog.js'); await N.recordNotification({ title: 'Max: Lifesaver!', body: 'Thanks for Water plants', tag: 'thanks:' + 'n'.repeat(22) }); await N.flushNotifications();`);
  await waitFor(async () => /1 more/.test(await O.locator('.gd-count').innerText()));
  assert(await h1(O) === 'Walk the dog', 'F7c the card being read stays on top');
  await cardBtn(O, 'I’ll do it'); 
  assert(await waitFor(() => st(O, `return [...F.model().asks.values()].every((x) => x.state !== 'open');`)), 'F8 I’ll do it answers it');
  assert(await says(O, 'Lifesaver!') && await O.locator('.gd-kicker').innerText() === 'Max thanked you' && /^Thanks for Water plants · today/.test(await O.locator('.gd-say').innerText()), 'F8c the next card: a thank-you note, with who and what for');
  await shot(O, 'note');
  await cardBtn(O, 'OK'); assert(await waitFor(async () => /reviewed everything/.test(await O.locator('.gd-done').innerText())), 'F8d OK puts it away, and that was all');
  assert(await st(O, `return (await import('./js/guide/data.js')).unreadNotes().length;`) === 0, 'F8e it stays away');
  await syncAll();
  await link(M, '#guide'); await M.waitForSelector('.gd'); await link(M, '#open/notifs');
  assert(await waitFor(async () => /said yes/.test(await M.locator('.gd-kicker, .gd-card').first().innerText())), 'F8a the answer to a request is a card');
  await cardBtn(M, 'OK'); await waitFor(() => st(M, `return !(await import('./js/guide/index.js')).hasRequests();`)); await link(M, '#open/notifs');
  assert(await waitFor(() => M.locator('.sheet-root.open #notif-list').count()) && await M.locator('.gd').count() === 1, 'F8b news with no request to answer: the notification list, over the Guide'); await shot(M, 'form-notifications');
  await M.keyboard.press('Escape'); await waitFor(async () => await M.locator('.sheet-root').count() === 0);
  // Max hears that Olive fed the dogs, and says thanks
  await link(M, '#guide'); await M.waitForSelector('.gd');
  const dogs = await st(M, `return [...F.model().items.values()].find((it) => it.fields.title === 'Feed the dogs').id;`);
  await link(M, `#open/hhf/${encodeURIComponent(dogs)}/${TODAY}`);
  assert(await says(M, 'Feed the dogs') && /did it for you/.test(await M.locator('.gd-kicker').innerText()), 'F9 “did it for you” is a card');
  await shot(M, 'thanks');
  await cardBtn(M, 'Write a message'); await M.waitForSelector('.sheet-root.open .thanks-input'); await shot(M, 'form-thanks');
  await M.locator('.thanks-skip').click(); await waitFor(async () => await M.locator('.sheet-root').count() === 0);
  assert(await h1(M) === 'Feed the dogs', 'F9b Not now in the message form keeps the card');
  await cardBtn(M, 'No need');
  assert(await waitFor(async () => await h1(M) !== 'Feed the dogs'), 'F10 No need clears it');
  assert(!(await M.locator('.gd-pick', { hasText: 'did it' }).count()), 'F11 a member can’t check off as someone else');
  // Finished items and other people's own items have cards of their own
  await link(O, `#open/hhf/${encodeURIComponent(dogs)}/${TODAY}`);
  assert(await says(O, 'Feed the dogs') && /^You did it/.test(await O.locator('.gd-say').first().innerText()), 'F14 a finished household item: ' + await O.locator('.gd-say').first().innerText());
  await shot(O, 'news-done');
  await link(O, `#open/hh/${mid}/pm/task/walk/${TODAY}`);
  assert(await waitFor(async () => (await h1(O)) === 'Walk the dog') && await O.locator('.gd-kicker').innerText() === 'Max’s own task', 'F15 someone else’s own task: ' + await h1(O));
  await shot(O, 'news-theirs');
  assert((await picks(O)).some((x) => /^Open Max’s day/.test(x)), 'F16 with a way to their day: ' + (await picks(O)).join(' / '));
  await link(O, `#open/hh/${oid}/po/task/own1/${TODAY}`);
  assert(await says(O, 'Pay the bill') && await O.locator('.gd').count() === 1, 'F17 a household link to one’s own item stays in the Guide');
  // Adding for someone
  const formGone = () => waitFor(async () => await O.locator('.sheet-root').count() === 0);
  await fromStart(O, 'Add'); await pick(O, 'A task'); await says(O, 'Who is it for?');
  await shot(O, 'who');
  await pick(O, 'Max'); await O.waitForSelector('.sheet-root.open .assign-field'); await shot(O, 'form-task-household');
  assert(await O.locator(`.sheet-root.open .assign-row[data-aid="${mid}"]`).getAttribute('aria-checked') === 'true' && await O.locator(`.sheet-root.open .assign-row[data-aid="${oid}"]`).getAttribute('aria-checked') === 'false', 'F12 the form opens with Max already picked');
  await O.locator('.sheet-root.open .sheet-head .icon-btn').click(); await waitFor(async () => await O.locator('.sheet-root').count() === 0);
  await pick(O, 'The household'); await O.waitForSelector('.sheet-root.open .assign-field');
  assert(await O.locator('.sheet-root.open #assign-help').getAttribute('aria-checked') === 'true', 'F13 The household starts as a household task');

  await O.locator('.sheet-root.open .sheet-cancel').click(); await formGone();
  assert(await says(O, 'Who is it for?') && await pills(O) === 'Cancel', 'K5 Cancel in the form goes back to the question before it');
  await pill(O, 'Cancel'); assert(await says(O, 'What are you adding?'), 'K6 and Cancel there to what to add');
  await pick(O, 'A habit'); await pick(O, 'Me'); await O.fill('.sheet-root.open input[placeholder^="e.g. Drink"]', 'Floss'); await answer(O, 'Create habit'); await formGone();
  assert(await says(O, 'What are you adding?') && await st(O, `return T.getState().habits.some((x) => x.name === 'Floss') || [...F.model().items.values()].some((x) => x.fields.name === 'Floss');`), 'K7 once it is added, no Cancel is left behind');
  await pick(O, 'A task'); await pick(O, 'Max'); await O.fill('.sheet-root.open input[placeholder^="What do you need"]', 'Rake leaves'); await O.keyboard.press('Enter'); await formGone();
  const rake = () => st(O, `return [...F.model().items.values()].some((x) => x.fields.title === 'Rake leaves');`);
  assert(await waitFor(async () => /^Added: Rake leaves/.test(await O.locator('.toast').innerText({ timeout: 500 }))) && await rake(), 'K8 a task for someone else is confirmed the same way');
  await O.locator('.toast-action:last-child', { hasText: 'Undo' }).click(); assert(await waitFor(async () => !(await rake())) && !(await O.locator('.toast', { hasText: 'Deleted' }).count()), 'K9 its Undo takes it back without another message');
  assert(await says(O, 'What are you adding?'), 'K10 and the Guide stays where it was');

  // Progress, with a household
  await O.locator('.gd-home').click(); await pick(O, /^Progress/);
  assert(await waitFor(async () => { const l = await picks(O); return l.some((x) => x === '2 | House | ▲ 2' || /^2 \| House/.test(x)) && l.includes('1 | Pitched in | 1 by you'); }), 'P1 progress has House and Pitched in: ' + (await picks(O)).join(' / '));
  await shot(O, 'progress-household');
  await pick(O, 'Pitched in');
  assert(await waitFor(async () => (await picks(O)).join() === 'You | Did 1 for others | Others did 0,Max | Did 0 for others | Others did 1'), 'P2 one card per person, with both numbers: ' + (await picks(O)).join(' / ')); await shot(O, 'pitched');
  await pick(O, 'Max'); assert(await waitFor(async () => (await picks(O)).join() === 'Feed the dogs | Others did it once'), 'P2b Max’s card lists tasks: ' + (await picks(O)).join(' / ')); await shot(O, 'pitched-max');
  await O.locator('.gd-tab', { hasText: 'Pitched in' }).click(); await waitFor(async () => (await picks(O)).length === 2);
  await pick(O, 'You'); assert(await waitFor(async () => (await picks(O)).join() === 'Feed the dogs | You did it once'), 'P2c your card lists tasks: ' + (await picks(O)).join(' / '));
  await pick(O, 'Feed the dogs'); await waitFor(async () => await O.locator('.gd-row').count() === 1);
  assert(await O.locator('.gd-group').innerText({ timeout: 500 }) === 'You for Max: once', 'P3 the task shows who did it for whom, and how often'); await shot(O, 'pitched-task');
  await O.locator('.gd-row').click(); assert(await waitFor(() => O.locator('.sheet-root.open').count()), 'P4 the task opens'); await shot(O, 'form-details');
  await O.locator('.sheet-root.open .sheet-head .icon-btn').click(); await waitFor(async () => await O.locator('.sheet-root').count() === 0);
  const more = (t) => O.locator('.gd-tool', { hasText: t }).click(), rows = () => O.evaluate(() => [...document.querySelectorAll('.gd-row')].map((b) => b.innerText.slice(0, -(b.querySelector('.gd-face')?.innerText.length || 0) || undefined).trim().replace(/\n+/g, ' | ')));
  await O.locator('.gd-tab', { hasText: 'Pitched in' }).click(); await more('Who covered'); await says(O, 'Who covered for whom');
  assert((await rows()).join() === 'You for Max | once', 'P5 who covered for whom: ' + (await rows()).join(' / ')); await shot(O, 'covers');
  await O.locator('.gd-tab', { hasText: 'Progress' }).click(); await pick(O, 'House'); await more('Task by task'); await says(O, 'Who did each task');
  assert((await rows()).some((x) => x === 'Feed the dogs | You 1 | 1'), 'P6 every household task with who did it: ' + (await rows()).join(' / ')); await shot(O, 'house-tasks');
  await O.locator('.gd-row', { hasText: 'Feed the dogs' }).click(); await says(O, 'Feed the dogs');
  assert((await rows()).includes('You | once') && (await rows()).includes('Done by you | once') && (await O.locator('.gd-group').allInnerTexts()).join() === 'Who did it,Max’s turns', 'P7 one task: who did it and whose turns: ' + (await rows()).join(' / ')); await shot(O, 'house-task');
  await more('Open the task'); assert(await waitFor(() => O.locator('.sheet-root.open').count()), 'P8 and it opens');
  await O.locator('.sheet-root.open .sheet-head .icon-btn').click(); await waitFor(async () => await O.locator('.sheet-root').count() === 0);
  await st(M, `T.update((s) => { s.habits.push(a); s.logs[a.id] = { [a.createdAt]: 1 }; });`, habit('hx', 'Piano', { type: 'check' })); await syncAll();
  await O.locator('.gd-tab', { hasText: 'House' }).click(); await pick(O, 'Max'); await more('Max’s own habits');
  assert(await waitFor(async () => (await rows()).some((x) => /^Piano \|/.test(x)) && (await rows()).some((x) => /^Missed/.test(x))), 'P9 an owner sees another person’s habits and tasks: ' + await h1(O) + ' / ' + (await rows()).join(' / ')); await shot(O, 'theirs');
  await st(M, `T.update((s) => { s.habits = s.habits.filter((x) => x.id !== 'hx'); delete s.logs.hx; });`);
  await O.locator('.gd-home').click();
  // One tap sends a reply; a tapped thank-you opens its card, also when the history gets it a moment later.
  await st(O, `await F.saveItem({ kind: 'task', data: a[0], who: [a[1]], mode: 'anyone', hh: true, also: null });`, [fields('Sweep'), mid]);
  const sweep = await st(O, `const e = [...F.dayEntries(a).mine, ...F.dayEntries(a).group].find((x) => x.item.title === 'Sweep'); await F.setCount(e, 1); return e.id;`, TODAY); await syncAll();
  await needsMe(M); assert(await says(M, 'Sweep'), 'F10b the next “did it for you”');
  await cardBtn(M, 'You’re the best'); assert(await waitFor(async () => /^Thanks sent to /.test(await toast(M))) && await h1(M) !== 'Sweep', 'F10c one tap sends that reply: ' + await toast(M));
  const sweepLink = `#open/hhf/${encodeURIComponent(sweep)}/${TODAY}`;
  await st(O, `const N = await import('./js/notifyLog.js'); await N.recordNotification({ title: 'Max: You’re the best', body: 'Thanks for Sweep', url: a, tag: 'thanks:' + 's'.repeat(22) });`, sweepLink);
  await link(O, sweepLink); assert(await says(O, 'You’re the best'), 'F10d a tapped thank-you opens its card: ' + await h1(O));
  await cardBtn(O, 'Look closer'); assert(await waitFor(() => O.locator('.sheet-root.open').count()), 'F10e Look closer opens the task'); await O.keyboard.press('Escape'); await waitFor(async () => await O.locator('.sheet-root').count() === 0);
  await cardBtn(O, 'OK');
  // The task's own sheet asks too, and an Everyone item marks the share of whoever is picked
  await st(O, `for (const [d, mode, who] of a) await F.saveItem({ kind: 'task', data: d, who, mode, hh: mode !== 'everyone', also: null });`, [[fields('Mop'), 'anyone', [mid]], [fields('Make beds'), 'everyone', [oid, mid]]]);
  const idOf = (t) => st(O, `return [...F.model().items.values()].find((it) => it.fields.title === a).id;`, t), by = (id) => st(O, `return F.doersOf(F.entryById(a[0], a[1])).map((d) => d.by).join();`, [id, TODAY]);
  const mop = await idOf('Mop'), beds = await idOf('Make beds');
  await st(O, `(await import('./js/familyDetails.js')).openFamilyDetails(F.entryById(a[0], a[1]));`, [mop, TODAY]);
  await O.locator('#fd-complete').click(); await O.locator('.sheet.dialog .btn', { hasText: 'Max' }).click();
  assert(await waitFor(async () => await by(mop) === mid), 'W1 the task’s sheet: Mark complete, Max did it');
  await O.locator('.toast-action:last-child').last().click(); assert(await waitFor(async () => await by(mop) === ''), 'W2 Undo takes it back');
  await link(O, `#open/hhf/${encodeURIComponent(mop)}/${TODAY}`); await says(O, 'Mop'); await cardBtn(O, 'Mark complete'); await says(O, 'Who did it?'); await pick(O, 'Max');
  assert(await waitFor(async () => await by(mop) === mid), 'W3 a tapped notification’s card does too');
  await fromStart(O, /^House/); await pick(O, 'Max'); await pick(O, 'Make beds'); await pick(O, 'Mark complete'); await says(O, 'Who did it?'); await pick(O, 'Me');
  assert(await waitFor(() => st(O, `const e = F.entryById(a[0], a[1]), d = F.doersOf(e); return !e.done && d.length === 1 && d[0].aid === a[2] && d[0].by === a[3];`, [beds, TODAY, mid, oid])), 'W4 an Everyone task on Max’s card: Max’s share, done by you, yours still open');
  await st(O, `await F.setCount(F.entryById(a[0], a[1]), 1);`, [beds, TODAY]); await syncAll();
  // Opened cold from a notification, before (or without) an answer from the server: Nudge is there at once
  await st(O, `await F.saveItem({ kind: 'task', data: a[0], who: [a[1]], mode: 'only', also: null });`, [fields('Bands in', '00:00'), mid]); await syncAll();
  const bands = await idOf('Bands in'), down = (r) => r.abort();
  await O.route('**/api/health', down);
  await O.evaluate((x) => { history.replaceState(null, '', x); location.reload(); }, `#open/hhf/${encodeURIComponent(bands)}/${TODAY}`);
  assert(await says(O, 'Bands in') && (await O.locator('.gd-card .gd-btns button').allInnerTexts()).join() === 'Nudge,Mark complete,Give it to someone else,Look closer,Later', 'W5 a card from a cold start has Nudge: ' + (await O.locator('.gd-card .gd-btns button').allInnerTexts()).join());
  await sleep(3000); assert(await cardHas(O, 'Nudge'), 'W6 and keeps it while the server can’t be reached');
  await O.unroute('**/api/health', down); await st(O, `await F.setCount(F.entryById(a[0], a[1]), 1);`, [bands, TODAY]); await syncAll();
  // Someone's away: who, until when, what they can still do, then the rest
  await st(M, `T.update((s) => { s.tasks.push(...a); });`, [task('online', 'Pay rent online', { date: plus(1) }), task('yoga', 'Yoga', { recur: { type: 'daily', days: [], interval: 2 } }), task('book', 'Return the book', { date: plus(1) })]);
  await st(O, `await F.saveItem({ kind: 'task', data: a[0], who: [a[1]], mode: 'anyone', hh: true, also: null });`, [{ ...fields('Vacuum'), recur: { type: 'daily', days: [], interval: 2 } }, mid]);
  await syncAll();
  await fromStart(O, /^House/); await O.locator('.gd-tool', { hasText: 'Someone’s away' }).click(); await says(O, 'Who’s away?');
  assert((await picks(O)).join() === 'Max', 'G1 only the others are listed: ' + (await picks(O)).join());
  await pick(O, 'Max'); await says(O, 'Away until when?'); await shot(O, 'away-until');
  await pick(O, 'Through tomorrow');
  assert(await says(O, 'Which can Max still do?') && await waitFor(async () => (await picks(O)).length === 4) && !(await picks(O)).some((x) => /Dishes|Feed/.test(x)), 'G2 Max’s tasks on those days: ' + (await picks(O)).join(' / '));
  await pick(O, 'Pay rent online');
  assert(await waitFor(async () => (await picks(O)).some((x) => x === 'Pay rent online | Can still do it')), 'G3 a tap marks one Max can still do');
  await shot(O, 'away-still');
  await O.locator('.gd-next').click(); await O.waitForFunction(() => /^What about the other/.test(document.querySelector('.gd h1')?.textContent));
  await shot(O, 'away-rest'); assert(await waitFor(() => stays(O), 3000), 'G3b with more tabs than fit, too');
  await pick(O, 'I’ll do them');
  assert(await waitFor(async () => /doesn’t work for every/.test(await O.locator('.gd-kicker').innerText())), 'G4 a household task that can’t be given is asked about again');
  assert(!(await st(O, `return F.model().away?.has(a) || false;`, mid)), 'G5 nothing is saved before the last answer');
  await pick(O, 'Skip');
  assert(await waitFor(() => st(O, `const x = F.model().away?.get(a[0]); return x?.end === a[1] && x.by === a[2];`, [mid, plus(1), oid])) && await says(O, 'Who are you checking on?'), 'G6 saved, back at House');
  assert((await picks(O)).some((x) => /^Max \| Away/.test(x)), 'G7 House shows Max is away: ' + (await picks(O)).join(' / '));
  await syncAll();
  const mine = await st(M, `return Object.fromEntries(T.getState().tasks.map((t) => [t.id, { date: t.date, ex: t.exceptions }]));`);
  assert(mine.online?.date === plus(1), 'G8 the task Max can still do stays put');
  const given = await st(O, `return [...F.model().asks.values()].filter((x) => x.from === a[0] && x.to === a[1]).map((x) => x.task.title);`, [mid, oid]);
  assert(given.includes('Return the book') && given.includes('Yoga') && !given.includes('Pay rent online'), 'G9 the others went to the owner: ' + given.join());
  await O.locator('.gd-tool', { hasText: 'Someone’s away' }).click(); await says(O, 'Who’s away?'); await pick(O, 'Max'); await says(O, 'Is Max back?'); await pick(O, 'Max is back');
  assert(await waitFor(async () => (await says(O, 'Who’s away?')) && (await picks(O)).join() === 'Max'), 'G10 back again');
  await syncAll();

  await pick(O, 'Max'); await pick(O, 'Other days'); await O.locator('.sheet-root.open .sheet-cancel').click(); await formGone(); await says(O, 'Away until when?');
  await pick(O, 'Through tomorrow'); await waitFor(async () => (await picks(O)).length > 1); await O.locator('.gd-next').click(); await O.waitForFunction(() => /^What about/.test(document.querySelector('.gd h1')?.textContent));
  await pill(O, 'Cancel');
  assert(await says(O, 'Who’s away?') && !(await st(O, `return !!(await import('./js/away.js')).awayOf(a);`, mid)) && await pills(O) === '', 'K8 Cancel drops all the away questions at once, back to who, nothing saved: ' + await h1(O) + ' / ' + await pills(O));

  // A member's own days: hand-offs wait for an owner
  await st(M, `T.update((s) => { s.tasks.push(a); });`, task('mail', 'Mail the box', { date: plus(1) }));
  await M.locator('.gd-home').click(); await says(M, 'What do you need?');
  await pick(M, /^House/); await says(M, 'Who are you checking on?');
  assert(!(await picks(M)).some((x) => /away/i.test(x)), 'G11 members can’t set others as away');
  await M.locator('.gd-home').click(); await st(M, `T.update((s) => { s.tasks.push(a); });`, task('fold', 'Fold laundry', { recur: { type: 'daily', days: [], interval: 2 } })); await pick(M, 'Get help'); await says(M, 'What do you need help with?'); assert((await picks(M)).map((x) => x.split(' | ')[0]).join() === 'Hand off one task,I’ll be away,Do it another day', 'N1 three ways to get help: ' + (await picks(M)).join(' / ')); await shot(M, 'help');
  await pick(M, 'Hand off one task'); await says(M, 'Which one do you want to hand off?'); await shot(M, 'hand-off'); const mineNow = (await picks(M)).map((x) => x.split(' | ')[0]);
  assert(mineNow.includes('Fold laundry') && !mineNow.some((x) => /Water plants/.test(x)), 'N2 what Max can hand off: ' + mineNow.join()); await pick(M, 'Fold laundry'); await M.waitForSelector('.sheet-root.open #handoff-how'); assert(await M.locator('#handoff-how').inputValue() === 'one', 'N3 a repeating task starts at just one day'); await M.locator('.sheet-root.open .sheet-cancel').click(); await waitFor(async () => await M.locator('.sheet-root').count() === 0);
  await M.locator('.gd-tab', { hasText: 'Help' }).click(); await pick(M, 'Do it another day'); await says(M, 'Which one can’t you do today?'); await pick(M, 'Fold laundry'); assert((await picks(M)).some((x) => /^Skip it this time/.test(x)) && (await picks(M)).some((x) => /^Mark as missed/.test(x)), 'N4 skipping and missed are behind the third'); await M.locator('.gd-pill', { hasText: 'Cancel' }).click(); await M.locator('.gd-tab', { hasText: 'Help' }).click(); await pick(M, 'I’ll be away'); await says(M, 'Away until when?');
  await pick(M, 'Other days'); await M.waitForSelector('#gd-to'); await shot(M, 'form-dates'); await M.fill('#gd-to', plus(3)); await M.locator('.sheet-root.open .btn.primary').click();
  await says(M, 'Which can you still do?'); await waitFor(async () => (await picks(M)).some((x) => /Mail the box/.test(x)));
  for (const t of (await picks(M)).map((x) => x.split(' | ')[0]).filter((x) => x !== 'Mail the box')) await pick(M, t);
  await M.locator('.gd-next').click(); await says(M, 'What about Mail the box?');
  const mo = await picks(M);
  assert(mo.length === 3 && !mo.some((x) => /grabs|Anyone/.test(x)) && mo.includes('Ask an owner'), 'G12 a member’s choices: ' + mo.join(' / '));
  await shot(M, 'away-member');
  await pick(M, 'Give to');
  assert(await waitFor(() => st(M, `return F.model().away?.get(a)?.by === null;`, mid)) && await says(M, 'What do you need?'), 'G13 saved, back at the start');
  await syncAll();
  assert(await st(O, `return [...F.model().asks.values()].some((x) => x.task.title === 'Mail the box' && x.state === 'open');`), 'G14 the hand-off waits for the owner');

  // A household item missed yesterday is checked off for that day.
  await st(O, `await F.saveItem({ kind: 'task', data: a[0], who: [a[1]], mode: 'anyone', hh: true, also: null });`, [{ ...fields('Fold laundry'), date: plus(-1) }, oid]);
  await O.locator('.gd-home').click(); await says(O, 'What do you need?'); await pick(O, /^Yesterday/); await waitFor(async () => (await picks(O)).some((x) => /^Fold laundry/.test(x))); await pick(O, 'Fold laundry'); await O.locator('.when-pick', { hasText: 'Yesterday' }).click();
  assert(await waitFor(() => st(O, `return F.dayEntries(a).mine.find((e) => e.item.title === 'Fold laundry')?.done;`, plus(-1))), 'Y1 a household item counts for yesterday'); await waitFor(async () => (await picks(O)).some((x) => /^Fold laundry \| Done/.test(x))); await pick(O, 'Fold laundry');
  assert(await waitFor(() => st(O, `return F.dayEntries(a).mine.find((e) => e.item.title === 'Fold laundry')?.done === false;`, plus(-1))), 'Y2 and a second tap takes it back');
  assert(looks.length === 0, 'every screen fits in all five looks:\n' + looks.join('\n'));
  assert(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  await browser.close(); await mf.dispose();
})().catch((e) => { console.log('FAIL: crashed: ' + e.stack); process.exitCode = 1; }).finally(() => process.exit());

async function turnOff(p) { await link(p, '#settings/general'); await p.locator('.switch[aria-label="Guide tab"]').click(); await p.waitForTimeout(200); }
