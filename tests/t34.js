// v1.13.0 #19: fewer toasts, top pill, full-screen takeover, subtle animations.
const { chromium, devices } = require('playwright');
const APP = 'http://127.0.0.1:8080/';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const pad = (n) => String(n).padStart(2, '0');
const key = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const TODAY = key(new Date());
const TOMORROW = key(new Date(Date.now() + 86400000));
const task = (id, title, o = {}) => ({ id, title, notes: '', date: TODAY, time: null, duration: null, priority: 0, category: null, reminder: null, reminderAt: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], createdAt: 1, order: 1, ...o });
const base = (o = {}) => ({ version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1 }, categories: [], tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });
const WO = { exercises: [{ id: 'sq', name: 'Squat', type: 'strength' }], workouts: [{ id: 'w1', date: '2026-11-10', exerciseId: 'sq', lines: [{ weight: 185, sets: 3, reps: 5 }], weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '', createdAt: 1 }] };

async function open(browser, data, { reduced = false } = {}) {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block', reducedMotion: reduced ? 'reduce' : 'no-preference' });
  // v1.23.0 (#80): "Missed and completed" starts collapsed; this suite uses its rows.
  await ctx.addInitScript(() => { new MutationObserver(() => { const l = document.getElementById('done-list'); if (l && l.hidden) document.getElementById('done-toggle').click(); }).observe(document, { childList: true, subtree: true }); });
  await ctx.addInitScript((d) => {
    if (localStorage.getItem('dailyTracker:profiles')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p', profiles: [{ id: 'p', name: 'Me', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:p', d);
  }, JSON.stringify(data));
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(m.text()); });
  await p.goto(APP); await p.waitForTimeout(700);
  return { ctx, p };
}
const stored = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:p')));
const toastCount = (p) => p.locator('#toasts .toast').count();

