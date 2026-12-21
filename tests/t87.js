// Workouts batch (BACKLOG #133–#137): the schema 16 → 17 migration (bodyweight exercises become strength + implement Bodyweight, the rest Barbell),
// implements everywhere (new-exercise forms need one, Workouts and Stats › PRs tabs follow, bodyweight records keep working), the Start sheet's
// "New exercise" (#133), the implement illustrations and warm-ups of the active workout (#134, #135), and reopening it after the app was closed (#137).
// The warm-up maths itself (#136) is in barbellCheck.mjs. Phone size.
const { chromium, assert, base, open, stored, go, finish } = require('./h118.js');
const wo = (id, date, exerciseId, lines, extra = {}) => ({ id, date, exerciseId, lines, weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '', createdAt: Date.parse(date), ...extra });
const ex = [
  { id: 'sq', name: 'Squat', type: 'strength', archived: false, createdAt: 1 }, { id: 'cu', name: 'My custom lift', type: 'strength', archived: false, createdAt: 2 },
  { id: 'pu', name: 'Push-ups', type: 'bodyweight', archived: false, createdAt: 3 }, { id: 'run', name: 'Run', type: 'cardio', archived: false, createdAt: 4 },
];
const hist = [
  wo('a1', '2026-11-02', 'sq', [{ weight: 205, sets: 3, reps: 5 }]), wo('a2', '2026-11-09', 'sq', [{ weight: 215, sets: 3, reps: 5 }]),
  wo('c1', '2026-11-10', 'cu', [{ weight: 100, sets: 3, reps: 8 }]),
  wo('p1', '2026-11-04', 'pu', [{ weight: null, sets: 3, reps: 15 }]), wo('p2', '2026-11-17', 'pu', [{ weight: null, sets: 3, reps: 20 }], { time: 90 }), wo('p3', '2026-11-18', 'pu', [{ weight: null, sets: 1, reps: 5 }], { time: 60 }),
  wo('r1', '2026-11-03', 'run', [], { distance: 1, time: 600 }),
];
const tabsOf = (p, label) => p.$$eval(`[role=tablist][aria-label="${label}"] [role=tab], [role=group][aria-label="${label}"] .chip`, (t) => t.map((x) => x.textContent.trim())); // 3.8.0: category chips
const txt = (p, sel) => p.textContent(sel).then((t) => t.replace(/\s+/g, ' ').trim());
const split = async (p) => (await txt(p, '.aw-split .aw-clocklab')) + ' · ' + (await txt(p, '.aw-split .aw-clocknum'));
const pos = async (p) => (await txt(p, '.aw-set .aw-lab')) + ' ' + (await txt(p, '.aw-setnum')) + ' ' + (await txt(p, '.aw-set .aw-of'));
const artLabel = (p) => p.getAttribute('.aw-stage svg', 'aria-label');
const exs = async (p) => (await stored(p)).exercises.map((e) => `${e.id}:${e.type}:${e.implement ?? '-'}`).join();

