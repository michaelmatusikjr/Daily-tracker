// v1.9.1: QA fixes: focus back to the row after View task. (The photo checks went with task photos in 2.8.0.)
const { chromium } = require('playwright');
const URL = 'http://127.0.0.1:8080/';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const NOW = new Date(2026, 10, 18, 10, 0);
const TODAY = '2026-11-18';
const task = (id, title, o = {}) => ({ id, title, notes: '', date: TODAY, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, createdAt: 1, ...o });
const base = (o = {}) => ({ version: 4, settings: { onboarded: true, theme: 'light', weekStart: 1 }, categories: [{ id: 'c1', name: 'Work', color: '#3b82f6' }], tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });
async function open(browser, { data = base(), second = null } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 820 }, serviceWorkers: 'block', acceptDownloads: true });
  await ctx.addInitScript(([d, q]) => {
    if (localStorage.getItem('dailyTracker:profiles')) return;
    const profiles = [{ id: 'pa', name: 'Alice', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }];
    if (q) { profiles.push({ id: 'pb', name: 'Bob', avatar: { type: 'emoji', emoji: '', color: '#10b981' } }); localStorage.setItem('dailyTracker:data:pb', q); }
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'pa', profiles }));
    localStorage.setItem('dailyTracker:data:pa', d);
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
  }, [JSON.stringify(data), second && JSON.stringify(second)]);
  const p = await ctx.newPage();
  await p.clock.install({ time: NOW });
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(URL); await p.waitForTimeout(400);
  return { ctx, p };
}
const go = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash).then(() => p.waitForTimeout(350));
const stored = (p, id) => p.evaluate((i) => JSON.parse(localStorage.getItem('dailyTracker:data:' + i)), id);
(async () => {
  const browser = await chromium.launch();
  // ===== 4. Focus back to the row after View task (the Completed page was removed in Dec 2026; Today rows keep this) =====
  {
    const data = base({ tasks: [task('a', 'Work item', { category: 'c1' }), task('b', 'Plain', { order: 2 })] });
    const { ctx, p } = await open(browser, { data });
    await p.click('.task:has-text("Plain") .task-main'); await p.waitForTimeout(500);
    await p.keyboard.press('Escape'); await p.waitForTimeout(600);
    assert(await p.evaluate(() => document.activeElement?.classList.contains('task-main') && document.activeElement.closest('.task')?.textContent.includes('Plain')), 'C2 closing View returns focus to its Today row');
    await ctx.close();
  }
  console.log(errs.join('\n') || 'no console errors');
  await browser.close();
})();
