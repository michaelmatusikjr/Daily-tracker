// Merged suite (BACKLOG #111): t66 + t80. Sleep tracking and the Stats tab. Each part below is the original file, run one after the other in this process.
(async () => {
// ================= from t66.js =================
{ try {
// v1.24.0 (#53): sleep tracking. Off by default; the morning check-in (Later / Skip today, every field optional);
// Stats › Sleep; Settings › Sleep and its reminder. (The journal was removed in 2.8.0.)
// Real clock (the check-in depends on the time of day), phone size.
const { chromium, assert, habit, base, open, stored, go, finish } = require('./h118.js');
const pad = (n) => String(n).padStart(2, '0');
const key = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const daysAgo = (n) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - n); return key(d); };
const TODAY = daysAgo(0);
const on = (o = {}) => ({ on: true, askTime: '00:00', sleepReminder: { on: false, time: '07:30' }, ...o });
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
    assert(sl.on === false && sl.askTime === '06:00' && sl.sleepReminder.on === false && !('journalReminder' in sl), 'A2 defaults: off, 6:00 AM, reminder off, no journal reminder: ' + JSON.stringify(sl));
    await go(p, '#stats'); await p.click('#st-tab-more'); await p.waitForTimeout(500);
    assert(await p.locator('#st-sleep').count() === 0 && await p.locator('#st-workouts').count() === 1, 'A4 Stats: no sleep card while sleep is off');
    await ctx.close();
  }

  // ===== B. Settings › Sleep =====
  {
    const { ctx, p } = await openReal(browser, seed());
    await go(p, '#settings');
    assert((await p.textContent('.set-home')).includes('Sleep') && !(await p.textContent('.set-home')).includes('Journal'), 'B1 the Sleep category is in Settings (no Journal)');
    assert(await p.locator('.set-cat[data-cat="profiles"]').count() === 0, 'B1b there is no separate Profiles category (#87)');
    await go(p, '#settings/sleep');
    assert(await p.locator('button.switch[aria-label="Track my sleep"]').count() === 1 && await p.locator('#set-sleep-ask').count() === 0, 'B2 “Track my sleep” toggle, ask-time hidden while off');
    assert(await p.locator('button.switch[aria-label="Remind me to record my sleep"]').count() === 0 && await p.locator('button.switch[aria-label="Remind me to journal"]').count() === 0, 'B3 no journal reminder; the sleep one only with tracking on');
    await p.click('button.switch[aria-label="Track my sleep"]'); await p.waitForTimeout(400);
    assert((await stored(p)).settings.sleep.on === true && await p.locator('#set-sleep-ask').count() === 1 && await p.locator('button.switch[aria-label="Remind me to record my sleep"]').count() === 1, 'B4 turning it on shows the ask time and the sleep reminder');
    await p.fill('#set-sleep-ask', '07:15'); await p.dispatchEvent('#set-sleep-ask', 'change'); await p.waitForTimeout(300);
    assert((await stored(p)).settings.sleep.askTime === '07:15', 'B5 ask time saved');
    await p.click('button.switch[aria-label="Remind me to record my sleep"]'); await p.waitForTimeout(500);
    const st = await stored(p);
    assert(st.settings.sleep.sleepReminder.on && st.settings.notifications === true, 'B6 sleep reminder on; notifications switched on for it');
    await p.fill('#set-sleepReminder-time', '07:10'); await p.dispatchEvent('#set-sleepReminder-time', 'change'); await p.waitForTimeout(300);
    assert((await stored(p)).settings.sleep.sleepReminder.time === '07:10', 'B7 reminder time saved');
    // The reminder is scheduled (local timers) and sent as a rule (closed-app push), skipped on days with sleep recorded.
    const r = await p.evaluate(async (today) => {
      const N = await import('./js/notify.js'); const P = await import('./js/push.js'); const S = await import('./js/store.js');
      const occ = N.reminderOccurrences(Date.now() - 86400000, Date.now() + 3 * 86400000).filter((o) => /:dr:/.test(o.key));
      const rules = P.buildRules({ hideText: false }).rules.filter((x) => /:dr:/.test(x.id));
      S.update((s) => { s.sleep[today] = { rating: 3 }; });
      const rules2 = P.buildRules({ hideText: false }).rules.filter((x) => /:dr:sr/.test(x.id));
      return { keys: [...new Set(occ.map((o) => o.key.split(':dr:')[1].split(':')[0]))].sort(), n: occ.length, ids: rules.map((x) => x.id.split(':dr:')[1]).sort(), kinds: [...new Set(rules.map((x) => x.kind))], urls: [...new Set(rules.map((x) => x.url))], times: Object.fromEntries(rules.map((x) => [x.id.split(':dr:')[1], x.time])), skip: rules2[0].skipDates.includes(today) };
    }, TODAY);
    assert(r.keys.join() === 'sr' && r.n >= 2, 'B8 local reminder occurrences for the sleep reminder only: ' + JSON.stringify(r.keys) + ' ' + r.n);
    assert(r.ids.join() === 'sr' && r.kinds.join() === 'task' && r.urls.every((u) => /^\.\/#open\/journal\/p\/sr\/\{date\}$/.test(u)) && r.times.sr === '07:10', 'B9 closed-app rule for the sleep reminder at its time: ' + JSON.stringify(r));
    assert(r.skip, 'B10 a day that already has sleep recorded is skipped in the push rule');
    await ctx.close();
  }

  // ===== C. The morning check-in =====
  {
    const { ctx, p } = await openReal(browser, seed({}, on()));
    await p.waitForTimeout(2500);
    assert(await p.locator(SHEET).count() === 1 && (await p.textContent(SHEET + ' .sheet-title')).includes('How did you sleep?'), 'C1 the first open after the set time asks');
    assert(await p.locator('.sleep-rate').count() === 5 && (await p.textContent(SHEET)).includes('Awful') && (await p.textContent(SHEET)).includes('Great'), 'C2 five ratings, 1 (Awful) to 5 (Great)');
    assert((await p.textContent(SHEET)).includes('Fell asleep around') && (await p.textContent(SHEET)).includes('Woke up') && (await p.textContent(SHEET)).includes('Woke during the night') && (await p.textContent(SHEET)).includes('Optional'), 'C3 the optional fields');
    // The reminder's tap while the morning prompt shows: one sheet, the plain one; no second tap or prompt stacks on it.
    await p.evaluate(async () => { const m = await import('./js/sleep.js'); m.openSleepCheckin(); m.openSleepCheckin(); m.maybeAskSleep(); });
    await p.waitForTimeout(500);
    assert(await p.locator(SHEET).count() === 1 && (await p.textContent(SHEET + ' .sheet-title')) === 'How did you sleep?', 'C3b the reminder tap replaces the morning prompt, never stacks');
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

  // ===== D. Stats › Sleep =====
  {
    const sleep = {};
    const ratings = [4, 3, 5, 4, null, 2, 3];
    ratings.forEach((r, i) => { sleep[daysAgo(i + 1)] = { rating: r, asleep: '23:00', woke: '06:30', wakeups: i % 3 }; });
    delete sleep[daysAgo(5)]; // a gap: not recorded
    sleep[daysAgo(9)] = { skipped: true }; // a skipped day is not data
    const { ctx, p } = await openReal(browser, seed({ sleep }, on({ askTime: '23:59' })));
    await go(p, '#stats'); await p.click('#st-tab-more'); await p.locator('#st-sleep').scrollIntoViewIfNeeded(); await p.waitForTimeout(500);
    assert(await p.locator('.js-bar').count() === 14, 'D1 14 bars for the last 14 days');
    const heights = await p.$$eval('.js-bar', (b) => b.map((x) => x.style.height));
    assert(heights[13] === '0%' && heights[12] === '80%' && heights.filter((x) => x === '0%').length >= 7, 'D2 a bar per rating; a gap (not recorded) is empty: ' + heights.join(','));
    const txt = await p.textContent('#sleep-card');
    assert(/Average rating[\s\S]*3\.5/.test(txt) && /Average sleep[\s\S]*7h 30m/.test(txt) && /Wake-ups/.test(txt), 'D3 averages (rating 3.5 of the rated days, 7h 30m, wake-ups): ' + txt.replace(/\s+/g, ' '));
    assert(await p.locator('#js-current, #js-longest, #js-month, #journal-card').count() === 0, 'D4 no journaling streaks or entry counts');
    await p.click('#sleep-log'); await p.waitForTimeout(500);
    assert(await p.locator(SHEET).count() === 1 && await p.locator('#sleep-later').count() === 0, 'D6 “Record last night’s sleep” opens the editor (no Later / Skip)');
    await p.click('.sleep-rate[data-rating="5"]'); await p.click('#sleep-save'); await p.waitForTimeout(500);
    assert((await stored(p)).sleep[TODAY].rating === 5, 'D7 recorded from the stats page');
    await ctx.close();
  }

  // ===== E. Old journal data on a device is dropped, sleep stays =====
  {
    const journal = { [daysAgo(1)]: { mood: 4, note: 'Quiet day', updatedAt: 5 } };
    const sleep = { [daysAgo(1)]: { rating: 4, asleep: '23:00', woke: '06:30', wakeups: 0 } };
    const { ctx, p } = await openReal(browser, seed({ journal, sleep }));
    const st = await p.evaluate(async () => (await import('./js/store.js')).getState());
    assert(!('journal' in st) && st.sleep[daysAgo(1)]?.rating === 4, 'E1 an old journal is dropped when the app loads; sleep entries are kept');
    const src = await p.evaluate(async () => { const t = await Promise.all(['./js/logic.js', './js/monthGrid.js'].map((u) => fetch(u).then((r) => r.text()))); return t.join('\n'); });
    assert(!/MOODS|moodEmoji|mood-e\b|journal/i.test(src.replace(/\/\/[^\n]*/g, '')), 'E2 no mood or journal code left in logic.js / monthGrid.js');
    await ctx.close();
  }

  await browser.close();
  finish('t66');
})();
} catch (e) { console.log('FAIL: t66 crashed: ' + (e.stack || e)); process.exitCode = 1; } }
// ================= from t80.js =================
{ try {
// The Stats tab (2.5.4 "Pulse"): period chips, three numbers vs the period before, insight card,
// habit rates for the period, sleep bars and insight, old entry points gone. Phone size.
const { chromium, assert, habit, base, open, stored, go, swipe, finish } = require('./h118.js');
const wo = (id, date, exerciseId, weight) => ({ id, date, exerciseId, lines: [{ weight, sets: 3, reps: 5 }], weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '', createdAt: Date.parse(date) });
const d = (k) => `2026-11-${String(k).padStart(2, '0')}`; // today is 2026-11-18 (Wed)
const range = (a, b, v) => Object.fromEntries(Array.from({ length: b - a + 1 }, (_, i) => [d(a + i), v]));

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
const sleep = { ...Object.fromEntries(Array.from({ length: 5 }, (_, i) => [d(4 + i), { rating: 5, asleep: '23:00', woke: '06:30', wakeups: 1 }])), ...Object.fromEntries(Array.from({ length: 5 }, (_, i) => [d(9 + i), { rating: 2, asleep: '00:00', woke: '06:00', wakeups: 3 }])) };
const full = () => base({ habits, logs, exercises, workouts, sleep, settings: { ...base().settings, sleep: { on: true, askTime: '23:59' } } });

await (async () => {
  const browser = await chromium.launch();

  // ===== A. (2.5.4 "Pulse") the tab, the period chips, the three numbers =====
  {
    const { ctx, p } = await open(browser, { data: full() });
    const nav = await p.$$eval('#nav .nav-item', (a) => a.filter((x) => getComputedStyle(x).display !== 'none').map((x) => x.textContent.trim()));
    assert(nav.join(',') === 'Today,Workouts,Stats', 'A1 Stats comes after Workouts (no Journal): ' + nav.join(','));
    await p.click('#nav a[href="#stats"]'); await p.waitForTimeout(500);
    assert((await p.textContent('h1.page-title')) === 'Stats' && (await p.locator('.nav-item[aria-current="page"]').getAttribute('data-tab')) === 'stats', 'A2 the tab opens Stats');
    await p.click('#st-per-btn'); await p.waitForTimeout(350);
    const chips = await p.$$eval('.action-menu .menu-item', (t) => t.map((x) => x.textContent.trim() + (x.getAttribute('aria-checked') === 'true' ? '*' : '')));
    assert(chips.join(',') === 'This week,Last week,This month,Last month,This year,Last year,Last 14 days,Last 30 days*,All time,Custom…', 'A3 the period button lists the ranges, Last 30 days first: ' + chips.join(','));
    await p.keyboard.press('Escape'); await p.waitForTimeout(350);
    assert((await p.$$eval('[role=tablist][aria-label="Stats"] [role=tab]', (b) => b.map((x) => x.textContent))).join() === 'Tasks,Habits,More', 'A4 three tabs');
    await p.click('#st-tab-more'); await p.waitForTimeout(250);
    assert((await p.$$eval('#stats-body > section[id]', (t) => t.map((x) => x.id))).join() === 'st-workouts,st-sleep', 'A5 More has workouts and sleep');
    const workDays = () => p.textContent('#kpi-workouts');
    const per = async (id) => { await p.click('#st-per-btn'); await p.waitForTimeout(350); await p.click('#st-per-' + id); await p.waitForTimeout(400); };
    const kpi = (id) => p.evaluate((i) => { const t = document.getElementById(i); return t.querySelector('.stat-value').textContent + '|' + (t.querySelector('.chg')?.className.replace('chg ', '') || '') + '|' + (t.querySelector('.chg')?.textContent || ''); }, id);
    await per('week');
    // This week (Sun 15 to Wed 18) vs Sun 8 to Wed 11: Floss 0 of 3 days (today not done) vs 4 of 4.
    assert(await workDays() === '1 workout day', 'A6 one workout day this week: ' + await workDays());
    await p.click('#st-tab-habits'); await p.waitForTimeout(250);
    assert((await kpi('kpi-habits')) === '0%|dn|▼ 56%', 'A6b habits vs the same days of last week: ' + await kpi('kpi-habits'));
    await per('month');
    assert((await kpi('kpi-habits')) === '52%||', 'A7 This month: habits 15 of 29, no habit history in October to compare: ' + await kpi('kpi-habits'));
    await p.click('#st-tab-more'); await p.waitForTimeout(250); assert(await workDays() === '3 workout days', 'A7b three this month: ' + await workDays());
    await ctx.close();
    const e = await open(browser, { data: base() });
    await go(e.p, '#stats');
    const empty = await e.p.locator('#tl-empty').count(); await e.p.click('#st-tab-habits'); await e.p.waitForTimeout(250);
    assert(empty === 1 && /No habit stats yet/.test(await e.p.textContent('.view-stats')), 'A8 an empty profile says so on both tabs');
    await e.p.click('#st-tab-more'); await e.p.waitForTimeout(250); assert(await e.p.locator('#st-sleep').count() === 0, 'A9 no sleep card while sleep is off');
    await e.ctx.close();
  }

  // ===== B. the insight card: one at a time, swipe, arrows or the next button; no auto-advance =====
  {
    const { ctx, p } = await open(browser, { data: full() });
    await go(p, '#stats'); await p.click('#st-tab-habits'); await p.waitForTimeout(250);
    const n = await p.locator('#insights .insight').count();
    const first = await p.locator('#insights .insight[data-pos=now]').getAttribute('data-id');
    assert(n >= 3 && await p.locator('#insights .insight[data-pos=now]').count() === 1, 'B2 insight carousel shows one insight at a time (' + n + ' insights, first ' + first + ')');
    await swipe(p, '#insights', -160);
    const second = await p.locator('#insights .insight[data-pos=now]').getAttribute('data-id');
    assert(second !== first, 'B3 swiping the carousel moves the insight (' + first + ' to ' + second + ')');
    await swipe(p, '#insights', 160);
    assert((await p.locator('#insights .insight[data-pos=now]').getAttribute('data-id')) === first, 'B4 swipe right goes back');
    assert(await p.locator('#insights .insight-dot').count() === 0 && (await p.getAttribute('#insights', 'aria-roledescription')) === 'carousel' && await p.locator('#insights [aria-live=polite]').count() === 0, 'B5 no dots; carousel role; no live announcements');
    assert(await p.locator('#insights .insight').evaluateAll((a) => a.every((x) => x.querySelector('svg.ill') && x.querySelector('svg.ill').children.length >= 2)), 'B5b every insight has its own illustration');
    const ids = await p.locator('#insights .insight').evaluateAll((a) => a.map((x) => x.dataset.id));
    await p.focus('#insights'); await p.keyboard.press('ArrowRight'); await p.waitForTimeout(100);
    assert((await p.locator('#insights .insight[data-pos=now]').getAttribute('data-id')) === ids[(ids.indexOf(first) + 1) % ids.length], 'B5c arrow keys move');
    await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(100);
    await p.evaluate(() => document.activeElement.blur()); await p.waitForTimeout(100);
    const t0 = await p.locator('#insights .insight[data-pos=now]').getAttribute('data-id');
    await p.waitForTimeout(5600);
    assert((await p.locator('#insights .insight[data-pos=now]').getAttribute('data-id')) === t0, 'B5d no auto-advance on the Stats page');
    await p.click('#insights .insight-next'); await p.waitForTimeout(150);
    assert((await p.locator('#insights .insight[data-pos=now]').getAttribute('data-id')) === ids[(ids.indexOf(t0) + 1) % ids.length], 'B5e the next button moves to the next insight');
    const txt = await p.textContent('#insights');
    assert(/Mondays|Tuesdays|Wednesdays|Thursdays|Fridays|Saturdays|Sundays|Floss/.test(txt), 'B6 insight text is plain words: ' + txt.replace(/\s+/g, ' ').slice(0, 120));
    await ctx.close();
  }

  // ===== C. Habits card: rates for the period, no-goal totals, the line, rows open the habit =====
  {
    const { ctx, p } = await open(browser, { data: full() });
    await go(p, '#stats'); await p.click('#st-tab-habits'); await p.click('#st-per-btn'); await p.waitForTimeout(350); await p.click('#st-per-month'); await p.waitForTimeout(400);
    const rows = await p.$$eval('#pulse-habits .rate-row', (r) => r.map((x) => x.querySelector('.habit-name').textContent + '=' + x.querySelector('.rate-val').textContent));
    assert(rows.join() === 'Floss=71%,Water=36%,Run=0%,Mood=15 logged', 'C1 per-habit rates this month; no-goal shows its total: ' + rows.join());
    assert((await p.textContent('.rate-row[data-habit="n"]')).includes('15 days, no goal'), 'C2 no-goal habit shows days logged and no rate');
    const pts = await p.getAttribute('#pulse-habits .spark-line', 'points');
    assert(pts && pts.split(' ').length === 14, 'C3 a line of the daily habit share up to yesterday (Nov 4 to 17): ' + pts);
    await p.click('.rate-row[data-habit="f"]'); await p.waitForTimeout(300);
    assert((await p.evaluate(() => location.hash)) === '#habit/f', 'C4 a row opens that habit');
    await ctx.close();
  }

  // ===== E. Sleep bars, Sleep vs your day =====
  {
    const { ctx, p } = await open(browser, { data: full() });
    await go(p, '#stats'); await p.click('#st-tab-more'); await p.locator('#st-sleep').scrollIntoViewIfNeeded(); await p.waitForTimeout(400);
    assert(await p.locator('button.js-bar').count() === 14, 'E1 14 sleep bars (buttons)');
    await p.click(`.js-bar[data-date="${d(6)}"]`); await p.waitForTimeout(200);
    assert(/Nov 6.*rated 5 of 5.*slept 7h 30m.*1 wake-up/.test(await p.textContent('#sleep-detail')), 'E2 tap a bar for that night: ' + await p.textContent('#sleep-detail'));
    assert(/After 4★\+ nights you finish 100% of your habits, vs 50% after other nights/.test(await p.textContent('#sleep-insight')), 'E3 Sleep vs your day: ' + await p.textContent('#sleep-insight'));
    await ctx.close();
  }

  // ===== F. the old entry points are gone =====
  {
    const { ctx, p } = await open(browser, { data: full() });
    for (const h of ['#workouts']) { await go(p, h); assert(await p.locator('[role=tablist][aria-label="Stats section"]').count() === 0, `F1 ${h} has no Stats sub-tab`); }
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
