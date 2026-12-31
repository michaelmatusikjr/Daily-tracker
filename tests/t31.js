// v1.12.0 #14 (Habits/Workouts sub-tabs, Stats) and 2.8.0 (the journal removed).
const { chromium } = require('playwright');
const URL = 'http://127.0.0.1:8080/';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const NOW = new Date(2026, 10, 18, 10, 0); // Wed Nov 18 2026
const TODAY = '2026-11-18', YEST = '2026-11-17';
const habit = (id, name, o = {}) => ({ id, name, emoji: '✅', color: '#6366f1', schedule: { type: 'daily', days: [] }, goal: { type: 'check', target: 1, unit: '' }, reminder: null, target: null, archived: false, order: Number(id.replace(/\D/g, '')) || 1, createdAt: '2026-11-01', ...o });
const base = (o = {}) => ({ version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1 }, categories: [], tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });
const seed = () => base({
  habits: [habit('h1', 'Floss'), habit('h2', 'Read')],
  logs: { h1: { [TODAY]: 1, [YEST]: 1 }, h2: { [YEST]: 1 } },
  journal: {
    [YEST]: { mood: 4, note: 'Quiet day with <b>bold</b> plans', updatedAt: 5 },
    '2026-11-14': { mood: 5, note: 'Great hike with Sam', updatedAt: 4 },
    '2026-10-02': { mood: null, note: 'Rainy morning', updatedAt: 3 },
    '2025-12-25': { mood: 3, note: '', updatedAt: 2 },
  },
  exercises: [{ id: 'sq', name: 'Squat', type: 'strength' }],
  workouts: [{ id: 'w1', date: '2026-11-10', exerciseId: 'sq', lines: [{ weight: 185, sets: 3, reps: 5 }], weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '', createdAt: 1 }],
});

async function open(browser, data = seed(), { width = 390 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 844 }, serviceWorkers: 'block', hasTouch: true });
  await ctx.addInitScript((d) => {
    if (localStorage.getItem('dailyTracker:profiles')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p', profiles: [{ id: 'p', name: 'Me', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:p', d);
  }, JSON.stringify(data));
  const p = await ctx.newPage();
  await p.clock.install({ time: NOW });
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(m.text()); });
  await p.goto(URL); await p.waitForTimeout(400);
  return { ctx, p };
}
const go = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash).then(() => p.waitForTimeout(350));
const stored = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:p')));

