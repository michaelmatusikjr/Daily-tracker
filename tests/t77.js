// v1.29.0: #104 cardio distances by unit, #105 1-rep max switch + own sets × reps, #106 workout → habit lines (schema 14),
// #107 weather on Today on/off + asked at first run. Phone size.
const { chromium, assert, habit, base, open, stored, go, finish, errs, TODAY } = require('./h118.js');
const URL = 'http://127.0.0.1:8080/';
const lift = (id, date, lines, exerciseId = 'sq') => ({ id, date, exerciseId, lines, weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '', createdAt: Date.parse(date) });
const run = (id, date, distance, time, unit = 'mi') => ({ id, date, exerciseId: 'run', lines: [], weightUnit: 'lb', time, distance, distanceUnit: unit, note: '', createdAt: Date.parse(date) });
const exercises = [{ id: 'sq', name: 'Squat', type: 'strength' }, { id: 'run', name: 'Run', type: 'cardio' }, { id: 'pu', name: 'Push-ups', type: 'bodyweight' }];
const ALL7 = [1.609344, 3.218688, 5, 10, 16.09344, 21.0975, 42.195];
const settings13 = (extra = {}) => ({ onboarded: true, theme: 'light', accent: 'indigo', weekStart: 1, timeFormat: '12', notifications: false, ...extra });
const v13 = (o = {}) => base({ version: 13, exercises, ...o });
const evalIn = (p, fn, arg) => p.evaluate(fn, arg);

