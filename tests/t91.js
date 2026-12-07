// v1.35.0 #147: Workouts tab Exercises / History switch: remembered choice, month headings, lazy loading beyond 30,
// date-range chips + Custom sheet, category filter, count line, empty state, PR badges and the row menu as in the exercise history. Phone size.
const { chromium, assert, base, open, go, hold, finish } = require('./h118.js');
const wo = (id, date, exerciseId, lines, extra = {}) => ({ id, date, exerciseId, lines, weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '', createdAt: Date.parse(date) + Number(String(id).replace(/\D/g, '') || 0), ...extra });
const ex = [{ id: 'sq', name: 'Squat', type: 'strength', implement: 'barbell', archived: false, createdAt: 1 }, { id: 'run', name: 'Run', type: 'cardio', archived: false, createdAt: 1 }];
// Today is 2026-11-18. 70 squats: every 2 days going back from Nov 17, plus 3 runs and a time-logged squat.
const days = (n) => { const d = new Date(2026, 10, 17 - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const sq = Array.from({ length: 70 }, (_, i) => wo('s' + i, days(i * 2), 'sq', [{ weight: 100 + (69 - i), sets: 3, reps: 5 }]));
const runs = [wo('r1', '2026-11-16', 'run', [], { distance: 3, time: 1500 }), wo('r2', '2026-10-02', 'run', [], { distance: 5, time: 2400 }), wo('r3', '2026-01-05', 'run', [], { distance: 2, time: 900 })];
const all = [...sq, ...runs];
const txt = (p, sel) => p.textContent(sel).then((t) => t.replace(/\s+/g, ' ').trim());
const rows = (p) => p.locator('.wo-history-list .wo-entry').count();

(async () => {
  const browser = await chromium.launch();
  {
    const { ctx, p } = await open(browser, { data: base({ version: 17, exercises: ex, workouts: all }) });
    await go(p, '#workouts');
    assert(await p.locator('.wo-switch').count() === 1 && await p.locator('.ex-tile').count() === 2 && await p.locator('.wo-history-list').count() === 0, 'A1 the Workouts tab opens on Exercises (the tiles) with the switch on top');
    await p.click('.wo-switch button:has-text("History")'); await p.waitForTimeout(500);
    assert(await p.locator('.ex-grid').count() === 0 && await p.locator('.wo-history-list').count() === 1, 'A2 History replaces the tiles');
    await p.reload(); await p.waitForTimeout(800);
    assert(await p.locator('.wo-history-list').count() === 1 && (await p.getAttribute('.wo-switch button:has-text("History")', 'aria-checked')) === 'true', 'A3 the choice is remembered on this device (survives a reload)');
    assert(await txt(p, '.wo-count') === '73 workouts', 'A4 the count line: ' + await txt(p, '.wo-count'));
    // ===== B. order, month headings, lazy loading =====
    assert(await rows(p) === 30, 'B1 the first 30 entries are rendered: ' + await rows(p));
    const heads = await p.$$eval('.wo-month', (e) => e.map((x) => x.textContent));
    assert(heads[0] === 'Nov 2026' && heads[1] === 'Oct 2026' && heads.every((x) => /^[A-Z][a-z]{2} \d{4}$/.test(x)), 'B2 month headings with short month names: ' + heads.join());
    assert((await p.evaluate(() => getComputedStyle(document.querySelector('.wo-month')).position)) === 'sticky', 'B3 the headings are sticky');
    const ids = await p.$$eval('.wo-history-list .wo-entry', (e) => e.map((x) => x.dataset.id));
    assert(ids[0] === 's0' && ids[1] === 'r1' && ids[2] === 's1', 'B4 newest first (Nov 17, Nov 16, Nov 15): ' + ids.slice(0, 3).join());
    assert(await txt(p, '.wo-history-list .wo-entry .wo-title') === 'Squat🏆' || (await txt(p, '.wo-history-list .wo-entry .wo-title')).startsWith('Squat'), 'B5 rows show the exercise name (showName)');
    await p.evaluate(() => document.querySelector('.wo-sentinel').scrollIntoView());
    await p.waitForTimeout(500);
    assert(await rows(p) === 60, 'B6 scrolling to the end loads the next 30 (60): ' + await rows(p));
    const keep = await p.evaluate(() => { window.__mark = document.querySelector('.wo-history-list .wo-entry'); return true; });
    await p.evaluate(() => document.querySelector('.wo-sentinel').scrollIntoView()); await p.waitForTimeout(500);
    assert(await rows(p) === 73 && await p.evaluate(() => window.__mark === document.querySelector('.wo-history-list .wo-entry')) && await p.locator('.wo-sentinel:not([hidden])').count() === 0, 'B7 the rest loads (73) without re-rendering what was there; the sentinel goes');
    // a month group continues across batches (one heading per month)
    const heads2 = await p.$$eval('.wo-month', (e) => e.map((x) => x.textContent));
    assert(new Set(heads2).size === heads2.length, 'B8 a month is not repeated across batches: ' + heads2.join());
    // ===== C. PR badges, row tap, menu =====
    assert(await p.locator('.wo-history-list .pr-badge').count() > 0, 'C1 PR badges show as in the exercise history');
    await p.click('.wo-history-list .wo-entry >> nth=0 >> .wo-main'); await p.waitForTimeout(500);
    assert((await p.textContent('.sheet-title')) === 'Edit workout', 'C2 tapping a row opens it for editing');
    await p.keyboard.press('Escape'); await p.waitForTimeout(400);
    await hold(p, '.wo-history-list .wo-entry:first-child .wo-main'); await p.waitForTimeout(400);
    assert(await p.locator('.sheet').count() >= 1 && /Edit|Delete/.test(await txt(p, '.sheet')), 'C3 long-press opens the workout menu');
    await p.keyboard.press('Escape'); await p.waitForTimeout(400);
    // ===== D. ranges =====
    await go(p, '#workouts');
    await p.click('.wo-range[data-range="30"]'); await p.waitForTimeout(400);
    const n30 = await rows(p);
    assert(n30 === 16 && await txt(p, '.wo-count') === `${n30} workouts in range` && (await p.getAttribute('.wo-range[data-range="30"]', 'aria-pressed')) === 'true', 'D1 30 days (15 squats + the Nov 16 run): ' + n30 + ' ' + await txt(p, '.wo-count'));
    await p.click('.wo-range[data-range="90"]'); await p.waitForTimeout(400);
    const n90 = await rows(p);
    assert(n90 === 30 && await txt(p, '.wo-count') === '47 workouts in range', 'D2 90 days: 47 in range, 30 shown first: ' + n90 + ' ' + await txt(p, '.wo-count'));
    await p.click('.wo-range[data-range="year"]'); await p.waitForTimeout(400);
    assert(await txt(p, '.wo-count') === '73 workouts in range', 'D3 this year: ' + await txt(p, '.wo-count'));
    await p.click('.wo-range[data-range="custom"]'); await p.waitForTimeout(450);
    assert((await p.textContent('.sheet-title')) === 'Custom range' && await p.locator('#wo-from').count() === 1 && await p.locator('#wo-to').count() === 1, 'D4 Custom opens a sheet with From / To');
    await p.fill('#wo-from', '2026-11-10'); await p.fill('#wo-to', '2026-11-01');
    await p.click('#wo-range-apply'); await p.waitForTimeout(200);
    assert(/after the end date/.test(await txt(p, '.sheet .form-error')), 'D5 From after To is refused');
    await p.fill('#wo-from', '2026-11-01'); await p.fill('#wo-to', '2026-11-10');
    await p.click('#wo-range-apply'); await p.waitForTimeout(500);
    const cids = await p.$$eval('.wo-history-list .wo-entry', (e) => e.map((x) => x.dataset.id));
    assert(await txt(p, '.wo-count') === `${cids.length} workouts in range` && cids.length === 5 && cids.every((id) => id.startsWith('s')) && (await txt(p, '.wo-range[data-range="custom"]')).includes('Nov 1') && (await txt(p, '.wo-range[data-range="custom"]')).includes('Nov 10'), 'D6 custom Nov 1–Nov 10: five squats, the chip shows the dates: ' + cids.join() + ' ' + await txt(p, '.wo-range[data-range="custom"]'));
    // ===== E. category filter + empty state =====
    await p.click('.wo-range[data-range="all"]'); await p.waitForTimeout(400);
    await p.click('.cat-tabs button:has-text("Cardio")'); await p.waitForTimeout(400);
    assert(await rows(p) === 3 && await txt(p, '.wo-count') === '3 workouts' && await p.locator('.wo-history-list .wo-entry .wo-title:has-text("Run")').count() === 3, 'E1 the category tab filters History (Cardio: 3 runs)');
    await p.click('.wo-range[data-range="30"]'); await p.waitForTimeout(400);
    assert(await rows(p) === 1 && await txt(p, '.wo-count') === '1 workout in range', 'E2 category + range combine, singular count: ' + await txt(p, '.wo-count'));
    await p.click('.wo-range[data-range="custom"]'); await p.waitForTimeout(400);
    await p.fill('#wo-from', '2026-06-01'); await p.fill('#wo-to', '2026-06-30'); await p.click('#wo-range-apply'); await p.waitForTimeout(500);
    assert(await p.locator('.wo-history-list').count() === 0 && /No workouts in this range/.test(await txt(p, '.wo-history-panel')) && await txt(p, '.wo-count') === '0 workouts in range', 'E3 an empty range shows the empty state');
    // after a re-render (a delete elsewhere) the filters are kept
    await p.click('.wo-range[data-range="all"]'); await p.waitForTimeout(300);
    await p.click('.wo-history-list .wo-entry >> nth=0 >> .wo-del'); await p.waitForTimeout(500);
    assert(await rows(p) === 2 && await txt(p, '.wo-count') === '2 workouts', 'E4 deleting (with Undo) re-renders with the same filter: ' + await rows(p));
    await p.click('.wo-switch button:has-text("Exercises")'); await p.waitForTimeout(400);
    assert(await p.locator('.ex-tile').count() >= 1 && await p.locator('.wo-history-list').count() === 0, 'E5 back to Exercises: the tiles');
    await ctx.close();
  }
  finish('t91');
  await browser.close();
})();
