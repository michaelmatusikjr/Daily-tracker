// v1.25.3: tapping a passage in the Bible plan sheet on a future day jumps to today and ticks that passage there
// (habits can't be completed in the future); and (merged from t74, v1.25.4) a Bible plan that starts in the future. Phone size, fixed clock (Wed Nov 18 2026).
const { chromium, assert, habit, base, open, stored, go, finish, TODAY } = require('./h118.js');
const TOM = '2026-11-19';
const bibleHabit = () => habit('hb', 'Bible reading', { emoji: '📖', color: '#8b5cf6', bible: { plan: 'canonical', start: TODAY, mode: 'any' } });
const seed = () => base({ habits: [bibleHabit(), habit('h2', 'Water')] });

(async () => {
  const browser = await chromium.launch();
  {
    const { ctx, p } = await open(browser, { data: seed() });
    await p.evaluate(async () => (await import('./js/ctx.js')).ctx.setDate('2026-11-19')); await p.waitForTimeout(400);
    await p.locator('li.habit-row[data-id="hb"] .bible-btn').click(); await p.waitForTimeout(450);
    const btn = p.locator('.sheet.bible-plan .bible-reading[data-idx="1"] .habit-check');
    assert(!(await btn.isDisabled()), 'A1 the passage circle can be tapped on a future day');
    assert(/read today/.test(await btn.getAttribute('aria-label')), 'A2 its label says it is read today');
    await btn.click(); await p.waitForTimeout(700);
    const date = await p.evaluate(async () => (await import('./js/ctx.js')).ctx.ui.date);
    assert(date === TODAY, 'A3 the Today tab jumped to today: ' + date);
    assert(await p.locator('.sheet.bible-plan').count() === 1, 'A4 the plan sheet is open again (one sheet)');
    assert(await p.getAttribute('.sheet.bible-plan .bible-reading[data-idx="1"] .habit-check', 'aria-pressed') === 'true', 'A5 the tapped passage is ticked');
    assert(await p.getAttribute('.sheet.bible-plan .bible-reading[data-idx="0"] .habit-check', 'aria-pressed') === 'false', 'A6 other passages untouched');
    const s = await stored(p);
    assert(JSON.stringify(s.bible.hb) === JSON.stringify({ 1: [null, TODAY] }) || (s.bible.hb[1] && s.bible.hb[1][1] === TODAY && !s.bible.hb[1][0]), 'A7 stored as read today: ' + JSON.stringify(s.bible.hb));
    assert(s.logs.hb && s.logs.hb[TODAY] >= 1 && !(s.logs.hb[TOM]), 'A8 the habit counts today (any reading), not tomorrow: ' + JSON.stringify(s.logs.hb));
    // An already-read passage stays read (no untick) when tapped on a future day.
    await p.click('.sheet.bible-plan #bible-done'); await p.waitForTimeout(450);
    await p.evaluate(async () => (await import('./js/ctx.js')).ctx.setDate('2026-11-19')); await p.waitForTimeout(400);
    await p.locator('li.habit-row[data-id="hb"] .bible-btn').click(); await p.waitForTimeout(450);
    await p.click('.sheet.bible-plan .bible-reading[data-idx="1"] .habit-check'); await p.waitForTimeout(700);
    assert(await p.getAttribute('.sheet.bible-plan .bible-reading[data-idx="1"] .habit-check', 'aria-pressed') === 'true', 'A9 tapping a read passage on a future day keeps it read');
    await ctx.close();
  }
  {
    // Opened on a future day from another tab: goes to the Today tab first, then opens the sheet.
    const { ctx, p } = await open(browser, { data: seed() });
    await go(p, '#habits');
    await p.evaluate(async () => (await import('./js/biblePlan.js')).openBiblePlan('hb', '2026-11-19')); await p.waitForTimeout(450);
    await p.click('.sheet.bible-plan .bible-reading[data-idx="0"] .habit-check'); await p.waitForTimeout(900);
    assert(['#today', '', '#'].includes(await p.evaluate(() => location.hash)), 'B1 on the Today tab: ' + await p.evaluate(() => location.hash));
    assert(await p.locator('.sheet.bible-plan').count() === 1 && await p.getAttribute('.sheet.bible-plan .bible-reading[data-idx="0"] .habit-check', 'aria-pressed') === 'true', 'B2 plan sheet open with the passage ticked');
    await ctx.close();
  }
  // ===== a Bible plan that starts in the future (was t74, v1.25.4): plain check-off until the start date, the plan button after; setup sheet order =====
  {
  const START = '2026-11-20';
  const seed = () => base({ habits: [habit('hb', 'Bible reading', { emoji: '📖', color: '#8b5cf6', bible: { plan: 'canonical', start: START, mode: 'any' } }), habit('h2', 'Water')] });
  const row = (p) => p.locator('li.habit-row[data-id="hb"]');
  const setDate = (p, k) => p.evaluate(async (d) => (await import('./js/ctx.js')).ctx.setDate(d), k).then(() => p.waitForTimeout(400));
  {
    const { ctx, p } = await open(browser, { data: seed(), expandMc: true });
    assert(await row(p).locator('.bible-btn').count() === 0 && await row(p).locator('.habit-check').count() === 1, 'C1 before the start date: a plain circle, no plan button');
    assert(!/Bible in a year|behind/.test(await row(p).textContent()), 'C2 no plan line under the name before the start');
    await row(p).locator('.habit-check').click(); await p.waitForTimeout(600);
    assert(await p.locator('.sheet.bible-plan').count() === 0, 'C3 tapping the circle opens no plan sheet');
    let s = await stored(p);
    assert(s.logs.hb?.[TODAY] === 1 && !s.bible.hb, 'C4 it is checked off like a normal habit (no plan ticks): ' + JSON.stringify(s.logs.hb));
    await row(p).locator('.habit-check').click(); await p.waitForTimeout(600);
    assert(!(await stored(p)).logs.hb?.[TODAY], 'C5 and unchecked again');
    await row(p).locator('.habit-check').click(); await p.waitForTimeout(600);
    await setDate(p, START);
    assert(await row(p).locator('.bible-btn').count() === 1, 'C6 from the start date: the plan button');
    await setDate(p, '2026-11-21');
    await row(p).locator('.bible-btn').click(); await p.waitForTimeout(450);
    await p.click('.sheet.bible-plan .bible-reading[data-idx="0"] .habit-check'); await p.waitForTimeout(700);
    assert((await p.textContent('#toasts')).includes('Your reading plan starts Nov 20'), 'C7 a future-day passage tap before the plan starts says when it starts');
    s = await stored(p);
    assert(!s.bible.hb && s.logs.hb[TODAY] === 1, 'C8 nothing ticked; today’s plain check is kept');
    await ctx.close();
  }
  {
    // Setup sheet order
    const { ctx, p } = await open(browser, { data: base() });
    await p.evaluate(async () => (await import('./js/biblePlan.js')).openBibleSetup({ name: 'Bible', onSave: () => {} })); await p.waitForTimeout(400);
    const order = await p.$$eval('.sheet.bible-setup .form > *', (els) => els.map((e) => e.matches('.bible-plans') ? 'plans' : e.querySelector('#bible-start') ? 'start' : e.querySelector('.segmented') ? 'mode' : 'other'));
    assert(order.filter((x) => x !== 'other').join() === 'mode,start,plans', 'D1 counts-as-done first, then start date, then the plans: ' + order.join());
    await ctx.close();
  }
  }
  await browser.close();
  finish('t73');
})();
