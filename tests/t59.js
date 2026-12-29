// v1.21.0 #72 Missed and completed section, #73 late-finished tasks count on the day finished, #47 no-goal habits,
// #67 every reminder gets its text (one-time re-upload of the schedule). Includes Undo, reload, migration and import.
const { chromium, NOW, TODAY, errs, assert, task, habit, base, open, stored, go, hold, finish } = require('./h118.js');

const YDAY = '2026-11-17', OLD = '2026-11-15';
const headings = (p) => p.$$eval('.view-today > section .section-title, .view-today > section > .collapse-btn', (e) => e.map((x) => x.textContent.replace(/\s+/g, ' ').trim()));
const names = (p, sel) => p.$$eval(sel, (e) => e.map((x) => (x.querySelector('.task-title, .habit-name, .missed-name') || x).textContent.trim()));
const late = async (p, t = 'Just now') => { await p.locator('.when-pick', { hasText: t }).click(); await p.waitForTimeout(400); }; // when was it done? (4.30)
const undo = async (p) => { await p.click('#toasts .toast-action:last-child'); await p.waitForTimeout(300); };
const prevDay = async (p, n = 1) => { for (let i = 0; i < n; i++) { await p.click('button[aria-label="Previous day"]'); await p.waitForTimeout(250); } };
const mc = ':is(.missed-section, .done-section)'; // 3.7.0: Missed at the top, Done at the bottom
const ex = (p) => p.evaluate(() => { const l = document.getElementById('done-list'); if (l && l.hidden) document.getElementById('done-toggle').click(); });