(async () => {
  const browser = await chromium.launch();

  // ===== A. removed toasts =====
  {
    const { ctx, p } = await open(browser, base({ tasks: [task('a', 'Alpha'), task('b', 'Beta')] }));
    await p.click('.task[data-id="a"] .check'); await p.waitForTimeout(400);
    assert(/^Done today, .*Change ?Undo$/.test(await p.textContent('#toasts')) && await p.locator('.takeover').count() === 0, 'A1 completing a task says when, with Change and Undo (4.30): ' + await p.textContent('#toasts'));
    assert((await stored(p)).tasks.find((t) => t.id === 'a').done === true, 'A1b the task is saved as done');
    await p.evaluate(async () => (await import('/js/toast.js')).clearToast());
    await p.evaluate(async () => { const m = await import('/js/actions.js'); m.saveHabit({ name: 'Read', emoji: '📚', color: '#6366f1', schedule: { type: 'daily', days: [] }, goal: { type: 'check', target: 1, unit: '' }, reminder: null, target: null }); });
    await p.waitForTimeout(300);
    assert(await toastCount(p) === 0, 'A3 creating a habit shows no toast');
    await p.evaluate(async () => { const m = await import('/js/actions.js'); m.reorderToday(['b', 'a']); });
    await p.waitForTimeout(300);
    assert(await toastCount(p) === 0, 'A4 reordering shows no toast');
    await p.evaluate(async () => { const m = await import('/js/actions.js'); m.duplicateTask('b'); });
    await p.waitForTimeout(300);
    assert(await toastCount(p) === 0, 'A5 duplicating shows no toast');
    await ctx.close();
  }

  // ===== A. + › Task: viewing day = no toast, other day = "Added to … · View" =====
  {
    const { ctx, p } = await open(browser, base());
    const TF = 'input[placeholder="What do you need to do?"]';
    await p.click('.fab'); await p.click('.arc-btn[data-add="task"]'); await p.waitForTimeout(400);
    await p.fill(TF, 'Buy milk'); await p.keyboard.press('Enter'); await p.waitForTimeout(500);
    assert((await stored(p)).tasks.length === 1, 'A6 + › Task saved a task');
    assert(await toastCount(p) === 0, 'A6b adding for the viewed day shows no toast');
    await p.click('.fab'); await p.click('.arc-btn[data-add="task"]'); await p.waitForTimeout(400);
    await p.fill(TF, 'Dentist');
    const tmw = await p.evaluate(async () => (await import('/js/dates.js')).addDays((await import('/js/dates.js')).todayKey(), 1));
    await p.fill('.sheet input[type=date]:not(#task-ends-on)', tmw); await p.locator('.sheet input[type=date]:not(#task-ends-on)').dispatchEvent('change');
    await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(500);
    const t = p.locator('#toasts .toast');
    assert(await t.count() === 1 && /Added to/.test(await t.innerText()) && await t.locator('.toast-action:last-child').innerText() === 'View', 'A7 adding for another day shows "Added to … View"');
    await ctx.close();
  }

  // ===== C. pill: an Undo-bearing toast sits low, just above the + button (review 8; it used to cover the header) =====
  {
    const { ctx, p } = await open(browser, base({ tasks: [task('a', 'Alpha'), task('b', 'Beta')] }));
    await p.evaluate(async () => { const m = await import('/js/actions.js'); await m.deleteTask('a', (await import('/js/dates.js')).todayKey()); });
    await p.waitForTimeout(450);
    const pill = p.locator('#toasts .toast');
    assert(await pill.count() === 1 && /Deleted/.test(await pill.innerText()), 'C1 delete shows a pill');
    const box = await pill.boundingBox(), fab = await p.locator('.fab').boundingBox();
    assert(box.y > 400, `C2 pill sits in the lower half, clear of the header (y=${Math.round(box.y)})`);
    assert(box.y > fab.y + fab.height, 'C3 the + button moves up, so the pill does not overlap it');
    assert(await p.locator('.task[data-id="a"]').count() === 0, 'C4 task removed (ghost row is gone)');
    await p.screenshot({ path: process.env.SHOTS ? `${process.env.SHOTS}/pill-light.png` : '/dev/null' }).catch(() => {});
    await pill.locator('.toast-action:last-child').click(); await p.waitForTimeout(500);
    assert((await stored(p)).tasks.some((t) => t.id === 'a'), 'C5 Undo restores the task');
    assert(await toastCount(p) === 0, 'C6 pill is gone after Undo');
    // tap dismisses
    await p.evaluate(async () => { const m = await import('/js/actions.js'); await m.deleteTask('b', (await import('/js/dates.js')).todayKey()); });
    await p.waitForTimeout(450);
    await p.locator('#toasts .toast-msg').tap(); await p.waitForTimeout(500);
    assert(await toastCount(p) === 0, 'C7 tapping the pill dismisses it');
    // swipe up dismisses
    await p.evaluate(async () => { const m = await import('/js/actions.js'); await m.deleteTask('a', (await import('/js/dates.js')).todayKey()); });
    await p.waitForTimeout(450);
    const b2 = await p.locator('#toasts .toast').boundingBox();
    const x = b2.x + 40, y = b2.y + b2.height - 6;
    await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x, y - 15, { steps: 3 }); await p.mouse.move(x, y - 45, { steps: 4 }); await p.mouse.up();
    await p.waitForTimeout(500);
    assert(await toastCount(p) === 0, 'C8 swiping the pill up dismisses it');
    await ctx.close();
  }

  // ===== B. all-done takeover =====
  {
    const { ctx, p } = await open(browser, base({ tasks: [task('a', 'Alpha')] }));
    await p.click('.task[data-id="a"] .check'); await p.waitForTimeout(900);
    const tk = p.locator('.takeover');
    assert(await tk.count() === 1 && /Everything done for today/.test(await tk.innerText()), 'B1 completing the last item shows the takeover');
    assert(await p.locator('.takeover button').count() === 0, 'B2 takeover has no button (no Undo)');
    assert(await p.locator('.takeover .confetto').count() === 40, 'B3 confetti present (40 pieces)');
    const r = await tk.boundingBox();
    assert(r.x === 0 && r.y === 0 && r.width >= 380, 'B4 takeover covers the viewport');
    await p.screenshot({ path: process.env.SHOTS ? `${process.env.SHOTS}/takeover-light.png` : '/dev/null' }).catch(() => {});
    await p.waitForTimeout(1500);
    assert(await p.locator('.takeover .confetto').count() === 0, 'B5 confetti removed afterwards');
    await p.mouse.click(10, 300); await p.waitForTimeout(450);
    assert(await tk.count() === 0, 'B6 clicking the backdrop dismisses');
    assert((await stored(p)).tasks[0].done === true, 'B7 dismissing keeps the task done');
    await p.click('.task[data-id="a"] .check'); await p.waitForTimeout(300); // un-complete
    // Escape
    await p.click('.task[data-id="a"] .check'); await p.waitForTimeout(900);
    await p.keyboard.press('Escape'); await p.waitForTimeout(450);
    assert(await p.locator('.takeover').count() === 0, 'B9 Escape dismisses');
    // auto-dismiss (~4 s, no action)
    await p.click('.task[data-id="a"] .check'); await p.waitForTimeout(300);
    await p.click('.task[data-id="a"] .check'); await p.waitForTimeout(900);
    // ~4 s plus the 0.2 s fade; polled, since a loaded machine can run a few hundred ms late.
    await p.waitForFunction(() => !document.querySelector('.takeover'), null, { timeout: 6000 }).catch(() => {});
    assert(await p.locator('.takeover').count() === 0, 'B10 auto-dismisses after ~4 s');
    await ctx.close();
  }

  // ===== B. PR takeover =====
  {
    const { ctx, p } = await open(browser, base(WO));
    await p.evaluate(async () => { const m = await import('/js/actions.js'); m.saveWorkout({ exerciseId: 'sq', date: (await import('/js/dates.js')).todayKey(), lines: [{ weight: 225, sets: 3, reps: 5 }], weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '' }); });
    await p.waitForTimeout(700);
    const tk = p.locator('.takeover');
    assert(await tk.count() === 1 && (await tk.innerText()).includes('Squat') && await tk.locator('.pr-celebration').count() === 1, 'B11 personal record shows the PR celebration');
    assert(await toastCount(p) === 0, 'B12 takeover replaces pills');
    assert(await tk.locator('button').count() === 0, 'B13 PR takeover has no button');
    await ctx.close();
  }

  // ===== B. data-load warning takeover (no auto-dismiss) =====
  {
    const ctx = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block' });
    await ctx.addInitScript(() => {
      if (localStorage.getItem('dailyTracker:profiles')) return;
      localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p', profiles: [{ id: 'p', name: 'Me', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
      localStorage.setItem('dailyTracker:data:p', '{not json');
    });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    await p.goto(APP); await p.waitForTimeout(1000);
    const tk = p.locator('.takeover');
    assert(await tk.count() === 1 && /couldn’t be read/.test(await tk.innerText()), 'B14 unreadable-data takeover appears');
    await p.waitForTimeout(6500);
    assert(await tk.count() === 1, 'B15 it does not auto-dismiss');
    await p.keyboard.press('Escape'); await p.waitForTimeout(400);
    assert(await tk.count() === 0, 'B16 Escape dismisses it');
    await ctx.close();
  }

  // ===== reduced motion =====
  {
    const { ctx, p } = await open(browser, base({ tasks: [task('a', 'Alpha')] }), { reduced: true });
    await p.click('.task[data-id="a"] .check'); await p.waitForTimeout(900);
    assert(await p.locator('.takeover').count() === 1, 'R1 takeover still shows under reduced motion');
    assert(await p.locator('.takeover .confetto, .takeover .confetti').count() === 0, 'R2 no confetti under reduced motion');
    await ctx.close();
  }

  // ===== D. animations =====
  {
    const { ctx, p } = await open(browser, base({ tasks: [task('a', 'Alpha'), task('b', 'Beta')] }));
    const cls = () => p.evaluate(() => document.querySelector('#main .view')?.className || '');
    assert(!/slide-/.test(await cls()), 'D1 no slide on initial load');
    await p.evaluate(() => { location.hash = '#workouts'; }); await p.waitForTimeout(60);
    assert(/slide-r/.test(await cls()), 'D2 Today → Workouts slides in from the right');
    await p.evaluate(() => { location.hash = '#today'; }); await p.waitForTimeout(60);
    assert(/slide-l/.test(await cls()), 'D3 Workouts → Today slides in from the left');
    await p.waitForTimeout(400);
    await p.evaluate(async () => { (await import('/js/ctx.js')).ctx.rerender(); }); await p.waitForTimeout(60);
    assert(!/slide-|enter/.test(await cls()), 'D4 same-tab re-render does not animate');
    await p.evaluate(() => { location.hash = '#stats'; }); await p.waitForTimeout(400);
    await p.evaluate(async () => { (await import('/js/ctx.js')).ctx.rerender(); }); await p.waitForTimeout(60);
    assert(!/slide-|enter/.test(await cls()), 'D5 re-render on Stats does not animate');
    await p.click('#st-per-btn'); await p.waitForTimeout(350); await p.click('#st-per-month'); await p.waitForTimeout(400);
    assert(!/slide-|enter/.test(await cls()), 'D6 (2.5.4) switching the Stats period does not slide');
    await p.evaluate(() => { location.hash = '#today'; }); await p.waitForTimeout(400);
    // add animation
    await p.evaluate(async () => { const m = await import('/js/actions.js'); m.saveTask({ title: 'Gamma', date: (await import('/js/dates.js')).todayKey() }); }); await p.waitForTimeout(40);
    assert(await p.locator('.task.slide-in').count() === 1, 'D7 a newly added task slides in (and only that one)');
    await ctx.close();
  }

  // ===== screenshots (dark) =====
  if (process.env.SHOTS) {
    const { ctx, p } = await open(browser, base({ settings: { onboarded: true, theme: 'dark', weekStart: 1 }, tasks: [task('a', 'Alpha'), task('b', 'Beta')] }));
    await p.evaluate(async () => { const m = await import('/js/actions.js'); await m.deleteTask('a', (await import('/js/dates.js')).todayKey()); });
    await p.waitForTimeout(450);
    await p.screenshot({ path: `${process.env.SHOTS}/pill-dark.png` });
    await ctx.close();
    const o = await open(browser, base({ settings: { onboarded: true, theme: 'dark', weekStart: 1 }, tasks: [task('a', 'Alpha')] }));
    await o.p.click('.task[data-id="a"] .check'); await o.p.waitForTimeout(1900);
    await o.p.screenshot({ path: `${process.env.SHOTS}/takeover-dark.png` });
    await o.ctx.close();
  }

  assert(errs.length === 0, 'no JS errors in the console' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await browser.close();
})();
