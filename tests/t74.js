// v1.25.4: a Bible plan that starts in the future: a plain check-off habit until its start date, the plan button from then on.
// The setup sheet lists "counts as done when", then the start date, then the plans. Phone size, fixed clock (Wed Nov 18 2026).
const { chromium, assert, habit, base, open, stored, finish, TODAY } = require('./h118.js');
const START = '2026-11-20';
const seed = () => base({ habits: [habit('hb', 'Bible reading', { emoji: '📖', color: '#8b5cf6', bible: { plan: 'canonical', start: START, mode: 'any' } }), habit('h2', 'Water')] });
const row = (p) => p.locator('li.habit-row[data-id="hb"]');
const setDate = (p, k) => p.evaluate(async (d) => (await import('./js/ctx.js')).ctx.setDate(d), k).then(() => p.waitForTimeout(400));

(async () => {
  const browser = await chromium.launch();
  {
    const { ctx, p } = await open(browser, { data: seed(), expandMc: true });
    assert(await row(p).locator('.bible-btn').count() === 0 && await row(p).locator('.habit-check').count() === 1, 'A1 before the start date: a plain circle, no plan button');
    assert(!/Bible in a year|behind/.test(await row(p).textContent()), 'A2 no plan line under the name before the start');
    await row(p).locator('.habit-check').click(); await p.waitForTimeout(600);
    assert(await p.locator('.sheet.bible-plan').count() === 0, 'A3 tapping the circle opens no plan sheet');
    let s = await stored(p);
    assert(s.logs.hb?.[TODAY] === 1 && !s.bible.hb, 'A4 it is checked off like a normal habit (no plan ticks): ' + JSON.stringify(s.logs.hb));
    await row(p).locator('.habit-check').click(); await p.waitForTimeout(600);
    assert(!(await stored(p)).logs.hb?.[TODAY], 'A5 and unchecked again');
    await row(p).locator('.habit-check').click(); await p.waitForTimeout(600);
    await setDate(p, START);
    assert(await row(p).locator('.bible-btn').count() === 1, 'A6 from the start date: the plan button');
    await setDate(p, '2026-11-21');
    await row(p).locator('.bible-btn').click(); await p.waitForTimeout(450);
    await p.click('.sheet.bible-plan .bible-reading[data-idx="0"] .habit-check'); await p.waitForTimeout(700);
    assert((await p.textContent('#toasts')).includes('Your reading plan starts Nov 20'), 'A7 a future-day passage tap before the plan starts says when it starts');
    s = await stored(p);
    assert(!s.bible.hb && s.logs.hb[TODAY] === 1, 'A8 nothing ticked; today’s plain check is kept');
    await ctx.close();
  }
  {
    // Setup sheet order
    const { ctx, p } = await open(browser, { data: base() });
    await p.evaluate(async () => (await import('./js/biblePlan.js')).openBibleSetup({ name: 'Bible', onSave: () => {} })); await p.waitForTimeout(400);
    const order = await p.$$eval('.sheet.bible-setup .form > *', (els) => els.map((e) => e.matches('.bible-plans') ? 'plans' : e.querySelector('#bible-start') ? 'start' : e.querySelector('.segmented') ? 'mode' : 'other'));
    assert(order.filter((x) => x !== 'other').join() === 'mode,start,plans', 'B1 counts-as-done first, then start date, then the plans: ' + order.join());
    await ctx.close();
  }
  await browser.close();
  finish('t74');
})();