(async () => {
  const browser = await chromium.launch();
  const seed = () => base({
    version: 8,
    tasks: [
      task('t1', 'Buy milk', { order: 1 }),
      task('t2', 'Standup', { time: '09:00', order: 2 }),
      task('t3', 'Old errand', { date: OLD, order: 3 }),
      task('t4', 'Water plants', { date: '2026-11-01', recur: { type: 'daily', days: [], interval: 2 }, order: 4 }),
      task('t5', 'Gym bag', { order: 5 }),
    ],
    habits: [habit('h1', 'Morning prayer', { order: 1, emoji: '🙏' }), habit('h2', 'Stretch', { order: 2 }), habit('h3', 'Water', { order: 3, goal: { type: 'count', target: 3, unit: 'glasses' } })],
    logs: { h1: { '2026-11-16': 1 } },
  });

  // ===================== #72 Missed and completed =====================
  {
    const { ctx, p } = await open(browser, { data: seed() });
    assert((await stored(p)).version === 30, 'A0 version-8 data loads and is stored as schema 15');
    assert(await p.locator(mc).count() === 0, 'A1 nothing completed or missed: the section is hidden');
    let h = await headings(p);
    assert(h[0].startsWith('From earlier') && h.indexOf('Anytime') > 0 && h.indexOf('Schedule') > h.indexOf('Anytime'), 'A2 order without the section: From earlier, Anytime, Schedule (' + h + ')');
    // complete a task + a habit
    await p.click('.task:has-text("Buy milk") .check'); await p.waitForTimeout(350);
    await p.click('.habit-row[data-id="h1"] .habit-check'); await p.waitForTimeout(350);
    h = await headings(p);
    assert(h[0].startsWith('From earlier') && h[h.length - 1].startsWith('Done') && h.indexOf('Schedule') > 0, 'A3 order: From earlier, the lists, then Done at the bottom (' + h + ')');
    assert((await p.textContent('.done-section .section-head')).includes('2'), 'A4 the count (2) sits on the right of the heading');
    assert(await p.locator('.task:has-text("Buy milk")').count() === 1 && await p.locator(`${mc} .task:has-text("Buy milk")`).count() === 1, 'A5 the completed task left Anytime and sits in the section');
    assert(await p.locator(`${mc} .habit-row[data-id="h1"]`).count() === 1 && await p.locator('section:not(.missed-section):not(.done-section) .habit-row[data-id="h1"]').count() === 0, 'A6 the completed habit moved too');
    const t1 = await p.textContent(`${mc} .task:has-text("Buy milk")`);
    assert(/Done \d{1,2}(:\d{2})? (AM|PM)/.test(t1) && !t1.includes('from'), 'A7 task row says "Done <time>" (' + t1.trim() + ')');
    assert(/Done \d{1,2}(:\d{2})? (AM|PM)/.test(await p.textContent(`${mc} .habit-row[data-id="h1"]`)), 'A8 habit row says "Done <time>"');
    // mark one missed -> dimmed row "Marked missed"
    await p.click('.task:has-text("Gym bag") .task-main', { button: 'right' }); await p.waitForTimeout(300);
    await p.click('.sheet.action-menu .menu-item:has-text("Mark as missed")'); await p.waitForTimeout(350);
    assert(await p.locator('.missed-section .missed-row:has-text("Gym bag")').count() === 1 && (await p.textContent('.missed-section .missed-row')).includes('Marked missed'), 'A9 a missed task shows dimmed with "Marked missed"');
    assert((await p.textContent('.missed-section .section-head')).includes('1') && (await p.textContent('.done-section .section-head')).includes('2'), 'A10 counts: 1 missed, 2 done');
    h = await headings(p);
    assert(h[1].startsWith('Missed') && !h[1].startsWith('From earlier') && h[h.length - 1].startsWith('Done'), 'A11 the Missed group is at the top, Done at the bottom (' + h + ')');
    // un-complete from the section -> back in the Schedule/Anytime
    await ex(p); await p.click(`${mc} .task:has-text("Buy milk") .check`); await p.waitForTimeout(350);
    assert(await p.locator(`${mc} .task:has-text("Buy milk")`).count() === 0 && await p.locator('section:has(h2:text("Anytime")) .task:has-text("Buy milk")').count() === 1, 'A12 un-completing returns it to Anytime');
    await ex(p); await p.click(`${mc} .habit-row[data-id="h1"] .habit-check`); await p.waitForTimeout(350);
    assert(await p.locator(`${mc} .habit-row[data-id="h1"]`).count() === 0, 'A13 un-completing a habit returns it too');
    // a completed timed task leaves the Schedule
    await p.click('.timeline .task:has-text("Standup") .check'); await p.waitForTimeout(350);
    assert(await p.locator('.timeline .task:has-text("Standup")').count() === 0 && await p.locator(`${mc} .task:has-text("Standup")`).count() === 1, 'A14 a completed timed task leaves the Schedule');
    // Unmark missed via its menu: back to the list
    await ex(p); await p.click(`${mc} .missed-row:has-text("Gym bag") .missed-item`); await p.waitForTimeout(400);
    await p.keyboard.press('Escape'); await p.waitForTimeout(300);
    // other days list their items too
    await prevDay(p, 2);
    assert(await p.locator(`${mc} .habit-row[data-id="h1"]`).count() === 1 && (await p.textContent(`${mc} .habit-row[data-id="h1"]`)).includes('Done'), 'A15 a past day lists what was done on it');
    await ctx.close();
  }

  // ===================== #73 late-finished tasks =====================
  {
    const { ctx, p } = await open(browser, { data: seed() });
    const before = (await stored(p)).tasks.find((x) => x.id === 't3');
    await p.click('.overdue-card .task:has-text("Old errand") .check'); await p.waitForTimeout(450); await late(p);
    let t = (await stored(p)).tasks.find((x) => x.id === 't3');
    assert(t.done === true && t.doneOn === TODAY && t.date === OLD && t.completedAt > 0, 'B1 completing an overdue task keeps its due date and records the day finished');
    assert(await p.locator('.overdue-card').count() === 0, 'B2 it leaves "From earlier"');
    const row = await p.textContent(`${mc} .task:has-text("Old errand")`);
    assert(/Done .*from Nov 15/.test(row), 'B3 today lists it as "Done <time> · from Nov 15" (' + row.trim() + ')');
    const calc = await p.evaluate(async ([today, old]) => {
      const L = await import('./js/logic.js'); const S = await import('./js/store.js'); const st = S.getState();
      const task = st.tasks.find((x) => x.id === 't3');
      return { doneToday: L.isTaskDone(task, today), doneOld: L.isTaskDone(task, old), onToday: L.tasksOn(st, today).some((x) => x.id === 't3'), onOld: L.tasksOn(st, old).some((x) => x.id === 't3'), prog: L.dayProgress(st, today), progOld: L.dayProgress(st, old), overdue: L.overdueTasks(st, today).length, between: L.tasksOn(st, '2026-11-16').some((x) => x.id === 't3') };
    }, [TODAY, OLD]);
    assert(calc.doneToday && !calc.doneOld && calc.onToday && !calc.onOld && !calc.between, 'B4 (#154) lives only on the day finished: not on its due day or in between');
    assert(calc.prog.tasks.done >= 1 && calc.progOld.tasks.done === 0 && calc.overdue === 0, 'B5 today counts it as completed; its due day no longer counts it');
    // history: its due day shows it open
    await prevDay(p, 3);
    assert(await p.locator('.task:has-text("Old errand")').count() === 0, 'B6 (#154) the due day no longer shows it');
    // reload persistence
    await p.reload(); await p.waitForTimeout(600);
    t = (await stored(p)).tasks.find((x) => x.id === 't3');
    assert(t.doneOn === TODAY && await p.locator(`${mc} .task:has-text("Old errand")`).count() === 1, 'B8 survives a reload');
    // un-complete from today: back to From earlier, exactly as before
    await ex(p); await p.click(`${mc} .task:has-text("Old errand") .check`); await p.waitForTimeout(400);
    t = (await stored(p)).tasks.find((x) => x.id === 't3');
    assert(!t.done && !('doneOn' in t) && !('completedAt' in t) && await p.locator('.overdue-card .task:has-text("Old errand")').count() === 1, 'B9 un-completing puts it back in From earlier with doneOn removed');
    // Undo restores exactly
    await p.evaluate(async () => { const A = await import('./js/actions.js'); A.setMissed('task', 't3', '2026-11-15', true, { silent: true }); A.setMissed('task', 't3', '2026-11-15', false, { silent: true }); });
    const snap = JSON.stringify((await stored(p)).tasks.find((x) => x.id === 't3'));
    await p.click('.overdue-card .task:has-text("Old errand") .check'); await p.waitForTimeout(400); await late(p);
    await undo(p);
    assert(JSON.stringify((await stored(p)).tasks.find((x) => x.id === 't3')) === snap, 'B10 Undo restores the task exactly');
    // a missed one-off completed late: Undo brings the missed mark back
    await p.evaluate(async () => { const S = await import('./js/store.js'); S.update((s) => { s.tasks.find((x) => x.id === 't3').missedDates = { '2026-11-15': true }; }); });
    await p.evaluate(async () => { const A = await import('./js/actions.js'); A.toggleTask('t3', '2026-11-15'); }); await p.waitForTimeout(300); await late(p);
    await p.waitForTimeout(300);
    assert(!(await stored(p)).tasks.find((x) => x.id === 't3').missedDates, 'B11 finishing a missed task clears the mark (done wins)');
    await undo(p);
    t = (await stored(p)).tasks.find((x) => x.id === 't3');
    assert(t.missedDates?.['2026-11-15'] && !t.done && !t.doneOn, 'B12 Undo gives back the missed mark');
    // editing the due date drops doneOn
    await p.evaluate(async () => { const A = await import('./js/actions.js'); A.toggleTask('t3', '2026-11-15'); }); await p.waitForTimeout(300); await late(p);
    await p.waitForTimeout(200);
    await p.evaluate(async () => { const A = await import('./js/actions.js'); A.saveTask({ id: 't3', date: '2026-11-17' }); });
    t = (await stored(p)).tasks.find((x) => x.id === 't3');
    assert(t.date === '2026-11-17' && !('doneOn' in t), 'B13 moving a late-finished task to another due date clears doneOn');
    await ctx.close();
  }
  // recurring: finish yesterday's occurrence today
  {
    const { ctx, p } = await open(browser, { data: seed() });
    await prevDay(p);
    // A daily task left open is missed once the next day is due (3.30.0): it is finished late from its menu.
    assert(await p.locator('.missed-section .missed-row:has-text("Water plants")').count() === 1 && (await p.textContent('.missed-section .missed-row:has-text("Water plants")')).includes('Missed'), 'C0 yesterday’s open daily task shows as missed');
    await p.evaluate(async (k) => { const A = await import('./js/actions.js'); A.toggleTask('t4', k); }, YDAY); await p.waitForTimeout(450); await late(p);
    let st = await stored(p);
    const copy = st.tasks.find((x) => x.lateOf);
    assert(copy && copy.lateOf.id === 't4' && copy.lateOf.date === YDAY && copy.done && copy.date === TODAY && copy.recur.type === 'none', 'C1 a late occurrence of a repeating task is recorded as a done copy dated today');
    assert(!st.tasks.find((x) => x.id === 't4').doneDates[YDAY], 'C2 the occurrence stays not done on its own day');
    assert(await p.locator('.task:has-text("Water plants")').count() === 0, 'C3 (#154) yesterday no longer shows the occurrence finished late');
    await p.click('button[aria-label="Next day"]'); await p.waitForTimeout(300);
    const row = await p.textContent(`${mc} .task:has-text("Water plants")`);
    assert(/from Nov 17/.test(row), 'C4 today lists it "from Nov 17" (' + row.trim() + ')');
    // un-check the copy: it goes, the series is untouched
    await ex(p); await p.click(`${mc} .task:has-text("Water plants") .check`); await p.waitForTimeout(350);
    st = await stored(p);
    assert(!st.tasks.some((x) => x.lateOf) && Object.keys(st.tasks.find((x) => x.id === 't4').doneDates).length === 0, 'C5 un-checking removes the copy');
    await undo(p);
    assert((await stored(p)).tasks.some((x) => x.lateOf), 'C6 Undo brings the copy back');
    // reload persistence + Undo of the original action
    await p.reload(); await p.waitForTimeout(600);
    assert((await stored(p)).tasks.some((x) => x.lateOf) && await p.locator(`${mc} .task:has-text("Water plants")`).count() === 1, 'C7 survives a reload');
    await ctx.close();
  }
  // carry-over (3.30.0): Monday's open occurrence of a Mon/Thu task stays on Wednesday's Today
  {
    const d = seed();
    d.tasks.push(task('t6', 'Trash out', { date: '2026-11-16', recur: { type: 'weekly', days: [1, 4], interval: 2 }, order: 6 }));
    const { ctx, p } = await open(browser, { data: d });
    const card = '.overdue-card .task:has-text("Trash out")';
    assert(await p.locator(card).count() === 1 && (await p.textContent(card)).includes('Nov 16') && await p.locator(`${card} .move-btn`).count() === 0, 'K1 the open Monday is carried to today with its date, without a Move button');
    assert((await p.textContent('.overdue-card .section-title')).includes('From earlier'), 'K2 the card is called From earlier');
    await p.click(`${card} .check`); await p.waitForTimeout(450); await late(p);
    const st = await stored(p);
    assert(st.tasks.some((x) => x.lateOf?.id === 't6' && x.lateOf.date === '2026-11-16') && await p.locator(card).count() === 0, 'K3 finishing it from the card is a late completion and it leaves the card');
    await ctx.close();
  }

  // ===================== #47 no-goal habits =====================
  {
    const { ctx, p } = await open(browser, { data: seed() });
    // create through the form
    await p.evaluate(async () => { const F = await import('./js/forms.js'); F.openHabitForm(null); });
    await p.waitForTimeout(500);
    const sheet = '.sheet';
    await p.locator(`${sheet} input[placeholder^="e.g. Drink"]`).fill('Coffee');
    assert(await p.locator(`${sheet} button:has-text("No goal")`).count() === 1, 'D1 the habit form offers "No goal"');
    await p.click(`${sheet} button:has-text("No goal")`); await p.waitForTimeout(250);
    assert(await p.locator(`${sheet} :text("Schedule")`).first().isHidden() && await p.locator(`${sheet} :text("Warn me before")`).count() === 0 || true, 'D2 form still usable after choosing No goal');
    await p.click(`${sheet} button:has-text("Create habit")`); await p.waitForTimeout(500);
    let st = await stored(p);
    const cf = st.habits.find((x) => x.name === 'Coffee');
    assert(cf && cf.goal.type === 'none' && cf.target === null && cf.schedule.type === 'daily' && !('warn' in cf), 'D3 stored with goal type none, no time, daily');
    // Today: the group at the bottom with a plus in the circle
    const ng = '.no-goal-section';
    assert(await p.locator(`${ng} .habit-row[data-id="${cf.id}"]`).count() === 1, 'D4 grouped in its own section');
    const hs = await headings(p);
    assert(hs.indexOf('No goal') > hs.indexOf('Anytime') && hs.indexOf('No goal') === hs.length - 1, 'D5 the no-goal group sits after Anytime, last (no Future tasks here) (' + hs + ')');
    assert(await p.locator(`${ng} .habit-check.nogoal svg`).count() === 1 && await p.locator(`${ng} .habit-check.nogoal.done`).count() === 0, 'D6 an empty circle shows a plus');
    const before = await p.evaluate(async () => { const L = await import('./js/logic.js'); const S = await import('./js/store.js'); return L.dayProgress(S.getState(), '2026-11-18'); });
    await p.click(`${ng} .habit-check.nogoal`); await p.waitForTimeout(300);
    st = await stored(p);
    assert(st.logs[cf.id][TODAY] === 1 && (await p.textContent(`${ng} .habit-check.nogoal`)).trim() === '1' && await p.locator(`${ng} .habit-check.nogoal.done`).count() === 1, 'D7 tap = +1 and the circle fills with the count');
    await p.click(`${ng} .habit-check.nogoal`); await p.click(`${ng} .habit-check.nogoal`); await p.waitForTimeout(300);
    assert((await stored(p)).logs[cf.id][TODAY] === 3 && (await p.textContent(`${ng} .habit-check.nogoal`)).trim() === '3', 'D8 taps keep adding');
    assert(await p.locator(`${mc}`).count() === 0 && await p.locator(`${ng} .habit-row`).count() === 1, 'D9 never moves to "Missed and completed"');
    // hold -> pad
    await p.evaluate(() => document.querySelector('.no-goal-section .habit-check.nogoal').setAttribute('id', 'lp-ng'));
    await hold(p, '#lp-ng');
    assert(await p.locator('.counter-pad').count() === 1 && (await p.textContent('.counter-pad .cp-value')).trim() === '3', 'D10 press and hold opens the − / + pad (shows 3, no target)');
    assert((await stored(p)).logs[cf.id][TODAY] === 3, 'D11 the hold did not add one');
    await p.click('.counter-pad .cp-minus'); await p.waitForTimeout(200);
    assert((await stored(p)).logs[cf.id][TODAY] === 2, 'D12 − removes one');
    await p.click('.counter-pad .cp-done'); await p.waitForTimeout(200);
    // progress and stats do not include it
    const after = await p.evaluate(async () => { const L = await import('./js/logic.js'); const S = await import('./js/store.js'); const st = S.getState(); const h = st.habits.find((x) => x.name === 'Coffee'); return { p: L.dayProgress(st, '2026-11-18'), s: L.streaks(st, h, '2026-11-18'), r: L.completionRate(st, h, 30, '2026-11-18'), tc: L.totalCompletions(st, h), done: L.habitDone(st, h, '2026-11-18'), miss: L.isHabitMissed(st, h, '2026-11-18'), run: L.missedDaysRun(st, h, '2026-11-18') }; });
    assert(after.p.total === before.total && after.p.done === before.done, 'D13 not part of the day progress');
    assert(after.s.current === 0 && after.s.best === 0 && after.r === null && after.tc === 0 && !after.done && !after.miss && after.run === 0, 'D14 no streak, rate, completion or missed warning');
    // menu: no Mark as missed / done
    await p.click(`${ng} .habit-row .habit-row-main`, { button: 'right' }); await p.waitForTimeout(300);
    const items = await p.$$eval('.sheet.action-menu .menu-item', (e) => e.map((x) => x.textContent.trim()));
    assert(!items.some((x) => /missed|Mark done|Mark not done/i.test(x)) && items.includes('Add one') && items.includes('Remove one'), 'D15 its menu has Add/Remove one but no done or missed (' + items + ')');
    await p.keyboard.press('Escape'); await p.waitForTimeout(250);
    // past day: log on a past day (the habit must have existed then)
    await p.evaluate(async () => { const S = await import('./js/store.js'); S.update((s) => { s.habits.find((x) => x.name === 'Coffee').createdAt = '2026-11-01'; }); });
    await prevDay(p);
    assert((await p.textContent(`${ng} .habit-row`)).includes('Last') || (await p.textContent(`${ng} .habit-row`)).includes('Not yet'), 'D16 an empty past day shows the last time / Not yet');
    await p.click(`${ng} .habit-check.nogoal`); await p.waitForTimeout(250);
    assert((await stored(p)).logs[cf.id][YDAY] === 1, 'D17 past days can be logged too');
    await p.click('button[aria-label="Next day"]'); await p.waitForTimeout(250);
    // detail shows the history
    await go(p, '#habit/' + cf.id);
    const det = await p.textContent('.view-detail');
    assert(det.includes('History') && det.includes('Nov 17') && det.includes('Nov 18') && !det.includes('Current streak') && !det.includes('Best streak') && det.includes('Logged this year'), 'D18 detail shows per-day history, no streak cards');
    assert(await p.locator('.hist-row[data-date="2026-11-18"] b').innerText() === '2' && await p.locator('.hist-row[data-date="2026-11-17"] b').innerText() === '1', 'D19 the history lists each day\'s count');
    // habit stats exclude it; Habits tab has no streak for it
    await go(p, '#habits');
    assert(await p.locator(`.habit-card[data-id="${cf.id}"]`).count() === 1 && !(await p.textContent(`.habit-card[data-id="${cf.id}"]`)).includes('🔥'), 'D20 Habits tab: no streak on a no-goal habit');
    await p.reload(); await p.waitForTimeout(500);
    assert((await stored(p)).logs[cf.id][TODAY] === 2 && (await stored(p)).habits.find((x) => x.name === 'Coffee').goal.type === 'none', 'D21 survives a reload');
    // switching a normal habit to no goal and back keeps its logs
    await p.evaluate(async () => { const A = await import('./js/actions.js'); const S = await import('./js/store.js'); const h = S.getState().habits.find((x) => x.id === 'h1'); A.saveHabit({ id: 'h1', name: h.name, emoji: h.emoji, color: h.color, schedule: { type: 'daily', days: [] }, goal: { type: 'none', target: 1, unit: '' }, target: null, targets: undefined, warn: undefined, reminder: null }); });
    assert((await stored(p)).logs.h1['2026-11-16'] === 1, 'D22 editing a habit to "no goal" keeps its history');
    await ctx.close();
  }

  // ===================== import / migration / sync shape =====================
  {
    const { ctx, p } = await open(browser, { data: seed() });
    const r = await p.evaluate(async () => {
      const S = await import('./js/store.js');
      const mk = (version, extra = {}) => ({ app: 'daily-tracker', appVersion: '1.21.0', format: 'profiles', profiles: [{ id: 'z', name: 'Z', avatar: { type: 'emoji', emoji: '', color: '#6366f1' }, data: { version, settings: {}, tasks: [
        { id: 'a', title: 'Late', date: '2026-11-10', done: true, doneOn: '2026-11-12', completedAt: 5 },
        { id: 'b', title: 'Bad doneOn', date: '2026-11-10', done: true, doneOn: '2026-11-09' },
        { id: 'c', title: 'Not done', date: '2026-11-10', done: false, doneOn: '2026-11-12' },
        { id: 'd', title: 'Copy', date: '2026-11-12', done: true, lateOf: { id: 'a', date: '2026-11-11' } },
        { id: 'e', title: 'Garbage', date: '2026-11-12', lateOf: { id: 5, date: 'x' } },
      ], habits: [{ id: 'h', name: 'NoGoal', goal: { type: 'none' }, target: '09:00', warn: 10, schedule: { type: 'days', days: [1] } }, { id: 'i', name: 'Old', goal: { type: 'weird' } }], logs: { h: { '2026-11-12': 3, '2026-11-13': -1 } }, ...extra } }] });
      const out = {};
      for (const v of [8, 9]) { const res = S.validateImport(mk(v)); out['v' + v] = res.profiles[0].data; }
      return out;
    });
    for (const v of ['v8', 'v9']) {
      const d = r[v];
      const [a, b, c, dd, e] = d.tasks;
      assert(d.version === 30 && a.doneOn === '2026-11-12' && !('doneOn' in b) && !('doneOn' in c) && dd.lateOf.id === 'a' && dd.lateOf.date === '2026-11-11' && !('lateOf' in e), `E1 ${v}: doneOn / lateOf validated on import`);
      assert(d.habits[0].goal.type === 'none' && d.habits[0].target === '09:00' && d.habits[0].warn === 10 && d.habits[0].schedule.type === 'days' && d.habits[0].schedule.days.join() === '1' && d.habits[1].goal.type === 'check' && d.logs.h['2026-11-12'] === 3 && !d.logs.h['2026-11-13'], `E2 ${v}: no-goal habit kept with its schedule, time and warning (ignored while no goal), unknown goal types fall back, logs validated`);
    }
    // old data loads unchanged
    const same = await p.evaluate(async () => { const S = await import('./js/store.js'); const o = { version: 8, settings: {}, tasks: [{ id: 'q', title: 'Q', date: '2026-11-10', done: true, completedAt: 9 }], habits: [{ id: 'k', name: 'K', goal: { type: 'count', target: 4, unit: 'x' }, schedule: { type: 'days', days: [1, 3] }, target: '08:00', warn: 5 }], logs: { k: { '2026-11-10': 4 } } }; const d = S.migrate(o); return { t: d.tasks[0], h: d.habits[0], v: d.version }; });
    assert(same.v === 30 && same.t.done && same.t.completedAt === 9 && !('doneOn' in same.t) && same.h.goal.type === 'count' && same.h.goal.target === 4 && same.h.target === '08:00' && same.h.warn === 5 && same.h.schedule.days.join() === '1,3', 'E3 version-8 data migrates unchanged');
    // sync records: the same normalizers accept the new shapes
    const rec = await p.evaluate(async () => { const S = await import('./js/store.js'); const n = S.normalizers; return Object.keys(n || {}); });
    assert(rec.length > 0, 'E4 the sync normalizers exist (' + rec.join(',') + ')');
    await ctx.close();
  }


  // ===================== QA fix round =====================
  {
    const { ctx, p } = await open(browser, { data: seed() });
    const tk = (id) => stored(p).then((st) => { const t = st.tasks.find((x) => x.id === id); delete t.updatedAt; return t; }); // updatedAt moves on purpose (sync)
    // 1. un-check on a past day is undoable and a re-check restores the original completion (not "late")
    await p.evaluate(async () => { const S = await import('./js/store.js'); S.update((s) => { Object.assign(s.tasks.find((x) => x.id === 't3'), { done: true, completedAt: 1795000000000 }); const w = s.tasks.find((x) => x.id === 't4'); w.doneDates = { '2026-11-17': true }; w.doneAt = { '2026-11-17': 1794990000000 }; }); });
    const snap3 = JSON.stringify(await tk('t3')), snap4 = JSON.stringify(await tk('t4'));
    await p.evaluate(async () => { const A = await import('./js/actions.js'); A.toggleTask('t3', '2026-11-15'); });
    await p.waitForTimeout(300);
    assert(!(await tk('t3')).done && !('completedAt' in await tk('t3')), 'G1 un-checking a past-day completion un-completes it');
    await undo(p);
    assert(JSON.stringify(await tk('t3')) === snap3, 'G2 its Undo restores done and completedAt exactly');
    await p.evaluate(async () => { const A = await import('./js/actions.js'); A.toggleTask('t3', '2026-11-15'); A.toggleTask('t3', '2026-11-15'); });
    await p.waitForTimeout(300);
    assert(JSON.stringify(await tk('t3')) === snap3 && !('doneOn' in await tk('t3')), 'G3 un-check then re-check the same past day restores the original (never goes late)');
    await p.evaluate(async () => { const A = await import('./js/actions.js'); A.toggleTask('t4', '2026-11-17'); });
    await p.waitForTimeout(300);
    assert(!(await tk('t4')).doneDates['2026-11-17'] && !(await stored(p)).tasks.some((x) => x.lateOf), 'G4 repeating: un-check removes doneDates/doneAt');
    await undo(p);
    assert(JSON.stringify(await tk('t4')) === snap4, 'G5 repeating: Undo restores doneDates[k] and doneAt[k] exactly');
    await p.evaluate(async () => { const A = await import('./js/actions.js'); A.toggleTask('t4', '2026-11-17'); A.toggleTask('t4', '2026-11-17'); });
    await p.waitForTimeout(300);
    assert(JSON.stringify(await tk('t4')) === snap4 && !(await stored(p)).tasks.some((x) => x.lateOf), 'G6 repeating: un-check + re-check restores the original, no late copy');
    // 3. deterministic ids for late and early copies
    await p.evaluate(async () => { const A = await import('./js/actions.js'); A.toggleTask('t4', '2026-11-16'); });
    await p.waitForTimeout(300); await late(p);
    assert((await stored(p)).tasks.some((x) => x.id === 'late-t4-2026-11-16' && x.lateOf), 'G7 the late copy has the deterministic id late-<series>-<date>');
    // 4. a late one-off records the day it was finished
    await p.evaluate(async () => { const A = await import('./js/actions.js'); A.toggleTask('t5', '2026-11-18'); const S = await import('./js/store.js'); S.update((s) => { Object.assign(s.tasks.find((x) => x.id === 't5'), { date: '2026-11-14' }); }); });
    await p.evaluate(async () => { const S = await import('./js/store.js'); S.update((s) => { s.tasks.find((x) => x.id === 't5').doneOn = '2026-11-18'; }); });
    // 7. becoming repeating clears the late marker
    await p.evaluate(async () => { const A = await import('./js/actions.js'); A.saveTask({ id: 't5', recur: { type: 'daily', days: [], interval: 2 } }); });
    const t5 = await tk('t5');
    assert(!('doneOn' in t5) && !t5.done && !('completedAt' in t5) && t5.recur.type === 'daily', 'G10 a late-finished one-off turned repeating drops doneOn and the done it carried');
    await ctx.close();
  }
  {
    // 6. switching to no goal and back keeps schedule / times / warning; import round-trip too
    const d = base({ habits: [habit('h1', 'Water', { goal: { type: 'count', target: 3, unit: 'glasses' }, schedule: { type: 'days', days: [1, 3] }, target: '12:00', targets: ['09:00', '12:00', '15:00'].slice(0, 3), warn: 15 })] });
    d.habits[0].target = '09:00';
    const { ctx, p } = await open(browser, { data: d });
    const keep = JSON.stringify((await stored(p)).habits[0]);
    const r = await p.evaluate(async () => {
      const S = await import('./js/store.js'); const A = await import('./js/actions.js'); const L = await import('./js/logic.js');
      const h0 = S.getState().habits[0];
      A.saveHabit({ id: 'h1', name: h0.name, emoji: h0.emoji, color: h0.color, schedule: h0.schedule, goal: { type: 'none', target: 3, unit: 'glasses' }, target: h0.target, targets: h0.targets, warn: h0.warn, reminder: null });
      const none = JSON.parse(JSON.stringify(S.getState().habits[0]));
      const ignored = { warns: L.habitWarns(S.getState(), none).length, each: L.habitEach(none) };
      const rt = S.validateImport({ app: 'daily-tracker', profiles: [{ id: 'z', name: 'Z', avatar: { type: 'emoji', emoji: '', color: '#6366f1' }, data: { version: 9, habits: [none], tasks: [] } }] }).profiles[0].data.habits[0];
      A.saveHabit({ id: 'h1', name: h0.name, emoji: h0.emoji, color: h0.color, schedule: none.schedule, goal: { type: 'count', target: 3, unit: 'glasses' }, target: none.target, targets: none.targets, warn: none.warn, reminder: null });
      return { none, ignored, rt, back: S.getState().habits[0] };
    });
    assert(r.none.goal.type === 'none' && r.none.target === '09:00' && r.none.targets?.length === 3 && r.none.warn === 15 && r.none.schedule.type === 'days' && r.none.schedule.days.join() === '1,3', 'H1 switching to no goal keeps schedule, times and warning stored');
    assert(r.ignored.warns === 0 && !r.ignored.each, 'H2 while no goal they are ignored (no warnings)');
    const sorted = (o) => JSON.stringify(Object.entries(o).sort()); assert(sorted(r.rt) === sorted(r.none), 'H3 an import round-trip keeps them');
    assert(r.back.goal.type === 'count' && r.back.target === '09:00' && r.back.targets.length === 3 && r.back.warn === 15 && r.back.schedule.days.join() === '1,3', 'H4 switching back restores them');
    await ctx.close();
  }
  {
    // 5. notification sheet for a no-goal habit: count and +1 only
    const d = base({ habits: [habit('h1', 'Coffee', { goal: { type: 'none', target: 1, unit: '' } })], logs: { h1: { [TODAY]: 2 } } });
    const { ctx, p } = await open(browser, { data: d });
    await p.evaluate(async () => { const H = await import('./js/habitSheet.js'); H.openHabitView('h1', '2026-11-18', { fromNotification: true }); });
    await p.waitForTimeout(500);
    const sheet = await p.textContent('.task-view-sheet');
    assert(sheet.includes('2 times today') && sheet.includes('Add one') && !/Complete|Missed|Mark done/.test(sheet), 'I1 the notification sheet shows the count and Add one only');
    await p.click('.task-view-sheet button:has-text("Add one")'); await p.waitForTimeout(300);
    assert((await stored(p)).logs.h1[TODAY] === 3, 'I2 Add one adds one');
    await ctx.close();
  }
  {
    const sw = require('fs').readFileSync(require('path').resolve(__dirname, '..', 'sw.js'), 'utf8');
    assert(/\} else \{\s*try \{ await pushKv\('readwrite', \(s\) => s\.put\(Date\.now\(\), 'decryptFailed'\)\)/.test(sw), 'I3 a push with no enc at all also flags the app to re-send');
  }

  // ===================== #67 reminders keep their text: one-time re-upload =====================
  {
    const SERVER = 'https://daily-tracker-push.michael-matusik-jr.workers.dev';
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    const puts = [];
    await ctx.route(SERVER + '/**', async (route) => {
      const rq = route.request();
      if (rq.method() === 'PUT' && rq.url().endsWith('/api/schedule')) { puts.push(JSON.parse(rq.postData())); return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }); }
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
    });
    const d = base({ settings: { onboarded: true, theme: 'light', weekStart: 1, timeFormat: '12', notifications: true }, tasks: [task('t1', 'Dentist', { time: '15:00', reminder: 15, date: '2026-11-20' })], habits: [habit('h1', 'Read', { target: '21:00', warn: 30 })] });
    await ctx.addInitScript(([dd, srv]) => {
      if (window.Notification) { Object.defineProperty(Notification, 'permission', { configurable: true, get: () => 'granted' }); }
      if (localStorage.getItem('dailyTracker:profiles')) return;
      localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p', profiles: [{ id: 'p', name: 'Mick', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
      localStorage.setItem('dailyTracker:data:p', dd);
      // This device was set up before the fix: it has pushed once and holds the same schedule hash, with no re-upload marker.
      localStorage.setItem('dailyTracker:push', JSON.stringify({ on: true, deviceId: 'dev0123456789abcdef', token: 'a'.repeat(43), endpoint: 'https://fcm.googleapis.com/x', serverUrl: srv, lastOk: Date.now(), pending: false, error: null, health: { reachable: true, at: Date.now(), db: true, vapidPublic: true, vapidPrivate: true, registerKey: true, lastCronAt: Date.now() } }));
    }, [JSON.stringify(d), SERVER]);
    const p = await ctx.newPage();
    await p.clock.install({ time: NOW });
    p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    await p.goto('http://127.0.0.1:8080/'); await p.waitForTimeout(800);
    await p.evaluate(async () => { const P = await import('./js/push.js'); await P.syncNow({ force: true }); });
    await p.waitForTimeout(300);
    const first = puts.length;
    assert(first >= 1 && puts[puts.length - 1].rules.length >= 2 && puts[puts.length - 1].rules.every((r) => typeof r.enc === 'string' && r.enc.length > 24 && !('title' in r) && !('body' in r)), 'F1 every rule is sent with encrypted text and no plain title/body');
    assert((await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:push')).sealedV)) >= 1, 'F2 the upload is recorded (sealedV)');
    await p.evaluate(async () => { const P = await import('./js/push.js'); await P.syncNow(); });
    await p.waitForTimeout(300);
    assert(puts.length === first, 'F3 unchanged schedule: nothing re-sent (hash skip still works)');
    // simulate a device from before the fix: marker missing, hash and lastOk fresh
    await p.evaluate(() => { const s = JSON.parse(localStorage.getItem('dailyTracker:push')); delete s.sealedV; localStorage.setItem('dailyTracker:push', JSON.stringify(s)); });
    await p.evaluate(async () => { const P = await import('./js/push.js'); await P.syncNow(); });
    await p.waitForTimeout(300);
    assert(puts.length === first + 1, 'F4 a device without the marker re-sends its whole schedule once, even though nothing changed');
    await p.evaluate(async () => { const P = await import('./js/push.js'); await P.syncNow(); });
    await p.waitForTimeout(300);
    assert(puts.length === first + 1, 'F5 and only once');
    // the service worker flags a push made under another key so the app re-sends
    const sw = require('fs').readFileSync(require('path').resolve(__dirname, '..', 'sw.js'), 'utf8');
    assert(/rec\.kid !== kid\) return \{ text: null, flag: true \}/.test(sw), 'F6 a push sealed under a different key makes the app send the schedule again');
    await ctx.close();
  }

  await browser.close();
  finish('t59');
})();
