// Merged suite (BACKLOG #110): t14 + t15. Each part below is the original file, run one after the other in this process.
const fillWs = async (q, w, s, r) => { const row = q.locator('.wo-line').first(); if (w !== null) await row.locator('[data-f=weight] input').fill(w); await row.locator('[data-f=sets] input').fill(s); await row.locator('[data-f=reps] input').fill(r); };
(async () => {
// ================= from t14.js =================
try {
// v1.4.0: Strength / Bodyweight / Cardio types and the new personal records.
const { chromium } = require('playwright');
const URL = 'http://127.0.0.1:8080/';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const NOW = new Date(2026, 10, 13, 10, 0); // Fri Nov 13 2026
const EX = [
  { id: 'sq', name: 'Squat', type: 'strength' }, { id: 'pu', name: 'Push-ups', type: 'bodyweight' },
  { id: 'run', name: 'Run', type: 'cardio' }, { id: 'old', name: 'Plank (old)', type: 'strength' },
];
const W = (id, date, ex, o = {}) => ({ id, date, exerciseId: ex, lines: [], weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', createdAt: Number(id.replace(/\D/g, '')) || 1, ...o });
const L = (weight, sets, reps) => ({ weight, sets, reps });

async function open(browser, { workouts = [], habits = [], settings = {}, width = 390, dark = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 820 }, serviceWorkers: 'block', colorScheme: dark ? 'dark' : 'light' });
  const data = { version: 4, settings: { onboarded: true, theme: dark ? 'dark' : 'light', weekStart: 1, weightUnit: 'lb', distanceUnit: 'mi', workoutRecords: { strength: ['1rm', '3x5'], distances: [1.609344, 3.218688, 5, 10, 16.09344, 21.0975, 42.195, 7], times: [] }, ...settings }, tasks: [], habits, logs: {}, journal: {}, exercises: EX, workouts };
  await ctx.addInitScript(([d]) => {
    if (localStorage.getItem('dailyTracker:profiles')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p', profiles: [{ id: 'p', name: 'Me', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:p', d);
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true}');
  }, [JSON.stringify(data)]);
  const p = await ctx.newPage();
  await p.clock.install({ time: NOW });
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(URL); await p.waitForTimeout(400);
  return { ctx, p };
}
const go = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash).then(() => p.waitForTimeout(250));
const stored = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:p')));

await (async () => {
  const browser = await chromium.launch();
  // computeRecords itself (strength, bodyweight, cardio) is checked in tests/unit/records.test.mjs.

  // ===== UI: toasts, Undo, badge, detail cards =====
  {
    const hist = [W('w1', '2026-11-03', 'sq', { lines: [L(225, 3, 5), L(245, 1, 1)] }), W('w2', '2026-11-05', 'run', { distance: 3.11, distanceUnit: 'mi', time: 25 * 60 })];
    const { ctx: c2, p: q } = await open(browser, { workouts: hist });
    const log = async (name, fill) => {
      await q.keyboard.press('Escape'); await q.waitForTimeout(250); // dismiss any takeover
      await go(q, '#workouts'); await q.click('.fab'); await q.waitForTimeout(250); await q.click('#choose-log'); await q.waitForTimeout(350); await q.click(`.ex-chip:has-text("${name}")`); await q.waitForTimeout(150);
      await fill(); await q.click('.sheet-foot .btn.primary'); await q.waitForTimeout(300);
    };
    await log('Squat', async () => { await fillWs(q, '235', '3', '5'); });
    const t1 = '🏆 ' + (await q.textContent('.takeover-msg'));
    assert(t1.includes('🏆 New 3×5 max: Squat 235 lbs') && !t1.includes('1-rep'), 'U1 record toast names the record (a 3×5 is no 1-rep max): ' + t1.slice(0, 50));
    await go(q, '#exercise/sq');
    assert(await q.locator('.wo-entry .pr-badge.current').count() === 1, 'U1 🏆 badge in history');
    await q.click('.takeover'); await q.waitForTimeout(450);
    await q.evaluate(async () => { const S = await import('/js/store.js'); S.update((s) => { s.workouts.pop(); }); }); await q.waitForTimeout(300);
    assert((await stored(q)).workouts.length === 2 && await q.locator('.pr-badge').count() === 0, 'U2 record removed again for the next steps');
    await log('Squat', async () => { await fillWs(q, '235', '2', '5'); });
    await log('Squat', async () => { await fillWs(q, '235', '1', '5'); });
    assert(('🏆 ' + (await q.textContent('.takeover-msg'))).includes('🏆 New 3×5 max: Squat 235 lbs'), 'U3 "🏆 New 3×5 max: Squat 235 lbs" when the 3rd set completes');
    await log('Run', async () => { await q.fill('#wo-time', '24:50'); await q.fill('#wo-dist', '3.1'); });
    assert(('🏆 ' + (await q.textContent('.takeover-msg'))).includes('🏆 Fastest 5K: Run 24:50'), 'U4 "🏆 Fastest 5K: Run 24:50"');
    {
      const y0 = await q.evaluate(() => scrollY); await q.mouse.move(195, 300); await q.mouse.wheel(0, 800); await q.waitForTimeout(150);
      assert(await q.evaluate(() => document.body.classList.contains('takeover-open') && getComputedStyle(document.body).overflow === 'hidden') && await q.evaluate(() => scrollY) === y0, 'U4b nothing behind the PR card scrolls');
      const b = await q.locator('.takeover-card').boundingBox();
      await q.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await q.mouse.down(); await q.mouse.move(b.x + b.width / 2 + 30, b.y + b.height / 2, { steps: 3 }); await q.mouse.up(); await q.waitForTimeout(450);
      assert(await q.locator('.takeover').count() === 1, 'U4c a short drag snaps the card back');
      await q.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await q.mouse.down(); await q.mouse.move(b.x + b.width / 2 + 220, b.y + b.height / 2 + 40, { steps: 6 }); await q.mouse.up(); await q.waitForTimeout(450);
      assert(await q.locator('.takeover').count() === 0 && !(await q.evaluate(() => document.body.classList.contains('takeover-open'))), 'U4d swiping the PR card away dismisses it');
    }
    await go(q, '#exercise/sq');
    const card = await q.textContent('.view');
    assert(card.includes('1-rep max') && card.includes('3×5 max') && card.includes('235 lbs') && card.includes('245 lbs') && card.includes('Nov 13'), 'U5 Strength card: 1-rep max and 3×5 max with dates');
    assert(await q.locator('.line-chart .mark').count() === 2, 'U5 chart marks 3×5 days');
    await go(q, '#exercise/run');
    const rows = await q.$$eval('.dist-table tbody tr', (e) => e.map((x) => x.textContent));
    assert(rows.length === 1 && rows[0].startsWith('5K24:50') && rows[0].includes('/mi'), 'U6 Cardio table: qualifying distances with time, pace, date');
    assert((await q.textContent('.dist-records')).includes('Log a 1 mi (1.6 km) to set a record'), 'U6 muted hint for a missing distance');
    await go(q, '#stats'); await q.locator('#st-workouts').scrollIntoViewIfNeeded(); await q.waitForTimeout(250); await q.click('#more-stats'); await q.waitForTimeout(250);
    { const lg = await q.textContent('.split-legend'); assert(lg.includes('Barbell') && lg.includes('Cardio'), 'U7 Stats: split by category (the implements and Cardio; recent records moved to the PRs card): ' + lg); }
    await c2.close();
  }

  // ===== Bodyweight UI, guessing, kept strength time, hint, habit filter, import =====
  {
    const hist = [W('w1', '2026-11-02', 'old', { time: 90 }), W('w2', '2026-11-09', 'pu', { lines: [L(null, 3, 20)] })];
    const habits = [{ id: 'hb', name: 'Calisthenics', createdAt: '2026-11-01' }];
    const { ctx: c3, p: q } = await open(browser, { workouts: hist, habits, settings: { workoutHabit: { habitId: 'hb', filter: 'bodyweight' } } });
    const guess = await q.evaluate(async () => { const F = await import('./js/workoutForm.js'); return ['Push-ups', 'pushup', 'Sit-ups', 'Pull up', 'Chin-ups', 'Dips', 'Plank', 'Burpees', 'Lunges', 'Crunches', 'Wall sit', 'Air squat', 'Bodyweight squats', 'Squats', 'Bench press', 'Run'].map(F.guessType); });
    assert(JSON.stringify(guess) === JSON.stringify([...Array(13).fill('bodyweight'), 'barbell', 'barbell', 'cardio']), 'G guessing: bodyweight, cardio and barbell lift names (3.7.0)');
    await go(q, '#workouts'); await q.click('.fab'); await q.waitForTimeout(250); await q.click('#choose-log'); await q.waitForTimeout(350); await q.click('.ex-chip:has-text("Push-ups")'); await q.waitForTimeout(150);
    assert(await q.locator('#wo-time').count() === 1 && (await q.textContent('.wo-fields')).includes('Extra weight'), 'F bodyweight form: sets/reps, optional extra weight and hold time');
    await q.keyboard.press('Escape'); await q.waitForTimeout(250);
    await q.click('.fab'); await q.waitForTimeout(250); await q.click('#choose-log'); await q.waitForTimeout(350); await q.click('.ex-chip:has-text("Squat")'); await q.waitForTimeout(150);
    assert(await q.locator('#wo-time').count() === 0, 'F strength form has no time box');
    await q.keyboard.press('Escape'); await q.waitForTimeout(250);
    // Old strength entry with a time: still shown, kept on save
    assert((await q.textContent('.view')).includes('Plank (old)1:30'), 'K old strength entry’s time is still displayed');
    await q.evaluate(async () => { const S = await import('./js/store.js'); const F = await import('./js/workoutForm.js'); F.openWorkoutForm(S.getState().workouts.find((w) => w.id === 'w1')); });
    const kept = await q.waitForFunction(() => [...document.querySelectorAll('.sheet')].some((e) => e.textContent.includes('Logged time 1:30 is kept')), null, { timeout: 3000 }).then(() => true, () => false);
    assert(kept, 'K form explains the kept time');
    await q.click('.sheet-foot .btn.primary'); await q.waitForTimeout(250);
    assert((await stored(q)).workouts.find((w) => w.id === 'w1').time === 90, 'K stored time kept on save');
    await q.click('[aria-label="Manage exercises"]'); await q.waitForTimeout(250);
    assert((await q.textContent('.sheet')).includes('Bodyweight implement may fit better'), 'K Manage exercises suggests the Bodyweight implement');
    await q.keyboard.press('Escape'); await q.waitForTimeout(250);
    // Habit link with Bodyweight filter
    await go(q, '#workouts'); await q.click('.fab'); await q.waitForTimeout(250); await q.click('#choose-log'); await q.waitForTimeout(350); await q.click('.ex-chip:has-text("Squat")'); await q.waitForTimeout(150);
    await fillWs(q, '135', '3', '5');
    await q.click('.sheet-foot .btn.primary'); await q.waitForTimeout(250);
    assert(!(await stored(q)).logs.hb?.['2026-11-13'], 'H Bodyweight-only link ignores strength');
    await q.click('.fab'); await q.waitForTimeout(250); await q.click('#choose-log'); await q.waitForTimeout(350); await q.click('.ex-chip:has-text("Push-ups")'); await q.waitForTimeout(150);
    await fillWs(q, null, '3', '20');
    await q.click('.sheet-foot .btn.primary'); await q.waitForTimeout(250);
    assert((await stored(q)).logs.hb?.['2026-11-13'] === 1, 'H bodyweight workout checks the linked habit');
    await go(q, '#settings/all');
    assert((await q.textContent('#wh-types-0')).includes('Bodyweight'), 'H Settings line shows Bodyweight');
    // Bodyweight detail
    await go(q, '#exercise/pu');
    const t = await q.textContent('.view');
    assert(t.includes('Most in a day') && t.includes('Most in a week') && t.includes('Most in a month') && t.includes('Most in a year') && t.includes('This week so far: 120'), 'D bodyweight card: day/week/month/year + current period');
    assert((await q.textContent('.chart-card .section-title')) === 'Reps per day', 'D bodyweight chart: reps per day');
    await c3.close();
  }

  // ===== Layout =====
  for (const [width, dark] of [[320, false], [320, true], [390, true], [1280, false]]) {
    const hist = [W('w1', '2026-11-03', 'sq', { lines: [L(225, 3, 5)] }), W('w2', '2026-11-04', 'sq', { lines: [L(235, 3, 5)] }), W('w3', '2026-11-05', 'run', { distance: 3.1, time: 1500 }), W('w4', '2026-11-06', 'run', { distance: 3.1, time: 1490 }), W('w5', '2026-11-12', 'pu', { lines: [L(null, 3, 20)], time: 60 })];
    const { ctx: c4, p: q } = await open(browser, { workouts: hist, width, dark });
    let ok = true;
    for (const h of ['#exercise/sq', '#exercise/pu', '#exercise/run', '#workouts', '#settings/all']) {
      await go(q, h);
      if (!(await q.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth))) { ok = false; console.log('  overflow', width, h); }
      if (width === 320 && h !== '#settings/all') await q.screenshot({ path: `${__dirname}/l14-${h.replace(/\W/g, '')}-${dark ? 'dark' : 'light'}.png`, fullPage: true });
    }
    await go(q, '#stats'); await q.locator('#st-workouts').scrollIntoViewIfNeeded(); await q.waitForTimeout(250);
    if (!(await q.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth))) { ok = false; console.log('  overflow', width, 'workouts stats'); }
    assert(ok, `L ${width}${dark ? ' dark' : ''}: no horizontal overflow`);
    await c4.close();
  }

  console.log(errs.join('\n') || 'no console errors');
  await browser.close();
})();

} catch (e) { console.log('FAIL: t14: ' + e.stack); process.exitCode = 1; }
// ================= from t15.js =================
try {
// v1.4.1 QA fixes.
const { chromium } = require('playwright');
const URL = 'http://127.0.0.1:8080/';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const NOW = new Date(2026, 10, 13, 10, 0); // Fri Nov 13 2026
const EX = [
  { id: 'sq', name: 'Squat', type: 'strength' }, { id: 'pu', name: 'Push-ups', type: 'bodyweight' },
  { id: 'run', name: 'Run', type: 'cardio' }, { id: 'old', name: 'Plank (old)', type: 'strength' },
];
const W = (id, date, ex, o = {}) => ({ id, date, exerciseId: ex, lines: [], weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', createdAt: Number(id.replace(/\D/g, '')) || 1, ...o });
const L = (weight, sets, reps) => ({ weight, sets, reps });

async function open(browser, { workouts = [], habits = [], settings = {}, width = 390, dark = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 820 }, serviceWorkers: 'block', colorScheme: dark ? 'dark' : 'light' });
  const data = { version: 4, settings: { onboarded: true, theme: dark ? 'dark' : 'light', weekStart: 1, weightUnit: 'lb', distanceUnit: 'mi', ...settings }, tasks: [], habits, logs: {}, journal: {}, exercises: EX, workouts };
  await ctx.addInitScript(([d]) => {
    if (localStorage.getItem('dailyTracker:profiles')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p', profiles: [{ id: 'p', name: 'Me', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:p', d);
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true}');
  }, [JSON.stringify(data)]);
  const p = await ctx.newPage();
  await p.clock.install({ time: NOW });
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(URL); await p.waitForTimeout(400);
  return { ctx, p };
}
const go = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash).then(() => p.waitForTimeout(250));
const stored = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:p')));


