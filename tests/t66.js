// Merged suite (BACKLOG #111): t66 + t80. Sleep tracking and the Stats tab. Each part below is the original file, run one after the other in this process.
(async () => {
// ================= from t66.js =================
{ try {
// v1.24.0 (#53): sleep tracking + journal stats. Off by default; the morning check-in (Later / Skip today, every field optional);
// "How did you sleep?" replaces the journal mood (old entries still load); Journal Entries / Stats; Settings › Journal & sleep and its reminders.
// Real clock (the check-in depends on the time of day), phone size.
const { chromium, assert, habit, base, open, stored, go, finish } = require('./h118.js');
const pad = (n) => String(n).padStart(2, '0');
const key = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const daysAgo = (n) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - n); return key(d); };
const TODAY = daysAgo(0);
const on = (o = {}) => ({ on: true, askTime: '00:00', sleepReminder: { on: false, time: '07:30' }, journalReminder: { on: false, time: '21:00' }, ...o });
const seed = (o = {}, sleepSet = null) => base({ settings: { onboarded: true, theme: 'light', accent: 'indigo', weekStart: 1, timeFormat: '12', notifications: false, ...(sleepSet ? { sleep: sleepSet } : {}) }, ...o });
const SHEET = '.sheet.sleep-sheet';
const openReal = (browser, data, hash = '') => open(browser, { data, clock: false, hash });

await (async () => {
  const browser = await chromium.launch();

  // ===== A. Off by default =====
  {
    const { ctx, p } = await openReal(browser, seed());
    await p.waitForTimeout(2200);
    assert(await p.locator(SHEET).count() === 0, 'A1 no check-in when sleep tracking is off (the default)');
    const sl = await p.evaluate(async () => (await import('./js/store.js')).getState().settings.sleep);
    assert(sl.on === false && sl.askTime === '06:00' && sl.sleepReminder.on === false && sl.journalReminder.on === false, 'A2 defaults: off, 6:00 AM, both reminders off: ' + JSON.stringify(sl));
    await go(p, '#journal');
    assert(await p.locator('#nav a[href="#stats"]').count() === 1 && await p.locator('[role=tablist]').count() === 0, 'A3 Journal has no sub-tabs; sleep and journaling stats live in the Stats tab');
    await go(p, '#stats'); await p.click('#st-tab-journal'); await p.waitForTimeout(500);
    assert(await p.locator('#sleep-off').count() === 1 && (await p.textContent('#journal-card')).includes('Current streak'), 'A4 Stats: sleep is off (with a way to the settings), journaling stats are there');
    await ctx.close();
  }

  // ===== B. Settings › Journal & sleep =====
  {
    const { ctx, p } = await openReal(browser, seed());
    await go(p, '#settings');
    assert((await p.textContent('.set-home')).includes('Journal & sleep') && !(await p.textContent('.set-home')).includes('Nothing to set yet'), 'B1 the category is in Settings and has things to set');
    assert(await p.locator('.set-cat[data-cat="profiles"]').count() === 0, 'B1b there is no separate Profiles category (#87)');
    await go(p, '#settings/journal');
    assert(await p.locator('button.switch[aria-label="Track my sleep"]').count() === 1 && await p.locator('#set-sleep-ask').count() === 0, 'B2 “Track my sleep” toggle, ask-time hidden while off');
    assert(await p.locator('button.switch[aria-label="Remind me to record my sleep"]').count() === 0 && await p.locator('button.switch[aria-label="Remind me to journal"]').count() === 1, 'B3 the journal reminder is always offered; the sleep one only with tracking on');
    await p.click('button.switch[aria-label="Track my sleep"]'); await p.waitForTimeout(400);
    assert((await stored(p)).settings.sleep.on === true && await p.locator('#set-sleep-ask').count() === 1 && await p.locator('button.switch[aria-label="Remind me to record my sleep"]').count() === 1, 'B4 turning it on shows the ask time and the sleep reminder');
    await p.fill('#set-sleep-ask', '07:15'); await p.dispatchEvent('#set-sleep-ask', 'change'); await p.waitForTimeout(300);
    assert((await stored(p)).settings.sleep.askTime === '07:15', 'B5 ask time saved');
    await p.click('button.switch[aria-label="Remind me to journal"]'); await p.waitForTimeout(500);
    await p.click('button.switch[aria-label="Remind me to record my sleep"]'); await p.waitForTimeout(500);
    const st = await stored(p);
    assert(st.settings.sleep.journalReminder.on && st.settings.sleep.sleepReminder.on && st.settings.notifications === true, 'B6 both reminders on; notifications switched on for them');
    await p.fill('#set-journalReminder-time', '20:30'); await p.dispatchEvent('#set-journalReminder-time', 'change'); await p.waitForTimeout(300);
    assert((await stored(p)).settings.sleep.journalReminder.time === '20:30', 'B7 reminder time saved');
    // The reminders are scheduled (local timers) and sent as rules (closed-app push), skipped on days with an entry.
    const r = await p.evaluate(async (today) => {
      const N = await import('./js/notify.js'); const P = await import('./js/push.js'); const S = await import('./js/store.js');
      const occ = N.reminderOccurrences(Date.now() - 86400000, Date.now() + 3 * 86400000).filter((o) => /:dr:/.test(o.key));
      const rules = P.buildRules({ hideText: false }).rules.filter((x) => /:dr:/.test(x.id));
      S.update((s) => { s.journal[today] = { note: 'x' }; });
      const rules2 = P.buildRules({ hideText: false }).rules.filter((x) => /:dr:jr/.test(x.id));
      return { keys: [...new Set(occ.map((o) => o.key.split(':dr:')[1].split(':')[0]))].sort(), n: occ.length, ids: rules.map((x) => x.id.split(':dr:')[1]).sort(), kinds: [...new Set(rules.map((x) => x.kind))], urls: [...new Set(rules.map((x) => x.url))], times: Object.fromEntries(rules.map((x) => [x.id.split(':dr:')[1], x.time])), skip: rules2[0].skipDates.includes(today) };
    }, TODAY);
    assert(r.keys.join() === 'jr,sr' && r.n >= 4, 'B8 local reminder occurrences for both: ' + JSON.stringify(r.keys) + ' ' + r.n);
    assert(r.ids.join() === 'jr,sr' && r.kinds.join() === 'task' && r.urls.every((u) => /^\.\/#open\/journal\/p\/(jr|sr)\/\{date\}$/.test(u)) && r.times.jr === '20:30' && r.times.sr === '07:30', 'B9 closed-app rules for both at their times: ' + JSON.stringify(r));
    assert(r.skip, 'B10 a day that already has a journal entry is skipped in the push rule');
    await ctx.close();
  }

  // ===== C. The morning check-in =====
  {
    const { ctx, p } = await openReal(browser, seed({}, on()));
    await p.waitForTimeout(2500);
    assert(await p.locator(SHEET).count() === 1 && (await p.textContent(SHEET + ' .sheet-title')).includes('How did you sleep?'), 'C1 the first open after the set time asks');
    assert(await p.locator('.sleep-rate').count() === 5 && (await p.textContent(SHEET)).includes('Awful') && (await p.textContent(SHEET)).includes('Great'), 'C2 five ratings, 1 (Awful) to 5 (Great)');
    assert((await p.textContent(SHEET)).includes('Fell asleep around') && (await p.textContent(SHEET)).includes('Woke up') && (await p.textContent(SHEET)).includes('Woke during the night') && (await p.textContent(SHEET)).includes('Optional'), 'C3 the optional fields');
    await p.click('.sleep-rate[data-rating="4"]');
    await p.fill('[data-field="asleep"]', '22:45'); await p.dispatchEvent('[data-field="asleep"]', 'change');
    await p.fill('[data-field="woke"]', '06:20'); await p.dispatchEvent('[data-field="woke"]', 'change');
    await p.click('#sleep-more'); await p.click('#sleep-more');
    await p.click('#sleep-save'); await p.waitForTimeout(500);
    const e = (await stored(p)).sleep[TODAY];
    assert(e && e.rating === 4 && e.asleep === '22:45' && e.woke === '06:20' && e.wakeups === 2, 'C4 saved for today: ' + JSON.stringify(e));
    await p.reload(); await p.waitForTimeout(2800);
    assert(await p.locator(SHEET).count() === 0, 'C5 not asked again once recorded');
    await ctx.close();
  }
  {
    // Later: asked again on the next open, not before.
    const { ctx, p } = await openReal(browser, seed({}, on()));
    await p.waitForTimeout(2500);
    await p.click('#sleep-later'); await p.waitForTimeout(500);
    assert(await p.locator(SHEET).count() === 0 && !Object.keys((await stored(p)).sleep).length, 'C6 Later closes it and records nothing');
    const again = await p.evaluate(async () => (await import('./js/sleep.js')).maybeAskSleep());
    assert(again === false, 'C7 not asked again during the same visit');
    await p.reload(); await p.waitForTimeout(2800);
    assert(await p.locator(SHEET).count() === 1, 'C8 asked again the next time the app is opened');
    await p.click('#sleep-skip'); await p.waitForTimeout(500);
    assert((await stored(p)).sleep[TODAY]?.skipped === true && !(await stored(p)).sleep[TODAY].rating, 'C9 Skip today records only that the day was skipped');
    await p.reload(); await p.waitForTimeout(2800);
    assert(await p.locator(SHEET).count() === 0, 'C10 a skipped day is not asked again');
    await ctx.close();
  }
  {
    // Every field is optional: Save with nothing chosen records nothing; one field alone is enough.
    const { ctx, p } = await openReal(browser, seed({}, on()));
    await p.waitForTimeout(2500);
    await p.click('#sleep-save'); await p.waitForTimeout(500);
    assert(!Object.keys((await stored(p)).sleep).length, 'C11 Save with nothing filled in keeps nothing');
    await p.evaluate(async () => (await import('./js/sleep.js')).openSleepCheckin());
    await p.waitForTimeout(500);
    await p.click('#sleep-more'); await p.click('#sleep-save'); await p.waitForTimeout(500);
    const e = (await stored(p)).sleep[TODAY];
    assert(e && e.wakeups === 1 && e.rating === null && e.asleep === null, 'C12 only the wake-ups: saved with the rest empty: ' + JSON.stringify(e));
    await ctx.close();
  }
  {
    // Not before the set time.
    const { ctx, p } = await openReal(browser, seed({}, on({ askTime: '23:59' })));
    const hm = await p.evaluate(() => { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); });
    await p.waitForTimeout(2500);
    if (hm < 23 * 60 + 59) assert(await p.locator(SHEET).count() === 0, 'C13 not asked before the set time');
    await ctx.close();
  }

  // ===== D. Journal › Stats =====
  {
    const sleep = {};
    const ratings = [4, 3, 5, 4, null, 2, 3];
    ratings.forEach((r, i) => { sleep[daysAgo(i + 1)] = { rating: r, asleep: '23:00', woke: '06:30', wakeups: i % 3 }; });
    delete sleep[daysAgo(5)]; // a gap: not recorded
    sleep[daysAgo(9)] = { skipped: true }; // a skipped day is not data
    const journal = {};
    for (let i = 0; i < 4; i++) journal[daysAgo(i)] = { note: 'Entry ' + i };
    journal[daysAgo(6)] = { note: 'Old' }; journal[daysAgo(7)] = { note: 'Old 2' }; journal[daysAgo(8)] = { note: 'Old 3' }; journal[daysAgo(9)] = { note: 'Old 4' }; journal[daysAgo(10)] = { note: 'Old 5' };
    const { ctx, p } = await openReal(browser, seed({ sleep, journal }, on({ askTime: '23:59' })));
    await go(p, '#stats'); await p.click('#st-tab-journal'); await p.waitForTimeout(500);
    assert(await p.locator('.js-bar').count() === 14, 'D1 14 bars for the last 14 days');
    const heights = await p.$$eval('.js-bar', (b) => b.map((x) => x.style.height));
    assert(heights[13] === '0%' && heights[12] === '80%' && heights.filter((x) => x === '0%').length >= 7, 'D2 a bar per rating; a gap (not recorded) is empty: ' + heights.join(','));
    const txt = await p.textContent('#sleep-card');
    assert(/Average rating[\s\S]*3\.5/.test(txt) && /Average sleep[\s\S]*7h 30m/.test(txt) && /Wake-ups/.test(txt), 'D3 averages (rating 3.5 of the rated days, 7h 30m, wake-ups): ' + txt.replace(/\s+/g, ' '));
    const lg = daysAgo(6).slice(0, 4) === daysAgo(0).slice(0, 4) ? '5 days' : '4 days'; // longest is this year's only (early January drops the older run)
    assert((await p.textContent('#js-current')) === '4 days' && (await p.textContent('#js-longest')) === lg, 'D4 journaling streaks (current 4 days; longest this year): ' + await p.textContent('#js-current') + ' / ' + await p.textContent('#js-longest'));
    assert(/\d/.test(await p.textContent('#js-month')), 'D5 entries this month shown');
    await p.click('#sleep-log'); await p.waitForTimeout(500);
    assert(await p.locator(SHEET).count() === 1 && await p.locator('#sleep-later').count() === 0, 'D6 “Record last night’s sleep” opens the editor (no Later / Skip)');
    await p.click('.sleep-rate[data-rating="5"]'); await p.click('#sleep-save'); await p.waitForTimeout(500);
    assert((await stored(p)).sleep[TODAY].rating === 5, 'D7 recorded from the stats page');
    await go(p, '#journal'); await p.waitForTimeout(500);
    assert(await p.locator('.journal-item').count() === 9, 'D8 Entries tab lists the journal entries (9)');
    await ctx.close();
  }

  // ===== E. The mood is gone; old entries still load and show =====
  {
    const journal = { [daysAgo(1)]: { mood: 4, note: 'Quiet day', updatedAt: 5 }, [daysAgo(2)]: { mood: 5, note: '', updatedAt: 4 }, [daysAgo(3)]: { mood: null, note: 'Rain' } };
    const { ctx, p } = await openReal(browser, seed({ journal }));
    await go(p, '#journal');
    const rows = await p.$$eval('.journal-item', (r) => r.map((x) => x.textContent));
    assert(rows.length === 2 && rows[0].includes('Quiet day') && rows[1].includes('Rain'), 'E1 old entries with a mood load and show their notes: ' + rows.length);
    await p.click('.journal-item >> nth=0'); await p.waitForTimeout(450);
    assert(await p.locator('.sheet .mood, .sheet .moods').count() === 0 && await p.inputValue('.sheet textarea') === 'Quiet day', 'E2 the journal sheet has no mood picker');
    await p.fill('.sheet textarea', 'Quiet day, edited'); await p.click('.sheet .btn.primary:has-text("Save")'); await p.waitForTimeout(450);
    const e = (await stored(p)).journal[daysAgo(1)];
    assert(e.note === 'Quiet day, edited' && !('mood' in e), 'E3 saving writes only the note');
    const src = await p.evaluate(async () => { const t = await Promise.all(['./js/logic.js', './js/journalForm.js', './js/monthGrid.js'].map((u) => fetch(u).then((r) => r.text()))); return t.join('\n'); });
    assert(!/MOODS|moodEmoji|mood-e\b/.test(src), 'E4 the old mood options are gone from the code');
    await ctx.close();
  }

  await browser.close();
  finish('t66');
})();
} catch (e) { console.log('FAIL: t66 crashed: ' + (e.stack || e)); process.exitCode = 1; } }
// ================= from t80.js =================
{ try {
// v1.30.0: #103 the Stats tab: bottom tab, section switcher + swipe, Overview tile rules, insight carousel,
// Habits rates + 12-week grids, Journal sleep/insight/streaks, old entry points gone. Phone size.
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

await (async () => {
  const browser = await chromium.launch();

  // ===== A. the tab, the switcher, Overview tiles =====
  {
    const { ctx, p } = await open(browser, { data: full() });
    const nav = await p.$$eval('#nav .nav-item', (a) => a.filter((x) => getComputedStyle(x).display !== 'none').map((x) => x.textContent.trim()));
    assert(nav.join(',') === 'Today,Workouts,Stats,Journal', 'A1 Stats sits between Workouts and Journal: ' + nav.join(','));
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
    assert((await p.textContent('#nogoal-stats')).includes('Mood') && (await p.textContent('#nogoal-stats')).includes('15 this year'), 'C2 no-goal habits show totals and runs');
    const grids = await p.$$eval('#habit-grids .hg-row', (r) => r.map((x) => x.dataset.habit + ':' + x.querySelectorAll('.hg-week').length + 'x' + x.querySelectorAll('.hg-week:first-child .hg-cell').length + ':' + x.querySelectorAll('.hg-done').length));
    assert(grids.join() === 'f:12x7:10,w:12x7:5,r:12x7:4', 'C3 a 12-week grid per goal habit (done cells counted): ' + grids.join());
    assert((await p.textContent('#habit-grids')).includes('Best streak'), 'C4 grid rows show the best streak');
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
    for (const h of ['#workouts', '#journal']) { await go(p, h); assert(await p.locator('[role=tablist][aria-label="Stats section"]').count() === 0, `F1 ${h} has no Stats sub-tab`); }
    await p.locator('.avatar-btn').click(); await p.waitForTimeout(500);
    const menu = await p.locator('.sheet .menu-items .menu-item').allInnerTexts();
    assert(!menu.some((t) => t.trim() === 'Stats'), 'F2 the profile menu has no Stats: ' + menu);
    await ctx.close();
  }

  await browser.close();
  finish('t80');
})();
} catch (e) { console.log('FAIL: t80 crashed: ' + (e.stack || e)); process.exitCode = 1; } }
})();
