// End dates on repeating tasks: the form field, its hint and the saved value need a real browser.
const { chromium, assert, task, base, open, stored, finish } = require('./h118.js');

// Today in these suites is Wed Nov 18 2026; Nov 16 and Nov 23 are Mondays.
const tasks = [
  task('t1', 'Water plants', { recur: { type: 'daily', days: [], interval: 2 }, endsOn: '2026-11-18', date: '2026-11-10' }),
  task('t2', 'Empty dishwasher', { recur: { type: 'daily', days: [], interval: 2 }, endsOn: '2026-11-30', date: '2026-11-10', doneDates: { '2026-11-17': true } }),
];
const row = (p, title) => p.locator('section:not(.future-section) .task', { hasText: title });
const endVal = (p) => p.evaluate(() => document.querySelector('#task-ends-on')?.value ?? null);
const hint = (p) => p.evaluate(() => document.querySelector('.task-end .field-hint')?.textContent ?? null);

(async () => {
  const browser = await chromium.launch();
  const { ctx, p } = await open(browser, { data: base({ tasks }), expandMc: true });

  assert(await row(p, 'Water plants').count() === 1, 'A1 a task ending today still shows today');
  await p.click('[aria-label="Next day"]'); await p.waitForTimeout(350);
  assert(await p.locator('.task', { hasText: 'Water plants' }).count() === 0, 'A2 gone the day after its end date');
  await p.click('[aria-label="Previous day"]'); await p.waitForTimeout(350);

  // New weekly task on Mondays ending on a Friday.
  await p.click('.fab'); await p.click('.arc-btn[data-add="task"]'); await p.waitForTimeout(300);
  assert(!(await p.locator('#task-ends-on').isVisible()), 'B1 no end date while the task doesn’t repeat');
  await p.fill('.sheet input[type=text]', 'Take out trash');
  await p.fill('.sheet input[type=date] >> nth=0', '2026-11-16');
  await p.selectOption('.sheet select >> nth=1', 'weekly');
  assert(await p.locator('#task-ends-on').isVisible(), 'B2 the end date shows for a repeating task');
  assert(/Leave it blank/.test(await hint(p)), 'B3 blank means it keeps repeating: ' + await hint(p));
  await p.fill('#task-ends-on', '2026-11-10');
  await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(300);
  assert(/can’t be before/.test(await p.textContent('.sheet .form-error')), 'B4 an end before the date isn’t saved');
  await p.fill('#task-ends-on', '2026-11-27');
  assert((await hint(p)) === 'Last one: Mon, Nov 23', 'B5 the hint names the last Monday: ' + await hint(p));
  await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(400);
  const nt = (await stored(p)).tasks.find((t) => t.title === 'Take out trash');
  assert(nt && nt.endsOn === '2026-11-27' && nt.recur.type === 'weekly', 'B6 saved with its end date: ' + JSON.stringify(nt && { endsOn: nt.endsOn, recur: nt.recur }));

  // Times a week: the end runs to that week's Saturday.
  await p.click('.fab'); await p.click('.arc-btn[data-add="task"]'); await p.waitForTimeout(300);
  await p.fill('.sheet input[type=text]', 'Walk the dog');
  await p.selectOption('.sheet select >> nth=1', 'perWeek');
  await p.fill('#task-ends-on', '2026-11-25');
  assert((await endVal(p)) === '2026-11-28', 'C1 moved to the Saturday of that week: ' + await endVal(p));
  assert(/The last week is Nov 22 to Nov 28/.test(await hint(p)), 'C2 the hint names the last week: ' + await hint(p));
  await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(400);
  assert((await stored(p)).tasks.find((t) => t.title === 'Walk the dog')?.endsOn === '2026-11-28', 'C3 saved through Saturday');

  // Editing: the end date shows, and clearing it keeps the task repeating with its past check-offs.
  await row(p, 'Empty dishwasher').locator('.task-main').click(); await p.waitForTimeout(450);
  await p.click('.tv-actions button:has-text("Edit")'); await p.waitForTimeout(400);
  assert((await endVal(p)) === '2026-11-30', 'D1 the edit form shows the end date');
  await p.click('.task-end button:has-text("Clear")');
  await p.click('.sheet-root:last-child .sheet-foot .btn.primary'); await p.waitForTimeout(400);
  const dw = (await stored(p)).tasks.find((t) => t.id === 't2');
  assert(dw && !('endsOn' in dw) && dw.doneDates['2026-11-17'], 'D2 cleared end date, past check-off kept: ' + JSON.stringify(dw));

  await ctx.close(); await browser.close();
  finish('t132');
})();