(async () => {
  const browser = await chromium.launch();

  // ===== A. migration 15 → 16 =====
  {
    const { ctx, p } = await open(browser, { data: base({ version: 15, exercises: ex, workouts: hist }) });
    const st = await stored(p);
    assert(st.version === 29, 'A1 a schema 15 (or 16) profile is upgraded to 17');
    assert(await exs(p) === 'sq:strength:barbell,cu:strength:barbell,pu:strength:bodyweight,run:cardio:-', 'A2 strength → Barbell (built-in and custom), bodyweight → strength + Bodyweight, cardio has none: ' + await exs(p));
    assert(JSON.stringify(st.workouts.map((w) => [w.id, w.exerciseId, w.lines, w.time])) === JSON.stringify(hist.map((w) => [w.id, w.exerciseId, w.lines, w.time])), 'A3 every workout is kept exactly');
    // an older (v14) backup goes through the same step, and a hand-made record with the old type does too
    const r = await p.evaluate(async () => {
      const S = await import('./js/store.js');
      const m = S.migrate({ version: 13, exercises: [{ id: 'x', name: 'X', type: 'Bodyweight' }, { id: 'y', name: 'Y', type: 'strength' }, { id: 'z', name: 'Z', type: 'cardio' }, { id: 'k', name: 'K', type: 'strength', implement: 'kettlebell' }], workouts: [] });
      const v = await import('./js/sync.js');
      const val = v.validateValue({ kind: 'ex', id: 'x', pid: 'p' }, { id: 'x', name: 'Push', type: 'bodyweight', archived: false, createdAt: 1 }, 15);
      const val16 = v.validateValue({ kind: 'ex', id: 'd', pid: 'p' }, { id: 'd', name: 'Curl', type: 'strength', implement: 'dumbbell', archived: false, createdAt: 1 }, 17);
      return { ex: m.exercises.map((e) => `${e.type}:${e.implement ?? '-'}`).join(), val: val.v && `${val.v.type}:${val.v.implement}`, val16: val16.v && `${val16.v.type}:${val16.v.implement}`, pre: !!S.readPreMigration };
    });
    assert(r.ex === 'strength:bodyweight,strength:barbell,cardio:-,strength:kettlebell', 'A4 normalising keeps an implement that exists: ' + r.ex);
    assert(r.val === 'strength:bodyweight' && r.val16 === 'strength:dumbbell', 'A5 a sync record from a schema 15 device is migrated, one from schema 18 keeps its implement: ' + r.val + ' / ' + r.val16);
    // the pre-migration copy sync compares with its shadow now carries the exercises (a late upgrade must not beat newer remote edits)
    const pre = await p.evaluate(async () => { const S = await import('./js/store.js'); return S.readPreMigration('p'); });
    assert(pre === null || Array.isArray(pre.exercises), 'A6 readPreMigration carries the exercises (or nothing once cleared)');
    // bodyweight records keep working after the migration
    await go(p, '#exercise/pu');
    const t = await txt(p, '.view-exercise');
    assert(t.includes('Most in a day') && t.includes('Most in a week') && t.includes('Most in a month') && t.includes('Most in a year') && t.includes('Longest hold'), 'A7 Push-ups still shows reps per day/week/month/year and the longest hold');
    assert(t.includes('60 reps') && (await txt(p, '.chart-card .section-title')) === 'Reps per day' && t.includes('1:30'), 'A8 the numbers are the same as before (60 reps in a day, hold 1:30, reps-per-day chart)');
    assert(await p.locator('#start-btn').count() === 1 && await p.locator('#log-btn').count() === 1, 'A9 a Bodyweight exercise can be started too');
    await ctx.close();
  }

  // ===== B. forms need an implement; categories in the tabs =====
  {
    const { ctx, p } = await open(browser, { data: base({ version: 17, exercises: ex.map((e) => (e.type === 'bodyweight' ? { ...e, type: 'strength', implement: 'bodyweight' } : e.type === 'strength' ? { ...e, implement: 'barbell' } : e)), workouts: hist }) });
    await go(p, '#workouts');
    assert((await tabsOf(p, 'Exercise category')).join() === 'All,Barbell,Bodyweight,Cardio', 'B1 Workouts tabs: All + the implements and Cardio that have entries (no Strength tab): ' + (await tabsOf(p, 'Exercise category')).join());
    await p.click('.cat-chips .chip:has-text("Bodyweight")'); await p.waitForTimeout(250);
    assert((await p.$$eval('.ex-tile-name', (t2) => t2.map((x) => x.textContent))).join() === 'Push-ups', 'B2 the Bodyweight tab shows only Push-ups');
    // the exercise editor: implement required for a new exercise, can be changed on an existing one
    await p.click('[aria-label="Manage exercises"]'); await p.waitForTimeout(350);
    assert((await p.textContent('.ex-manage')).includes('Barbell') && (await p.textContent('.ex-manage')).includes('Bodyweight'), 'B3 the exercise list names each implement');
    await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(350); // New exercise
    await p.fill('.sheet input[aria-label="Exercise name"]', 'Odd lift'); await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(200);
    assert((await p.textContent('.sheet #cat-err')).includes('Pick the equipment'), 'B4 a new exercise cannot be saved without equipment; the message sits under the choices');
    assert(JSON.stringify(await p.$$eval('.sheet .cat-pick', (b) => b.map((x) => x.textContent))) === '["Cardio","Barbell","Dumbbell","Kettlebell","Bodyweight","Machine / cable"]' && await p.getAttribute('.sheet .type-pick', 'aria-pressed') === 'true', 'B5 Strength or Cardio first, then the equipment, Barbell first');
    await p.click('.sheet .cat-pick[data-cat=kettlebell]'); await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(400);
    const made = (await stored(p)).exercises.find((e) => e.name === 'Odd lift');
    assert(made && made.type === 'strength' && made.implement === 'kettlebell', 'B6 saved as a strength exercise with the Kettlebell implement: ' + JSON.stringify(made));
    // change the implement of a custom lift
    await go(p, '#exercise/cu'); await p.click('[aria-label="Edit My custom lift"]'); await p.waitForTimeout(350);
    assert(await p.getAttribute('.sheet .cat-pick[data-cat=barbell]', 'aria-pressed') === 'true', 'B7 the editor shows the current implement (Barbell)');
    await p.click('.sheet .cat-pick[data-cat=dumbbell]'); await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(400);
    assert((await exs(p)).includes('cu:strength:dumbbell'), 'B8 the implement can be changed: ' + await exs(p));
    await p.click('[aria-label="Edit My custom lift"]'); await p.waitForTimeout(350);
    await p.click('.sheet .cat-pick[data-cat=cardio]'); await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(400);
    assert((await exs(p)).includes('cu:cardio:-'), 'B9 switching to Cardio drops the implement: ' + await exs(p));
    await p.click('[aria-label="Edit My custom lift"]'); await p.waitForTimeout(350);
    assert(await p.locator('.sheet .impl-picks').count() === 0, 'B9b Cardio has no equipment choices');
    await p.click('.sheet .type-pick'); await p.click('.sheet .cat-pick[data-cat=machine]'); await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(400);
    // the log form: a new exercise typed there needs an implement too
    await go(p, '#workouts'); await p.click('.fab'); await p.waitForTimeout(300); await p.click('#choose-log'); await p.waitForTimeout(400);
    await p.fill('.ex-search', 'Odd move'); await p.click('.ex-chip.add'); await p.waitForTimeout(200);
    assert(await p.locator('.sheet .cat-pick').count() === 6 && await p.locator('.sheet .cat-pick[aria-pressed=true]').count() === 0, 'B10 the log form asks what a new exercise is done with, nothing pre-selected for a name it can’t guess');
    await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(150);
    assert((await p.textContent('.sheet #cat-err')).includes('Pick the equipment'), 'B11 saving without it is refused, with the message under the choices');
    await p.click('.sheet .cat-pick[data-cat=machine]'); await p.waitForTimeout(150);
    await p.locator('.wo-line [data-f=weight] input').fill('60'); await p.locator('.wo-line [data-f=sets] input').fill('3'); await p.locator('.wo-line [data-f=reps] input').fill('10');
    await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(600);
    assert((await exs(p)).includes(':strength:machine'), 'B12 saved with the Machine / cable implement: ' + await exs(p));
    // a name that sounds like cardio or bodyweight is only a first guess the person sees selected
    await go(p, '#workouts'); await p.click('.fab'); await p.waitForTimeout(300); await p.click('#choose-log'); await p.waitForTimeout(400);
    await p.fill('.ex-search', 'Plank'); await p.click('.ex-chip.add'); await p.waitForTimeout(200);
    assert(await p.getAttribute('.sheet .cat-pick[data-cat=bodyweight]', 'aria-pressed') === 'true', 'B13 "Plank" starts on Bodyweight (a guess that can be changed)');
    await p.keyboard.press('Escape'); await p.waitForTimeout(300);
    // Stats › PRs tabs follow the categories
    await go(p, '#stats'); await p.locator('#st-workouts').scrollIntoViewIfNeeded(); await p.waitForTimeout(400);
    const tabs2 = (await tabsOf(p, 'Record type')).join();
    assert(tabs2 === 'Barbell,Machine / cable,Cardio,Bodyweight'.split(',').sort((a, b) => ['Barbell', 'Dumbbell', 'Kettlebell', 'Bodyweight', 'Machine / cable', 'Cardio'].indexOf(a) - ['Barbell', 'Dumbbell', 'Kettlebell', 'Bodyweight', 'Machine / cable', 'Cardio'].indexOf(b)).join(), 'B14 PRs tabs: one per category with data, in the implement order: ' + tabs2);
    assert(await p.getAttribute('#progress-card [role=tab][aria-selected=true]', 'id') === 'pr-barbell' || (await p.textContent('#progress-card [role=tab][aria-selected=true]')) === 'Barbell', 'B15 Barbell is the first (default) tab');
    await p.click('#progress-card [role=tab]:has-text("Machine")'); await p.waitForTimeout(300);
    const heads = await p.$$eval('#progress-card .progress-table thead th', (t2) => t2.map((x) => x.textContent));
    assert(heads[0] === 'Exercise' && heads.includes('1RM'), 'B16 a weighted implement tab has the Best N×M and 1RM columns: ' + heads.join());
    assert((await p.textContent('#progress-card tbody')).includes('My custom lift') && !(await p.textContent('#progress-card tbody')).includes('Squat'), 'B17 only that implement\'s exercises are listed');
    await p.click('#progress-card [role=tab]:has-text("Bodyweight")'); await p.waitForTimeout(300);
    const bh = await p.$$eval('#progress-card .progress-table thead th', (t2) => t2.map((x) => x.textContent));
    assert(bh.length === 6 && /Longest hold/.test(bh.join()), 'B18 the Bodyweight tab keeps reps per day/week/month/year and the longest hold');
    await p.click('#more-stats'); await p.waitForTimeout(300);
    assert((await p.textContent('.split-legend')).includes('Barbell') && !(await p.textContent('.split-legend')).includes('Strength'), 'B19 the "By category" split names the implements');
    await ctx.close();
  }

  // ===== C. Start sheet: New exercise (#133) =====
  {
    const { ctx, p } = await open(browser, { data: base({ version: 17, exercises: [{ id: 'sq', name: 'Squat', type: 'strength', implement: 'barbell', archived: false, createdAt: 1 }, { id: 'run', name: 'Run', type: 'cardio', archived: false, createdAt: 2 }], workouts: [wo('a1', '2026-11-02', 'sq', [{ weight: 205, sets: 3, reps: 5 }])] }) });
    await go(p, '#workouts'); await p.click('.fab'); await p.waitForTimeout(300); await p.click('#choose-start'); await p.waitForTimeout(400);
    assert(await p.locator('#start-new').count() === 1, 'C1 the Start sheet offers New exercise');
    await p.click('#start-new'); await p.waitForTimeout(250);
    assert(JSON.stringify(await p.$$eval('.start-body .cat-pick', (b) => b.map((x) => x.textContent))) === '["Barbell","Dumbbell","Kettlebell","Bodyweight","Machine / cable"]', 'C2 the implement picker (no Cardio: Start is for lifts)');
    await p.click('#start-new-go'); await p.waitForTimeout(150);
    assert((await p.textContent('.start-body .form-error')).includes('name'), 'C3 a name is required');
    await p.fill('#start-new-name', 'Dumbbell curl'); await p.click('#start-new-go'); await p.waitForTimeout(150);
    assert((await p.textContent('.start-body .form-error')).includes('Pick the equipment'), 'C4 an implement is required');
    await p.click('.start-body .cat-pick[data-cat=dumbbell]'); await p.click('#start-new-go'); await p.waitForTimeout(300);
    assert((await txt(p, '.start-body .ex-chip.selected')).includes('Dumbbell curl') && (await txt(p, '.start-body .ex-chip.selected')).includes('Dumbbell'), 'C5 then the target step: Dumbbell curl · Dumbbell');
    assert((await stored(p)).exercises.length === 2, 'C6 nothing is created until the workout starts');
    await p.fill('#st-weight', '30'); await p.press('#st-weight', 'Tab'); await p.click('#start-go'); await p.waitForTimeout(600);
    const s2 = await stored(p);
    const e2 = s2.exercises.find((e) => e.name === 'Dumbbell curl');
    assert(e2 && e2.type === 'strength' && e2.implement === 'dumbbell', 'C7 Start creates the exercise with its implement: ' + JSON.stringify(e2));
    assert(await p.locator('.aw').count() === 1 && (await p.textContent('.aw-title b')) === 'Dumbbell curl' && /^Dumbbell, 30 lb$/.test(await artLabel(p)), 'C8 and starts it: the dumbbell illustration at 30 lb: ' + await artLabel(p));
    const act = await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:active:p')));
    assert(act.exerciseId === e2.id && act.weight === 30 && !('bar' in act), 'C9 the active workout is stored: ' + JSON.stringify(act));
    await p.click('.aw-x'); await p.waitForTimeout(300); await p.click('.sheet .btn.danger'); await p.waitForTimeout(400);
    // an existing name is just used; a cardio name is refused
    await p.click('.fab'); await p.waitForTimeout(300); await p.click('#choose-start'); await p.waitForTimeout(400); await p.click('#start-new'); await p.waitForTimeout(250);
    await p.fill('#start-new-name', 'squat'); await p.click('#start-new-go'); await p.waitForTimeout(300);
    assert((await txt(p, '.start-body .ex-chip.selected')).includes('Squat') && (await stored(p)).exercises.length === 3, 'C10 typing an existing exercise uses it (no duplicate)');
    await p.click('.sheet-foot .link-btn, .start-body .ex-selected .link-btn'); await p.waitForTimeout(250);
    await p.click('#start-new'); await p.waitForTimeout(250);
    await p.fill('#start-new-name', 'Run'); await p.click('#start-new-go'); await p.waitForTimeout(250);
    assert((await p.textContent('.start-body .form-error')).includes('already have'), 'C11 a cardio exercise of that name cannot be reused as a lift');
    await ctx.close();
  }

  // ===== D. illustrations and warm-ups of the active workout =====
  {
    const exs2 = [
      { id: 'sq', name: 'Squat', type: 'strength', implement: 'barbell' }, { id: 'db', name: 'Curl', type: 'strength', implement: 'dumbbell' }, { id: 'kb', name: 'Swing', type: 'strength', implement: 'kettlebell' },
      { id: 'pu', name: 'Push-ups', type: 'strength', implement: 'bodyweight' }, { id: 'mc', name: 'Leg press', type: 'strength', implement: 'machine' }, { id: 'lt', name: 'Light curl', type: 'strength', implement: 'dumbbell' },
    ].map((e) => ({ ...e, archived: false, createdAt: 1 }));
    const h2 = [wo('1', '2026-11-02', 'sq', [{ weight: 315, sets: 3, reps: 5 }]), wo('2', '2026-11-02', 'db', [{ weight: 50, sets: 3, reps: 10 }]), wo('3', '2026-11-02', 'kb', [{ weight: 35, sets: 3, reps: 15 }]),
      wo('4', '2026-11-02', 'pu', [{ weight: null, sets: 3, reps: 20 }]), wo('5', '2026-11-02', 'mc', [{ weight: 120, sets: 3, reps: 10 }]), wo('6', '2026-11-02', 'lt', [{ weight: 15, sets: 2, reps: 12 }])];
    const { ctx, p } = await open(browser, { data: base({ version: 17, exercises: exs2, workouts: h2 }) });
    const start = async (id) => { await go(p, '#exercise/' + id); await p.click('#start-btn'); await p.waitForTimeout(450); await p.click('#start-go'); await p.waitForTimeout(600); };
    const leave = async () => { await p.click('.aw-x'); await p.waitForTimeout(300); await p.click('.sheet .btn.danger'); await p.waitForTimeout(400); };
    await start('sq');
    assert((await artLabel(p)).includes('bar') && await p.locator('.aw-bars').count() === 1 && await p.locator('.aw-addwarm:not([hidden])').count() === 0, 'D1 barbell: the bar (plates), the bar toggle, warm-up plan, no "Add warm-up sets"');
    assert((await pos(p)) === 'Warm-up set 1 of 5', 'D2 the barbell keeps its five warm-ups');
    await leave();
    await start('db');
    assert(/^Dumbbell, 50 lb$/.test(await artLabel(p)) && await p.locator('.aw-bars').count() === 0, 'D3 dumbbell: its own illustration, no bar toggle: ' + await artLabel(p));
    assert((await pos(p)) === 'Workout set 1 of 3' && await p.locator('.aw-addwarm:not([hidden])').count() === 1, 'D4 dumbbell: work sets only, with an "Add warm-up sets" button');
    await p.click('#aw-addwarm'); await p.waitForTimeout(300);
    const w = [];
    for (let i = 0; i < 3; i++) { w.push(`${await pos(p)}=${await txt(p, '.aw-weight b')}x${(await txt(p, '.aw-reps')).replace(/\D/g, '')}`); if (await p.locator('#aw-next').isDisabled()) break; await p.click('#aw-next'); await p.waitForTimeout(150); }
    assert(w.join() === 'Warm-up set 1 of 2=25x5,Warm-up set 2 of 2=35x3,Workout set 1 of 3=50x10', 'D5 added warm-ups: about 50% and 75% rounded down to 5 lb: ' + w.join());
    assert(await p.locator('.aw-addwarm:not([hidden])').count() === 0, 'D6 the button goes once they are added');
    await p.click('.aw-leave'); await p.waitForTimeout(300);
    assert((await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:active:p')))).warm === true, 'D7 the added warm-ups are kept with the active workout');
    await p.click('#aw-banner'); await p.waitForTimeout(400); await leave();
    await start('lt');
    await p.click('#aw-addwarm'); await p.waitForTimeout(300);
    assert((await pos(p)) === 'Warm-up set 1 of 1' && (await txt(p, '.aw-weight b')) === '5', 'D8 a light weight (15 lb) gets a single warm-up set (5 lb): ' + await pos(p) + ' ' + await txt(p, '.aw-weight b'));
    await leave();
    await start('kb');
    assert(/^Kettlebell, 35 lb$/.test(await artLabel(p)), 'D9 kettlebell illustration: ' + await artLabel(p));
    await leave();
    await start('mc');
    assert(/^Machine or cable, 120 lb$/.test(await artLabel(p)) && await p.locator('.aw-addwarm:not([hidden])').count() === 1, 'D10 machine / cable illustration with "Add warm-up sets": ' + await artLabel(p));
    await leave();
    await go(p, '#exercise/pu'); await p.click('#start-btn'); await p.waitForTimeout(450);
    assert((await p.textContent('.start-body label[for=st-weight]')).includes('optional') && await p.inputValue('#st-weight') === '', 'D11 bodyweight: the weight is optional (added weight)');
    await p.click('#start-go'); await p.waitForTimeout(600);
    assert((await artLabel(p)) === 'Bodyweight exercise' && (await txt(p, '.aw-weight b')) === 'bodyweight' && (await pos(p)) === 'Workout set 1 of 3' && await p.locator('.aw-addwarm:not([hidden])').count() === 0 && await p.locator('.aw-bars').count() === 0, 'D12 bodyweight: the figure, no weight, no warm-ups: ' + await artLabel(p));
    await p.click('.aw-complete'); await p.waitForTimeout(300); if (await p.locator('.dialog-actions button:has-text("End workout")').count()) { await p.click('.dialog-actions button:has-text("End workout")'); } await p.waitForTimeout(500);
    assert(await p.inputValue('.wo-line [data-f=sets] input') === '3' && await p.inputValue('.wo-line [data-f=reps] input') === '20' && await p.inputValue('.wo-line [data-f=weight] input') === '', 'D13 Complete opens the log form with sets and reps, no weight');
    await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(600);
    assert((await stored(p)).workouts.length === h2.length + 1 && await p.evaluate(() => localStorage.getItem('dailyTracker:active:p')) === null, 'D14 saved and the active workout ends');
    // a bodyweight start with added weight
    await go(p, '#exercise/pu'); await p.click('#start-btn'); await p.waitForTimeout(450);
    await p.fill('#st-weight', '25'); await p.press('#st-weight', 'Tab'); await p.click('#start-go'); await p.waitForTimeout(600);
    assert(/added/.test(await artLabel(p)) && (await txt(p, '.aw-weight b')) === '25', 'D15 added weight shows on the figure and the card: ' + await artLabel(p));
    await leave();
    await ctx.close();
  }

  // ===== E. PR celebration for another implement; the habit link keeps its types =====
  {
    const exs3 = [{ id: 'db', name: 'Curl', type: 'strength', implement: 'dumbbell', archived: false, createdAt: 1 }, { id: 'pu', name: 'Push-ups', type: 'strength', implement: 'bodyweight', archived: false, createdAt: 2 }];
    const { ctx, p } = await open(browser, { data: base({ version: 17, exercises: exs3, workouts: [wo('1', '2026-11-02', 'db', [{ weight: 50, sets: 1, reps: 1 }]), wo('2', '2026-11-09', 'db', [{ weight: 55, sets: 1, reps: 1 }])], settings: { ...base().settings, workoutRecords: { strength: ['1rm'], distances: [], times: [] } } }), clock: false });
    await go(p, '#exercise/db'); await p.click('#log-btn'); await p.waitForTimeout(450);
    await p.fill('#wo-weight', '60'); await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(500);
    assert(await p.locator('.takeover .pr-celebration').count() === 1 && await p.locator('.takeover .barbell').count() === 0 && await p.locator('.takeover .pr-flip').count() === 1, 'E1 a dumbbell PR flips a counter instead of loading a barbell');
    await ctx.close();
    const m = await open(browser, { data: base({ version: 17, exercises: exs3, workouts: [], habits: [{ id: 'h1', name: 'Workout', emoji: '💪', color: '#ef4444', goal: { type: 'check', target: 1, unit: '' }, schedule: { type: 'daily', days: [] }, reminder: null, target: null, archived: false, order: 1, createdAt: '2026-01-01' }],
      settings: { ...base().settings, workoutHabit: [{ habitId: 'h1', types: ['bodyweight'] }] } }), clock: false });
    const r = await m.p.evaluate(async () => {
      const W = await import('./js/workouts.js'); const S = await import('./js/store.js');
      const st = S.getState();
      return [W.exKind(st.exercises[0]), W.exKind(st.exercises[1]), W.categoryOf(st.exercises[0]), W.categoryOf(st.exercises[1]), W.exKind({ type: 'cardio' }), W.implementOf({ type: 'strength' }), W.implementOf({ type: 'bodyweight' }), W.exKind({ type: 'strength', implement: 'machine' })].join();
    });
    assert(r === 'strength,bodyweight,dumbbell,bodyweight,cardio,barbell,bodyweight,strength', 'E2 kinds (records, habit link) and categories (tabs): ' + r);
    await m.ctx.close();
  }

  // ===== F. #137: an active workout reopens after the app was closed =====
  {
    const { ctx, p } = await open(browser, { data: base({ version: 17, exercises: [{ id: 'sq', name: 'Squat', type: 'strength', implement: 'barbell', archived: false, createdAt: 1 }], workouts: [wo('a', '2026-11-02', 'sq', [{ weight: 225, sets: 3, reps: 5 }])] }) });
    await p.evaluate(() => localStorage.setItem('dailyTracker:active:p', JSON.stringify({ exerciseId: 'sq', sets: 3, reps: 5, weight: 225, bar: 45, startedAt: Date.now() - 600000, idx: 2, workSet: 2 })));
    await p.reload(); await p.waitForTimeout(900);
    assert(await p.locator('.aw').count() === 1 && await p.locator('#aw-banner').count() === 0, 'F1 starting the app with a workout in progress opens the workout screen by itself');
    assert((await txt(p, '.aw-timer')).startsWith('10:') && (await pos(p)) === 'Warm-up set 3 of 5', 'F2 same place and timer as when it was left: ' + await txt(p, '.aw-timer') + ' ' + await pos(p));
    await p.click('.aw-leave'); await p.waitForTimeout(350);
    assert(await p.locator('.aw').count() === 0 && await p.locator('#aw-banner').count() === 1, 'F3 Pause still returns to the app with the banner');
    await p.reload(); await p.waitForTimeout(900);
    assert(await p.locator('.aw').count() === 1, 'F4 a paused workout reopens on the next start too');
    await p.click('.aw-x'); await p.waitForTimeout(300); await p.click('.sheet .btn.danger'); await p.waitForTimeout(400);
    await p.reload(); await p.waitForTimeout(900);
    assert(await p.locator('.aw').count() === 0 && await p.locator('#aw-banner').count() === 0, 'F5 nothing opens once it was discarded');
    // an active workout of a deleted exercise is ignored
    await p.evaluate(() => localStorage.setItem('dailyTracker:active:p', JSON.stringify({ exerciseId: 'gone', sets: 3, reps: 5, weight: 225, bar: 45, startedAt: Date.now(), idx: 0, workSet: 1 })));
    await p.reload(); await p.waitForTimeout(900);
    assert(await p.locator('.aw').count() === 0, 'F6 a workout whose exercise is gone does not open');
    await ctx.close();
  }

  // ===== G. QA fixes: range limits, weightless workouts after an implement change, older-schema exercise records, stashing on non-active profiles =====
  {
    const data = base({ version: 17, exercises: [{ id: 'sq', name: 'Squat', type: 'strength', implement: 'barbell', archived: false, createdAt: 1 }, { id: 'pu', name: 'Push-ups', type: 'strength', implement: 'bodyweight', archived: false, createdAt: 2 }], workouts: [wo('a', '2026-11-02', 'sq', [{ weight: 225, sets: 3, reps: 5 }])] });
    const { ctx, p } = await open(browser, { data });
    const put = (a) => p.evaluate(async (a) => { localStorage.setItem('dailyTracker:active:p', JSON.stringify(a)); const m = await import('./js/activeWorkout.js'); return !!m.getActive(); }, a);
    const mk = (o) => ({ exerciseId: 'sq', sets: 3, reps: 5, weight: 225, bar: 45, startedAt: Date.now(), idx: 0, workSet: 1, ...o });
    assert(await put(mk({})) === true, 'G1 a normal stored workout is valid');
    assert(await put(mk({ weight: 1e9 })) === false, 'G2 a stored workout with an absurd weight is ignored (no frozen warm-up plan)');
    assert(await put(mk({ sets: 5000 })) === false && await put(mk({ reps: 99999 })) === false, 'G3 absurd sets / reps are ignored');
    assert(await put(mk({ exerciseId: 'pu', weight: 0 })) === true, 'G4 a weightless Bodyweight workout is valid');
    assert(await put(mk({ weight: 0 })) === false && await put(mk({ weight: 0, noWeightOk: true })) === true, 'G5 weightless on a Barbell is invalid unless it was started weightless (implement changed meanwhile)');
    const plan = await p.evaluate(async () => (await import('./js/barbell.js')).warmupPlan(1e9, { bar: 45 }).length);
    assert(plan === 0, 'G6 warmupPlan refuses an absurd weight: ' + plan);
    // an exercise from an older schema (no implement) stashes its pre-migration form on a non-active profile too
    const r = await p.evaluate(async () => { const S = await import('./js/store.js'); return S.migrateExercise({ id: 'z', name: 'Z', type: 'bodyweight' }).implement + '/' + S.migrateExercise({ id: 'y', name: 'Y', type: 'strength' }).implement; });
    assert(r === 'bodyweight/barbell', 'G7 migrateExercise: ' + r);
    await ctx.close();
  }
  finish('t87');
  await browser.close();
})();
