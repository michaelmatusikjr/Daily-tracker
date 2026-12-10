// BACKLOG #169 items 1, 5, 6, 7: no day swipe on Today; "Hide reminder text" removed; sync guard timer + 5-minute grace;
// Workouts history rows (day number, swipe-left delete with Undo, no trash icon).
const { chromium, assert, errs, task, base, open, stored, swipe, finish, TODAY } = require('./h118.js');
const wo = (id, date, lines) => ({ id, date, exerciseId: 'sq', lines, weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '', createdAt: Date.parse(date) });

(async () => {
  const browser = await chromium.launch();
  // ===== #1 Today: no day swipe =====
  {
    const { ctx, p } = await open(browser, { data: base({ tasks: [task('t1', 'Alpha')] }) });
    const d0 = await p.evaluate(() => document.querySelector('.title-long')?.textContent);
    await swipe(p, '.section-title', -150, { startX: 0.5 });
    await swipe(p, '.section-title', 150, { startX: 0.5 });
    await swipe(p, '.week-strip', -150);
    await swipe(p, '.week-strip', 150);
    assert((await p.evaluate(() => document.querySelector('.title-long')?.textContent)) === d0, 'A1 swiping (page and week strip, both ways) does not change the day');
    assert(/Nov 18/.test(d0), 'A2 still on Nov 18');
    await ctx.close();
  }
  // ===== #5 hide text removed =====
  {
    const { ctx, p } = await open(browser, { data: base({ tasks: [task('t1', 'Dentist', { time: '18:00', reminder: 0 })], settings: { onboarded: true, theme: 'light', accent: 'indigo', weekStart: 1, timeFormat: '12', notifications: true } }), clock: false });
    const r = await p.evaluate(async (today) => {
      localStorage.setItem('dailyTracker:push', JSON.stringify({ hideText: true }));
      const P = await import('./js/push.js');
      return { gone: P.hideTextOn === undefined && P.setHideText === undefined, rules: P.buildRules({ today }).rules.filter((x) => !x.id.includes(':noon:')).map((x) => x.title + '|' + x.body) };
    }, TODAY);
    assert(r.gone, 'B1 hideTextOn / setHideText are gone');
    assert(r.rules.length === 1 && /Dentist/.test(r.rules[0]), 'B2 a stored hideText:true is ignored: real text in the rules: ' + r.rules);
    await ctx.close();
  }
  // ===== #6 grace + guard timer =====
  {
    const { ctx, p } = await open(browser, { clock: false });
    const cover = (extra) => p.evaluate(async (extra) => {
      const P = await import('./js/push.js');
      const now = Date.now();
      const x = new Function('now', 'return ' + extra)(now);
      localStorage.setItem('dailyTracker:push', JSON.stringify({ on: true, deviceId: 'd', token: 't', lastOk: now - 10000, health: { reachable: true, db: true, vapidPublic: true, vapidPrivate: true, registerKey: true, at: now, lastCronAt: now, time: now }, ...x }));
      return { strict: P.pushCoversReminders(), covers: P.pushCoversForNotes(), reach: P.reminderReach(), kind: P.pushStatus().kind };
    }, extra);
    let r = await cover('({ pending: false, error: null })');
    assert(r.covers, 'C0 baseline: the server copy covers reminders');
    r = await cover("({ pending: true, error: 'Reminder sync timed out', problemSince: now - 60000 })");
    assert(r.covers && r.kind !== 'error', 'C1 a problem younger than 5 minutes: notes stay quiet, no error shown (' + r.kind + ')');
    assert(r.strict === false, 'C1b F1: local timers take over at once while pending/failing (strict cover is false)');
    assert(r.reach === null, 'C1c F1: the "only while open" note does not flash during a young problem');
    r = await cover("({ pending: true, error: null, problemSince: undefined })");
    assert(!r.covers && r.reach, 'C1d F1: pending with no problemSince counts as old');
    r = await cover("({ pending: true, error: 'Reminder sync timed out', problemSince: now - 6 * 60000 })");
    assert(!r.covers && r.kind === 'error', 'C2 a problem older than 5 minutes: notes + error shown (' + r.kind + ')');
    await ctx.close();
  }
  {
    const { ctx, p } = await open(browser);
    const out = await p.evaluate(async () => {
      const P = await import('./js/push.js');
      const calls = [];
      const real = window.fetch;
      window.fetch = (u, o) => { calls.push(o?.method + ' ' + u); return Promise.resolve(new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })); };
      localStorage.setItem('dailyTracker:push', JSON.stringify({ on: true, deviceId: 'd', token: 't', serverUrl: 'https://x.test' }));
      const ok = await P.syncNow({ force: true });
      const s1 = JSON.parse(localStorage.getItem('dailyTracker:push'));
      window.__realFetch = real;
      return { ok, error: s1.error, pending: s1.pending, put: calls.filter((c) => /PUT .*schedule/.test(c)).length };
    });
    assert(out.ok && !out.error && !out.pending && out.put === 1, 'D1 a sync succeeds (' + JSON.stringify(out) + ')');
    await p.clock.runFor(130000); await p.waitForTimeout(300);
    const s2 = await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:push')));
    assert(!s2.error && !s2.pending && !s2.problemSince, 'D2 130 s after a successful sync there is no "timed out" error and no pending flag (' + JSON.stringify({ e: s2.error, p: s2.pending }) + ')');
    await ctx.close();
  }
  // ===== #7 workouts history =====
  {
    const data = base({ exercises: [{ id: 'sq', name: 'Squat', type: 'strength' }], workouts: [wo('a', '2026-11-12', [{ w: 200, sets: 3, reps: 5 }]), wo('b', '2026-11-03', [{ w: 210, sets: 3, reps: 5 }]), wo('c', '2026-10-28', [{ w: 190, sets: 3, reps: 5 }])] });
    const { ctx, p } = await open(browser, { data, hash: '#workouts' });
    await p.click('.wo-switch button:has-text("History")'); await p.waitForTimeout(500);
    const nums = await p.$$eval('.wo-history-list .wo-daynum', (e) => e.map((x) => x.textContent));
    assert(JSON.stringify(nums) === '["12","3","28"]', 'E1 each row has its day-of-month number: ' + nums);
    assert((await p.locator('.wo-history-list .wo-month').count()) === 2 && (await p.locator('.wo-del').count()) === 0 && (await p.locator('.wo-history-list button[aria-label^="Delete"]').count()) === 0, 'E2 month headers kept, no trash icon');
    const hs = await p.evaluate(() => { const r = document.querySelector('.wo-hrow'); const d = r.querySelector('.wo-daynum').getBoundingClientRect(), c = r.querySelector('.wo-entry').getBoundingClientRect(); return [d.height, c.height, d.right <= c.left]; });
    assert(Math.abs(hs[0] - hs[1]) < 2 && hs[2], 'E3 the number is as tall as the card and sits to its left: ' + hs);
    await swipe(p, '.wo-history-list .wo-entry[data-id="a"]', -40, { steps: 3, startX: 0.8 });
    assert((await stored(p)).workouts.length === 3, 'E4 a short swipe does not delete');
    await swipe(p, '.wo-history-list .wo-entry[data-id="a"]', -300, { steps: 5, startX: 0.8 });
    assert((await stored(p)).workouts.length === 2 && !(await stored(p)).workouts.some((w) => w.id === 'a'), 'E5 swiping left deletes');
    await p.locator('#toasts .toast-action').click(); await p.waitForTimeout(400);
    assert((await stored(p)).workouts.some((w) => w.id === 'a'), 'E6 Undo restores it');
    await p.click('.wo-history-list .wo-entry[data-id="b"] .wo-main'); await p.waitForTimeout(500);
    assert(await p.locator('.sheet').count() >= 1, 'E7 tapping a row still opens the editor');
    await ctx.close();
  }
  finish('t108');
  await browser.close();
})();
