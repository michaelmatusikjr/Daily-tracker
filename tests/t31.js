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
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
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
    const modes = await p.$$eval('.sheet .segmented button', (b) => b.map((x) => x.textContent.trim()));
    assert(!modes.includes('Journal'), 'C6 quick add has no Journal option: ' + modes.join(','));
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
    await go(p, '#stats'); await p.locator('#pulse-habits').scrollIntoViewIfNeeded(); await p.waitForTimeout(350);
    assert(/Floss/.test(await p.textContent('#pulse-habits .rate-list')), 'D5 Stats shows habit stats');
    assert(await p.locator('[role=tablist][aria-label="Stats section"]').count() === 0 && await p.locator('#st-workouts').count() === 1 && await p.locator('#st-sleep').count() === 1, 'D6 (2.5.4) one page, no sub-tabs: habits, tasks, workouts and sleep');
    assert(/This week/.test(await p.textContent('#st-per-btn')), 'D7 This week by default, on the period button');
    await p.click('#st-per-btn'); await p.waitForTimeout(350);
    assert(await p.locator('.action-menu .menu-item').count() === 6 && (await p.getAttribute('#st-per-week', 'aria-checked')) === 'true', 'D7b the button opens all six ranges, the current one checked');
    await p.click('#st-per-month'); await p.waitForTimeout(400);
    assert(/This month/.test(await p.textContent('#st-per-btn')) && /This month/.test(await p.textContent('#pulse-habits')), 'D8 picking a range switches every number');
    await go(p, '#calendar'); await go(p, '#stats');
    assert(/This month/.test(await p.textContent('#st-per-btn')), 'D9 the period is remembered while navigating');
    await p.click('#st-manage-habits'); await p.waitForTimeout(300);
    assert((await p.evaluate(() => location.hash)) === '#settings/habits' && await p.locator('#habit-new').count() === 1, 'D10 Manage habits opens Settings › Habits');
    await ctx.close();
  }
  {
    const { ctx, p } = await open(browser, base());
    await go(p, '#stats'); await p.locator('#pulse-habits').scrollIntoViewIfNeeded(); await p.waitForTimeout(300);
    assert(/No habit stats yet/.test(await p.textContent('.view-stats')), 'D11 Stats empty state with no habits');
    await ctx.close();
  }

  // ===== Tasks lines open their tasks; All time (Stats, Dec 2026) =====
  {
    const task = (id, title, o = {}) => ({ id, title, date: '2026-11-16', time: null, recur: { type: 'none', days: [], interval: 1 }, done: false, doneDates: {}, exceptions: [], order: 1, category: null, notes: '', createdAt: 1, ...o });
    const { ctx, p } = await open(browser, base({ tasks: [
      task('t1', 'Trash', { recur: { type: 'daily', days: [], interval: 1 }, doneDates: { '2026-11-16': true }, doneAt: { '2026-11-16': new Date(2026, 10, 16, 8, 0).getTime() } }),
      task('t2', 'Pay bill', { date: '2026-11-10', done: true, doneOn: '2026-11-17', completedAt: new Date(2026, 10, 17, 9, 0).getTime(), order: 2 }),
    ] }));
    await go(p, '#stats'); await p.locator('#pulse-tasks').scrollIntoViewIfNeeded();
    const txt = (sel) => p.evaluate((s) => document.querySelector(s)?.textContent ?? null, sel);
    assert(/All tasks completed\s*2/.test(await txt('#st-line-all')) && /Missed\s*1/.test(await txt('#st-line-missed')) && await p.locator('#st-line-day').count() === 1, 'E1 Tasks has All tasks completed, Done on the day and Missed lines');
    await p.click('#st-line-all'); await p.waitForTimeout(150);
    const all = await p.$$eval('.st-tasks[data-line="all"] .st-task', (b) => b.map((x) => x.textContent));
    assert(all.length === 2 && /^Pay bill.*was due Nov 10/.test(all[0]) && /^Trash/.test(all[1]) && (await p.getAttribute('#st-line-all', 'aria-expanded')) === 'true', 'E2 the line opens its tasks on the page, newest first, a late one says when it was due: ' + all.join(' | '));
    await p.click('.st-tasks[data-line="all"] .st-task[data-id="t2"]'); await p.waitForTimeout(400);
    assert((await txt('.task-view-sheet .sheet-title')) === 'Pay bill' && await p.locator('.task-view-sheet .tv-edit').count() === 1, 'E3 a task opens the task view with Edit');
    await p.keyboard.press('Escape'); await p.waitForTimeout(350);
    await p.click('#st-line-missed'); await p.waitForTimeout(150);
    assert(await p.locator('.st-tasks').count() === 1 && /Trash.*Nov 17/.test(await txt('.st-tasks[data-line="missed"]')), 'E4 one list open at a time; Missed lists the missed day');
    await p.click('#st-line-missed'); await p.waitForTimeout(150);
    assert(await p.locator('.st-tasks').count() === 0, 'E5 tap again to close');
    await p.click('#st-per-btn'); await p.waitForTimeout(350); await p.click('#st-per-all'); await p.waitForTimeout(400);
    assert(/All time/.test(await p.textContent('#st-per-btn')) && /All time/.test(await txt('#pulse-tasks')) && await p.locator('#pulse-kpis .chg').count() === 0, 'E6 All time: nothing to compare with');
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
    await go(p, '#stats'); await p.locator('#st-workouts').scrollIntoViewIfNeeded(); await p.waitForTimeout(350);
    assert(await p.locator('.view-stats .strength-link, .view-stats .link-btn').count() === 0 && !/All workouts/.test(await p.textContent('.view-stats')), 'E7 no links back to the old Stats page');
    // an exercise page's own "Log" button is untouched
    await go(p, '#exercise/sq');
    assert(await p.locator('#log-btn').count() === 1, 'E9 exercise page keeps its Log button (next to Start for strength)');
    await ctx.close();
  }
  {
    const { ctx, p } = await open(browser, base());
    await go(p, '#stats'); await p.locator('#st-workouts').scrollIntoViewIfNeeded(); await p.waitForTimeout(300);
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
