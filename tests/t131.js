// Times-a-week tasks: the form option, the dots and count on Today, the catch-up warning and the week history need a real browser.
const { chromium, assert, task, base, open, stored, finish } = require('./h118.js');
const { setRepeat } = require('./repeat.js');

// Today in these suites is Wed Nov 18 2026; the task week is Sun Nov 15 to Sat Nov 21.
const pw = (id, title, times, days, o = {}) => task(id, title, { date: '2026-11-01', recur: { type: 'perWeek', times, days: [], interval: 2 }, doneDates: Object.fromEntries(days.map((d) => [d, true])), ...o });
const tasks = [
  pw('t1', 'Walk Bella', 4, ['2026-11-15', '2026-11-16', '2026-11-08', '2026-11-09', '2026-11-10', '2026-11-11']),
  pw('t2', 'Practice piano', 3, ['2026-11-15', '2026-11-16', '2026-11-17']),
  pw('t3', 'Read a chapter', 4, []),
  pw('t4', 'Stretch', 2, ['2026-11-16', '2026-11-18']),
];
const row = (p, title) => p.locator('section:not(.future-section) .task', { hasText: title });

(async () => {
  const browser = await chromium.launch();
  const { ctx, p } = await open(browser, { data: base({ tasks }), expandMc: true });

  const walk = row(p, 'Walk Bella');
  assert(await walk.count() === 1, 'A1 a times-a-week task shows today until its count is met');
  const wt = await walk.textContent();
  assert(/2 of 4 this week/.test(wt) && /●●○○/.test(wt), 'A2 dots and "2 of 4 this week": ' + wt);
  assert(!/Needed every day|Can’t reach|Last day/.test(wt), 'A3 no catch-up warning while the days left cover it');
  assert(await row(p, 'Practice piano').count() === 0, 'A4 hidden for the rest of the week once the count is met');
  const read = await row(p, 'Read a chapter').textContent();
  assert(/Needed every day to reach 4/.test(read) && /0 of 4 this week/.test(read), 'A5 catch-up warning when every day left is needed: ' + read);
  const str = row(p, 'Stretch');
  assert(await str.count() === 1 && await str.evaluate((e) => e.classList.contains('done')), 'A6 met by today’s tick: still shown today, as done');

  // Ticking it counts once for the day and leaves it done until tomorrow.
  await walk.locator('.check').click(); await p.waitForTimeout(350);
  assert(/3 of 4 this week/.test(await row(p, 'Walk Bella').textContent()), 'B1 ticking today makes it 3 of 4');
  assert((await stored(p)).tasks.find((t) => t.id === 't1').doneDates['2026-11-18'], 'B2 saved as done today');
  // The task's details show this week and the weeks before.
  await row(p, 'Walk Bella').locator('.task-main').click(); await p.waitForTimeout(450);
  const tv = await p.locator('.task-view').textContent();
  assert(/3 of 4 this week/.test(tv) && /Weeks before: 4 · 0/.test(tv), 'C1 week history in the details: ' + tv.slice(0, 300));
  await p.keyboard.press('Escape'); await p.waitForTimeout(300);

  await p.click('[aria-label="Next day"]'); await p.waitForTimeout(350);
  const tmr = p.locator('.task', { hasText: 'Walk Bella' });
  assert(await tmr.count() === 1 && !(await tmr.evaluate((e) => e.classList.contains('done'))), 'B3 back tomorrow, not done');
  assert(await p.locator('.task', { hasText: 'Stretch' }).count() === 0, 'B4 a met task is gone on the next day of its week');
  await p.click('[aria-label="Next day"]'); await p.click('[aria-label="Next day"]'); await p.click('[aria-label="Next day"]'); await p.waitForTimeout(350);
  assert(await p.locator('.task', { hasText: 'Practice piano' }).count() === 1, 'B5 comes back when the next week starts on Sunday');

  // The form offers "Times a week" with a 1 to 6 stepper and saves it.
  await p.click('.fab'); await p.click('.arc-btn[data-add="task"]'); await p.waitForTimeout(300);
  await p.fill('.sheet input[type=text]', 'Walk the dog');
  await p.check('#task-fixed-day');
  await setRepeat(p, 'perWeek');
  assert(!(await p.locator('#task-fixed-day').isVisible()), 'D4 "Must be done on this day" is hidden for Times a week');
  const stepper = p.locator('.sheet .stepper[aria-label="Times a week"]');
  assert(await stepper.isVisible(), 'D1 the times stepper shows for Times a week');
  await stepper.locator('[aria-label="Increase"]').click();
  await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(400);
  const nt = (await stored(p)).tasks.find((t) => t.title === 'Walk the dog');
  assert(nt && nt.recur.type === 'perWeek' && nt.recur.times === 4, 'D2 saved as 4 times a week: ' + JSON.stringify(nt && nt.recur));
  assert((await stored(p)).version === 31, 'D3 stored at schema 31');
  assert(!nt.fixedDay, 'D5 a box ticked before switching to Times a week is not saved');

  await ctx.close(); await browser.close();
  finish('t131');
})();
