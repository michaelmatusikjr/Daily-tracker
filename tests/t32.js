// Habit tapped on a future day (was merged t32 + t71; the weather parts were removed in 2.2.0).
(async () => {
try {
const { chromium } = require('playwright');
const APP = 'http://127.0.0.1:8080/';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const NOW = new Date(2026, 11, 1, 8, 0); // Tue Dec 1 2026, 08:00
const base = () => ({
  version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1 }, categories: [], tasks: [],
  habits: [{ id: 'h1', name: 'Stretch', color: '#10b981', emoji: '🧘', schedule: { type: 'daily' }, goal: { type: 'check' }, createdAt: '2026-11-01' }],
  logs: {}, journal: {}, exercises: [], workouts: [],
});
async function open(browser) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await ctx.addInitScript((d) => {
    if (localStorage.getItem('dailyTracker:profiles')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p', profiles: [{ id: 'p', name: 'Me', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:p', d);
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
    localStorage.setItem('dailyTracker:whatsNewSeen', '9.9.9');
  }, JSON.stringify(base()));
  const p = await ctx.newPage();
  await p.clock.install({ time: NOW });
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  await p.goto(APP); await p.waitForTimeout(700);
  return { ctx, p };
}

await (async () => {
  const browser = await chromium.launch();

  // ===== D. Habit on a future day → toast, nothing logged =====
  {
    const { ctx, p } = await open(browser);
    await p.click('button[aria-label="Next day"]'); await p.waitForTimeout(350);
    const btn = p.locator('.habit-row .habit-check').first();
    assert(await btn.getAttribute('aria-disabled') === 'true', 'D1 future check looks disabled but still takes the tap: ' + (await btn.getAttribute('aria-disabled')) + ' ' + (await btn.isDisabled()));
    await btn.click({ force: true }); await p.waitForTimeout(300); // Playwright treats aria-disabled as disabled; a real tap still fires
    const toast = await p.locator('#toasts').textContent();
    assert(/Habits can only be completed today or on past days/.test(toast), 'D2 toast explains: ' + toast);
    const logs = await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:p')).logs);
    assert(!JSON.stringify(logs).includes('2026-12-02'), 'D3 nothing logged for the future day');
    await p.click('button[aria-label="Previous day"]'); await p.waitForTimeout(350);
    await p.locator('.habit-row .habit-check').first().click(); await p.waitForTimeout(300);
    assert(await p.locator('.habit-row .habit-check.done').count() === 1, 'D4 today still checks off normally');
    await ctx.close();
  }

  assert(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  await browser.close();
})();

} catch (e) { console.log('FAIL: t71: ' + e.stack); process.exitCode = 1; }
})();