await (async () => {
  const browser = await chromium.launch();
  // Records, record order, toasts and import types: tests/unit/records.test.mjs.

  // 1 re-save does not re-celebrate; Undo
  {
    const hist = [W('w1', '2026-11-03', 'sq', { lines: [L(225, 3, 5)] }), W('w2', '2026-11-05', 'sq', { lines: [L(235, 3, 5)] })];
    const { ctx: c2, p: q } = await open(browser, { workouts: hist });
    await go(q, '#workouts');
    const openEdit = () => q.evaluate(async () => { const S = await import('./js/store.js'); const F = await import('./js/workoutForm.js'); F.openWorkoutForm(S.getState().workouts.find((w) => w.id === 'w2')); }).then(() => q.waitForTimeout(200));
    await openEdit(); await q.click('.sheet-foot .btn.primary'); await q.waitForTimeout(250);
    let t = await q.textContent('#toasts');
    assert(!t.includes('🏆') && t === '' && await q.locator('.takeover').count() === 0, 'P1 unchanged re-save shows no toast and no celebration: ' + t.slice(0, 40));
    await openEdit(); await q.click('.sheet button:has-text("Add note")'); await q.fill('.sheet textarea', 'felt good'); await q.click('.sheet-foot .btn.primary'); await q.waitForTimeout(250);
    t = await q.textContent('#toasts');
    assert(!t.includes('🏆') && await q.locator('.takeover').count() === 0, 'P1 note-only change: no 🏆');
    await openEdit(); await q.locator('.wo-line [data-f=weight] input').fill('245'); await q.click('.sheet-foot .btn.primary'); await q.waitForTimeout(250);
    t = ('🏆 ' + (await q.textContent('.takeover-msg')));
    assert(t.includes('🏆 New 3×5 max: Squat 245 lbs') && !t.includes('1-rep'), 'P1 a raised weight is newly earned and celebrated: ' + t.slice(0, 60));
    await c2.close();
  }

  // 4c colours + 4d chips
  for (const [width, dark] of [[320, false], [320, true], [390, false], [390, true]]) {
    const hist = [W('w1', '2026-11-03', 'sq', { lines: [L(225, 3, 5)] }), W('w3', '2026-11-05', 'run', { distance: 3.1, time: 1500 }), W('w5', '2026-11-12', 'pu', { lines: [L(null, 3, 20)] })];
    const { ctx: c4, p: q } = await open(browser, { workouts: hist, width, dark });
    await go(q, '#stats'); await q.locator('#st-workouts').scrollIntoViewIfNeeded(); await q.waitForTimeout(250); await q.click('#more-stats'); await q.waitForTimeout(250);
    const cols = await q.$$eval('.split-bar > *', (e) => e.map((x) => getComputedStyle(x).backgroundColor));
    assert(cols.length === 3 && new Set(cols).size === 3, `P4c ${width}${dark ? ' dark' : ''} three distinct split colours ${cols.join(' ')}`);
    await go(q, '#workouts'); await q.waitForTimeout(250);
    const vis = await q.evaluate(() => { const b = [...document.querySelectorAll('.cat-chips .chip')].find((x) => x.textContent.trim() === 'Cardio').getBoundingClientRect(); return b.right <= document.documentElement.clientWidth && b.width > 0; });
    assert(vis, `P4d ${width}${dark ? ' dark' : ''} "Cardio" chip fully visible`);
    assert(await q.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `P4d ${width} no page overflow`);
    if (width === 320) { await q.screenshot({ path: `${__dirname}/l15-workouts-${dark ? 'dark' : 'light'}.png` }); await go(q, '#stats'); await q.locator('#st-workouts').scrollIntoViewIfNeeded(); await q.waitForTimeout(250); await q.locator('.split-bar').scrollIntoViewIfNeeded(); await q.screenshot({ path: `${__dirname}/l15-stats-${dark ? 'dark' : 'light'}.png` }); }
    await c4.close();
  }
  console.log(errs.join('\n') || 'no console errors');
  await browser.close();
})();

} catch (e) { console.log('FAIL: t15: ' + e.stack); process.exitCode = 1; }
})();
