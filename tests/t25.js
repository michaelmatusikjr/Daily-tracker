// v1.9.0: #7 Completed history, #8 focus after delete (reminder-note states are in t24). Task photos (#6) were removed in 2.8.0.
const { chromium } = require('playwright');
const path = require('path');
const URL = 'http://127.0.0.1:8080/';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const NOW = new Date(2026, 10, 18, 10, 0); // Wed Nov 18 2026
const TODAY = '2026-11-18';
const task = (id, title, o = {}) => ({ id, title, notes: '', date: TODAY, time: null, duration: null, priority: 0, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: Number(id.replace(/\D/g, '')) || 1, createdAt: 1, ...o });
const base = (o = {}) => ({ version: 4, settings: { onboarded: true, theme: 'light', weekStart: 1 }, categories: [{ id: 'c1', name: 'Work', color: '#3b82f6' }, { id: 'c2', name: 'Home', color: '#10b981' }], tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });

async function open(browser, { width = 390, dark = false, data = base(), second = null, clock = true, ctxIn = null } = {}) {
  const ctx = ctxIn || await browser.newContext({ viewport: { width, height: 820 }, serviceWorkers: 'block', colorScheme: dark ? 'dark' : 'light', acceptDownloads: true });
  data.settings.theme = dark ? 'dark' : 'light';
  if (!ctxIn) await ctx.addInitScript(([d, q]) => {
    if (localStorage.getItem('dailyTracker:profiles')) return;
    const profiles = [{ id: 'p', name: 'Me', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }];
    if (q) { profiles.push({ id: 'q', name: 'Sam', avatar: { type: 'emoji', emoji: '', color: '#10b981' } }); localStorage.setItem('dailyTracker:data:q', q); }
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p', profiles }));
    localStorage.setItem('dailyTracker:data:p', d);
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
  }, [JSON.stringify(data), second && JSON.stringify(second)]);
  const p = await ctx.newPage();
  if (clock) await p.clock.install({ time: NOW });
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(URL); await p.waitForTimeout(400);
  return { ctx, p };
}
const go = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash).then(() => p.waitForTimeout(350));
const stored = (p, id = 'p') => p.evaluate((i) => JSON.parse(localStorage.getItem('dailyTracker:data:' + i)), id);
const editForm = async (p, title) => { await p.click(`.task:has-text("${title}") .task-main`); await p.waitForTimeout(400); await p.click('.tv-actions .tv-edit'); await p.waitForTimeout(400); };
const formSave = async (p) => { await p.click('.sheet-root:last-child .sheet-foot .btn.primary'); await p.waitForTimeout(500); };
const esc = async (p) => { await p.keyboard.press('Escape'); await p.waitForTimeout(400); };

