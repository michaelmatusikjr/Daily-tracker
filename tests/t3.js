// Merged suite (BACKLOG #111): t3 + t5 + t6. Core Today flows. Each part below is the original file, run one after the other in this process.
(async () => {
// ================= from t3.js =================
{ try {
const { chromium } = require('./testprep');
const SP = __dirname;
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
await (async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true });
  const p = await ctx.newPage();
  const errs = [];
  p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ': ' + m.text()); });
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('dialog', (d) => { errs.push('DIALOG: ' + d.message()); d.dismiss(); });
  // Seed a past overdue task
  await p.goto('http://127.0.0.1:8080/');
  await p.evaluate(() => localStorage.setItem((localStorage.getItem('dailyTracker:profiles') ? 'dailyTracker:data:' + JSON.parse(localStorage.getItem('dailyTracker:profiles')).activeId : 'dailyTracker:data'), JSON.stringify({ version: 1, settings: { onboarded: true }, tasks: [
    { id: 'old1', title: 'Old unfinished thing', date: '2026-11-05', done: false },
    { id: 'old2', title: 'Another old one', date: '2026-11-08', done: false },
  ], habits: [], logs: {}, journal: {} })));
  await p.reload(); await p.waitForTimeout(500);
  assert(await p.locator('.overdue-card .task').count() === 2, 'overdue shown');
  await p.click('.overdue-card .move-btn'); await p.waitForTimeout(300);
  assert(await p.locator('.overdue-card .task').count() === 1, 'moved one to today');
  // XSS title via quick add
  await p.keyboard.press('n'); await p.waitForTimeout(300);
  await p.fill('.qa-input', '<img src=x onerror=alert(1)> test');
  await p.keyboard.press('Enter'); await p.waitForTimeout(300);
  assert(await p.locator('img[src=x]').count() === 0, 'no XSS injection');
  // Recurring task via full form
  await p.click('.fab'); await p.waitForTimeout(300);
  await p.click('text=More options'); await p.waitForTimeout(300);
  await p.fill('.sheet input[type=text]', 'Daily review');
  await p.fill('.sheet input[type=time]', '17:00');
  await p.selectOption('.sheet select >> nth=1', 'daily');
  await p.screenshot({ path: SP + '/d-form.png' });
  await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(400);
  const row = p.locator('section:not(.future-section) .task', { hasText: 'Daily review' });
  await row.locator('.check').click(); await p.waitForTimeout(300);
  assert(await row.evaluate((e) => e.classList.contains('done')), 'recurring done today');
  await p.click('[aria-label="Next day"]'); await p.waitForTimeout(300);
  const row2 = p.locator('.task', { hasText: 'Daily review' });
  assert(await row2.count() === 1 && !(await row2.evaluate((e) => e.classList.contains('done'))), 'next occurrence not done');
  // delete this day only
  await row2.locator('.task-main').click(); await p.waitForTimeout(300); await p.click('.tv-actions button:has-text("Edit")'); await p.waitForTimeout(300); // 1.7.2: tap opens View task; Edit from there
  await p.click('.sheet-foot .danger-ghost'); await p.waitForTimeout(300);
  await p.click('text=This day only'); await p.waitForTimeout(500);
  assert(await p.locator('.task', { hasText: 'Daily review' }).count() === 0, 'occurrence removed');
  await p.click('[aria-label="Next day"]'); await p.waitForTimeout(300);
  assert(await p.locator('.task', { hasText: 'Daily review' }).count() === 1, 'series continues day after');
  await p.click('.chip-btn:has-text("Today")'); await p.waitForTimeout(300);
  // Habits: create count habit
  await p.evaluate(() => { location.hash = '#habits'; }); await p.waitForTimeout(300);
  await p.click('text=Create a habit'); await p.waitForTimeout(300);
  await p.fill('.sheet .habit-name-row input', 'Water');
  await p.click('.sheet .segmented button:has-text("Count")');
  await p.fill('.sheet input[aria-label="Daily target"]', '3');
  await p.fill('.sheet input[aria-label="Unit"]', 'glasses');
  await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(400);
  const cnt = p.locator('.habit-count').first();
  await cnt.click(); await cnt.click(); await cnt.click(); await p.waitForTimeout(300);
  assert(await p.locator('.habit-count.done').count() === 1, 'count habit reached target');
  await p.locator('.habit-open').first().click({ button: 'right' }); await p.waitForTimeout(300); // v1.18: right-click on the counter itself opens the − / + pad
  await p.click('.sheet.action-menu .menu-item:has-text("Remove one")'); await p.waitForTimeout(300);
  assert(await p.locator('.habit-count.done').count() === 0, 'right-click menu › Remove one decrements (1.5.0)');
  // toggle past day dot
  // v1.18 (#36): a count habit's dot adds one per tap (target 3 here), it no longer marks the whole day done
  await p.locator('.wd').nth(4).click(); await p.waitForTimeout(300);
  assert(await p.locator('.wd.done').count() === 0 && await p.locator('.wd.partial').count() >= 1, 'past dot of a count habit adds one (partial)');
  await p.locator('.wd').nth(4).click(); await p.locator('.wd').nth(4).click(); await p.waitForTimeout(300);
  assert(await p.locator('.wd.done').count() >= 1, 'past dot reaches the target after three taps');
  await p.screenshot({ path: SP + '/d-habits.png' });
  await p.click('.habit-open'); await p.waitForTimeout(400);
  await p.screenshot({ path: SP + '/d-detail.png', fullPage: true });
  // Today desktop
  await p.click('a[href="#today"]'); await p.waitForTimeout(400);
  // keyboard reorder anytime
  const before = await p.locator('.tasks:not(.compact):not(.mc-list) .task-title').allTextContents();
  await p.locator('.tasks:not(.compact):not(.mc-list) .drag-handle').first().focus();
  await p.keyboard.press('ArrowDown'); await p.waitForTimeout(300);
  const after = await p.locator('.tasks:not(.compact):not(.mc-list) .task-title').allTextContents();
  assert(before[0] === after[1], 'keyboard reorder');
  await p.click('.fab'); await p.waitForTimeout(300);
  await p.click('.sheet .segmented button:has-text("Journal")'); await p.waitForTimeout(300);
  await p.fill('.sheet .journal-note', 'Productive day'); await p.click('.sheet .btn.primary:has-text("Save")'); await p.waitForTimeout(500);
  await p.screenshot({ path: SP + '/d-today.png', fullPage: true });
  await p.evaluate(() => { location.hash = '#calendar'; }); await p.waitForTimeout(300);
  await p.screenshot({ path: SP + '/d-calendar.png' });
  await p.click('a[href="#journal"]'); await p.waitForTimeout(300);
  await p.screenshot({ path: SP + '/d-journal.png', fullPage: true });
  // export
  await p.evaluate(() => { location.hash = '#settings/all'; }); await p.waitForTimeout(300);
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('text=Export JSON')]);
  const path = SP + '/backup.json'; await dl.saveAs(path);
  const data = require(path);
  assert(data.app === 'daily-tracker' && data.profiles[0].data.tasks.length >= 3, 'export ok');
  // reset then import
  await p.click('button:has-text("Reset"):has-text("data")'); await p.waitForTimeout(300);
  await p.click('.sheet .btn.danger'); await p.waitForTimeout(400);
  await p.click('.sheet .btn.danger'); await p.waitForTimeout(400);
  assert((await p.evaluate(() => JSON.parse(localStorage.getItem((localStorage.getItem('dailyTracker:profiles') ? 'dailyTracker:data:' + JSON.parse(localStorage.getItem('dailyTracker:profiles')).activeId : 'dailyTracker:data'))).tasks.length)) === 0, 'reset ok');
  await p.setInputFiles('input[type=file]', path); await p.waitForTimeout(400);
  await p.click('.sheet .btn.danger'); await p.waitForTimeout(400);
  assert((await p.evaluate(() => JSON.parse(localStorage.getItem((localStorage.getItem('dailyTracker:profiles') ? 'dailyTracker:data:' + JSON.parse(localStorage.getItem('dailyTracker:profiles')).activeId : 'dailyTracker:data'))).tasks.length)) >= 3, 'import ok');
  // bad import
  require('fs').writeFileSync(SP + '/bad.json', '{"foo":1}');
  await p.setInputFiles('input[type=file]', SP + '/bad.json'); await p.waitForTimeout(400);
  console.log('toast:', await p.locator('.toast-msg').textContent());
  await p.click('.segmented button:has-text("Dark")'); await p.waitForTimeout(300);
  await p.click('.swatch[aria-label="Teal"]'); await p.waitForTimeout(300);
  await p.screenshot({ path: SP + '/d-settings-dark.png', fullPage: true });
  await p.click('a[href="#today"]'); await p.waitForTimeout(300);
  await p.screenshot({ path: SP + '/d-today-dark.png', fullPage: true });
  console.log('theme-color:', await p.evaluate(() => [...document.querySelectorAll('meta[name=theme-color]')].map((m) => m.content)));
  console.log(errs.join('\n') || 'no console errors');
  await b.close();
})();
} catch (e) { console.log('FAIL: t3 crashed: ' + (e.stack || e)); process.exitCode = 1; } }
// ================= from t5.js =================
{ try {
const { chromium } = require('./testprep');
const SP = __dirname;
const URL = 'http://127.0.0.1:8080/';
const KEY = 'dailyTracker:data';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };

async function swipe(p, sel, dx) {
  await p.evaluate(({ sel, dx }) => {
    const el = document.querySelector(sel);
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + Math.min(20, r.height / 2);
    const mk = (cx) => new Touch({ identifier: 1, target: el, clientX: cx, clientY: y });
    el.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [mk(x)], changedTouches: [mk(x)] }));
    el.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: [mk(x + dx)] }));
  }, { sel, dx });
  await p.waitForTimeout(250);
}

