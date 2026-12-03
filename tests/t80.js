// v1.30.0: #103 the Stats tab: bottom tab, section switcher + swipe, Overview tile rules, insight carousel,
// Habits rates + 12-week grids, Workouts progress table + "More stats", Journal sleep/insight/streaks, old entry points gone. Phone size.
const { chromium, assert, habit, base, open, stored, go, swipe, finish } = require('./h118.js');
const wo = (id, date, exerciseId, weight) => ({ id, date, exerciseId, lines: [{ weight, sets: 3, reps: 5 }], weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '', createdAt: Date.parse(date) });
const d = (k) => `2026-11-${String(k).padStart(2, '0')}`; // today is 2026-11-18 (Wed)
const range = (a, b, v) => Object.fromEntries(Array.from({ length: b - a + 1 }, (_, i) => [d(a + i), v]));
const sel = async (p) => (await p.locator('[role=tablist][aria-label="Stats section"] [role=tab][aria-selected=true]').textContent()).trim();

// Habits (window 4–18 Nov): Floss daily 10 of 14 days; Water count-3: 5 full days + 3 partial (no credit) = 5 of 14; Run 2×/week: 1 of 2 counted weeks (the current week isn't counted); Mood has no goal (left out).
const habits = [
  habit('f', 'Floss', { order: 1, createdAt: '2026-11-04' }),
  habit('w', 'Water', { order: 2, createdAt: '2026-11-04', goal: { type: 'count', target: 3, unit: '' } }),
  habit('r', 'Run', { order: 3, createdAt: '2026-11-04', schedule: { type: 'perWeek', times: 2 } }),
  habit('n', 'Mood', { order: 4, createdAt: '2026-11-04', goal: { type: 'none' } }),
];
const logs = {
  f: range(4, 13, 1),
  w: { ...range(4, 8, 3), ...range(9, 11, 2) },
  r: { [d(5)]: 1, [d(6)]: 1, [d(10)]: 1, [d(16)]: 1 },
  n: range(4, 18, 1),
};
const exercises = [{ id: 'sq', name: 'Squat', type: 'strength' }, { id: 'dl', name: 'Deadlift', type: 'strength' }];
const workouts = [wo('a', d(10), 'sq', 200), wo('b', d(10), 'dl', 250), wo('c', d(12), 'sq', 210), wo('d', d(17), 'sq', 215), wo('e', '2026-10-05', 'sq', 150)];
const journal = { [d(18)]: { note: 'a' }, [d(17)]: { note: 'b' }, [d(10)]: { note: 'c' }, '2026-10-31': { note: 'd' } };
const sleep = { ...Object.fromEntries(Array.from({ length: 5 }, (_, i) => [d(4 + i), { rating: 5, asleep: '23:00', woke: '06:30', wakeups: 1 }])), ...Object.fromEntries(Array.from({ length: 5 }, (_, i) => [d(9 + i), { rating: 2, asleep: '00:00', woke: '06:00', wakeups: 3 }])) };
const full = () => base({ habits, logs, exercises, workouts, journal, sleep, settings: { ...base().settings, sleep: { on: true, askTime: '23:59' } } });

