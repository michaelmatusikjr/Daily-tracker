// v1.9.0: #7 Completed (page removed Dec 2026; completedAt still recorded), #8 focus after delete (reminder-note states are in t24). Task photos (#6) were removed in 2.8.0.
const { chromium } = require('playwright');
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
    assert(await p.locator('.sheet .photo-add, .sheet .photo-strip').count() === 0 && await p.locator('.sheet input[type=file]').count() === await p.locator('.sheet .pic-more input[type=file]').count(), 'P2 the task form has no photo attachments (only the picture field takes a photo)');
    await esc(p); await esc(p);
    const st = await p.evaluate(async () => (await import('./js/store.js')).getState());
    assert(!('attachments' in st.tasks.find((x) => x.id === 't1')), 'P3 old photo references are dropped from the task when the app loads');
    await p.click('.task:has-text("Next task") .task-main'); await p.waitForTimeout(400);
    await p.click('.tv-actions button:has-text("More")'); await p.waitForTimeout(300);
    await p.click('.sheet.action-menu .menu-item:has-text("Delete")'); await p.waitForTimeout(700);
    const foc = await p.evaluate(() => document.activeElement?.closest('.task')?.textContent || document.activeElement?.tagName);
    assert(foc.includes('Third task'), '#8 F1 after deleting from View task, focus moves to the next row: ' + foc);
    await p.click('#toasts .toast-action:last-child'); await p.waitForTimeout(300);
    await go(p, '#settings/all');
    assert(await p.locator('.photo-usage').count() === 0, 'P4 Settings has no photo storage row');
    await ctx.close();
  }

  // ===================== #7 Completed: the page and its menu entry were removed (Dec 2026) =====================
  {
    const ts = (k, h = 12) => new Date(`${k}T${String(h).padStart(2, '0')}:00:00`).getTime();
    const data = base({ tasks: [
      task('a1', 'Café crème order', { done: true, completedAt: ts('2026-11-18', 9) }),
      task('a3', 'Water plants', { date: '2026-11-01', recur: { type: 'daily', days: [], interval: 2 }, doneDates: { '2026-11-16': true } }),
      task('a4', 'Not done yet'),
    ] });
    const { ctx, p } = await open(browser, { data });
    await p.click('.avatar-btn'); await p.waitForTimeout(300);
    const items = await p.$$eval('.sheet .menu-item', (e) => e.map((x) => x.textContent.trim()));
    assert(items.length && !items.some((x) => /Completed/.test(x)), 'H1 the account menu has no Completed tasks entry: ' + items.join('|'));
    await esc(p);
    await go(p, '#completed');
    assert(await p.locator('.view-completed').count() === 0 && await p.locator('.task:has-text("Not done yet")').count() === 1, 'H2 an old #completed link opens Today');
    // completedAt recorded
    await p.evaluate(async () => { const A = await import('./js/actions.js'); A.toggleTask('a4', '2026-11-18'); A.toggleTask('a3', '2026-11-15'); });
    await p.locator('.when-pick', { hasText: 'Just now' }).click(); await p.waitForTimeout(300);
    const st = await stored(p);
    // Since v1.21.0 (#73) ticking a past day is a late completion: the one-off keeps completedAt (+ doneOn),
    // a repeating task's occurrence gets a done copy dated today instead of doneAt on the old day.
    const lateCopy = st.tasks.find((x) => x.id === 'late-a3-2026-11-15');
    assert(st.tasks.find((x) => x.id === 'a4').completedAt > 0 && lateCopy && lateCopy.done && lateCopy.completedAt > 0 && lateCopy.lateOf.date === '2026-11-15', 'T3 completedAt recorded (late completion for past days)');
    await ctx.close();
  }

  console.log(errs.join('\n') || 'no console errors');
  await browser.close();
})();
