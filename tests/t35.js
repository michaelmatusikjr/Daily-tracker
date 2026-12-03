// Merged suite (BACKLOG #110): t35 + t36. Each part below is the original file, run one after the other in this process.
(async () => {
// ================= from t35.js =================
try {
// v1.13.4: no weather "updated" note / no pull-to-refresh; takeovers without Undo; "by" above the time; task check on the right like habits.
const { chromium, devices } = require('playwright');
const fs = require('fs');
const APP = 'http://127.0.0.1:8080/';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const pad = (n) => String(n).padStart(2, '0');
const key = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const TODAY = key(new Date());
const task = (id, title, o = {}) => ({ id, title, notes: '', date: TODAY, time: null, duration: null, priority: 0, category: null, reminder: null, reminderAt: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], createdAt: 1, order: 1, ...o });
const habit = (id, name, o = {}) => ({ id, name, emoji: '📚', color: '#22c55e', schedule: { type: 'daily', days: [] }, goal: { type: 'check', target: 1, unit: '' }, reminder: null, target: null, createdAt: 1, order: 1, archived: false, ...o });
const base = (o = {}) => ({ version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1 }, categories: [{ id: 'c1', name: 'Home', color: '#0ea5e9' }], tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });
const WO = { exercises: [{ id: 'sq', name: 'Squat', type: 'strength' }], workouts: [{ id: 'w1', date: '2026-11-10', exerciseId: 'sq', lines: [{ weight: 185, sets: 3, reps: 5 }], weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '', createdAt: 1 }] };

async function open(browser, data, { init = null, clock = null } = {}) {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block' });
  // v1.23.0 (#80): "Missed and completed" starts collapsed; this suite uses its rows.
  await ctx.addInitScript(() => { new MutationObserver(() => { const l = document.getElementById('mc-list'); if (l && l.hidden) document.getElementById('mc-toggle').click(); }).observe(document, { childList: true, subtree: true }); });
  for (const re of [/open-meteo\.com/, /weather\.gov/, /nominatim/, /bigdatacloud/, /zippopotam/]) await ctx.route(re, (r) => r.abort());
  await ctx.addInitScript(([d, extra]) => {
    if (localStorage.getItem('dailyTracker:profiles')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p', profiles: [{ id: 'p', name: 'Me', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:p', d);
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
    if (extra) for (const [k, v] of Object.entries(extra)) localStorage.setItem(k, v);
  }, [JSON.stringify(data), init]);
  const p = await ctx.newPage();
  if (clock) await p.clock.install({ time: clock });
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(m.text()); });
  await p.goto(APP); await p.waitForTimeout(700);
  return { ctx, p };
}
const stored = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:p')));
const box = (p, sel) => p.locator(sel).first().boundingBox();

