// 2.4.0 (user, 2026-12-10): the task form (no Duration, "Time", the reminder only once a time is entered, no 6 AM default for
// Anytime tasks) and the noon check-in push rule ("You have N tasks scheduled for today", dropped once the app was opened before noon).
const { chromium } = require('playwright');
const URL = 'http://127.0.0.1:8080/';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const TODAY = '2026-11-18', TOMORROW = '2026-11-19';
const task = (id, title, o = {}) => ({ id, title, notes: '', date: TODAY, time: null, duration: null, category: null, reminder: null, reminderAt: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, createdAt: 1, ...o });
const base = (tasks) => ({ version: 5, settings: { onboarded: true, theme: 'light', weekStart: 1, notifications: true }, categories: [], tasks, habits: [], logs: {}, journal: {}, exercises: [], workouts: [] });

async function open(browser, data, now) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 900 }, serviceWorkers: 'block' });
  await ctx.addInitScript((d) => {
    if (localStorage.getItem('dailyTracker:profiles')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p', profiles: [{ id: 'p', name: 'Me', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:p', d);
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
  }, JSON.stringify(data));
  const p = await ctx.newPage();
  await p.clock.install({ time: now });
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(URL); await p.waitForTimeout(500);
  return { ctx, p };
}
const noonRules = (p) => p.evaluate(async (today) => (await import('./js/push.js')).buildRules({ today }).rules.filter((r) => r.id.includes(':noon:')).map((r) => ({ date: r.date, time: r.time, body: r.body, url: r.url })), TODAY);
const S = '.sheet-root:last-child';