(async () => {
  const browser = await chromium.launch();

  // ===== The journal is gone (2.8.0): no tab, no quick-add option, no Today card; stored entries are dropped =====
  {
    const { ctx, p } = await open(browser);
    const nav = await p.$$eval('#nav .nav-item', (a) => a.map((x) => x.textContent.trim() + ':' + getComputedStyle(x).display));
    assert(nav.filter((x) => !x.endsWith('none')).map((x) => x.split(':')[0]).join(',') === 'Today,Workouts,Stats', 'C1 tab bar order: ' + nav.join(','));
    assert(await p.locator('#nav a[href="#stats"]').count() === 1 && await p.locator('#nav a[href="#journal"]').count() === 0, 'C2 Stats is a tab, Journal is not');
    assert(await p.locator('.journal-entry').count() === 0, 'C3 Today shows no journal card');
    await p.click('button[aria-label="Previous day"]'); await p.waitForTimeout(350);
    assert(await p.locator('.journal-entry').count() === 0, 'C4 not on a day that had an entry either');
    assert((await p.evaluate(async () => (await import('./js/store.js')).getState().journal)) === undefined, 'C5 stored journal entries are dropped from the app state');
    await p.click('.fab'); await p.waitForTimeout(350);
    const modes = await p.$$eval('.arc-btn', (b) => b.map((x) => x.textContent.trim()));
    assert(!modes.includes('Journal'), 'C6 the + arc has no Journal option: ' + modes.join(','));
    await p.keyboard.press('Escape'); await p.waitForTimeout(350);
    await go(p, '#journal');
    assert((await p.textContent('h1.page-title')).includes('Nov') && await p.locator('.week-strip').count() === 1, 'C7 an old #journal link opens Today');
    await go(p, '#statistics');
    assert((await p.textContent('h1.page-title')).includes('Nov') && await p.locator('.week-strip').count() === 1, 'C8 unknown routes fall back to Today');
    await ctx.close();
  }

  // ===== Habits sub-tabs =====
  {
    const { ctx, p } = await open(browser);
    await go(p, '#habits');
    assert(await p.locator('.page-head .icon-btn[aria-label="New habit"]').count() === 0, 'D1 no "+" at the top of Habits');
    assert(await p.locator('#habit-new').count() === 1 && (await p.evaluate(() => location.hash)) === '#settings/habits', 'D2 (2.5.4) #habits opens Settings › Habits, which has a New habit button');
    assert(await p.locator('#habits-manage [role=tablist]').count() === 0, 'D3 the habit list has no sub-tabs of its own');
    assert(await p.locator('.habit-card').count() === 2, 'D4 Active habits lists habits');
    await go(p, '#stats'); await p.click('#st-tab-habits'); await p.locator('#pulse-habits').scrollIntoViewIfNeeded(); await p.waitForTimeout(350);
    assert(/Floss/.test(await p.textContent('#pulse-habits')), 'D5 Stats shows habit stats');
    assert((await p.$$eval('[role=tablist][aria-label="Stats"] [role=tab]', (b) => b.map((x) => x.textContent))).join() === 'Tasks,Habits,More', 'D6 three tabs: Tasks, Habits and More');
    assert(/Last 30 days/.test(await p.textContent('#st-per-btn')), 'D7 the last 30 days by default, on the period button');
    await p.click('#st-per-btn'); await p.waitForTimeout(350);
    assert(await p.locator('.action-menu .menu-item').count() === 8 && (await p.getAttribute('#st-per-d30', 'aria-checked')) === 'true', 'D7b the button opens all eight ranges, the current one checked');
    await p.click('#st-per-month'); await p.waitForTimeout(400);
    assert(/This month/.test(await p.textContent('#st-per-btn')), 'D8 picking a range switches the page');
    await go(p, '#calendar'); await go(p, '#stats');
    assert(/This month/.test(await p.textContent('#st-per-btn')), 'D9 the period is remembered while navigating');
    await go(p, '#settings/habits'); await p.waitForTimeout(300);
    assert((await p.evaluate(() => location.hash)) === '#settings/habits' && await p.locator('#habit-new').count() === 1, 'D10 Manage habits opens Settings › Habits');
    await ctx.close();
  }
  {
    const { ctx, p } = await open(browser, base());
    await go(p, '#stats'); await p.click('#st-tab-habits'); await p.waitForTimeout(300);
    assert(/No habit stats yet/.test(await p.textContent('.view-stats')), 'D11 Stats empty state with no habits');
    await ctx.close();
  }

  // ===== Stats › Tasks: by task, one task's times, by day =====
  {
    const task = (id, title, o = {}) => ({ id, title, date: '2026-11-16', time: null, recur: { type: 'none', days: [], interval: 1 }, done: false, doneDates: {}, exceptions: [], order: 1, category: null, notes: '', createdAt: 1, ...o });
    const { ctx, p } = await open(browser, base({ tasks: [
      task('t1', 'Trash', { recur: { type: 'daily', days: [], interval: 1 }, doneDates: { '2026-11-16': true }, doneAt: { '2026-11-16': new Date(2026, 10, 16, 8, 0).getTime() } }),
      task('t2', 'Pay bill', { date: '2026-11-10', done: true, doneOn: '2026-11-17', completedAt: new Date(2026, 10, 17, 9, 0).getTime(), order: 2 }),
    ] }));
    await go(p, '#stats');
    const txt = (sel) => p.evaluate((s) => document.querySelector(s)?.textContent ?? null, sel);
    const trash = await txt('.tl-task[data-key="t1"]'), bill = await txt('.tl-task[data-key="once"]');
    assert(/1 of 2 done/.test(trash) && /1 missed/.test(trash) && await p.locator('.tl-task[data-key="t1"] .tl-strip i').count() === 2, 'E1 it opens on By task: done, missed and a box for each time: ' + trash);
    assert(/One-time tasks/.test(bill) && await p.locator('.st-faces').count() === 0, 'E2 one-time tasks share a line, and without a household there are no faces: ' + bill);
    await p.click('.tl-task[data-key="t1"]'); await p.waitForTimeout(500);
    const times = await p.$$eval('.sheet-root.open .tl-row', (b) => b.map((x) => x.dataset.k + ' ' + x.dataset.st));
    assert(times.join() === '2026-11-17 missed,2026-11-16 done', 'E3 a task lists its times, newest first: ' + times.join());
    await p.click('#tls-show-missed'); await p.waitForTimeout(250);
    assert(await p.locator('.sheet-root.open .tl-row').count() === 1, 'E4 filtered to the missed ones');
    await p.click('.sheet-root.open .tl-row'); await p.waitForTimeout(500);
    assert((await txt('.task-view-sheet .sheet-title')) === 'Trash' && /Nov 17/.test(await txt('.task-view-sheet')), 'E5 a line opens the task’s card for that day');
    for (let i = 0; i < 3 && await p.locator('.sheet-root').count(); i++) { await p.keyboard.press('Escape'); await p.waitForTimeout(400); }
    await p.click('#tl-by-day'); await p.waitForTimeout(250);
    const rows = await p.$$eval('.tl-row', (b) => b.map((x) => `${x.dataset.id} ${x.dataset.k} ${x.dataset.st}`));
    assert(rows.join() === 't1 2026-11-17 missed,t1 2026-11-16 done,t2 2026-11-10 late', 'E6 By day goes by the day it was assigned; done late is its own state: ' + rows.join());
    await p.click('#tl-show-late'); await p.waitForTimeout(250);
    assert(await p.locator('.tl-row').count() === 1 && /Pay bill/.test(await txt('.tl-row')) && /Nov 17/.test(await txt('.tl-row')), 'E7 Late lists it with the day it got done');
    await ctx.close();
  }

  // ===== Workouts sub-tabs =====
  {
    const { ctx, p } = await open(browser);
    await go(p, '#workouts');
    assert(await p.locator('.log-btn').count() === 0, 'E1 no "Log workout" button at the top');
    assert(await p.locator('.fab').getAttribute('aria-label') === 'Start or log workout', 'E2 bottom + stays (offers Start or Log, 1.31.0)');
    assert(await p.locator('[role=tablist][aria-label="Record type"]').count() === 0, 'E3 Workouts has no sub-tabs of the old kind (1.30.0)');
    await p.click('.fab'); await p.waitForTimeout(300);
    await p.click('#choose-log'); await p.waitForTimeout(400);
    assert((await p.textContent('.sheet-title')) === 'Log workout', 'E5 + then Log opens the log form');
    await p.keyboard.press('Escape'); await p.waitForTimeout(350);
    await go(p, '#stats'); await p.click('#st-tab-more'); await p.locator('#st-workouts').scrollIntoViewIfNeeded(); await p.waitForTimeout(350);
    assert(await p.locator('.view-stats .strength-link, .view-stats .link-btn').count() === 0 && !/All workouts/.test(await p.textContent('.view-stats')), 'E7 no links back to the old Stats page');
    // an exercise page's own "Log" button is untouched
    await go(p, '#exercise/sq');
    assert(await p.locator('#log-btn').count() === 1, 'E9 exercise page keeps its Log button (next to Start for strength)');
    await ctx.close();
  }
  {
    const { ctx, p } = await open(browser, base());
    await go(p, '#stats'); await p.click('#st-tab-more'); await p.locator('#st-workouts').scrollIntoViewIfNeeded(); await p.waitForTimeout(300);
    assert(/No workout stats yet/.test(await p.textContent('.view-stats')), 'E10 Stats › Workouts empty state');
    await ctx.close();
  }

  // ===== Calendar still fine, nothing points to Stats =====
  {
    const { ctx, p } = await open(browser);
    await go(p, '#calendar');
    assert(await p.locator('.view a[href="#stats"]').count() === 0 && await p.locator('.cal-completed-btn').count() === 0, 'F1 Calendar has no Completed link (moved to avatar menu in v1.14), none to Stats');
    await ctx.close();
  }

  await browser.close();
  assert(errs.length === 0, 'no page errors: ' + errs.slice(0, 3).join(' | '));
})();
