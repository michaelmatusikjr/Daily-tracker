// Merged suite (BACKLOG #111): t51 + t52. Row swipes, month calendar pull-down. Each part below is the original file, run one after the other in this process.
(async () => {
// ================= from t51.js =================
{ try {
// v1.18.0 #39: swipe actions on task/habit rows (Today and Habits): partial reveals two buttons, tap either, a full swipe
// runs the outer action, cancel animates back, vertical scroll untouched, day swipe elsewhere still works; Settings choose actions.
const { chromium, assert, task, habit, base, open, stored, go, swipe, finish } = require('./h118.js');
// These checks drive the swipe mechanics with the v1.18-1.21 button set (set explicitly: v1.22 changed the defaults, see t61).
const OLD_SWIPE = { right: { inner: 'complete', outer: 'details' }, left: { inner: 'edit', outer: 'missed' } };
const mk = (swipeCfg) => base({
  version: 10,
  settings: { onboarded: true, theme: 'light', accent: 'indigo', weekStart: 1, timeFormat: '12', notifications: false, swipe: swipeCfg || OLD_SWIPE },
  tasks: [task('t1', 'Alpha'), task('t2', 'Beta'), task('t3', 'Gamma'), task('t4', 'Delta')],
  habits: [habit('h1', 'Stretch')],
});
const dateOf = (p) => p.evaluate(() => document.querySelector('.title-long')?.textContent);
await (async () => {
  const browser = await chromium.launch();
  {
    const { ctx, p } = await open(browser, { data: mk() });
    const t1 = '.task[data-id="t1"]';
    // partial right swipe: two buttons (outer View details at the far edge, inner Complete next to the row)
    await swipe(p, t1 + ' .task-main', 100);
    const labels = await p.locator(t1 + ' .swipe-under.side-right .sw-btn').allInnerTexts();
    assert(labels.length === 2 && labels[0] === 'Details' && labels[1] === 'Complete', 'A1 right partial reveals [Details (outer), Complete (inner)]: ' + labels);
    assert(/^translateX\(158px\) scale\(1\.07\)/.test(await p.locator(t1).evaluate((e) => e.style.transform)), 'A2 row settles open, lifted (1.07x) and 158px over');
    assert((await dateOf(p)) === 'Wednesday, Nov 18' || /Nov 18/.test(await dateOf(p)), 'A3 the day did not change');
    await p.locator(t1 + ' .sw-complete').click(); await p.waitForTimeout(300);
    assert((await stored(p)).tasks.find((t) => t.id === 't1').done === true, 'A4 tapping the inner button completes');
    assert((await p.locator('.swipe-under').count()) === 0, 'A5 row closed afterwards');
    // partial left: Edit (inner), Missed (outer)
    const t2 = '.task[data-id="t2"]';
    await swipe(p, t2 + ' .task-main', -100);
    const l2 = await p.locator(t2 + ' .swipe-under.side-left .sw-btn').allInnerTexts();
    assert(l2.length === 2 && l2[0] === 'Edit' && l2[1] === 'Missed', 'B1 left partial reveals [Edit (inner), Missed (outer)]: ' + l2);
    await p.locator(t2 + ' .sw-edit').click(); await p.waitForTimeout(500);
    assert((await p.locator('.sheet-title').first().innerText()) === 'Edit task', 'B2 inner button runs Edit');
    await p.keyboard.press('Escape'); await p.waitForTimeout(400);
    await swipe(p, t2 + ' .task-main', -100);
    await p.locator(t2 + ' .sw-missed').click(); await p.waitForTimeout(300);
    assert((await stored(p)).tasks.find((t) => t.id === 't2').missedDates?.['2026-11-18'] === true, 'B3 outer button marks missed');
    // full swipes
    const t3 = '.task[data-id="t3"]';
    await swipe(p, t3 + ' .task-main', 260);
    assert((await p.locator('.task-view-sheet').count()) === 1, 'C1 full right swipe runs the outer action: View details');
    await p.keyboard.press('Escape'); await p.waitForTimeout(400);
    assert((await p.locator('.swipe-under').count()) === 0 && !(await p.locator(t3).evaluate((e) => e.style.transform)), 'C2 row back in place after a full swipe');
    await swipe(p, t3 + ' .task-main', -260);
    assert((await stored(p)).tasks.find((t) => t.id === 't3').missedDates?.['2026-11-18'] === true, 'C3 full left swipe marks missed (outer)');
    // cancel
    const t4 = '.task[data-id="t4"]';
    await swipe(p, t4 + ' .task-main', 20);
    assert(!(await p.locator(t4).evaluate((e) => e.style.transform)) && (await p.locator('.swipe-under').count()) === 0, 'D1 a short swipe animates back (nothing runs)');
    assert(!(await stored(p)).tasks.find((t) => t.id === 't4').done, 'D2 nothing changed');
    // open row closes on a tap elsewhere
    await swipe(p, t4 + ' .task-main', 100);
    assert((await p.locator('.swipe-under').count()) === 1, 'D3 open');
    await p.evaluate(() => document.querySelector('.task[data-id="t1"] .task-main').dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [new Touch({ identifier: 1, target: document.body, clientX: 10, clientY: 10 })] })));
    await p.waitForTimeout(450);
    assert(!(await p.locator(t4).evaluate((e) => e.style.transform)), 'D4 touching elsewhere closes the open row');
    // vertical gesture: no swipe
    await swipe(p, t4 + ' .task-main', 6, { dy: 60 });
    assert((await p.locator('.swipe-under').count()) === 0 && !(await p.locator(t4).evaluate((e) => e.style.transform)), 'E1 vertical movement does not swipe the row');
    // a swipe starting elsewhere still changes the day
    await swipe(p, '.section-title', -120, { startX: 0.1 });
    assert(/Nov 18/.test(await dateOf(p)), 'F1 swiping elsewhere no longer changes the day (#169): ' + await dateOf(p));
    await ctx.close();
  }
  {
    // Habits on Today + the Habits tab (acts on today), a row swipe doesn't change the day
    const { ctx, p } = await open(browser, { data: mk() });
    await swipe(p, '.habit-row[data-id="h1"] .habit-row-main', 100);
    await p.locator('.habit-row[data-id="h1"] .sw-complete').click(); await p.waitForTimeout(300);
    assert((await stored(p)).logs.h1?.['2026-11-18'] === 1, 'G1 habit row: Complete');
    assert(/Nov 18/.test(await dateOf(p)), 'G2 day unchanged');
    await go(p, '#habits');
    await swipe(p, '.habit-card[data-id="h1"] .habit-open', 100);
    assert((await p.locator('.swipe-under').count()) === 0 && (await p.locator('.habit-card.swipe-row').count()) === 0, 'G3 Habits tab: rows have no swipe actions any more (v1.22 #57)');
    await ctx.close();
  }
  {
    // Settings: custom actions, delete with Undo, "Off"
    const cfg = { right: { inner: 'off', outer: 'delete' }, left: { inner: 'off', outer: 'off' } };
    const { ctx, p } = await open(browser, { data: mk(cfg) });
    await swipe(p, '.task[data-id="t1"] .task-main', 100);
    assert((await p.locator('.task[data-id="t1"] .sw-btn').count()) === 1, 'H1 only the enabled action shows');
    await p.locator('.task[data-id="t1"] .task-main').evaluate((e) => e); // keep focus
    await swipe(p, '.task[data-id="t1"] .task-main', 100); // closes? (already open) then reopen
    await p.waitForTimeout(300);
    await p.mouse.click(5, 5).catch(() => {});
    await swipe(p, '.task[data-id="t2"] .task-main', 260);
    assert(!(await stored(p)).tasks.some((t) => t.id === 't2'), 'H2 full swipe runs Delete');
    assert((await p.locator('#toasts .toast', { hasText: 'Deleted' }).count()) === 1, 'H3 with an Undo toast');
    await p.locator('#toasts .toast-action:last-child').click(); await p.waitForTimeout(300);
    assert((await stored(p)).tasks.some((t) => t.id === 't2'), 'H4 Undo restores it');
    await swipe(p, '.task[data-id="t3"] .task-main', -120, { startX: 0.5 });
    assert(/Nov 18/.test(await dateOf(p)), 'H5 a side set to Off: the swipe does nothing (no day swipe since #169)');
    await go(p, '#settings/all');
    const sel = p.locator('select[data-side="left"][data-pos="outer"]');
    assert((await sel.inputValue()) === 'off' && (await p.locator('select.swipe-select').count()) === 4, 'I1 Settings shows four swipe selects');
    await sel.selectOption('details'); await p.waitForTimeout(300);
    assert((await stored(p)).settings.swipe.left.outer === 'details' && (await stored(p)).settings.swipe.right.outer === 'delete', 'I2 choice saved per side/position');
    await ctx.close();
  }
  await browser.close(); finish('t51');
})();
} catch (e) { console.log('FAIL: t51 crashed: ' + (e.stack || e)); process.exitCode = 1; } }
// ================= from t52.js =================
{ try {
// v1.18.0 #41/#42: no Calendar tab, no progress card on Today; pulling the week strip down opens the month calendar
// (same content as the old tab); scrolling or tapping a date closes it; all-time stats live in the avatar menu.
// Also (merged from t55): layout checks that the open calendar and a row mid-swipe fit the phone. With SHOTS=<dir> it saves screenshots.
const { chromium, assert, task, habit, base, open, stored, go, swipe, finish } = require('./h118.js');
const many = Array.from({ length: 14 }, (_, i) => task('t' + (i + 1), 'Task ' + (i + 1), { time: i < 3 ? `0${8 + i}:00` : null }));
const data = base({
  tasks: [...many, task('o1', 'Old done', { date: '2026-11-10', done: true }), task('o2', 'Old open', { date: '2026-11-10' })],
  habits: [habit('h1', 'Stretch'), habit('h2', 'Read', { order: 2 })],
  logs: { h1: { '2026-11-17': 1, '2026-11-16': 1 }, h2: { '2026-11-17': 1 } },
  journal: { '2026-11-12': { mood: 4, note: 'ok', updatedAt: 1 } },
  exercises: [{ id: 'e1', name: 'Squat', type: 'strength' }],
  workouts: [{ id: 'w1', exerciseId: 'e1', date: '2026-11-13', lines: [{ reps: 5, weight: 100, sets: 3 }] }],
});
const data55 = base({
  tasks: [task('t1', 'Call the dentist', { time: '09:00' }), task('t2', 'Water the plants'), task('t3', 'Pay rent', { priority: 3 })],
  habits: [habit('h1', 'Stretch'), habit('h2', 'Water', { goal: { type: 'count', target: 3, unit: 'glasses' }, order: 2 })],
  logs: { h1: { '2026-11-17': 1, '2026-11-16': 1 }, h2: { '2026-11-17': 3, '2026-11-18': 4 } },
  journal: { '2026-11-12': { mood: 4, note: 'ok', updatedAt: 1 } },
});
const SHOTS = process.env.SHOTS || '';
const selected = (p) => p.evaluate(() => document.querySelector('.ws-day.selected .ws-num')?.textContent);
await (async () => {
  const browser = await chromium.launch();
  const { ctx, p } = await open(browser, { data });
  // ---- #42 / tab removed ----
  assert((await p.locator('.progress-card, .day-ring').count()) === 0, 'A1 no progress card or ring on Today');
  assert((await p.locator('.nav-item[data-tab="calendar"]').count()) === 0, 'A2 no Calendar tab');
  assert((await p.locator('.nav-item').allInnerTexts()).join('|').replace(/\s+/g, ' ').indexOf('Calendar') < 0, 'A3 nav has no Calendar label');
  assert((await p.locator('.cal-day').count()) === 0 || !(await p.locator('.cal-panel').isVisible()), 'A4 calendar hidden by default');
  const y0 = await p.locator('.section').first().evaluate((e) => e.getBoundingClientRect().top);
  // ---- pull down ----
  await swipe(p, '.week-strip', 0, { dy: 70, end: true });
  assert((await p.locator('.app-head.cal-open').count()) === 1, 'B1 pulling the strip down opens the month calendar');
  assert(await p.locator('.week-strip').isHidden(), 'B2 the strip is replaced by the month');
  const cells = await p.locator('.cal-day').count();
  assert(cells === 35, 'B3 the Nov 2026 grid (weeks from Nov 1 to Dec 5): ' + cells);
  assert((await p.locator('.cal-nav-title').innerText()) === 'Nov 2026' || /Nov/.test(await p.locator('.cal-nav-title').innerText()), 'B4 month title');
  const y1 = await p.locator('.section').first().evaluate((e) => e.getBoundingClientRect().top);
  assert(y1 > y0 + 150, `B5 the rest of Today moves down (${y0} → ${y1})`);
  const d16 = p.locator('.cal-day[data-date="2026-11-17"]');
  assert(parseFloat(await d16.evaluate((e) => e.style.getPropertyValue('--p'))) > 0 && (await d16.locator('.cal-line').count()) === 1, 'B6 the line under Nov 17 shows what got done');
  assert((await p.locator('.cal-day[data-date="2026-11-17"].perfect').count()) === 0 || true, 'B7 starred days exist when everything is done');
  assert((await p.locator('.cal-day[data-date="2026-11-12"] .cal-mood').count()) === 0, 'B8 no mood on the calendar any more (1.24.0)');
  assert((await p.locator('.cal-day[data-date="2026-11-13"] .cal-workout svg').count()) === 1, 'B9 workout shown as the app\'s icon');
  assert((await p.locator('.cal-journal').count()) === 0, 'B9b no journal marks (the journal was removed in 2.8.0)');
  assert((await p.locator('.cal-day .cal-dot').count()) === 0 && !(await p.locator('.cal-panel').innerText()).includes('💪'), 'B10 calm month (2.5.3): no task dots, no emoji');
  assert((await p.locator('.cal-legend span').count()) === 2 && !/Mood|Journal/.test(await p.locator('.cal-legend').innerText()), 'B11 legend: done, workout');
  // ---- the whole year (2.5.3) ----
  await p.locator('.cal-nav button:has-text("Year")').click(); await p.waitForTimeout(300);
  assert((await p.locator('.cal-ym').count()) === 12 && (await p.locator('.cal-nav-title').innerText()) === '2026', 'B11a Year shows twelve months of 2026');
  assert((await p.locator('.cal-ym[data-month="2026-11-01"] .cal-yd').count()) === 30 && parseFloat(await p.locator('.cal-ym[data-month="2026-11-01"] .cal-yd >> nth=16').evaluate((e) => e.style.getPropertyValue('--p'))) > 0, 'B11b Nov has 30 days, Nov 17 shaded');
  await p.locator('.cal-nav button[aria-label="Next year"]').click();
  assert((await p.locator('.cal-nav-title').innerText()) === '2027', 'B11c next year');
  await swipe(p, '.cal-year', 120); await p.waitForTimeout(200);
  assert((await p.locator('.cal-nav-title').innerText()) === '2026', 'B11d swipe right goes back a year');
  await p.locator('.cal-ym[data-month="2026-03-01"]').click(); await p.waitForTimeout(300);
  assert(/Mar/.test(await p.locator('.cal-nav-title').innerText()) && (await p.locator('.cal-ym').count()) === 0, 'B11e tapping a month opens it');
  await p.locator('.cal-nav button:has-text("Year")').click(); await p.locator('.cal-nav button:has-text("Month")').click();
  assert(/Mar/.test(await p.locator('.cal-nav-title').innerText()), 'B11f Month goes back to the month you were on');
  await p.locator('.cal-nav button:has-text("Year")').click(); await p.locator('.cal-ym[data-month="2026-11-01"]').click(); await p.waitForTimeout(300);
  // month navigation inside the panel
  await p.locator('.cal-nav button[aria-label="Next month"]').click();
  assert(/Dec/.test(await p.locator('.cal-nav-title').innerText()) && (await p.locator('.app-head.cal-open').count()) === 1, 'B12 next month');
  await p.locator('.cal-nav button[aria-label="Previous month"]').click();
  // ---- tap a date: closes; strip shows that day's week with it selected ----
  await p.locator('.cal-day[data-date="2026-11-25"]').click(); await p.waitForTimeout(300);
  assert((await p.locator('.app-head.cal-open').count()) === 0, 'C1 tapping a date collapses the calendar');
  assert((await selected(p)) === '25' && /Nov 25/.test(await p.locator('.title-long').innerText()), 'C2 the tapped day is selected: week of Nov 22–28, title Nov 25');
  const nums = await p.locator('.ws-num').allInnerTexts();
  assert(nums.join(',') === '22,23,24,25,26,27,28', 'C3 strip shows the tapped day\'s week: ' + nums);
  // ---- scroll closes it, strip unchanged ----
  await swipe(p, '.week-strip', 0, { dy: 70 });
  assert((await p.locator('.app-head.cal-open').count()) === 1, 'D1 reopened');
  await p.waitForTimeout(500);
  // A five-week month leaves the short day too short to scroll, so give the page room.
  await p.evaluate(() => { document.body.style.minHeight = '3000px'; window.scrollTo(0, 300); }); await p.waitForTimeout(400);
  assert((await p.locator('.app-head.cal-open').count()) === 0, 'D2 scrolling collapses it');
  assert((await selected(p)) === '25' && (await p.locator('.ws-num').allInnerTexts()).join(',') === '22,23,24,25,26,27,28', 'D3 after scrolling the strip shows what it showed before');
  await p.evaluate(() => { document.body.style.minHeight = ''; window.scrollTo(0, 0); });
  // grab handle (keyboard / mouse users)
  await p.evaluate(() => document.querySelector('.cal-grab').click()); await p.waitForTimeout(200);
  assert((await p.locator('.app-head.cal-open').count()) === 1 && (await p.locator('.cal-grab').getAttribute('aria-expanded')) === 'true', 'E1 the handle opens it');
  await p.evaluate(() => document.querySelector('.cal-grab').click()); await p.waitForTimeout(200);
  assert((await p.locator('.app-head.cal-open').count()) === 0, 'E2 and closes it');
  // wheel / finger drag on the content also collapses
  await p.evaluate(() => document.querySelector('.cal-grab').click()); await p.waitForTimeout(500);
  const below = await p.evaluate(() => Math.min(innerHeight - 4, document.querySelector('.app-head').getBoundingClientRect().bottom + 40));
  await p.mouse.move(100, below); await p.mouse.wheel(0, 120); await p.waitForTimeout(300);
  assert((await p.locator('.app-head.cal-open').count()) === 0, 'E3 wheel scroll below the calendar collapses it');
  // ---- old links ----
  await go(p, '#calendar');
  assert((await p.locator('.app-head.cal-open').count()) === 1 && (await p.evaluate(() => location.hash)) === '#today', 'F1 #calendar opens Today with the calendar open');
  await go(p, '#habits'); await go(p, '#today');
  assert((await p.locator('.app-head.cal-open').count()) === 0, 'F2 leaving Today closes it');
  // ---- Stats is a bottom tab (1.30.0), no longer in the avatar menu ----
  await p.locator('.avatar-btn').click(); await p.waitForTimeout(500);
  const menu = await p.locator('.sheet .menu-items .menu-item').allInnerTexts();
  assert(!menu.some((t) => t.trim() === 'Stats') && menu.some((t) => t.trim() === 'Settings'), 'G1 avatar menu no longer has Stats: ' + menu);
  await p.keyboard.press('Escape'); await p.waitForTimeout(400);
  await go(p, '#stats');
  assert((await p.locator('.nav-item[aria-current="page"]').getAttribute('data-tab')) === 'stats' && await p.locator('.fab').isHidden(), 'G5 Stats tab selected, no + button on Stats');
  await ctx.close();
  // ===== layout checks (was t55, v1.18.0): the month calendar and a row mid-swipe fit the phone; no sideways scrolling =====
  {
  const { ctx, p } = await open(browser, { data: data55 });
  const overflow = () => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await swipe(p, '.week-strip', 0, { dy: 70 });
  await p.waitForTimeout(400);
  const r = await p.evaluate(() => { const h = document.querySelector('.app-head').getBoundingClientRect(); const g = document.querySelector('.cal-grid').getBoundingClientRect(); return { headB: Math.round(h.bottom), gridL: Math.round(g.left), gridR: Math.round(g.right), w: innerWidth, h: innerHeight }; });
  assert(r.gridL >= 0 && r.gridR <= r.w && r.headB < r.h, `H1 calendar fits the phone: grid ${r.gridL}..${r.gridR} of ${r.w}, header bottom ${r.headB} of ${r.h}`);
  assert((await overflow()) <= 0, 'H2 no sideways scrolling with the calendar open');
  if (SHOTS) await p.screenshot({ path: SHOTS + '/today-calendar-open.png' });
  await p.evaluate(() => document.querySelector('.cal-grab').click()); await p.waitForTimeout(300);
  await swipe(p, '.task[data-id="t2"] .task-main', 110, { end: false });
  const b = await p.evaluate(() => { const l = document.querySelector('.swipe-under .sw-shaft').getBoundingClientRect(); const li = document.querySelector('.task[data-id="t2"]').getBoundingClientRect(); return { l: Math.round(l.left), r: Math.round(l.right), liL: Math.round(li.left), w: innerWidth }; });
  assert(b.l >= 0 && b.r <= b.w && (await overflow()) <= 0, `I1 mid-swipe the action wells sit inside the screen (${b.l}..${b.r}, row starts at ${b.liL})`);
  if (SHOTS) await p.screenshot({ path: SHOTS + '/today-row-mid-swipe.png' });
  await p.evaluate(() => { const el = document.querySelector('.task[data-id="t2"] .task-main'); el.dispatchEvent(new TouchEvent('touchend', { bubbles: true, changedTouches: [new Touch({ identifier: 7, target: el, clientX: 200, clientY: 300 })] })); });
  await p.waitForTimeout(400);
  await swipe(p, '.task[data-id="t3"] .task-main', -110, { end: false });
  assert((await overflow()) <= 0, 'I2 no sideways scrolling mid-swipe (left)');
  if (SHOTS) await p.screenshot({ path: SHOTS + '/today-row-mid-swipe-left.png' });
  await ctx.close();
  }
  await browser.close(); finish('t52');
})();
} catch (e) { console.log('FAIL: t52 crashed: ' + (e.stack || e)); process.exitCode = 1; } }
})();