(async () => {
  const browser = await chromium.launch();

  // ===================== #8 Focus after delete; no photo controls (removed in 2.8.0) =====================
  {
    const { ctx, p } = await open(browser, { data: base({ tasks: [task('t1', 'Fix the sink', { attachments: [{ id: 'old', w: 10, h: 10, type: 'image/jpeg' }] }), task('t2', 'Next task'), task('t3', 'Third task')] }) });
    await p.click('.task:has-text("Fix the sink") .task-main'); await p.waitForTimeout(400);
    assert(await p.locator('.task-view-sheet').count() === 1 && await p.locator('.tv-photos, .photo-thumb, .photo-add').count() === 0, 'P1 View task shows no photo section, even for a task that had photos');
    await p.click('.tv-actions .tv-edit'); await p.waitForTimeout(400);
    assert(await p.locator('.sheet input[type=file], .photo-add, .photo-strip').count() === 0, 'P2 the task form has no photo picker');
    await esc(p); await esc(p);
    const st = await p.evaluate(async () => (await import('./js/store.js')).getState());
    assert(!('attachments' in st.tasks.find((x) => x.id === 't1')), 'P3 old photo references are dropped from the task when the app loads');
    await p.click('.task:has-text("Next task") .task-main'); await p.waitForTimeout(400);
    await p.click('.tv-actions button:has-text("More")'); await p.waitForTimeout(300);
    await p.click('.sheet.action-menu .menu-item:has-text("Delete")'); await p.waitForTimeout(700);
    const foc = await p.evaluate(() => document.activeElement?.closest('.task')?.textContent || document.activeElement?.tagName);
    assert(foc.includes('Third task'), '#8 F1 after deleting from View task, focus moves to the next row: ' + foc);
    await p.click('#toasts .toast-action'); await p.waitForTimeout(300);
    await go(p, '#settings/all');
    assert(await p.locator('.photo-usage').count() === 0, 'P4 Settings has no photo storage row');
    await ctx.close();
  }

  // ===================== #7 Completed =====================
  {
    const ts = (k, h = 12) => new Date(`${k}T${String(h).padStart(2, '0')}:00:00`).getTime();
    const data = base({ tasks: [
      task('a1', 'Café crème order', { done: true, completedAt: ts('2026-11-18', 9), category: 'c1', priority: 3, notes: 'Ask about naïve beans' }),
      task('a2', 'Old done, no timestamp', { date: '2026-10-02', done: true }),
      task('a3', 'Water plants', { date: '2026-11-01', recur: { type: 'daily', days: [], interval: 2 }, doneDates: { '2026-11-16': true, '2026-11-17': true, '2026-11-18': true }, doneAt: { '2026-11-18': ts('2026-11-18', 8) }, category: 'c2' }),
      task('a4', 'Not done yet'),
      task('a6', 'Last year', { date: '2025-12-30', done: true }),
    ] });
    const { ctx, p } = await open(browser, { data });
    await go(p, '#calendar'); await p.click('.avatar-btn'); await p.waitForTimeout(300); await p.click('.menu-item:has-text("Completed tasks")'); await p.waitForTimeout(400);
    assert(await p.evaluate(() => location.hash) === '#completed', 'H1 reachable from Calendar');
    const count = () => p.textContent('.completed-count');
    const titles = () => p.$$eval('.completed-title', (e) => e.map((x) => x.textContent));
    assert((await count()) === '6 completed', 'H2 one row per completed occurrence (3 repeating + 3 one-off): ' + await count());
    const t0 = await titles();
    assert(t0[0] === 'Café crème order' && t0[1] === 'Water plants' && t0.filter((x) => x === 'Water plants').length === 3 && !t0.includes('Not done yet'), 'H3 newest first, recurring occurrences as rows: ' + t0.join(' | '));
    assert((await p.$$eval('.completed-day-head', (e) => e.map((x) => x.textContent)))[0].startsWith('Today'), 'H4 grouped by completion date');
    // Search: accents + notes, debounced
    await p.fill('.completed-search', 'cafe'); await p.waitForTimeout(400);
    assert((await count()) === '1 completed' && (await titles())[0] === 'Café crème order', 'S1 search is accent-insensitive');
    await p.fill('.completed-search', 'NAIVE'); await p.waitForTimeout(400);
    assert((await count()) === '1 completed', 'S2 search covers notes, case-insensitive');
    await p.fill('.completed-search', ''); await p.waitForTimeout(400);
    // Filters
    await p.click('.completed-filters button:has-text("Category")'); await p.waitForTimeout(300);
    await p.check('.sheet .check-row:has-text("Home") input'); await p.waitForTimeout(300);
    await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(300);
    assert((await count()) === '3 completed' && (await p.textContent('.completed-active')).includes('1 filter on'), 'F1 category filter (+ active count)');
    await p.click('.completed-filters button:has-text("Category")'); await p.waitForTimeout(300);
    await p.check('.sheet .check-row:has-text("No category") input'); await p.uncheck('.sheet .check-row:has-text("Home") input'); await p.waitForTimeout(300);
    await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(300);
    assert((await count()) === '2 completed', 'F2 “No category” (the two one-off tasks with none)');
    await p.click('.completed-active button:has-text("Clear filters")'); await p.waitForTimeout(300);
    assert((await count()) === '6 completed', 'F3 Clear filters');
    const range = async (label) => { await p.click('.completed-filters button >> nth=1'); await p.waitForTimeout(300); await p.check(`.sheet .range-list .check-row:has-text("${label}") input`); await p.waitForTimeout(300); await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(300); return count(); };
    assert((await range('This week')) === '4 completed', 'F4 date: this week (Mon 16 – today)');
    assert((await range('This month')) === '4 completed', 'F5 date: this month');
    assert((await range('Last 30 days')) === '4 completed', 'F6 date: last 30 days');
    assert((await range('This year')) === '5 completed', 'F7 date: this year');
    await p.click('.completed-filters button >> nth=1'); await p.waitForTimeout(300);
    await p.fill('.sheet input[aria-label="From"]', '2026-10-01'); await p.dispatchEvent('.sheet input[aria-label="From"]', 'change');
    await p.fill('.sheet input[aria-label="To"]', '2026-10-31'); await p.dispatchEvent('.sheet input[aria-label="To"]', 'change'); await p.waitForTimeout(300);
    await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(300);
    assert((await count()) === '1 completed' && (await titles())[0] === 'Old done, no timestamp', 'F8 custom range; no timestamp falls back to the due date');
    await p.click('.completed-active button:has-text("Clear filters")'); await p.waitForTimeout(300);
    await p.click('.completed-filters button:has-text("Type")'); await p.waitForTimeout(300);
    await p.click('.sheet .segmented button:has-text("Repeating")'); await p.waitForTimeout(300); await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(300);
    assert((await count()) === '3 completed', 'F10 type: repeating');
    assert(await p.locator('.completed-filters button:has-text("Has photos")').count() === 0, 'F11 no “Has photos” filter (photos removed in 2.8.0)');
    // Filters remembered for the session (navigating away and back)
    await go(p, '#today'); await go(p, '#completed');
    assert((await count()) === '3 completed', 'F12 filters kept for the session');
    await p.click('.completed-active button:has-text("Clear filters")'); await p.waitForTimeout(300);
    // Tap → View → Mark not done → row disappears live
    await p.click('.completed-row:has-text("Café crème order")'); await p.waitForTimeout(500);
    assert(await p.locator('.task-view-sheet').count() === 1, 'T1 tapping a row opens View task');
    await p.click('.tv-done'); await p.waitForTimeout(400);
    await esc(p);
    assert((await count()) === '5 completed' && !(await titles()).includes('Café crème order'), 'T2 Mark not done removes it from the list');
    // completedAt recorded from now on
    await p.evaluate(async () => { const A = await import('./js/actions.js'); A.toggleTask('a4', '2026-11-18'); A.toggleTask('a3', '2026-11-15'); });
    const st = await stored(p);
    // Since v1.21.0 (#73) ticking a past day is a late completion: the one-off keeps completedAt (+ doneOn),
    // a repeating task's occurrence gets a done copy dated today instead of doneAt on the old day.
    const lateCopy = st.tasks.find((x) => x.id === 'late-a3-2026-11-15');
    assert(st.tasks.find((x) => x.id === 'a4').completedAt > 0 && lateCopy && lateCopy.done && lateCopy.completedAt > 0 && lateCopy.lateOf.date === '2026-11-15', 'T3 completedAt recorded (late completion for past days)');
    await ctx.close();
  }
  // Performance: 5000 completions
  {
    const done = {};
    for (let i = 0; i < 5000; i++) { const d = new Date(2026, 10, 18); d.setDate(d.getDate() - i); done[`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`] = true; }
    const data = base({ tasks: [task('big', 'Daily log', { date: '2013-01-01', recur: { type: 'daily', days: [], interval: 2 }, doneDates: done })] });
    const { ctx, p } = await open(browser, { data });
    const t0 = Date.now();
    await go(p, '#completed');
    const ms = Date.now() - t0;
    const rowsN = await p.locator('.completed-row').count();
    assert((await p.textContent('.completed-count')) === '5000 completed' && rowsN === 150 && ms < 2500, `PF1 5000 completions: renders the first 150 rows in ${ms} ms`);
    await p.click('.completed-more'); await p.waitForTimeout(300);
    assert(await p.locator('.completed-row').count() >= 300, 'PF2 Show more loads the next page');
    const t1 = Date.now();
    await p.fill('.completed-search', 'daily'); await p.waitForTimeout(400);
    assert((await p.textContent('.completed-count')) === '5000 completed' && Date.now() - t1 < 1500, 'PF3 search over 5000 stays quick');
    await ctx.close();
  }
  // Layout 320/390/1280 light/dark
  for (const [width, dark] of [[320, false], [320, true], [390, false], [1280, true]]) {
    const data = base({ tasks: [task('a1', 'A rather long completed task title that should truncate nicely', { done: true, completedAt: NOW.getTime(), category: 'c1', priority: 2 })] });
    const { ctx, p } = await open(browser, { width, dark, data });
    await go(p, '#completed');
    const fits = await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
    assert(fits, `Y ${width} ${dark ? 'dark' : 'light'}: Completed fits`);
    if (width === 320) await p.screenshot({ path: path.join(__dirname, `l25-completed-${dark ? 'dark' : 'light'}.png`) });
    await ctx.close();
  }

  console.log(errs.join('\n') || 'no console errors');
  await browser.close();
})();