(async () => {
  const browser = await chromium.launch();

  // ===== A. #104 cardio distances follow the distance unit =====
  {
    // A1 a 1.28 profile that never touched the list (all 7) gets the unit default, in miles
    const { ctx, p } = await open(browser, { data: v13({ settings: settings13({ distanceUnit: 'mi', workoutRecords: { strength: ['1rm', '3x5'], distances: ALL7, times: [] } }), workouts: [run('r1', '2026-11-02', 3.1, 1800), run('r2', '2026-11-06', 3.1, 1740), run('r3', '2026-11-03', 1, 480), run('r4', '2026-11-07', 1, 450)] }) });
    const d = await evalIn(p, async () => { const W = await import('./js/workouts.js'); const S = await import('./js/store.js'); return { eff: W.recordPrefs(S.getState()).distances, stored: S.getState().settings.workoutRecords.distances, schema: S.getState().version }; });
    assert(d.schema === 14, 'A0 schema is 14 after the migration: ' + d.schema);
    assert(d.eff.length === 5 && !d.eff.includes(5) && !d.eff.includes(10), 'A1 miles: untouched all-standard list → 1 mi, 2 mi, 10 mi, half, marathon (no 5K/10K): ' + d.eff.join());
    assert(d.stored.length === 7, 'A1b nothing is rewritten in storage (no sync churn): ' + d.stored.length);
    await go(p, '#settings/workouts');
    let chips = await p.$$eval('#rec-dist-block .rec-chip span', (s) => s.map((x) => x.textContent));
    assert(chips.join() === '1 mi,2 mi,10 mi,Half marathon,Marathon', 'A2 Settings shows the miles default: ' + chips.join());
    await p.click('.segmented[aria-label="Distance unit"] button:has-text("km")'); await p.waitForTimeout(300);
    chips = await p.$$eval('#rec-dist-block .rec-chip span', (s) => s.map((x) => x.textContent));
    assert(chips.join() === '5K,10K,Half marathon,Marathon', 'A3 switching to km later (list still untouched) → 5K, 10K, half, marathon: ' + chips.join());
    await go(p, '#exercise/run');
    // 5K is not logged in km units here (3.1 mi = 4.99 km): it counts as a 5K now
    const rt = await p.textContent('.dist-records');
    assert(rt.includes('5K') && !rt.includes('1 mi'), 'A4 the cardio records follow the km default (5K tracked, 1 mi not): ' + rt.replace(/\s+/g, ' ').slice(0, 80));
    await ctx.close();
  }
  {
    // A5 hand-edited lists stay as they are, in either unit
    const mine = [3, 5]; // 3 km and 5 km
    const { ctx, p } = await open(browser, { data: v13({ settings: settings13({ distanceUnit: 'km', workoutRecords: { strength: ['1rm'], distances: mine, times: [] } }) }) });
    let eff = await evalIn(p, async () => (await import('./js/workouts.js')).recordPrefs((await import('./js/store.js')).getState()).distances);
    assert(eff.join() === '3,5', 'A5 a hand-edited list is untouched (km): ' + eff.join());
    await go(p, '#settings/workouts');
    await p.click('.segmented[aria-label="Distance unit"] button:has-text("mi")'); await p.waitForTimeout(300);
    eff = await evalIn(p, async () => (await import('./js/workouts.js')).recordPrefs((await import('./js/store.js')).getState()).distances);
    assert(eff.join() === '3,5', 'A6 and after switching to miles: ' + eff.join());
    await ctx.close();
  }
  {
    // A7 a new profile starts with the unit default; the first-run workouts step follows the unit
    const d = await (await open(browser, { data: base() })).p.evaluate(async () => { const W = await import('./js/workouts.js'); return { mi: W.DEFAULT_RECORD_PREFS('mi').distances.length, km: W.DEFAULT_RECORD_PREFS('km').distances.join() }; });
    assert(d.mi === 5 && d.km === '5,10,21.0975,42.195', 'A7 defaults by unit: ' + JSON.stringify(d));
  }

  // ===== B. #105 1-rep max switch + own sets × reps =====
  {
    const workouts = [
      lift('w1', '2026-11-01', [{ weight: 185, sets: 3, reps: 8 }]),
      lift('w2', '2026-11-05', [{ weight: 195, sets: 4, reps: 6 }]),
      lift('w3', '2026-11-09', [{ weight: 205, sets: 4, reps: 6 }]),
      lift('w4', '2026-11-12', [{ weight: 225, sets: 1, reps: 1 }]),
    ];
    const { ctx, p } = await open(browser, { data: v13({ settings: settings13({ workoutRecords: { strength: ['1rm', '3x5', '3x3'], distances: ALL7, times: [] } }), workouts }) });
    await go(p, '#settings/workouts');
    const picks = await p.$$eval('#rec-strength .set-pick', (b) => b.map((x) => x.dataset.best + ':' + x.getAttribute('aria-checked')));
    assert(picks.join() === '1rm:true', 'B1 a 1-rep max switch (the old fixed checklist is gone): ' + picks.join());
    const chips = await p.$$eval('#rec-strength .rec-chip', (c) => c.map((x) => x.dataset.best));
    assert(chips.join() === '3x3,3x5', 'B2 existing picks (3×3, 3×5) carry over as chips: ' + chips.join());
    await p.fill('#rec-sets', '4'); await p.fill('#rec-reps', '6'); await p.click('#rec-sets-add'); await p.waitForTimeout(300);
    assert((await stored(p)).settings.workoutRecords.strength.includes('4x6'), 'B3 adding 4 × 6 saves "4x6"');
    await p.fill('#rec-sets', '4'); await p.fill('#rec-reps', '6'); await p.click('#rec-sets-add'); await p.waitForTimeout(300);
    assert(/already tracked/.test(await p.textContent('#rec-strength')), 'B4 a duplicate is refused');
    await p.fill('#rec-sets', '0'); await p.fill('#rec-reps', '5'); await p.click('#rec-sets-add'); await p.waitForTimeout(200);
    assert(/Enter sets/.test(await p.textContent('#rec-strength')), 'B5 0 sets is refused');
    await p.fill('#rec-sets', '1'); await p.fill('#rec-reps', '1'); await p.click('#rec-sets-add'); await p.waitForTimeout(200);
    assert(/1-rep max/.test(await p.textContent('#rec-strength .form-error')), 'B6 1 × 1 points to the 1-rep max switch');
    await p.click('#rec-strength .rec-chip[data-best="3x3"] button'); await p.waitForTimeout(300);
    await p.click('#rec-strength .set-pick[data-best="1rm"]'); await p.waitForTimeout(300);
    assert(JSON.stringify((await stored(p)).settings.workoutRecords.strength) === '["3x5","4x6"]', 'B7 removing a chip and switching the 1-rep max off: ' + JSON.stringify((await stored(p)).settings.workoutRecords.strength));
    await p.click('#rec-strength .set-pick[data-best="1rm"]'); await p.waitForTimeout(300);
    const r = await evalIn(p, async () => { const W = await import('./js/workouts.js'); const S = await import('./js/store.js'); const x = W.computeRecords(S.getState(), 'sq'); return { kinds: [...x.records.entries()].map(([id, l]) => id + ':' + l.map((y) => y.kind).join('+')).sort().join(' '), bests: x.summary.bests.map((b) => b.id), marks: [...x.summary.marks].sort(), label: W.chartSeries(S.getState(), 'sq').primary.markLabel }; });
    assert(r.bests.join() === '1rm,3x5,4x6' && /w3:[^ ]*4x6/.test(r.kinds) && /w2:[^ ]*4x6/.test(r.kinds) && /w4:1rm/.test(r.kinds), 'B8 records use the tracked list (4×6 PR on w3, 1RM on w4): ' + r.kinds);
    assert(r.marks.join() === '2026-11-01,2026-11-05,2026-11-09' && r.label === 'Sets × reps day', 'B9 chart marks days that qualified for a tracked sets × reps: ' + r.marks.join() + ' / ' + r.label);
    await go(p, '#exercise/sq');
    const t = await p.textContent('.section:has(.section-title:has-text("Records")) .stat-grid');
    assert(t.includes('4×6 max') && t.includes('1-rep max') && t.includes('3×5 max'), 'B10 the exercise page shows the tracked bests: ' + t.replace(/\s+/g, ' '));
    await go(p, '#workouts');
    await p.evaluate(async () => { const m = await import('./js/views/workouts.js'); });
    // the Progress table lives in Workouts › Stats
    const heads = await evalIn(p, async () => { const V = await import('./js/views/workouts.js'); const S = await import('./js/store.js'); return V.progressSpecs(S.getState()).map((b) => b.id); });
    assert(heads.join() === '1rm,3x5,4x6', 'B11 progress table columns = 1RM + each tracked sets × reps: ' + heads.join());
    // normalize accepts any valid NxM, drops invalid ones
    const n = await evalIn(p, async () => { const S = await import('./js/store.js'); const v = S.validateImport({ tasks: [], habits: [], version: 14, settings: { workoutRecords: { strength: ['5x5', '9x12', 'bad', '0x5', '21x5', '3x51', '1x1', '5x5', '1rm'], distances: [5], times: [] } } }); return v.data.settings.workoutRecords.strength; });
    assert(n.join() === '5x5,9x12,1rm', 'B12 import keeps valid NxM ids only: ' + n.join());
    await ctx.close();
  }
  {
    // B13 the Progress table scrolls sideways when there are many columns
    const workouts = [lift('w1', '2026-11-01', [{ weight: 185, sets: 3, reps: 8 }])];
    const { ctx, p } = await open(browser, { data: v13({ settings: settings13({ workoutRecords: { strength: ['1rm', '3x3', '3x5', '5x5', '3x8', '3x10'], distances: ALL7, times: [] } }), workouts }) });
    await go(p, '#workouts');
    const tabs = await p.$$('.tabs button, [role=tab]');
    for (const t of tabs) if (/Stats/.test(await t.textContent())) { await t.click(); break; }
    await p.waitForTimeout(500);
    const w = await p.evaluate(() => { const s = document.querySelector('.pt-scroll'); const t = document.querySelector('.progress-table'); return s && t ? { scroll: s.scrollWidth > s.clientWidth, th: t.querySelectorAll('thead th').length, page: document.documentElement.scrollWidth <= window.innerWidth } : null; });
    assert(w && w.th === 7 && w.scroll && w.page, 'B13 six tracked bests: the table scrolls sideways inside its card, the page does not: ' + JSON.stringify(w));
    await ctx.close();
  }

  // ===== C. #106 workout → habit lines (schema 14) =====
  const habits = [habit('h1', 'Exercise', { order: 1 }), habit('h2', 'Move', { order: 2 }), habit('h3', 'Count', { order: 3, goal: { type: 'count', target: 3, unit: '' } }), habit('h4', 'Bible', { order: 4, bible: { plan: 'canonical', start: TODAY, mode: 'any' } })];
  {
    // C1 migration of the single link
    const { ctx, p } = await open(browser, { data: v13({ habits, settings: settings13({ workoutHabit: { habitId: 'h1', types: ['strength', 'cardio'] } }) }) });
    const wh = await evalIn(p, async () => (await import('./js/store.js')).getState().settings.workoutHabit);
    assert(JSON.stringify(wh) === '[{"habitId":"h1","types":["strength","cardio"]}]', 'C1 the single link becomes line 1: ' + JSON.stringify(wh));
    assert(JSON.stringify((await stored(p)).settings.workoutHabit) === JSON.stringify(wh), 'C1b it is saved in the new shape');
    await ctx.close();
  }
  {
    const { ctx, p } = await open(browser, { data: v13({ habits, settings: settings13({ workoutHabit: { habitId: null, types: ['strength', 'bodyweight', 'cardio'] } }) }) });
    assert(JSON.stringify(await evalIn(p, async () => (await import('./js/store.js')).getState().settings.workoutHabit)) === '[]', 'C2 no link → no lines');
    await ctx.close();
  }
  {
    const { ctx, p } = await open(browser, { data: v13({ habits, settings: settings13({ workoutHabit: { habitIds: ['gone', 'h2', 'h1'], filter: 'cardio' } }) }) });
    assert(JSON.stringify(await evalIn(p, async () => (await import('./js/store.js')).getState().settings.workoutHabit)) === '[{"habitId":"h2","types":["cardio"]}]', 'C3 1.24.0 habitIds + filter: the first habit that exists becomes line 1');
    await ctx.close();
  }
  {
    // C4 the Settings lines
    const { ctx, p } = await open(browser, { data: v13({ habits, exercises, settings: settings13({ workoutHabit: { habitId: 'h1', types: ['strength'] } }) }) });
    await go(p, '#settings/workouts');
    assert(await p.locator('#wh-lines .wh-line').count() === 1 && await p.inputValue('#wh-habit-0') === 'h1', 'C4 line 1 shows the migrated habit');
    assert(/Strength/.test(await p.textContent('#wh-types-0')) && !/Cardio/.test(await p.textContent('#wh-types-0')), 'C5 the workouts dropdown shows the types');
    await p.click('#wh-add'); await p.waitForTimeout(300);
    assert(await p.locator('#wh-lines .wh-line').count() === 2, 'C6 Add line adds a second line');
    const opts = await p.$$eval('#wh-habit-1 option', (o) => o.map((x) => x.value));
    assert(opts.join() === ',h2' && !opts.includes('h3') && !opts.includes('h4'), 'C7 line 2 offers only unused check-off habits (not h1, count or plan habits): ' + opts.join());
    await p.selectOption('#wh-habit-1', 'h2'); await p.waitForTimeout(300);
    // the workouts dropdown: several ticks, stays open until Done
    await p.click('#wh-types-1'); await p.waitForTimeout(400);
    await p.click('.wh-sheet .set-pick[data-type="strength"]'); await p.waitForTimeout(150);
    await p.click('.wh-sheet .set-pick[data-type="bodyweight"]'); await p.waitForTimeout(150);
    assert(await p.locator('.wh-sheet').count() === 1, 'C8 the workouts dropdown stays open after ticks');
    let s = await stored(p);
    assert(JSON.stringify(s.settings.workoutHabit[1]) === '{"habitId":"h2","types":["cardio"]}', 'C9 two ticks off leaves Cardio: ' + JSON.stringify(s.settings.workoutHabit[1]));
    await p.click('.wh-sheet .set-pick[data-type="cardio"]'); await p.waitForTimeout(150); // would leave none: refused
    assert(JSON.stringify((await stored(p)).settings.workoutHabit[1].types) === '["cardio"]', 'C10 at least one type stays ticked');
    await p.click('.wh-sheet .set-pick[data-type="strength"]'); await p.waitForTimeout(150);
    await p.click('#wh-types-done'); await p.waitForTimeout(500);
    assert(await p.locator('.wh-sheet').count() === 0, 'C11 Done closes it');
    assert(JSON.stringify((await stored(p)).settings.workoutHabit) === '[{"habitId":"h1","types":["strength"]},{"habitId":"h2","types":["strength","cardio"]}]', 'C12 two lines saved: ' + JSON.stringify((await stored(p)).settings.workoutHabit));
    // logging: a strength workout checks both; a cardio one only line 2's habit
    await evalIn(p, async () => { const A = await import('./js/actions.js'); A.saveWorkout({ date: '2026-11-18', exerciseId: 'sq', lines: [{ weight: 100, sets: 3, reps: 5 }], weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '' }); A.saveWorkout({ date: '2026-11-17', exerciseId: 'run', lines: [], weightUnit: 'lb', time: 600, distance: 1, distanceUnit: 'mi', note: '' }); });
    s = await stored(p);
    assert(s.logs.h1?.['2026-11-18'] === 1 && s.logs.h2?.['2026-11-18'] === 1, 'C13 a strength workout checks every linked habit whose line includes strength');
    assert(!s.logs.h1?.['2026-11-17'] && s.logs.h2?.['2026-11-17'] === 1, 'C14 a cardio workout checks only the habit whose line includes cardio');
    // manual check survives removal; auto checks go
    await evalIn(p, async () => (await import('./js/actions.js')).setHabitValue('h2', '2026-11-16', 1));
    await evalIn(p, async () => { const S = await import('./js/store.js'); const A = await import('./js/actions.js'); A.deleteWorkout(S.getState().workouts.find((w) => w.date === '2026-11-18').id); });
    s = await stored(p);
    assert(!s.logs.h1?.['2026-11-18'] && !s.logs.h2?.['2026-11-18'], 'C15 removing the workout removes the checks it made');
    // removing line 2 removes only auto checks of h2; the manual one stays
    await go(p, '#settings/workouts');
    await p.click('#wh-lines .wh-line[data-line="1"] .wh-remove'); await p.waitForTimeout(300);
    s = await stored(p);
    assert(s.settings.workoutHabit.length === 1 && !s.logs.h2?.['2026-11-17'] && s.logs.h2?.['2026-11-16'] === 1, 'C16 removing a line removes only the checks a workout made (the manual check stays)');
    // archiving the linked habit empties its line
    await evalIn(p, async () => (await import('./js/actions.js')).setArchived('h1', true));
    assert(JSON.stringify((await stored(p)).settings.workoutHabit) === '[{"habitId":null,"types":["strength"]}]', 'C17 archiving the linked habit empties its line: ' + JSON.stringify((await stored(p)).settings.workoutHabit));
    assert(errs.length === 0, 'C18 no console errors so far: ' + errs.join(' | '));
    await ctx.close();
  }
  {
    // C19 sync record shape: a list; an older app's single link is read as line 1
    const { ctx, p } = await open(browser, { data: v13({ habits, settings: settings13({ workoutHabit: { habitId: 'h1', types: ['cardio'] } }) }) });
    const r = await evalIn(p, async () => {
      const Y = await import('./js/sync.js');
      const key = Y.parseKey('p/set/workoutHabit');
      const flat = Y.flatten('p', { name: 'x', avatar: null }, (await import('./js/store.js')).getState());
      return {
        local: flat.get('p/set/workoutHabit'),
        newer: Y.validateValue(key, [{ habitId: 'h2', types: ['strength'] }, { habitId: 'h2', types: ['cardio'] }, { habitId: 'h1' }], 14),
        older: Y.validateValue(key, { habitId: 'h1', types: ['cardio'] }, 13),
        olderNone: Y.validateValue(key, { habitId: null, types: ['strength', 'bodyweight', 'cardio'] }, 13),
        junk: Y.validateValue(key, 'x', 14),
        weatherOld: Y.validateValue(Y.parseKey('p/set/weather'), { units: 'C', selected: 'current', locations: [] }, 13),
        weatherNew: Y.validateValue(Y.parseKey('p/set/weather'), { on: false, units: 'C', selected: 'current', locations: [] }, 14),
      };
    });
    assert(JSON.stringify(r.local) === '[{"habitId":"h1","types":["cardio"]}]', 'C19 the record carries the list: ' + JSON.stringify(r.local));
    assert(JSON.stringify(r.newer.v) === '[{"habitId":"h2","types":["strength"]},{"habitId":"h1","types":["strength","bodyweight","cardio"]}]', 'C20 a remote list is validated (a habit on one line only, repeats dropped; missing types = all): ' + JSON.stringify(r.newer.v));
    assert(JSON.stringify(r.older.v) === '[{"habitId":"h1","types":["cardio"]}]' && JSON.stringify(r.olderNone.v) === '[]', 'C21 an older single link is read as line 1 (or no lines)');
    assert(r.junk.ok === false, 'C22 junk is refused');
    assert(r.weatherOld.v.on === true && r.weatherNew.v.on === false, 'C23 a weather record from an older app is "on", a new one keeps its value: ' + JSON.stringify([r.weatherOld.v.on, r.weatherNew.v.on]));
    await ctx.close();
  }

  // ===== D. #107 weather on Today =====
  const geoStub = () => { window.__geo = 0; Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition(ok) { window.__geo++; setTimeout(() => ok({ coords: { latitude: 33.2, longitude: -96.6, accuracy: 20 } }), 10); }, watchPosition() { window.__geo++; return 1; }, clearWatch() {} } }); };
  const weatherRoutes = async (ctx) => {
    await ctx.route('**/api.open-meteo.com/**', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ timezone: 'America/Chicago', daily: { time: ['2026-11-18', '2026-11-19'], weather_code: [1, 2], temperature_2m_max: [60, 62], temperature_2m_min: [40, 41], precipitation_probability_max: [10, 20] } }) }));
    await ctx.route('**/geocoding-api.open-meteo.com/**', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ results: [{ name: 'McKinney', admin1: 'Texas', country_code: 'US', latitude: 33.2, longitude: -96.6 }] }) }));
    await ctx.route('**/api.bigdatacloud.net/**', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ city: 'Testville' }) }));
    await ctx.route('**/nominatim.openstreetmap.org/**', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ address: { city: 'Testville' } }) }));
    await ctx.route('**/api.weather.gov/**', (r) => r.abort());
  };
  const openW = async (data, hash = '') => {
    const o = await open(browser, { data, hash: '' });
    return o;
  };
  {
    // D1 migration: a profile with weather settings and no `on` keeps weather on
    const { ctx, p } = await open(browser, { data: v13({ settings: settings13({ weather: { units: 'C', selected: 'current', locations: [] } }) }) });
    const w = await evalIn(p, async () => (await import('./js/store.js')).getState().settings.weather);
    assert(w.on === true && w.units === 'C', 'D1 existing profiles keep weather on: ' + JSON.stringify(w));
    await ctx.close();
  }
  {
    const o = await open(browser, { data: base() });
    const w = await evalIn(o.p, async () => { const S = await import('./js/store.js'); return { def: S.defaultState().settings.weather.on, norm: S.normWeather(undefined).on, mig: S.migrate({ version: 13, tasks: [], habits: [], settings: {} }).settings.weather.on }; });
    assert(w.def === false && w.norm === false, 'D2 new profiles default to weather off: ' + JSON.stringify(w));
    assert(w.mig === true, 'D3 an old backup without weather settings imports with weather on: ' + w.mig);
    await o.ctx.close();
  }
  {
    // D4 off: no weather line, no forecast fetch, no geolocation call at all
    const fetched = [];
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', hasTouch: true, isMobile: true });
    await ctx.addInitScript(geoStub);
    await weatherRoutes(ctx);
    ctx.on('request', (r) => { if (/open-meteo|bigdatacloud|nominatim|weather\.gov/.test(r.url())) fetched.push(r.url()); });
    await ctx.addInitScript((d) => { if (localStorage.getItem('dailyTracker:profiles')) return; localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p', profiles: [{ id: 'p', name: 'Mick', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] })); localStorage.setItem('dailyTracker:data:p', d); localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}'); },
      JSON.stringify(base({ version: 14, settings: settings13({ weather: { on: false, units: 'F', selected: 'current', locations: [] } }) })));
    const p = await ctx.newPage();
    await p.clock.install({ time: new Date(2026, 10, 18, 10, 0) });
    p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    await p.goto(URL); await p.waitForTimeout(1500);
    assert(await p.locator('.weather-line').count() === 0, 'D4 weather off: no weather line on Today');
    assert(await p.evaluate(() => window.__geo) === 0 && fetched.length === 0, 'D5 weather off: no geolocation call and no weather request: ' + (await p.evaluate(() => window.__geo)) + ' ' + fetched.join());
    await go(p, '#settings/general');
    assert(await p.getAttribute('#set-weather-on', 'aria-checked') === 'false', 'D6 Settings › General has the switch, off');
    await go(p, '#settings');
    assert(await p.locator('.set-cat[data-cat="weather"]').count() === 0, 'D7 the Weather settings page is not listed while weather is off');
    await go(p, '#settings/general');
    // turning it on asks where first, with the note
    await p.click('#set-weather-on'); await p.waitForTimeout(500);
    assert(await p.locator('.sheet-root.open .wx-place').count() === 2 && /Rather not share your location\? Pick a city instead; the forecast works the same\./.test(await p.textContent('.sheet-root.open')), 'D8 turning it on offers My location / Pick a city, with the note');
    assert((await stored(p)).settings.weather.on === false && await p.evaluate(() => window.__geo) === 0, 'D9 nothing changes and no location is asked until a choice is made');
    // Pick a city
    await p.click('.sheet-root.open .wx-place:has-text("Pick a city")'); await p.waitForTimeout(500);
    await p.fill('.sheet-root.open input[type="search"]', 'McKinney'); await p.click('.sheet-root.open .btn.primary'); await p.waitForTimeout(700);
    await p.click('.sheet-root.open .wx-result'); await p.waitForTimeout(600);
    let w = (await stored(p)).settings.weather;
    assert(w.on === true && w.locations.length === 1 && w.selected === w.locations[0].id, 'D10 a picked city turns weather on and selects it: ' + JSON.stringify(w));
    assert(await p.evaluate(() => window.__geo) === 0, 'D11 a picked city never asks for the location');
    await go(p, '#today'); await p.waitForTimeout(1200);
    assert(await p.locator('.weather-line').count() === 1 && /McKinney/.test(await p.textContent('.weather-line')), 'D12 Today shows the city weather line');
    assert(await p.evaluate(() => window.__geo) === 0, 'D13 still no geolocation call with a city selected (even after refreshes)');
    // off again
    await go(p, '#settings/general');
    await p.click('#set-weather-on'); await p.waitForTimeout(400);
    assert((await stored(p)).settings.weather.on === false && (await stored(p)).settings.weather.locations.length === 1, 'D14 turning it off keeps the saved city');
    // My location: the only path that asks
    await p.click('#set-weather-on'); await p.waitForTimeout(500);
    await p.click('.sheet-root.open .wx-place:has-text("My location")'); await p.waitForTimeout(800);
    w = (await stored(p)).settings.weather;
    assert(w.on === true && w.selected === 'current' && await p.evaluate(() => window.__geo) >= 1, 'D15 My location turns it on and asks for the location: ' + (await p.evaluate(() => window.__geo)));
    await p.evaluate(() => { location.hash = '#settings'; });
    await p.waitForTimeout(500);
    assert(await p.locator('.set-cat[data-cat="weather"]').count() === 1, 'D16 the Weather page is listed again while weather is on');
    await ctx.close();
  }
  {
    // D17 first run: a Weather step; skip = off; My location asks; a city does not
    const mk = async (flag = true) => {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
      await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
      await ctx.addInitScript(geoStub);
      await weatherRoutes(ctx);
      if (flag) await ctx.addInitScript(() => localStorage.setItem('dailyTracker:firstRunTest', '1'));
      const p = await ctx.newPage();
      p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
      await p.goto(URL); await p.waitForTimeout(800);
      await p.click('#ob-device-only'); await p.waitForTimeout(500); await p.click('.sheet-root.open .btn.primary'); await p.waitForTimeout(700);
      return { ctx, p };
    };
    const toWeather = async (p) => { await p.click('#fr-next'); await p.waitForTimeout(200); await p.click('#fr-next'); await p.waitForTimeout(250); };
    const act = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:' + JSON.parse(localStorage.getItem('dailyTracker:profiles')).activeId)));
    {
      const { ctx, p } = await mk();
      await toWeather(p);
      assert(await p.getAttribute('.ob-firstrun', 'data-step') === 'weather' && /Rather not share your location\? Pick a city instead/.test(await p.textContent('.ob-firstrun')), 'D17 the first-run form has a Weather step with the note');
      assert(await p.getAttribute('.ob-firstrun .set-pick[data-weather="off"]', 'aria-checked') === 'true', 'D18 it starts on "No weather" (skip = off)');
      await p.click('#fr-skip-all'); await p.waitForTimeout(600);
      assert((await act(p))?.settings?.weather?.on !== true && await p.evaluate(() => window.__geo) === 0, 'D19 skipping leaves weather off and asks for nothing');
      await ctx.close();
    }
    {
      const { ctx, p } = await mk();
      await toWeather(p);
      await p.click('.ob-firstrun .set-pick[data-weather="current"]'); await p.waitForTimeout(800);
      assert((await act(p)).settings.weather.on === true && await p.evaluate(() => window.__geo) >= 1, 'D20 "My location" in the first-run form turns weather on and asks for the location');
      await ctx.close();
    }
    {
      const { ctx, p } = await mk();
      await toWeather(p);
      await p.click('.ob-firstrun .set-pick[data-weather="city"]'); await p.waitForTimeout(500);
      await p.fill('.sheet-root.open input[type="search"]', 'McKinney'); await p.click('.sheet-root.open .btn.primary'); await p.waitForTimeout(700);
      await p.click('.sheet-root.open .wx-result'); await p.waitForTimeout(600);
      const w = (await act(p)).settings.weather;
      assert(w.on === true && w.locations.length === 1 && await p.evaluate(() => window.__geo) === 0 && await p.getAttribute('.ob-firstrun .set-pick[data-weather="city"]', 'aria-checked') === 'true', 'D21 "Pick a city" in the first-run form turns weather on without asking for the location');
      await ctx.close();
    }
  }

  // ===== E. #108 Bible habit example + wider detection =====
  {
    const { ctx, p } = await open(browser, { data: base() });
    const m = await evalIn(p, async () => { const B = await import('./js/bibleLogic.js'); const f = B.looksLikeBibleReading; return {
      yes: ['Read Bible', 'Bible reading', 'Scripture', 'Read scriptures', 'Get into the Word', 'Read the Word', 'Time in the word', 'Daily scripture reading'].map((n) => [n, f(n)]),
      no: ['Word of the day', 'Wordle', 'Learn a word', 'Bible study class', 'Scripture memory', 'Word', 'Read 20 pages'].map((n) => [n, f(n)]) }; });
    assert(m.yes.every(([, v]) => v), 'E1 matches: ' + JSON.stringify(m.yes.filter(([, v]) => !v)));
    assert(m.no.every(([, v]) => !v), 'E2 non-matches: ' + JSON.stringify(m.no.filter(([, v]) => v)));
    const id = await evalIn(p, async () => (await import('./js/actions.js')).seedExamples());
    await p.waitForTimeout(900);
    const names = await evalIn(p, async () => (await import('./js/store.js')).getState().habits.map((h) => h.name));
    assert(names.includes('Read Bible') && !names.includes('Read 20 minutes') && id, 'E3 the example is "Read Bible": ' + names.join());
    assert(await p.locator('.sheet-root.open').count() === 1 && /Bible|plan/i.test(await p.textContent('.sheet-root.open')), 'E4 seeding offers the reading plan setup');
    await ctx.close();
  }

  // ===== F. QA round: Undo + back-fill, stash fill, deleted city, strength ids, line cap =====
  {
    const hs = [habit('h1', 'Exercise', { order: 1 })];
    const ws = [run('r1', '2026-11-16', 1, 600), run('r2', '2026-11-17', 1, 600)];
    const { ctx, p } = await open(browser, { data: v13({ habits: hs, workouts: ws, logs: { h1: { '2026-11-16': 1, '2026-11-17': 1, '2026-11-10': 1 } }, autoHabit: { h1: { '2026-11-16': true, '2026-11-17': true } }, settings: settings13({ workoutHabit: { habitId: 'h1', types: ['strength', 'bodyweight', 'cardio'] } }) }) });
    await go(p, '#settings/workouts');
    await p.click('#wh-lines .wh-line[data-line="0"] .wh-remove'); await p.waitForTimeout(400);
    let s = await stored(p);
    assert(s.settings.workoutHabit.length === 0 && !s.logs.h1['2026-11-16'] && s.logs.h1['2026-11-10'] === 1, 'F1 removing a line clears the workout-made checks (manual stays)');
    await p.click('#toasts .toast-action'); await p.waitForTimeout(400);
    s = await stored(p);
    assert(s.settings.workoutHabit[0]?.habitId === 'h1' && s.logs.h1['2026-11-16'] === 1 && s.autoHabit.h1['2026-11-17'] && s.logs.h1['2026-11-10'] === 1, 'F2 Undo brings back the line and its checks');
    await evalIn(p, async () => (await import('./js/actions.js')).removeWorkoutLine(0));
    await p.waitForTimeout(200);
    await evalIn(p, async () => { const A = await import('./js/actions.js'); A.addWorkoutLine(); A.setWorkoutLineHabit(0, 'h1'); });
    s = await stored(p);
    assert(s.logs.h1['2026-11-16'] === 1 && s.autoHabit.h1['2026-11-16'], 'F3 linking the habit again back-fills the checks of past workouts');
    await ctx.close();
  }
  {
    // F4 an older stash (without weather) is completed from the data being migrated
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    await ctx.addInitScript((d) => { if (localStorage.getItem('dailyTracker:profiles')) return; localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p', profiles: [{ id: 'p', name: 'Mick', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] })); localStorage.setItem('dailyTracker:data:p', d); localStorage.setItem('dailyTracker:premig:p', JSON.stringify({ workoutHabit: { habitIds: ['h1'], filter: 'any' } })); }, JSON.stringify(v13({ settings: settings13({ weather: { units: 'C', selected: 'current', locations: [] } }) })));
    const p = await ctx.newPage(); await p.goto(URL); await p.waitForTimeout(800);
    const st = await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:premig:p') || 'null'));
    assert(st && st.weather && st.weather.units === 'C' && st.workoutHabit.habitIds, 'F4 the stash keeps its old keys and gains the missing weather: ' + JSON.stringify(st));
    await ctx.close();
  }
  {
    // F5 deleting the selected city never falls back to the device location
    const wx = { on: true, units: 'F', selected: 'a', locations: [{ id: 'a', name: 'Alpha', lat: 1, lon: 1 }, { id: 'b', name: 'Beta', lat: 2, lon: 2 }] };
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    await ctx.addInitScript(geoStub); await weatherRoutes(ctx);
    await ctx.addInitScript((d) => { if (localStorage.getItem('dailyTracker:profiles')) return; localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p', profiles: [{ id: 'p', name: 'Mick', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] })); localStorage.setItem('dailyTracker:data:p', d); localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}'); }, JSON.stringify(base({ version: 14, settings: settings13({ weather: wx }) })));
    const p = await ctx.newPage(); await p.goto(URL); await p.waitForTimeout(1200);
    await evalIn(p, async () => (await import('./js/actions.js')).deleteWeatherLocation('a')); await p.waitForTimeout(300);
    assert((await stored(p)).settings.weather.selected === 'b', 'F5 deleting the selected city selects another saved city');
    await evalIn(p, async () => (await import('./js/actions.js')).deleteWeatherLocation('b')); await p.waitForTimeout(800);
    const w = (await stored(p)).settings.weather;
    assert(w.selected === 'none' && w.on === true, 'F6 with no city left: nothing selected, weather stays on');
    assert(/Add a city/.test(await p.textContent('.weather-line')) && await p.evaluate(() => window.__geo) === 0, 'F7 Today asks for a city and never calls geolocation');
    const n = await evalIn(p, async () => { const S = await import('./js/store.js'); const Y = await import('./js/sync.js'); return { gone: S.normWeather({ on: true, selected: 'zz', locations: [{ id: 'q', name: 'Q', lat: 1, lon: 1 }] }).selected, none: S.normWeather({ on: true, selected: 'zz', locations: [] }).selected, cur: S.normWeather({ on: true, selected: 'current', locations: [] }).selected }; });
    assert(n.gone === 'q' && n.none === 'none' && n.cur === 'current', 'F8 a selected city that is missing (also via sync) → another saved city, else none: ' + JSON.stringify(n));
    await ctx.close();
  }
  {
    const { ctx, p } = await open(browser, { data: base() });
    const r = await evalIn(p, async () => { const S = await import('./js/store.js'); return S.normalize({ version: 14, settings: { workoutRecords: { strength: ['03x5', '3x5', '1rm', '3x05'], distances: [5], times: [] } }, tasks: [], habits: [] }).settings.workoutRecords.strength; });
    assert(r.join() === '3x5,1rm', 'F9 strength ids are normalised before de-duplicating: ' + r.join());
    await ctx.close();
  }
  {
    const hs = Array.from({ length: 22 }, (_, i) => habit('k' + (i + 1), 'H' + (i + 1), { order: i + 1 }));
    const first20 = Array.from({ length: 20 }, (_, i) => ({ habitId: 'k' + (i + 1), types: ['strength', 'bodyweight', 'cardio'] }));
    const { ctx, p } = await open(browser, { data: v13({ habits: hs, workouts: [run('r1', '2026-11-16', 1, 600)], logs: { k20: { '2026-11-16': 1 } }, autoHabit: { k20: { '2026-11-16': true } }, settings: settings13({}) }) });
    await evalIn(p, async (l) => { const S = await import('./js/store.js'); S.update((s) => { s.settings.workoutHabit = l; }); }, first20);
    await evalIn(p, async () => (await import('./js/actions.js')).editWorkoutLines((ls) => [{ habitId: 'k21', types: ['cardio'] }, ...ls]));
    const s = await stored(p);
    assert(s.settings.workoutHabit.length === 20 && s.settings.workoutHabit[0].habitId === 'k21' && !s.settings.workoutHabit.some((l) => l.habitId === 'k20') && !s.logs.k20?.['2026-11-16'], 'F10 lines are capped at 20 before habits are counted: the pushed-out habit loses its workout checks');
    await ctx.close();
  }

  finish('t77');
  await browser.close();
})();
