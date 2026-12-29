const pw = require('./testprep');
(async () => {
  const b = await pw.chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })).newPage();
  await p.goto('http://127.0.0.1:8080/'); await p.waitForTimeout(400);
  await p.click('.ob-first button:has-text("Use without an account")').catch(() => {}); await p.waitForTimeout(450); await p.click('.dialog-actions button:has-text("Use without an account")').catch(() => {}); await p.waitForTimeout(300); // 1.15.1 first screen
  await p.click('.ob-skip').catch(() => {});
  const found = [];
  const check = async (where) => { const bad = await p.evaluate(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); while (w.nextNode()) if (/^(null|undefined|NaN)$/.test(w.currentNode.data.trim()) && w.currentNode.parentElement.closest(':not(script)').offsetParent) return true; return /\bnull\b|undefined|NaN/.test(document.body.innerText); }); if (bad) found.push(where); }; // text nodes too: a stray null can stick to the word before it
  await p.click('.fab'); await p.click('.arc-btn[data-add="task"]'); await p.waitForTimeout(300); await check('task form'); await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  await p.goto('http://127.0.0.1:8080/#habits'); await p.waitForTimeout(300); await p.click('#habit-new'); await p.waitForTimeout(300); await check('habit form'); await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  await p.goto('http://127.0.0.1:8080/#workouts'); await p.click('.fab'); await p.waitForTimeout(350); await p.click('#choose-log'); await p.waitForTimeout(350); await p.fill('.ex-search', 'Row'); await p.click('.ex-chip.add'); await p.waitForTimeout(200); await check('workout form new'); await p.click('.sheet .cat-pick[data-cat=cardio]'); await p.waitForTimeout(150); await check('workout form, new cardio'); await p.click('.sheet .type-pick'); await p.click('.sheet .cat-pick[data-cat=barbell]'); await p.waitForTimeout(150); await p.click('#wo-all').catch(() => {}); await p.waitForTimeout(150); await check('workout form, not all reps'); await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  for (const r of ['today', 'workouts', 'calendar', 'stats', 'settings']) { await p.goto('http://127.0.0.1:8080/#' + r); await p.waitForTimeout(250); await check(r); }
  await p.goto('http://127.0.0.1:8080/#workouts'); await p.waitForTimeout(250); await p.click('.fab'); await p.waitForTimeout(350); await p.click('#choose-start'); await p.waitForTimeout(400); await p.click('#start-new'); await p.waitForTimeout(250); await check('start a workout, new exercise'); await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  await p.evaluate(async () => { const S = await import('./js/store.js'), k = (await import('./js/dates.js')).todayKey(); S.update((s) => { s.exercises.push({ id: 'nx', name: 'Squat', type: 'strength', implement: 'barbell', archived: false, createdAt: 1 }); s.workouts.push({ id: 'nw', exerciseId: 'nx', date: k, createdAt: 1, lines: [{ sets: 3, reps: 5, weight: 135 }], weightUnit: 'lb', distanceUnit: 'mi', time: null, distance: null, note: '' }); s.tasks.push({ id: 'nt', title: 'Old one', notes: '', date: '2026-01-02', time: null, duration: null, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: true, doneOn: '2026-01-02', doneDates: {}, exceptions: [], order: 1, createdAt: 1 }); }); });
  await p.waitForTimeout(250); await check('workouts, one kind only'); await p.click('.wo-switch button:has-text("History")'); await p.waitForTimeout(300); await check('workout history, one kind only');
  await p.evaluate(async () => (await import('./js/clearCompleted.js')).openClearSheet()); await p.waitForTimeout(300); await check('clear completed tasks'); await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  await p.goto('http://127.0.0.1:8080/#today'); await p.click('.avatar-btn'); await p.waitForTimeout(200); await check('profile menu');
  await p.keyboard.press('Escape'); await p.evaluate(async () => (await import('./js/profiles.js')).openProfileEditor()); await p.waitForTimeout(200); await check('profile editor');
  console.log(found.length ? 'FAIL: FOUND null/undefined/NaN in: ' + found.join(', ') : 'no null/undefined/NaN text anywhere');
  await b.close();
})();
