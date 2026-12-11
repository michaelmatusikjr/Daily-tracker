// 2.5.0 (user, 2026-12-11): Today's Anytime list sits above the Schedule; the week strip swipes a week at a time.
const { chromium, assert, task, base, open, swipe, finish } = require('./h118.js');
const title = (p) => p.evaluate(() => document.querySelector('.title-long')?.textContent || '');
const sel = (p) => p.evaluate(() => document.querySelector('.ws-day.selected .ws-num')?.textContent);
const headings = (p) => p.$$eval('.view-today > section .section-title', (e) => e.map((x) => x.textContent.trim()));

(async () => {
  const browser = await chromium.launch();
  {
    const { ctx, p } = await open(browser, { data: base({ tasks: [task('t1', 'Gym', { time: '18:00' }), task('t2', 'Buy milk')] }) });
    const h = await headings(p);
    assert(h.indexOf('Anytime') >= 0 && h.indexOf('Anytime') < h.indexOf('Schedule'), 'A1 Anytime comes before Schedule (' + h + ')');

    await swipe(p, '.week-strip', 20);
    assert(/Nov 18/.test(await title(p)), 'B1 a short drag snaps back: still Nov 18');
    await swipe(p, '.week-strip', -160);
    assert(/Nov 25/.test(await title(p)) && (await sel(p)) === '25', 'B2 swipe left: next week, same weekday (Nov 25)');
    assert(await p.locator('.today-head .chip-btn:has-text("Today")').count() === 1, 'B3 the Today button shows the way back');
    await swipe(p, '.week-strip', 160);
    await swipe(p, '.week-strip', 160);
    assert(/Nov 11/.test(await title(p)) && (await sel(p)) === '11', 'B4 swipe right twice: two weeks back (Nov 11)');
    await swipe(p, '.week-strip', -160, { dy: 40 });
    assert(/Nov 18/.test(await title(p)) && !(await p.locator('.today-head.cal-open').count()), 'B5 a sideways swipe that drifts down moves a week and does not open the month');
    await swipe(p, '.week-strip', 0, { dy: 70 });
    assert(await p.locator('.today-head.cal-open').count() === 1, 'B6 pulling down still opens the month');
    await ctx.close();
  }
  finish('t117');
  await browser.close();
})();
