// Quick taps (js/taps.js): each one counts for what was under the finger when it was aimed, in the full app and the Guide's five
// looks; none lands on a task that just moved there or a button that just appeared, and no form saves twice.
const { chromium, assert, task, habit, base, open, finish } = require('./h118.js');
const D = new Date(), DAY = `${D.getFullYear()}-${String(D.getMonth() + 1).padStart(2, '0')}-${String(D.getDate()).padStart(2, '0')}`;
const nap = (ms) => new Promise((r) => setTimeout(r, ms)); // a real wait: the time between two taps is what is tested
const LOOKS = ['fields', 'bento', 'editorial', 'talk', 'orbit'];
const data = () => base({ tasks: Array.from({ length: 6 }, (_, i) => task('t' + i, 'Task number ' + i, { order: i, date: DAY })), habits: [habit('h1', 'Water', { goal: { type: 'count', target: 8, unit: '' } }), habit('h2', 'Read', { order: 2 })], exercises: [{ id: 'e1', name: 'Bench press', type: 'strength', implement: 'barbell', createdAt: 1 }] });
const st = (p) => p.evaluate((day) => { const s = JSON.parse(localStorage.getItem('dailyTracker:data:p')); return { done: s.tasks.filter((t) => t.done).map((t) => t.id).join(','), tasks: s.tasks.length, habits: s.habits.length, workouts: s.workouts.length, water: s.logs.h1?.[day] || 0 }; }, DAY);
const mid = (p, sel) => p.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, sel);
const redraw = (p) => p.evaluate(async () => (await import('./js/ctx.js')).ctx.rerender());
const fingers = async (ctx, p) => {
  const c = await ctx.newCDPSession(p), on = new Map(), send = (type) => c.send('Input.dispatchTouchEvent', { type, touchPoints: [...on].map(([id, q]) => ({ ...q, id })) });
  return {
    down: (q, id = 1) => { on.set(id, q); return send('touchStart'); },
    // The protocol lifts a finger by leaving it out of the next event.
    up: (id = 1) => { on.delete(id); return send(on.size ? 'touchMove' : 'touchEnd'); },
    async tap(q, hold = 30) { await this.down(q); await nap(hold); await this.up(); },
  };
};
const circle = (i) => `li.task[data-id="t${i}"] .check`;

