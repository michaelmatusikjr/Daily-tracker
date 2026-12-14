// Desktop (mouse) buttons for what a phone swipes: hover actions on rows, week and calendar buttons. Needs real hover and media queries; the buttons wait a moment before showing.
const { chromium, assert, task, habit, base, open, stored, finish } = require('./h118.js');

(async () => {
  const browser = await chromium.launch();
  const data = base({ tasks: [task('t1', 'Pay bill')], habits: [habit('h1', 'Water')] });
  const date = (p) => p.evaluate(() => import('./js/ctx.js').then((m) => m.ctx.ui.date));
  const labels = (p) => p.$$eval('.row-acts .ra-btn', (e) => e.map((x) => x.getAttribute('aria-label')));

  // ===== A: a mouse shows the swipe buttons on the row under it =====
  {
    const { ctx, p } = await open(browser, { data, hash: '#today', width: 1200, height: 800, touch: false });
    await p.hover('li.task[data-id="t1"] .task-title');
    await p.waitForTimeout(600);
    assert(JSON.stringify(await labels(p)) === '["Missed","Edit","Details","Complete"]', 'A1 hovering a task shows its swipe buttons in swipe order: ' + (await labels(p)).join(','));
    const fits = await p.evaluate(() => { const b = document.querySelector('.row-acts').getBoundingClientRect(); const c = document.querySelector('li.task[data-id="t1"] .check').getBoundingClientRect(); return b.right <= c.left + 1; });
    assert(fits, 'A2 the buttons sit left of the check button, so it stays clickable');
    await p.mouse.move(5, 790); await p.waitForTimeout(200);
    assert(await p.locator('.row-acts').count() === 0, 'A3 moving the mouse away hides them');
    await p.hover('li.task[data-id="t1"] .task-title'); await p.waitForTimeout(600);
    await p.click('.row-acts .ra-btn[aria-label="Complete"]'); await p.waitForTimeout(500);
    const done = await p.evaluate(async () => { const L = await import('./js/logic.js'); const S = await import('./js/store.js'); return L.isTaskDone(S.getState().tasks.find((t) => t.id === 't1'), '2026-11-18'); });
    assert(done, 'A4 Complete marks the task done');
    assert((await stored(p)).tasks.length === 1 && await p.locator('.sheet').count() === 0, 'A5 the click does not also open the task');
    await p.hover('li.habit-row[data-id="h1"] .habit-name'); await p.waitForTimeout(600);
    assert((await labels(p)).includes('Edit'), 'A6 habit rows get the buttons too');
    await p.click('.row-acts .ra-btn[aria-label="Edit"]'); await p.waitForTimeout(500);
    assert(await p.locator('.sheet').count() > 0, 'A7 Edit opens the habit form');
    await ctx.close();
  }

  // ===== B: week and month calendar buttons in the header (mouse only) =====
  {
    const { ctx, p } = await open(browser, { data, hash: '#today', width: 1200, height: 800, touch: false });
    assert(await p.locator('.ws-week').first().isVisible() && await p.locator('.cal-btn').isVisible(), 'B1 week and calendar buttons show with a mouse');
    await p.click('button.ws-week[aria-label="Next week"]'); await p.waitForTimeout(500);
    assert(await date(p) === '2026-11-25', 'B2 Next week moves seven days: ' + await date(p));
    await p.click('button.ws-week[aria-label="Previous week"]'); await p.waitForTimeout(500);
    assert(await date(p) === '2026-11-18', 'B3 Previous week moves back');
    await p.click('.cal-btn'); await p.waitForTimeout(600);
    assert(await p.locator('.today-head.cal-open').count() === 1 && await p.locator('.cal-panel').isVisible(), 'B4 the calendar button opens the month calendar');
    assert(!(await p.locator('.ws-week').first().isVisible()), 'B5 the week buttons hide while the month is open');
    await p.click('.cal-btn'); await p.waitForTimeout(600);
    assert(await p.locator('.today-head.cal-open').count() === 0, 'B6 a second click closes it');
    await ctx.close();
  }

  // ===== C: a phone is unchanged =====
  {
    const { ctx, p } = await open(browser, { data, hash: '#today' });
    assert(!(await p.locator('.ws-week').first().isVisible()) && !(await p.locator('.cal-btn').isVisible()), 'C1 no week or calendar buttons on a phone');
    await p.evaluate(() => document.querySelector('li.task[data-id="t1"]').dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'touch' })));
    await p.waitForTimeout(200);
    assert(await p.locator('.row-acts').count() === 0, 'C2 a touch never shows the hover buttons');
    await ctx.close();
  }

  await browser.close();
  finish('t129');
})();