(async () => {
  const browser = await chromium.launch();
  const tasks = [task('a', 'Call mom'), task('b', 'Pay bill', { time: '15:00', reminder: 0 }), task('c', 'Done one', { done: true, doneOn: TODAY }), task('d', 'Tomorrow thing', { date: TOMORROW })];

  // ---- opened after noon: today's check-in stays ----
  {
    const { ctx, p } = await open(browser, base(tasks), new Date(2026, 10, 18, 13, 0));
    const r = await noonRules(p);
    const t = r.find((x) => x.date === TODAY), m = r.find((x) => x.date === TOMORROW);
    assert(t && t.time === '12:00' && t.body === 'You have 2 tasks scheduled for today.' && t.url === './#today', 'N1 today: "You have 2 tasks" at 12:00 (the done one isn\'t counted), tap opens Today: ' + JSON.stringify(t));
    assert(m && m.body === 'You have 1 task scheduled for today.', 'N2 tomorrow: one task, singular');
    assert(!r.some((x) => x.date === '2026-11-20'), 'N3 a day without tasks has no check-in');
    await p.evaluate(async (k) => { const A = await import('./js/actions.js'); A.toggleTask('d', k); }, TOMORROW);
    await p.waitForTimeout(300);
    assert(!(await noonRules(p)).some((x) => x.date === TOMORROW), 'N4 all done that day: no check-in');

    // The task form.
    await p.click('button.fab'); await p.waitForTimeout(400);
    const more = p.locator(`${S} button`, { hasText: /details|More/i }).first();
    if (await more.count()) { await more.click(); await p.waitForTimeout(500); }
    else { await p.evaluate(async () => (await import('./js/forms.js')).openTaskForm(null)); await p.waitForTimeout(500); }
    const form = '.sheet-root.open form';
    assert(!/Duration/.test(await p.textContent(form)), 'F1 no Duration field');
    assert(/(^|\s)Time/.test(await p.textContent(`${form} label[for="task-time"]`)) && !/Start time/.test(await p.textContent(form)), 'F2 the field is called "Time"');
    assert(await p.locator(`${form} #task-remind-at`).isHidden() && await p.locator(`${form} select`, { has: p.locator('option', { hasText: 'No reminder' }) }).isHidden(), 'F3 no reminder control until a time is entered');
    await p.fill(`${form} #task-time`, '09:30'); await p.locator(`${form} #task-time`).dispatchEvent('input'); await p.waitForTimeout(200);
    assert(await p.locator(`${form} select`, { has: p.locator('option', { hasText: 'No reminder' }) }).isVisible(), 'F4 entering a time shows the reminder');
    await ctx.close();
  }

  // ---- opened before noon: today's check-in is dropped ----
  {
    const { ctx, p } = await open(browser, base(tasks), new Date(2026, 10, 18, 9, 0));
    const r = await noonRules(p);
    assert(!r.some((x) => x.date === TODAY) && r.some((x) => x.date === TOMORROW), 'N5 opened before noon: no check-in today, tomorrow\'s stays');
    // A new Anytime task gets no 6 AM reminder.
    await p.evaluate(async () => { const F = await import('./js/logic.js'); window.__d = F.taskDefaultReminder((await import('./js/store.js')).getState(), null); });
    assert(JSON.stringify(await p.evaluate(() => window.__d)) === JSON.stringify({ reminder: null, reminderAt: null }), 'F5 an Anytime task has no default reminder');
    assert(await p.evaluate(async () => { location.hash = '#settings/today'; await new Promise((r) => setTimeout(r, 400)); return document.querySelector('#set-anytime-reminder'); }) === null, 'F6 Settings has no Anytime reminder time');
    await ctx.close();
  }

  // ---- Settings › Reminders: the top card first, then My Reminders with in-place switches and timing ----
  {
    const habit = { id: 'h1', name: 'Read', icon: '📖', color: '#6366f1', schedule: { type: 'daily' }, goal: { type: 'check' }, target: '21:00', createdAt: '2026-11-01', archived: false, order: 1 };
    const more = [...tasks, task('e', 'Gym', { date: TOMORROW, time: '18:00' }), task('f', 'Past one', { time: '08:00', reminder: 0 }), task('g', 'Weekly call', { time: '09:00', reminder: 10, recur: { type: 'weekly', days: [1], interval: 2 } })];
    const data = base(more); data.habits = [habit];
    const { ctx, p } = await open(browser, data, new Date(2026, 10, 18, 13, 0));
    await p.evaluate(() => { location.hash = '#settings/reminders'; }); await p.waitForTimeout(600);
    const order = await p.evaluate(() => [...document.querySelectorAll('.view-settings .set-group')].map((g) => g.id || g.className));
    assert(/rem-top/.test(order[0]) && order[1] === 'set-my-reminders', 'M1 the Notifications card is first, then My Reminders: ' + order.join(' | '));
    assert(/my reminders/i.test(await p.textContent('#set-my-reminders .set-title')) && await p.locator('#rem-count').count() === 0, 'M2 "My Reminders"; no upcoming-reminders list');
    const keys = await p.locator('#set-my-reminders [data-rem]').evaluateAll((els) => els.map((e) => e.dataset.rem));
    assert(JSON.stringify(keys) === JSON.stringify(['habit:h1', 'task:g', 'task:b', 'task:e']), 'M3 habits, repeating tasks, then upcoming one-time tasks (no time-less, done or past ones): ' + keys.join(','));
    const swOf = (k) => p.locator(`#set-my-reminders [data-rem="${k}"] .switch`);
    assert((await swOf('task:e').getAttribute('aria-checked')) === 'false' && /Off/.test(await p.textContent('[data-rem="task:e"]')), 'M4 a task without a reminder shows Off');
    await swOf('task:e').click(); await p.waitForTimeout(400);
    const st = () => p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:p')));
    assert((await st()).tasks.find((t) => t.id === 'e').reminder === 0, 'M5 switching it on reminds at the time');
    await p.selectOption('[data-rem="task:e"] select.rem-when', '15'); await p.waitForTimeout(400);
    assert((await st()).tasks.find((t) => t.id === 'e').reminder === 15, 'M6 timing changed in the row');
    await p.selectOption('[data-rem="habit:h1"] select.rem-when', '60'); await p.waitForTimeout(400);
    assert((await st()).habits[0].warn === 60, 'M7 a habit\'s warning changed in the row');
    await swOf('habit:h1').click(); await p.waitForTimeout(400);
    assert((await st()).habits[0].warn === 0, 'M8 a habit\'s reminder switched off');
    await ctx.close();
  }

  const bad = errs.filter((e) => !/Failed to fetch|net::|favicon|401|403/.test(e));
  assert(bad.length === 0, 'Z no page errors: ' + bad.slice(0, 3).join(' | '));
  await browser.close();
})().catch((e) => { console.log('FAIL: crashed: ' + (e && e.stack || e)); process.exitCode = 1; });