await (async () => {
  const browser = await chromium.launch();

  // ===== 1. weather: no "updated" note, no pull-to-refresh =====
  {
    const NOW = new Date(2026, 10, 18, 10, 0);
    const days = Array.from({ length: 8 }, (_, i) => `2026-11-${18 + i}`);
    const cache = { '39.78,-89.65': { fetchedAt: NOW.getTime() - 3 * 3600 * 1000, tz: 'America/Chicago', days: Object.fromEntries(days.map((k) => [k, { hi: 22.2, lo: 10.6, pop: 20, code: 2 }])) } };
    const init = { 'dailyTracker:weatherCache': JSON.stringify(cache), 'dailyTracker:weatherPos': JSON.stringify({ lat: 39.78, lon: -89.65, name: 'Springfield', at: NOW.getTime() }) };
    const { ctx, p } = await open(browser, base({ settings: { onboarded: true, theme: 'light', weekStart: 1, weather: { units: 'F', selected: 'a1', locations: [{ id: 'a1', name: 'Springfield', lat: 39.78, lon: -89.65 }] } } }), { init, clock: NOW });
    await p.waitForTimeout(2500);
    const t = await p.locator('.weather-slot').innerText();
    assert(t.includes('72° / 51°'), 'A1 old cached forecast still shown: ' + t.replace(/\n/g, ' '));
    assert(await p.locator('.wx-stale-note').count() === 0 && !/updated/i.test(t), 'A2 no "updated …" note');
    assert(await p.locator('.weather-line.stale').count() === 1, 'A3 stale dimming kept');
    const cdp = await ctx.newCDPSession(p);
    const tt = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    await tt('touchStart', 200, 200); await tt('touchMove', 205, 230); await tt('touchMove', 205, 320); await p.waitForTimeout(100);
    assert(await p.locator('.ptr').count() === 0, 'A4 no pull-to-refresh indicator');
    await tt('touchEnd', 205, 320);
    assert(!fs.existsSync(__dirname + '/../js/pullRefresh.js'), 'A5 js/pullRefresh.js is gone');
    assert(!/pullRefresh/.test(fs.readFileSync(__dirname + '/../sw.js', 'utf8')) && !/pullRefresh/.test(fs.readFileSync(__dirname + '/../js/app.js', 'utf8')), 'A6 not in sw.js precache or app.js');
    await ctx.close();
  }

  // ===== 2. takeovers: no buttons, tap dismisses =====
  {
    const { ctx, p } = await open(browser, base({ tasks: [task('a', 'Alpha')] }));
    await p.click('.task[data-id="a"] .check'); await p.waitForTimeout(900);
    const tk = p.locator('.takeover');
    assert(await tk.count() === 1 && /Everything done/.test(await tk.innerText()), 'B1 all-done takeover shows');
    assert(await tk.locator('button').count() === 0 && !/Undo/.test(await tk.innerText()), 'B2 all-done takeover has no button / Undo');
    await p.mouse.click(10, 300); await p.waitForTimeout(450);
    assert(await tk.count() === 0, 'B3 tap dismisses it');
    assert((await stored(p)).tasks[0].done === true, 'B4 task stays done');
    await ctx.close();
  }
  {
    const { ctx, p } = await open(browser, base(WO));
    await p.evaluate(async () => { const m = await import('/js/actions.js'); m.saveWorkout({ exerciseId: 'sq', date: (await import('/js/dates.js')).todayKey(), lines: [{ weight: 225, sets: 3, reps: 5 }], weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '' }); });
    await p.waitForTimeout(700);
    const tk = p.locator('.takeover');
    assert(await tk.count() === 1 && await tk.locator('.pr-celebration').count() === 1, 'C1 PR celebration shows');
    assert(await tk.locator('button').count() === 0 && !/Undo/.test(await tk.innerText()), 'C2 PR takeover has no button / Undo');
    await p.mouse.click(10, 300); await p.waitForTimeout(450);
    assert(await tk.count() === 0, 'C3 tap dismisses it');
    assert((await stored(p)).workouts.length === 2, 'C4 workout stays saved');
    await ctx.close();
  }

  // ===== 3 + 4. Today rows =====
  {
    const data = base({
      tasks: [
        task('t1', 'Call mom', { time: '09:00' }),
        task('t2', 'Alpha', { order: 1 }),
        task('t3', 'Beta done', { order: 2, done: true, doneDates: { [TODAY]: true } }),
        task('t4', 'Gamma flagged', { order: 3, priority: 3, category: 'c1', reminderAt: '15:00' }),
      ],
      habits: [habit('h1', 'Read', { target: '12:00' }), habit('h2', 'Stretch', { order: 2 })],
    });
    const { ctx, p } = await open(browser, data);
    const by = await box(p, '.habit-row.timed .task-time small'), tm = await box(p, '.habit-row.timed .task-time > span');
    assert(by && tm && by.y + by.height <= tm.y + 1, `D1 "by" is above the time (by.y=${Math.round(by.y)}, time.y=${Math.round(tm.y)})`);
    assert(Math.abs(by.x - tm.x) < 2, 'D2 "by" aligned with the time');
    assert(/^9/.test((await p.locator('.task.timed .task-time').innerText()).trim()), 'D3 timed task rail unchanged');
    const hb = await box(p, '.habit-row .habit-check');
    const vw = 390;
    for (const id of ['t1', 't2', 't3', 't4']) {
      const cb = await box(p, `.task[data-id="${id}"] .check`), main = await box(p, `.task[data-id="${id}"] .task-main`), row = await box(p, `.task[data-id="${id}"]`);
      assert(cb.x > main.x + main.width - 2, `E1 ${id} check is right of the task body`);
      assert(Math.abs(cb.width - hb.width) <= 1 && Math.abs(cb.height - hb.height) <= 1, `E2 ${id} check size ${cb.width}x${cb.height} matches habit ${hb.width}x${hb.height}`);
      assert(cb.x + cb.width <= row.x + row.width + 0.5 && cb.x > vw / 2, `E3 ${id} check inside the row on the right`);
    }
    assert(await p.locator('.task[data-id="t2"] .check').evaluate((e) => e.classList.contains('habit-check') && getComputedStyle(e).borderRadius.startsWith('50%') || parseFloat(getComputedStyle(e).borderRadius) >= 20), 'E4 task check uses the habit-check style (round)');
    const hbDone = await p.locator('.task[data-id="t3"] .check').evaluate((e) => getComputedStyle(e).backgroundColor);
    assert(hbDone !== 'rgba(0, 0, 0, 0)' && await p.locator('.task[data-id="t3"] .task-title').evaluate((e) => getComputedStyle(e).textDecorationLine === 'line-through'), 'E5 done task: filled check and strike-through title');
    const flag = await box(p, '.task[data-id="t4"] .prio-flag'), ck = await box(p, '.task[data-id="t4"] .check');
    assert(flag && flag.x + flag.width <= ck.x && await p.locator('.task[data-id="t4"] .cat').count() === 1 && await p.locator('.task[data-id="t4"] .task-meta svg').count() >= 1, 'E6 flag, category chip and bell visible; flag clear of the check');
    // drag handle in Anytime: right of the check
    const dh = await box(p, '.tasks:not(.compact) .task[data-id="t2"] .drag-handle'), c2 = await box(p, '.task[data-id="t2"] .check');
    assert(dh && dh.x >= c2.x + c2.width - 1, 'E7 drag handle is to the right of the check, not overlapping');
    // aligned with habit check in the same list
    const hc2 = await box(p, '.habit-row[data-id="h2"] .habit-check');
    assert(Math.abs(hc2.x - c2.x) <= 1, `E8 task and habit checks align (${Math.round(c2.x)} vs ${Math.round(hc2.x)})`);
    // toggling
    await p.click('.task[data-id="t2"] .check'); await p.waitForTimeout(300);
    assert((await stored(p)).tasks.find((t) => t.id === 't2').done === true && await p.locator('.task[data-id="t2"].done').count() === 1, 'F1 tapping the check completes the task');
    assert(await p.locator('.task[data-id="t2"] .check').getAttribute('aria-pressed') === 'true' && /not done/.test(await p.locator('.task[data-id="t2"] .check').getAttribute('aria-label')), 'F2 aria-label/pressed updated');
    await p.click('.task[data-id="t2"] .check'); await p.waitForTimeout(300);
    assert((await stored(p)).tasks.find((t) => t.id === 't2').done === false, 'F3 tapping again un-completes');
    await p.click('.task[data-id="t2"] .task-main'); await p.waitForTimeout(400);
    assert(await p.locator('.sheet').count() >= 1, 'F4 tapping the body opens the task');
    await p.keyboard.press('Escape'); await p.waitForTimeout(400);
    // FAB doesn't cover the last row's check once scrolled to the bottom
    await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); await p.waitForTimeout(300);
    const fab = await box(p, '.fab'), last = await p.locator('.task .check, .habit-check').last().boundingBox();
    assert(last.y + last.height <= fab.y + 1 || last.x + last.width <= fab.x || last.x >= fab.x + fab.width, 'G1 FAB does not cover the last check at the bottom of the page');
    await p.evaluate(() => window.scrollTo(0, 0)); await p.waitForTimeout(200);
    if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/v1134-today.png` });
    await ctx.close();
  }

  console.log(errs.length ? 'ERRORS: ' + errs.join(' | ') : 'ok: no page errors');
  if (errs.length) process.exitCode = 1;
  await browser.close();
})();

} catch (e) { console.log('FAIL: t35: ' + e.stack); process.exitCode = 1; }
// ================= from t36.js =================
try {
// v1.14: fixed compact header on every tab; Completed in the avatar menu; no avatar arrow; Completed names wrap.
const { chromium, devices } = require('playwright');
const APP = 'http://127.0.0.1:8080/';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const pad = (n) => String(n).padStart(2, '0');
const key = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const TODAY = key(new Date());
const LONG = 'A really long completed task name that must wrap across several lines instead of being cut off with an ellipsis at the end';
const task = (id, title, o = {}) => ({ id, title, notes: '', date: TODAY, time: null, duration: null, priority: 0, category: null, reminder: null, reminderAt: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], createdAt: 1, order: 1, ...o });
const habit = (id, name, o = {}) => ({ id, name, emoji: '📚', color: '#22c55e', schedule: { type: 'daily', days: [] }, goal: { type: 'check', target: 1, unit: '' }, reminder: null, target: null, createdAt: 1, order: 1, archived: false, ...o });
const tasks = [
  ...Array.from({ length: 16 }, (_, i) => task('t' + i, 'Task number ' + i, { order: i, done: i > 0 && i % 2 === 0, completedAt: Date.now() - i * 1000 })),
  task('long', LONG, { done: true, completedAt: Date.now() }),
];
const data = (theme) => ({
  version: 6, settings: { onboarded: true, theme, weekStart: 1 }, categories: [], tasks,
  habits: Array.from({ length: 9 }, (_, i) => habit('h' + i, 'Habit ' + i, { order: i })), logs: {},
  journal: Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`2026-11-${pad(i + 1)}`, { mood: 3, note: 'Note ' + i + ' lorem ipsum dolor sit amet' }])),
  exercises: [{ id: 'sq', name: 'Squat', type: 'strength' }],
  workouts: Array.from({ length: 12 }, (_, i) => ({ id: 'w' + i, date: `2026-11-${pad(i + 1)}`, exerciseId: 'sq', lines: [{ weight: 185, sets: 3, reps: 5 }], weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '', createdAt: 1 })),
});

async function open(browser, theme) {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], viewport: { width: 390, height: 844 }, serviceWorkers: 'block', colorScheme: theme });
  for (const re of [/open-meteo\.com/, /weather\.gov/, /nominatim/, /bigdatacloud/, /zippopotam/]) await ctx.route(re, (r) => r.abort());
  await ctx.addInitScript((d) => {
    if (localStorage.getItem('dailyTracker:profiles')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p', profiles: [{ id: 'p', name: 'Me', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:p', d);
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
  }, JSON.stringify(data(theme)));
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(m.text()); });
  await p.goto(APP); await p.waitForTimeout(700);
  return { ctx, p };
}
const go = async (p, tab) => { await p.evaluate((t) => { location.hash = '#' + t; }, tab); await p.waitForTimeout(450); };

await (async () => {
  const browser = await chromium.launch();
  for (const theme of ['light', 'dark']) {
    const { ctx, p } = await open(browser, theme);
    for (const tab of ['today', 'habits', 'workouts', 'journal', 'completed']) {
      await go(p, tab);
      const L = `${theme} ${tab}`;
      const head = p.locator('.app-head');
      assert(await head.count() === 1, `${L}: has a .app-head`);
      assert(await p.locator('.eyebrow').count() === 0, `${L}: no eyebrow line`);
      const row = await p.locator('.app-head-row').boundingBox();
      assert(row.height <= 57, `${L}: title row <= 56px (${row.height})`);
      const before = await head.boundingBox();
      assert(before.y === 0, `${L}: header at top (${before.y})`);
      await p.evaluate(() => window.scrollTo(0, 500)); await p.waitForTimeout(250);
      const sy = await p.evaluate(() => window.scrollY);
      const after = await head.boundingBox();
      const scrollable = await p.evaluate(() => document.documentElement.scrollHeight > innerHeight + 5);
      assert(sy > 0 || !scrollable, `${L}: page actually scrolled (${sy})`); // the tile grid of a small profile fits on one screen
      assert(after.y === before.y && Math.abs(after.height - before.height) < 1, `${L}: header stays fixed after scrolling`);
      const first = await p.evaluate(() => {
        const hb = document.querySelector('.app-head').getBoundingClientRect().bottom;
        // some content element sits just below the header (nothing hidden behind it is needed; it scrolls underneath)
        const el = document.elementFromPoint(195, hb + 6);
        return { hb, ok: !!el && !el.closest('.app-head') };
      });
      assert(first.ok, `${L}: content visible directly below the header`);
      const bg = await p.evaluate(() => getComputedStyle(document.querySelector('.app-head')).backgroundColor);
      assert(/rgba\(|\/ 0?\.\d+\)/.test(bg), `${L}: header slightly translucent (${bg})`);
      await p.evaluate(() => window.scrollTo(0, 0));
    }
    // Today: header height budget, pinned week strip, greeting in the top card, ◀ ▶
    await go(p, 'today');
    assert(await p.locator('.app-head .week-strip').count() === 1, `${theme}: week strip pinned in the header`);
    assert(/Nov|Dec|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct/.test(await p.locator('.app-title').innerText()), `${theme}: Today title is the date`);
    assert(await p.locator('.progress-card').count() === 0, `${theme}: no progress card on Today (v1.18)`);
    assert(await p.locator('.app-head [aria-label="Previous day"]').count() === 1 && await p.locator('.app-head [aria-label="Next day"]').count() === 1, `${theme}: Today has arrows in the header`);
    await p.locator('.app-head [aria-label="Next day"]').click(); await p.waitForTimeout(300);
    assert(await p.locator('.app-head .chip-btn', { hasText: 'Today' }).count() === 1, `${theme}: "Today" chip appears on another day`);
    await p.locator('.app-head .chip-btn', { hasText: 'Today' }).click(); await p.waitForTimeout(300);
    // Calendar: opens from Today's strip (v1.18); month + arrows live in its panel
    await go(p, 'calendar');
    assert(/^[A-Z][a-z]{2} \d{4}$/.test((await p.locator('.cal-nav-title').innerText()).trim()), `${theme}: Calendar title is the month (short name)`);
    assert(await p.locator('.cal-nav [aria-label="Previous month"]').count() === 1 && await p.locator('.cal-nav [aria-label="Next month"]').count() === 1, `${theme}: Calendar arrows`);
    assert(await p.locator('.cal-completed-btn, a[href="#completed"]').count() === 0, `${theme}: Calendar has no Completed button`);
    // Sub-tabs pinned
    await go(p, 'stats');
    assert(await p.locator('.app-head [role=tablist]').count() === 1, `${theme}: Stats section switcher pinned under the title`);
    await go(p, 'habits');
    assert(await p.locator('[role=tablist]').count() === 0, `${theme}: Habits has no sub-tabs`);
    await go(p, 'journal');
    assert(await p.locator('.app-head input[type=search]').count() === 1, `${theme}: Journal search pinned in the header`);
    await ctx.close();
  }

  // Avatar: no arrow, opens the menu; menu has "Completed tasks"
  {
    const { ctx, p } = await open(browser, 'light');
    assert(await p.locator('.avatar-chevron').count() === 0, 'avatar has no dropdown arrow');
    assert(await p.locator('.avatar-btn svg:not(.device-badge svg)').count() === 0, 'avatar button holds no icon (apart from the "On this device only" badge)');
    for (const tab of ['habits', 'workouts', 'journal']) {
      await go(p, tab);
      assert(await p.locator('.app-head .avatar-btn').count() === 1, `avatar on ${tab}`);
    }
    await go(p, 'today');
    await p.locator('.avatar-btn').click(); await p.waitForTimeout(400);
    assert(await p.locator('.profile-list').count() === 1, 'tapping the avatar opens the profile menu');
    const item = p.locator('.menu-item', { hasText: 'Completed tasks' });
    assert(await item.count() === 1, 'menu has "Completed tasks"');
    await item.click(); await p.waitForTimeout(500);
    assert(p.url().endsWith('#completed') && await p.locator('.view-completed').count() === 1, 'Completed tasks opens the Completed view');
    assert(await p.locator('.app-head input[type=search]').count() === 1, 'Completed: search pinned in the header');
    assert(await p.locator('.completed-filters .filter-chip').count() >= 4, 'Completed: filters kept');
    // long name wraps
    const t = p.locator('.completed-title', { hasText: 'A really long completed' });
    assert(await t.count() === 1, 'long completed task listed');
    const m = await t.evaluate((el) => { const cs = getComputedStyle(el); const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.3; return { h: el.getBoundingClientRect().height, lh, to: cs.textOverflow, ws: cs.whiteSpace }; });
    assert(m.h > m.lh * 1.6, `long completed name wraps (height ${m.h} vs line ${m.lh})`);
    assert(m.to !== 'ellipsis' && m.ws !== 'nowrap', `no ellipsis / nowrap (${m.to}, ${m.ws})`);
    // Back returns to where we came from
    await p.locator('.app-head [aria-label="Back"]').click(); await p.waitForTimeout(400);
    assert(await p.locator('.view-today').count() === 1, 'Back from Completed returns to Today');
    await ctx.close();
  }

  assert(errs.length === 0, 'no console/page errors' + (errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''));
  await browser.close();
})();

} catch (e) { console.log('FAIL: t36: ' + e.stack); process.exitCode = 1; }
})();