(async () => {
  const browser = await chromium.launch();

  // ===== A. the tab, the switcher, Overview tiles =====
  {
    const { ctx, p } = await open(browser, { data: full() });
    const nav = await p.$$eval('#nav .nav-item', (a) => a.filter((x) => getComputedStyle(x).display !== 'none').map((x) => x.textContent.trim()));
    assert(nav.join(',') === 'Today,Habits,Workouts,Stats,Journal', 'A1 Stats sits between Workouts and Journal: ' + nav.join(','));
    await p.click('#nav a[href="#stats"]'); await p.waitForTimeout(500);
    assert((await p.textContent('h1.page-title')) === 'Stats' && (await p.locator('.nav-item[aria-current="page"]').getAttribute('data-tab')) === 'stats', 'A2 the tab opens Stats');
    const segs = await p.$$eval('[role=tablist][aria-label="Stats section"] [role=tab]', (t) => t.map((x) => x.textContent.trim()));
    assert(segs.join(',') === 'Overview,Habits,Workouts,Journal' && (await sel(p)) === 'Overview', 'A3 segmented switcher, Overview first: ' + segs.join(','));
    const tiles = await p.$$eval('#overview-tiles .stat-tile', (t) => t.map((x) => x.dataset.section + '=' + x.querySelector('.stat-value').textContent));
    assert(tiles.join(' ') === 'habits=53% workouts=3 journal=4/19', 'A4 tiles: habits 16 of 30 (no-goal left out, weekly once a week, count only when complete), 3 workout days, 4 of the 19 days since the first entry: ' + tiles.join(' '));
    await p.click('#tile-workouts'); await p.waitForTimeout(400);
    assert((await sel(p)) === 'Workouts' && await p.locator('#progress-card').count() === 1, 'A5 a tile opens its section');
    await p.click('#st-tab-overview'); await p.waitForTimeout(300); await p.click('#tile-journal'); await p.waitForTimeout(300);
    assert((await sel(p)) === 'Journal', 'A6 the Journal tile opens Journal');
    await ctx.close();
  }
  {
    // journal tile hidden with no entry in the last 30 days; empty profile still renders
    const { ctx, p } = await open(browser, { data: base({ habits, logs, journal: { '2026-09-01': { note: 'old' } } }) });
    await go(p, '#stats');
    const tiles = await p.$$eval('#overview-tiles .stat-tile', (t) => t.map((x) => x.dataset.section));
    assert(tiles.join() === 'habits,workouts', 'A7 no journal entry in the last 30 days: the Journal tile is hidden: ' + tiles.join());
    await ctx.close();
    const e = await open(browser, { data: base() });
    await go(e.p, '#stats');
    const v = await e.p.$$eval('#overview-tiles .stat-tile .stat-value', (t) => t.map((x) => x.textContent));
    assert(v.join() === '—,0', 'A8 an empty profile: habits "—", 0 workout days, no journal tile: ' + v.join());
    await e.ctx.close();
  }

  // ===== B. swipe between sections; the carousel keeps its own swipe =====
  {
    const { ctx, p } = await open(browser, { data: full() });
    await go(p, '#stats');
    await swipe(p, '.view-stats', -160);
    assert((await sel(p)) === 'Habits', 'B1 swipe left: Overview to Habits');
    const n = await p.locator('#insights .insight').count();
    const first = await p.locator('#insights .insight[data-pos=now]').getAttribute('data-id');
    assert(n >= 3 && await p.locator('#insights .insight[data-pos=now]').count() === 1, 'B2 insight carousel shows one insight at a time (' + n + ' insights, first ' + first + ')');
    await swipe(p, '#insights', -160);
    const second = await p.locator('#insights .insight[data-pos=now]').getAttribute('data-id');
    assert((await sel(p)) === 'Habits' && second !== first, 'B3 swiping the carousel moves the insight, not the section (' + first + ' to ' + second + ')');
    await swipe(p, '#insights', 160);
    assert((await p.locator('#insights .insight[data-pos=now]').getAttribute('data-id')) === first && (await sel(p)) === 'Habits', 'B4 swipe right goes back');
    assert(await p.locator('#insights .insight-dot').count() === 0 && (await p.getAttribute('#insights', 'aria-roledescription')) === 'carousel' && await p.locator('#insights [aria-live=polite]').count() === 0, 'B5 no dots; carousel role; no live announcements');
    assert(await p.locator('#insights .insight').evaluateAll((a) => a.every((x) => x.querySelector('svg.ill') && x.querySelector('svg.ill').children.length >= 2)), 'B5b every insight has its own illustration');
    const ids = await p.locator('#insights .insight').evaluateAll((a) => a.map((x) => x.dataset.id));
    await p.focus('#insights'); await p.keyboard.press('ArrowRight'); await p.waitForTimeout(100);
    assert((await p.locator('#insights .insight[data-pos=now]').getAttribute('data-id')) === ids[(ids.indexOf(first) + 1) % ids.length], 'B5c arrow keys move');
    await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(100);
    await p.evaluate(() => document.activeElement.blur()); await p.waitForTimeout(100);
    // auto-advance (every ~5 s), looping
    const t0 = await p.locator('#insights .insight[data-pos=now]').getAttribute('data-id');
    await p.waitForTimeout(5600);
    const t1 = await p.locator('#insights .insight[data-pos=now]').getAttribute('data-id');
    assert(t1 === ids[(ids.indexOf(t0) + 1) % ids.length] && (await sel(p)) === 'Habits', 'B5d auto-advances after ~5 s (' + t0 + ' to ' + t1 + ')');
    const txt = await p.textContent('#insights');
    assert(/Mondays|Tuesdays|Wednesdays|Thursdays|Fridays|Saturdays|Sundays|Floss/.test(txt), 'B6 insight text is plain words: ' + txt.replace(/\s+/g, ' ').slice(0, 120));
    await swipe(p, '.rate-list', -160);
    assert((await sel(p)) === 'Workouts', 'B7 swipe left outside the carousel: Habits to Workouts');
    await swipe(p, '.view-stats', 160); await swipe(p, '.view-stats', 160);
    assert((await sel(p)) === 'Overview', 'B8 swipe right twice returns to Overview');
    await swipe(p, '.view-stats', 160);
    assert((await sel(p)) === 'Overview', 'B9 no swipe past the first section');
    await ctx.close();
  }

  // ===== C. Habits: rates, no-goal, 12-week grids =====
  {
    const { ctx, p } = await open(browser, { data: full() });
    await go(p, '#stats'); await p.click('#st-tab-habits'); await p.waitForTimeout(300);
    const rows = await p.$$eval('.rate-list:not(.nogoal-stats) .rate-row', (r) => r.map((x) => x.querySelector('.habit-name').textContent + '=' + x.querySelector('.rate-val').textContent));
    assert(rows.join() === 'Floss=71%,Water=36%,Run=50%', 'C1 per-habit 30-day rates (no-goal left out): ' + rows.join());
    assert((await p.textContent('#nogoal-stats')).includes('Mood') && (await p.textContent('#nogoal-stats')).includes('15 total'), 'C2 no-goal habits show totals and runs');
    const grids = await p.$$eval('#habit-grids .hg-row', (r) => r.map((x) => x.dataset.habit + ':' + x.querySelectorAll('.hg-week').length + 'x' + x.querySelectorAll('.hg-week:first-child .hg-cell').length + ':' + x.querySelectorAll('.hg-done').length));
    assert(grids.join() === 'f:12x7:10,w:12x7:5,r:12x7:4', 'C3 a 12-week grid per goal habit (done cells counted): ' + grids.join());
    assert((await p.textContent('#habit-grids')).includes('Best streak'), 'C4 grid rows show the best streak');
    await ctx.close();
  }

  // ===== D. Workouts: chart + table columns, More stats =====
  {
    const data = full();
    data.settings.workoutRecords = { strength: ['1rm', '3x5', '4x6'], distances: [], times: [] };
    const { ctx, p } = await open(browser, { data });
    await go(p, '#stats'); await p.click('#st-tab-workouts'); await p.waitForTimeout(400);
    const heads = await p.$$eval('.progress-table thead th', (t) => t.map((x) => x.textContent));
    assert(heads.join('|') === 'Exercise|Best 3×5|Best 4×6|1RM', 'D1 table: a Best N×M column per tracked sets × reps, 1RM last (1.31.0): ' + heads.join('|'));
    assert(await p.locator('#wo-chart-card svg.line-chart').count() === 1 && await p.locator('#wo-more').count() === 0 && !/Cardio time/.test(await p.textContent('.view-stats')), 'D2 chart up front, the extras hidden');
    await p.click('#wo-chart-card .filter-chip:has-text("Deadlift")'); await p.waitForTimeout(300);
    assert(await p.locator('#wo-chart-card .filter-chip[aria-pressed=true]').textContent() === 'Deadlift', 'D3 the chart follows the exercise chips');
    await p.click('#more-stats'); await p.waitForTimeout(300);
    const more = await p.textContent('.view-stats');
    assert(await p.locator('#wo-more').count() === 1 && /Workout days/.test(more) && /Cardio distance/.test(more) && !/Recent records/.test(more), 'D4 More stats: workout days, cardio, type split (no Recent records card since 1.31.0)');
    assert((await p.locator('#more-stats').textContent()) === 'Fewer stats', 'D5 the button turns into Fewer stats');
    await ctx.close();
  }

  // ===== E. Journal: sleep bars, Sleep vs your day, streaks =====
  {
    const { ctx, p } = await open(browser, { data: full() });
    await go(p, '#stats'); await p.click('#st-tab-journal'); await p.waitForTimeout(400);
    assert(await p.locator('button.js-bar').count() === 14, 'E1 14 sleep bars (buttons)');
    await p.click(`.js-bar[data-date="${d(6)}"]`); await p.waitForTimeout(200);
    assert(/Nov 6.*rated 5 of 5.*slept 7h 30m.*1 wake-up/.test(await p.textContent('#sleep-detail')), 'E2 tap a bar for that night: ' + await p.textContent('#sleep-detail'));
    assert(/After 4★\+ nights you finish 100% of your habits, vs 50% after other nights/.test(await p.textContent('#sleep-insight')), 'E3 Sleep vs your day: ' + await p.textContent('#sleep-insight'));
    assert((await p.textContent('#js-current')) === '2 days' && (await p.textContent('#js-total')) === '4', 'E4 journaling streak and days journaled');
    await ctx.close();
  }

  // ===== F. the old entry points are gone =====
  {
    const { ctx, p } = await open(browser, { data: full() });
    for (const h of ['#habits', '#workouts', '#journal']) { await go(p, h); assert(await p.locator('[role=tablist][aria-label="Stats section"]').count() === 0, `F1 ${h} has no Stats sub-tab`); }
    await p.locator('.avatar-btn').click(); await p.waitForTimeout(500);
    const menu = await p.locator('.sheet .menu-items .menu-item').allInnerTexts();
    assert(!menu.some((t) => t.trim() === 'Stats'), 'F2 the profile menu has no Stats: ' + menu);
    await ctx.close();
  }

  await browser.close();
  finish('t80');
})();