await (async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 320, height: 700 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, acceptDownloads: true });
  // v1.23.0 (#80): "Missed and completed" starts collapsed; these older checks use its rows, so keep it open in this suite.
  await ctx.addInitScript(() => { new MutationObserver(() => { const l = document.getElementById('mc-list'); if (l && l.hidden) document.getElementById('mc-toggle').click(); }).observe(document, { childList: true, subtree: true }); });
  const p = await ctx.newPage(); await p.clock.install({ time: new Date(2026, 10, 10, 15, 0) }); // tests assume "today" is Tue 2026-11-10
  const errs = [];
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  const seed = (data) => p.evaluate(([k, d]) => { const idx = JSON.parse(localStorage.getItem('dailyTracker:profiles') || 'null'); localStorage.setItem(idx ? 'dailyTracker:data:' + idx.activeId : k, typeof d === 'string' ? d : JSON.stringify(d)); }, [KEY, data]);
  const stored = () => p.evaluate((k) => localStorage.getItem(localStorage.getItem('dailyTracker:profiles') ? 'dailyTracker:data:' + JSON.parse(localStorage.getItem('dailyTracker:profiles')).activeId : k), KEY);

  // 1. corrupted data is preserved
  await p.goto(URL);
  await seed('{"version":1, "tasks": [ broken');
  await p.reload(); await p.waitForTimeout(500);
  assert(await p.locator('.load-fail').count() === 1, '1 warning card shown');
  assert(await p.evaluate(() => Object.keys(localStorage).some((k) => k.includes(':backup-'))), '1 backup key written');
  await p.keyboard.press('Escape'); await p.waitForTimeout(300); // dismiss the unreadable-data takeover
  await p.click('.fab'); await p.fill('.qa-input', 'Should not save'); await p.keyboard.press('Enter'); await p.waitForTimeout(300);
  assert((await stored()) === '{"version":1, "tasks": [ broken', '1 raw data not overwritten');
  await p.screenshot({ path: SP + '/q-loadfail.png' });
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('text=Export raw data')]);
  assert(!!dl, '1 export raw works');
  await p.click('.load-fail .danger-ghost'); await p.waitForTimeout(300);
  await p.click('.sheet .btn.danger'); await p.waitForTimeout(400);
  assert(await p.locator('.load-fail').count() === 0 && (await stored()).startsWith('{'), '1 reset resumes saving');

  // 3. week start for perWeek habits
  const r3 = await p.evaluate(async () => {
    const L = await import('./js/logic.js');
    const h = { id: 'h', schedule: { type: 'perWeek', times: 2 }, goal: { type: 'check' }, createdAt: '2026-11-01' };
    const mk = (ws) => ({ settings: { weekStart: ws }, logs: { h: { '2026-11-08': 1, '2026-11-09': 1 } } });
    return [L.weekCount(mk(0), h, '2026-11-10'), L.weekCount(mk(1), h, '2026-11-10')];
  });
  assert(r3[0] === 2 && r3[1] === 1, '3 weekCount respects week start ' + JSON.stringify(r3));

  // seed realistic data
  await seed({ version: 1, settings: { onboarded: true, weekStart: 1 }, tasks: [
    { id: 'r1', title: 'Daily standup', date: '2026-11-01', time: '09:00', duration: 15, recur: { type: 'weekly', days: [1, 2, 3, 4, 5] }, doneDates: { '2026-11-11': true }, category: 'work' },
    { id: 't1', title: 'Pick up the very long named dry-cleaning order', date: '2026-11-10', category: 'xlong' },
  ], categories: [{ id: 'work', name: 'Work', color: '#3b82f6' }, { id: 'xlong', name: 'Extremely long category name here', color: '#f59e0b' }],
  habits: [
    { id: 'w', name: 'Water', emoji: '💧', color: '#0ea5e9', goal: { type: 'count', target: 3, unit: 'glasses of sparkling mineral water' }, schedule: { type: 'daily' }, createdAt: '2026-11-01' },
    { id: 'p', name: 'Gym', emoji: '🏃', color: '#ef4444', goal: { type: 'check' }, schedule: { type: 'perWeek', times: 3 }, createdAt: '2026-11-10' },
  ], logs: { w: { '2026-11-10': 1 } }, journal: {} });
  await p.reload(); await p.waitForTimeout(500);

  // 4. swipes
  const title0 = await p.locator('.page-title').textContent();
  await swipe(p, '.week-strip', -120);
  assert((await p.locator('.page-title').textContent()).includes(title0.replace(/\D+/g, '')), '4 week strip swipe no longer changes the day (#169)');
  await swipe(p, '.view-today', 120);
  assert((await p.locator('.page-title').textContent()).includes(title0.replace(/\D+/g, '')), '4 day swipe on page no longer changes the day (#169)');
  // 19. leave and return via Today tab resets the date
  await p.evaluate(() => { location.hash = '#habits'; }); await p.waitForTimeout(200);
  await p.click('a[data-tab="today"]'); await p.waitForTimeout(300);
  assert((await p.locator('.page-title').textContent()) === title0, '19 Today tab resets to today');
  await p.evaluate(() => { location.hash = '#calendar'; }); await p.waitForTimeout(400); // v1.18: the month calendar opens from Today
  const m0 = await p.locator('.cal-nav-title').textContent();
  await swipe(p, '.cal-card', -120);
  assert((await p.locator('.cal-nav-title').textContent()) !== m0, '4 calendar swipe changes month');
  await p.click('a[data-tab="today"]'); await p.waitForTimeout(300);

  // 20. no stray minus button on today; ArrowDown removes one
  assert(await p.locator('.habit-row .minus-btn').count() === 0, '20 no stray minus button');
  await p.locator('.habit-count').focus(); await p.keyboard.press('ArrowDown'); await p.waitForTimeout(200);
  assert(JSON.parse(await stored()).logs.w['2026-11-10'] === undefined, '20 minus decrements');
  await p.locator('.habit-count').focus(); await p.keyboard.press('ArrowUp'); await p.keyboard.press('ArrowUp'); await p.keyboard.press('ArrowDown');
  assert(JSON.parse(await stored()).logs.w['2026-11-10'] === 1, '20 keyboard up/down on count');
  // 27. new perWeek habit rate is null (—)
  const r27 = await p.evaluate(async () => { const L = await import('./js/logic.js'); const S = await import('./js/store.js'); const st = S.getState(); return L.completionRate(st, st.habits.find((h) => h.id === 'p'), 30); });
  assert(r27 === null, '27 new perWeek habit rate is null');
  await p.screenshot({ path: SP + '/q-today-320.png', fullPage: true });

  // 5. future day: habit controls disabled
  await p.click('[aria-label="Next day"]'); await p.waitForTimeout(200);
  assert(await p.locator('.habit-row .habit-check[aria-disabled="true"], .habit-row .habit-count[aria-disabled="true"]').count() >= 1, '5 future habit controls disabled');
  const r5 = await p.evaluate(async () => { const A = await import('./js/actions.js'); A.setHabitValue('p', '2026-11-11', 1); const S = await import('./js/store.js'); return S.getState().logs.p?.['2026-11-11']; });
  assert(r5 === undefined, '5 setHabitValue rejects future dates');
  // 10. delete this day only + undo restores done
  await p.evaluate(() => { const l = document.getElementById('mc-list'); if (l && l.hidden) document.getElementById('mc-toggle').click(); }); await p.evaluate(() => { const l = document.getElementById('mc-list'); if (l && l.hidden) document.getElementById('mc-toggle').click(); }); await p.locator('.task', { hasText: 'Daily standup' }).locator('.task-main').click(); await p.waitForTimeout(300); await p.click('.tv-actions button:has-text("Edit")'); await p.waitForTimeout(300); // 1.7.2: tap opens View task; Edit from there
  await p.click('.sheet-foot .danger-ghost'); await p.waitForTimeout(300);
  await p.click('text=This day only'); await p.waitForTimeout(400);
  await p.click('.toast-action'); await p.waitForTimeout(300);
  const r1 = JSON.parse(await stored()).tasks.find((t) => t.id === 'r1');
  assert(!r1.exceptions.includes('2026-11-11') && r1.doneDates['2026-11-11'] === true, '10 undo restores occurrence and its done state');
  // 30. recurrence label visible
  assert((await p.locator('.task', { hasText: 'Daily standup' }).textContent()).includes('Weekly'), '30 recurrence label shown');
  await p.click('.chip-btn:has-text("Today")'); await p.waitForTimeout(200);

  // 11. duration without time
  await p.click('.fab'); await p.waitForTimeout(300);
  await p.fill('.qa-input', 'Study for 3 hours tomorrow');
  assert((await p.locator('.qa-preview').textContent()).includes('3h'), '11 preview shows 3h');
  await p.keyboard.press('Enter'); await p.waitForTimeout(300);
  assert(JSON.parse(await stored()).tasks.find((t) => t.title === 'Study').duration === 180, '11 saved duration 180');
  // 15. More options with #newtag then cancel
  await p.click('.fab'); await p.waitForTimeout(300);
  await p.fill('.qa-input', 'Thing #garden');
  await p.click('text=More options'); await p.waitForTimeout(300);
  assert((await p.locator('.sheet .chip[aria-checked="true"]').textContent()).includes('Garden'), '15 pending category preselected');
  await p.keyboard.press('Escape'); await p.waitForTimeout(400);
  assert(!JSON.parse(await stored()).categories.some((c) => c.name === 'Garden'), '15 cancel does not create category');
  // 18. double tap FAB
  await p.dblclick('.fab'); await p.waitForTimeout(500);
  assert(await p.locator('.sheet-root.open').count() === 1, '18 double-tap keeps sheet open');
  await p.keyboard.press('Escape'); await p.waitForTimeout(400);
  // 16. celebration toast has undo — complete all items today
  await p.evaluate(async () => {
    const S = await import('./js/store.js');
    S.update((s) => { s.tasks = s.tasks.filter((t) => t.id === 't1'); s.habits = s.habits.filter((h) => h.id === 'w'); s.logs.w['2026-11-10'] = 3; });
  });
  await p.waitForTimeout(200);
  await p.locator('.task .check').first().click(); await p.waitForTimeout(400);
  const tmsg = await p.locator('.takeover').textContent();
  assert(tmsg.includes('Everything done') && !tmsg.includes('Undo') && await p.locator('.takeover button').count() === 0, '16 celebration takeover without Undo');
  await p.click('.takeover'); await p.waitForTimeout(450);
  assert(await p.locator('.takeover').count() === 0, '17 tap dismisses takeover');
  // Back to not done for the next steps. A DOM click: on GitHub's runners Playwright finds the button outside the viewport here.
  await p.evaluate(() => document.querySelector('.task .check').click()); await p.waitForTimeout(300);
  // 28. a journal entry added from + shows on Today
  await p.click('.fab'); await p.waitForTimeout(300);
  await p.click('.sheet .segmented button:has-text("Journal")'); await p.waitForTimeout(300);
  await p.fill('.sheet .journal-note', 'hello'); await p.click('.sheet .btn.primary:has-text("Save")'); await p.waitForTimeout(500);
  assert((await p.locator('.journal-entry').textContent()).includes('hello'), '28 journal entry shows on Today');

  // 21. ZWJ emoji
  await p.evaluate(() => { location.hash = '#habits'; }); await p.waitForTimeout(200);
  await p.click('#habit-new'); await p.waitForTimeout(300);
  await p.fill('.sheet .habit-name-row input', 'Code');
  await p.fill('.sheet input[aria-label="Custom emoji"]', '👩‍💻x');
  await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(300);
  assert(JSON.parse(await stored()).habits.find((h) => h.name === 'Code').emoji === '👩‍💻', '21 ZWJ emoji kept intact');
  // detail at 320
  await p.click('.habit-open >> nth=0'); await p.waitForTimeout(400);
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  assert(!overflow, '8/9 no horizontal overflow on detail at 320px');
  await p.screenshot({ path: SP + '/q-detail-320.png', fullPage: true });
  await p.evaluate(() => { location.hash = '#habits'; }); await p.waitForTimeout(300);
  await p.screenshot({ path: SP + '/q-habits-320.png', fullPage: true });

  // 23. weekly default follows date
  await p.click('a[data-tab="today"]'); await p.waitForTimeout(200);
  await p.click('.fab'); await p.click('text=More options'); await p.waitForTimeout(300);
  await p.selectOption('.sheet select >> nth=1', 'weekly');
  await p.fill('.sheet input[type=date]', '2026-11-13'); await p.locator('.sheet input[type=date]').dispatchEvent('change');
  const pressed = await p.locator('.sheet .day-chip[aria-pressed="true"]').getAttribute('aria-label');
  assert(pressed === 'Friday', '23 weekly days follow date (' + pressed + ')');
  await p.keyboard.press('Escape'); await p.waitForTimeout(400);

  // 22. import normalization
  const r22 = await p.evaluate(async () => {
    const S = await import('./js/store.js');
    const st = S.validateImport({ settings: { accent: 'pink' }, tasks: [{ id: 'a', title: 'x' }, { id: 'a', title: 'y' }], habits: [{ id: 'h', name: 'n', schedule: { type: 'days', days: [] } }] }).data;
    return [st.settings.accent, new Set(st.tasks.map((t) => t.id)).size, st.habits[0].schedule.type];
  });
  assert(r22[0] === 'indigo' && r22[1] === 2 && r22[2] === 'daily', '22 import normalized ' + JSON.stringify(r22));

  // 25/26 journal tab
  await p.click('a[data-tab="journal"]'); await p.waitForTimeout(300);
  assert((await p.locator('.journal-item').first().textContent()).includes('hello'), '25 journal tab lists the entry');

  // 31 + 7 onboarding replay
  await p.evaluate(() => { location.hash = '#settings/all'; }); await p.waitForTimeout(300);
  await p.click('text=Show welcome tour'); await p.waitForTimeout(400);
  assert(await p.evaluate(() => document.querySelector('.app').hasAttribute('inert')), '7 background inert during onboarding');
  for (let i = 0; i < 6; i++) await p.keyboard.press('Tab');
  assert(await p.evaluate(() => document.querySelector('.onboarding').contains(document.activeElement)), '7 focus stays in onboarding');
  assert(!(await p.locator('.ob-check input').isChecked()), '31 example checkbox unchecked on replay');
  await p.click('.ob-skip'); await p.waitForTimeout(300);
  assert(!(await p.evaluate(() => document.querySelector('.app').hasAttribute('inert'))), '7 inert removed');

  console.log(errs.join('\n') || 'no console errors');
  await b.close();
})();
} catch (e) { console.log('FAIL: t5 crashed: ' + (e.stack || e)); process.exitCode = 1; } }
// ================= from t6.js =================
{ try {
const { chromium } = require('./testprep');
const SP = __dirname;
const URL = 'http://127.0.0.1:8080/';
const KEY = 'dailyTracker:data';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };

await (async () => {
  const b = await chromium.launch();
  const errs = [];
  for (const width of [320, 375]) {
    const ctx = await b.newContext({ viewport: { width, height: 700 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    const p = await ctx.newPage(); await p.clock.install({ time: new Date(2026, 10, 10, 15, 0) }); // tests assume "today" is Tue 2026-11-10
    p.on('pageerror', (e) => errs.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    await p.goto(URL);
    await p.evaluate((k) => localStorage.setItem((localStorage.getItem('dailyTracker:profiles') ? 'dailyTracker:data:' + JSON.parse(localStorage.getItem('dailyTracker:profiles')).activeId : 'dailyTracker:data'), JSON.stringify({ version: 1, settings: { onboarded: true }, tasks: [], habits: [
      { id: 'p', name: 'Gym sessions with a long name', emoji: '🏃', color: '#ef4444', goal: { type: 'check' }, schedule: { type: 'perWeek', times: 3 }, timeOfDay: 'morning', createdAt: '2026-11-01' },
    ], logs: {}, journal: {} })), KEY);
    await p.reload(); await p.waitForTimeout(400);
    await p.click('[aria-label="Next day"]'); await p.waitForTimeout(200);
    const t = await p.locator('.page-title .title-short').isVisible() ? await p.locator('.title-short').textContent() : await p.locator('.title-long').textContent();
    const lines = await p.locator('.page-title').evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
    assert(t === 'Wed, Nov 11' && lines === 1, `N4 ${width}px non-today title short, one line ("${t}", ${lines} line)`);
    await p.screenshot({ path: `${SP}/n4-${width}.png` });
    await p.evaluate(async () => (await import('./js/ctx.js')).ctx.setDate('2026-12-11'));
    assert((await p.locator('.title-short').textContent()) === 'Fri, Dec 11', `3a ${width}px short title for another day`); // (v1.18: the progress card's eyebrow is gone)
    await p.setViewportSize({ width: 800, height: 700 }); await p.waitForTimeout(100);
    assert(await p.locator('.title-long').isVisible() && !(await p.locator('.title-short').isVisible()), '3c title swaps on resize (CSS)');
    await p.setViewportSize({ width, height: 700 });
    await p.evaluate(async () => (await import('./js/ctx.js')).ctx.setDate('2026-11-11'));
    await p.click('.chip-btn:has-text("Today")'); await p.waitForTimeout(200);
    const sub = await p.locator('.habit-row .sub-text').textContent();
    assert(sub.startsWith('3 left this week'), 'N7 weekly progress first (1.8.0: “N left this week”): ' + sub);
    await ctx.close();
  }

  const ctx = await b.newContext({ viewport: { width: 390, height: 700 }, hasTouch: true, isMobile: true, acceptDownloads: true });
  const p = await ctx.newPage(); await p.clock.install({ time: new Date(2026, 10, 10, 15, 0) }); // tests assume "today" is Tue 2026-11-10
  p.on('pageerror', (e) => errs.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(URL);
  const backups = () => p.evaluate(() => Object.keys(localStorage).filter((k) => k.includes(':backup-')).length);
  // N6: three older distinct backups exist, then a new bad value; repeated reloads add only one
  await p.evaluate((k) => {
    for (let i = 1; i <= 3; i++) localStorage.setItem(`${(localStorage.getItem('dailyTracker:profiles') ? 'dailyTracker:data:' + JSON.parse(localStorage.getItem('dailyTracker:profiles')).activeId : 'dailyTracker:data')}:backup-${1000 + i}`, 'old' + i);
    localStorage.setItem((localStorage.getItem('dailyTracker:profiles') ? 'dailyTracker:data:' + JSON.parse(localStorage.getItem('dailyTracker:profiles')).activeId : 'dailyTracker:data'), '{broken');
  }, KEY);
  for (let i = 0; i < 3; i++) { await p.reload(); await p.waitForTimeout(300); }
  assert(await backups() === 3, 'N6 no duplicate backups, newest 3 kept');
  assert(await p.evaluate(() => Object.keys(localStorage).some((k) => k.endsWith(':backup-1001'))) === false, 'N6 oldest pruned');
  // N5: scroll down, reload → back at top with the card visible and a toast
  await p.evaluate(() => { document.body.style.minHeight = '3000px'; window.scrollTo(0, 800); });
  await p.reload(); await p.waitForTimeout(700);
  assert(await p.evaluate(() => window.scrollY) === 0, 'N5 starts at the top');
  assert(await p.locator('.load-fail').isVisible(), 'N5 card visible');
  assert((await p.locator('.takeover').textContent()).includes('couldn’t be read'), 'N5 takeover shown');
  await p.keyboard.press('Escape'); await p.waitForTimeout(350);
  await p.click('.load-fail .danger-ghost'); await p.waitForTimeout(300);
  await p.click('.sheet .btn.danger'); await p.waitForTimeout(400);
  assert(await backups() === 1, 'N6 backups cleaned to the latest after reset');

  // N8 preview: tap the date guess to keep the words in the title
  await p.click('.fab'); await p.waitForTimeout(300);
  await p.fill('.qa-input', 'Call mom tomorrow 3pm');
  await p.screenshot({ path: `${SP}/n8-preview.png` });
  await p.click('.pchip.guess >> nth=0'); await p.waitForTimeout(150);
  assert((await p.locator('.qa-title').textContent()).includes('Call mom tomorrow'), 'N8 date guess dropped → title keeps words');
  assert(await p.locator('.pchip.restore').count() === 1, 'N8 restore chip offered');
  await p.screenshot({ path: `${SP}/n8-dropped.png` });
  await p.keyboard.press('Enter'); await p.waitForTimeout(300);
  const task = await p.evaluate((k) => JSON.parse(localStorage.getItem(localStorage.getItem('dailyTracker:profiles') ? 'dailyTracker:data:' + JSON.parse(localStorage.getItem('dailyTracker:profiles')).activeId : k)).tasks[0], KEY);
  assert(task.title === 'Call mom tomorrow' && task.time === '15:00' && task.date === '2026-11-10', 'N8 saved without the date guess');
  // 1: dropping the time on "Monday gym 6pm" keeps the Monday date and offers restore
  await p.click('.fab'); await p.waitForTimeout(300);
  await p.fill('.qa-input', 'Monday gym 6pm');
  await p.click('.pchip.guess:has-text("6 PM")'); await p.waitForTimeout(150);
  const chipsTxt = await p.locator('.qa-preview').textContent();
  assert(chipsTxt.includes('Monday') && chipsTxt.includes('“6pm” as time'), '1 date kept + time restore chip: ' + chipsTxt);
  assert((await p.locator('.qa-title').textContent()).includes('gym 6pm'), '1 title keeps "6pm"');
  await p.click('.pchip.restore'); await p.waitForTimeout(150);
  assert((await p.locator('.qa-preview').textContent()).includes('6 PM'), '1 restore brings the time back');
  await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  console.log(errs.join('\n') || 'no console errors');
  await b.close();
})();
} catch (e) { console.log('FAIL: t6 crashed: ' + (e.stack || e)); process.exitCode = 1; } }
})();