(async () => {
  const browser = await chromium.launch();
  const run = async (fn, look = null) => {
    const { ctx, p } = await open(browser, { data: data(), clock: false });
    if (look) { await p.evaluate((id) => { localStorage.setItem('dailyTracker:guide', '1'); localStorage.setItem('dailyTracker:guideLook', id); location.hash = '#guide'; }, look); await p.reload(); await p.waitForSelector('.gd'); await nap(1300); }
    await fn(p, await fingers(ctx, p)); await ctx.close();
  };

  // ===== A: the full app =====
  for (const gap of [40, 150, 300]) await run(async (p, f) => {
    const a = await mid(p, circle(1)), b = await mid(p, circle(2)), c = await mid(p, circle(3));
    await f.tap(a); await nap(gap); await f.tap(b); await nap(600);
    assert((await st(p)).done === 't1,t2', `A1 two tasks ${gap} ms apart: both, and no other: ${(await st(p)).done}`);
    if (gap > 40) return;
    await run(async (p2, f2) => { for (const q of [a, b, c]) { await f2.tap(q); await nap(60); } await nap(600); assert((await st(p2)).done === 't1,t2,t3', `A2 three in a row: ${(await st(p2)).done}`); });
  });
  for (const gap of [40, 150, 300]) await run(async (p, f) => {
    const a = await mid(p, circle(1)); await f.tap(a); await nap(gap); await f.tap(a); await nap(600);
    assert((await st(p)).done === 't1', `A3 a double tap (${gap} ms) checks off one task, not the next one: ${(await st(p)).done}`);
    await f.tap(await mid(p, circle(2))); await nap(300); assert((await st(p)).done === 't1,t2', 'A4 a tap after that counts as usual');
  });
  await run(async (p, f) => {
    await f.down(await mid(p, circle(1)), 1); await nap(30); await f.down(await mid(p, circle(2)), 2); await nap(30); await f.up(1); await nap(30); await f.up(2); await nap(600);
    assert((await st(p)).done === 't1,t2', `A5 two thumbs at once: both count: ${(await st(p)).done}`);
  });
  await run(async (p, f) => {
    await f.down(await mid(p, circle(4))); await redraw(p); await nap(30); await f.up(); await nap(900);
    assert((await st(p)).done === 't4' && !await p.locator('.sheet-root').count(), `A6 the screen is redrawn during a tap: it counts, and no menu opens: ${(await st(p)).done}`);
    await f.down(await mid(p, circle(3))); await p.evaluate(async () => { const { update } = await import('./js/store.js'); update((s) => { s.tasks.find((t) => t.id === 't0').done = true; }); }); await f.up(); await nap(600);
    assert((await st(p)).done === 't0,t3,t4', `A7 the list moves up during a tap: the task that was pressed: ${(await st(p)).done}`);
  });
  await run(async (p, f) => {
    const q = await mid(p, 'li.habit-row[data-id="h1"] .habit-count');
    for (let i = 0; i < 6; i++) { await f.tap(q, 25); await nap(45); }
    await nap(300); assert((await st(p)).water === 6, `A8 six quick taps on a counter add six: ${(await st(p)).water}`);
    await p.evaluate(async () => { const { openCounterPad } = await import('./js/counterPad.js'); const d = new Date(); openCounterPad('h1', (await import('./js/dates.js')).todayKey(d), document.querySelector('li.habit-row[data-id="h1"] .habit-count')); }); await nap(500);
    const m = await mid(p, '.cp-minus'), a = await mid(p, '.cp-plus');
    for (const x of [m, m, m, a, m]) { await f.tap(x, 25); await nap(45); }
    await nap(300); assert((await st(p)).water === 3, `A9 quick taps on − and + of its pad all count: ${(await st(p)).water}`);
    await f.down(m, 1); await f.down(a, 2); await nap(30); await f.up(1); await f.up(2); await f.down(a, 1); await nap(20); await f.down({ x: a.x + 6, y: a.y }, 2); await f.up(1); await f.up(2); await nap(300);
    assert((await st(p)).water === 5, `A10 so do overlapping ones: ${(await st(p)).water}`);
  });
  await run(async (p, f) => {
    const other = await mid(p, 'li.task[data-id="t1"] .task-main');
    await f.tap(other); await nap(150); await f.tap({ x: other.x, y: 700 }); await nap(700);
    assert(await p.locator('.sheet-root').count() === 1 && (await st(p)).done === '', 'A11 a second tap doesn’t press a button of the form that just opened');
    await p.keyboard.press('Escape'); await nap(700);
    await f.tap(await mid(p, '.nav-item[data-tab="stats"]')); await nap(500); await f.tap(await mid(p, '.nav-item[data-tab="today"]')); await nap(500); await f.tap(await mid(p, circle(5))); await nap(500);
    assert((await st(p)).done === 't5', 'A12 a tap half a second after a new screen counts');
  });

  await run(async (p, f) => {
    await p.evaluate(() => { const box = document.createElement('div'); box.style.cssText = 'position:fixed;inset:200px 0 auto;z-index:99;background:#fff'; box.innerHTML = [1, 2].map((n) => `<label style="display:block;padding:20px"><input type="checkbox" id="x${n}"> <span id="s${n}">Choice ${n}</span></label>`).join(''); document.querySelector('.main').append(box); });
    await f.tap(await mid(p, '#s1')); await nap(50); await f.tap(await mid(p, '#s2')); await nap(300);
    assert(await p.evaluate(() => document.querySelector('#x1').checked && document.querySelector('#x2').checked), 'A13 the words beside two check boxes, tapped in quick succession, tick both');
  });

  // ===== B: forms save once =====
  for (const gap of [0, 60, 150]) for (const [n, fn, fill] of [['tasks', 'openTaskForm', 'Buy milk'], ['habits', 'openHabitForm', 'Floss']]) await run(async (p, f) => {
    const was = await st(p); await p.evaluate(async (x) => { (await import('./js/forms.js'))[x](null); }, fn); await nap(600);
    await p.locator('.sheet input[type=text]').first().fill(fill); await nap(100);
    const q = await mid(p, '.sheet-foot .btn.primary'); await f.tap(q, 20); await nap(gap); await f.tap(q, 20); await nap(700);
    const s = await st(p); assert(s[n] === was[n] + 1 && s.done === '' && !await p.locator('.sheet-root').count(), `B1 a double tap (${gap} ms) saves one of the ${n} and opens nothing: ${JSON.stringify(s)}`);
  });
  await run(async (p, f) => {
    const twice = async (fn, fill) => { await p.evaluate(async (x) => { (await import('./js/forms.js'))[x](null); }, fn); await nap(500); await p.locator('.sheet input[type=text]').first().fill(fill); await p.evaluate(() => { const b = document.querySelector('.sheet-foot .btn.primary'); b.click(); b.click(); }); await nap(500); };
    await twice('openTaskForm', 'Buy milk'); await twice('openHabitForm', 'Floss');
    const s = await st(p); assert(s.tasks === 7 && s.habits === 3, `B2 even at the very same moment: ${JSON.stringify(s)}`);
    await p.evaluate(async () => { (await import('./js/forms.js')).openTaskForm(null); }); await nap(500); await p.locator('.sheet input[type=text]').first().fill('Two thumbs');
    const q = await mid(p, '.sheet-foot .btn.primary'); await f.down(q, 1); await f.down({ x: q.x + 12, y: q.y }, 2); await nap(30); await f.up(1); await f.up(2); await nap(700);
    assert((await st(p)).tasks === 8, `B3 or with two thumbs: ${(await st(p)).tasks}`);
  });
  await run(async (p, f) => {
    await p.evaluate(async () => { const A = await import('./js/activeWorkout.js'); localStorage.setItem('dailyTracker:active:p', JSON.stringify({ exerciseId: 'e1', sets: 1, reps: 5, weight: 185, bar: 45, startedAt: Date.now(), stepStart: Date.now(), cur: 0, view: 0, times: [] })); A.openWorkoutScreen(); }); await p.waitForSelector('.aw-complete', { state: 'attached' }); await nap(500);
    await p.locator('.aw-complete').evaluate((b) => b.click()); await nap(700);
    const q = await mid(p, '#fin-yes'); await f.tap(q, 20); await nap(30); await f.tap(q, 20); await nap(900);
    assert((await st(p)).workouts === 1, `B4 a double tap on Yes logs one workout: ${(await st(p)).workouts}`);
  });

  // ===== C: the Guide =====
  const at = (p, t) => p.evaluate((x) => { const r = [...document.querySelectorAll('.gd-pick')].find((e) => new RegExp(x, 'i').test(e.textContent)).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, t);
  for (const l of LOOKS) await run(async (p, f) => {
    const s = await at(p, 'schedule');
    await f.tap(s); await nap(260); await f.tap(s); await nap(1300);
    assert((await st(p)).done === '' && /Which one/.test(await p.locator('.gd h1').textContent()), `C1 ${l}: a double tap on the schedule opens it and checks nothing off: ${(await st(p)).done}`);
    await f.tap(await at(p, 'number 3')); await nap(2400); assert((await st(p)).done === 't3', `C2 ${l}: one tap, one task: ${(await st(p)).done}`);
    const a = await at(p, 'number 1'), c = await at(p, 'number 2'); await f.tap(a); await nap(120); await f.tap(c); await nap(2300);
    assert((await st(p)).done === 't1,t2,t3', `C3 ${l}: two tasks in quick succession both count: ${(await st(p)).done}`);
    const d = await at(p, 'number 0'); await f.tap(d); await nap(150); await f.tap(d); await nap(2300);
    assert((await st(p)).done === 't0,t1,t2,t3', `C4 ${l}: a double tap checks off one: ${(await st(p)).done}`);
    const w = await at(p, 'Water'); for (let i = 0; i < 4; i++) { await f.tap(w, 25); await nap(60); } await nap(400);
    assert((await st(p)).water === 4, `C5 ${l}: four quick taps on a counted habit add four: ${(await st(p)).water}`);
  }, l);
  await browser.close();
  finish('t172');
})();
