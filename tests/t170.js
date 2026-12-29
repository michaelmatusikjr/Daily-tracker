// Messages in their own space above the bottom buttons (js/toast.js): real layout in the five Guide looks, the full app, a form,
// a question and the workout screen. SHOTS=dir saves pictures.
const { chromium, assert, task, habit, base, open, finish } = require('./h118.js');
const LOOKS = ['fields', 'bento', 'editorial', 'talk', 'orbit'], LONG = 'Done: Pick up the prescriptions and the birthday cake on the way home from practice';
const say = (p, text, action = 'Undo') => p.evaluate(async ([t, a]) => { const { toast } = await import('./js/ui.js'); toast(t, a ? { action: a, onAction: () => { window.__undone = true; } } : {}); }, [text, action]);
const settle = (p) => p.waitForTimeout(450);
const shot = (p, n) => process.env.SHOTS && p.screenshot({ path: `${process.env.SHOTS}/${n}.png` });
/** What can be seen of anything with its own text or a tap, and lies under the pill. */
const covered = (p) => p.evaluate(() => {
  const pill = document.querySelector('.toast'), t = pill?.getBoundingClientRect(), out = [];
  if (!t || t.height < 40 || t.left < 0 || t.right > innerWidth || t.bottom > innerHeight) return ['the pill itself: ' + JSON.stringify(t)];
  const top = [...document.querySelectorAll('body > .sheet-root, body > .aw')].at(-1) || document.body;
  for (const el of top.querySelectorAll('button, a, input, textarea, select, h1, h2, p, span, b, small, .gd-pick, .gd-row, .task, .habit, .fab, .nav')) {
    if (el.closest('.toasts, .gd-cheer') || !el.offsetWidth || getComputedStyle(el).visibility === 'hidden') continue;
    const strip = document.querySelector('body:not(.guide-on) > .toasts')?.getBoundingClientRect();
    let r = el.getBoundingClientRect(), box = { l: r.left, r: r.right, t: r.top, b: r.bottom };
    if (strip && el.closest('.main')) box.b = Math.min(box.b, strip.top); // the page ends where the strip starts, as it does at the tab bar
    for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) if (/auto|scroll|hidden|clip/.test(getComputedStyle(e).overflowY)) { const c = e.getBoundingClientRect(); box = { l: Math.max(box.l, c.left), r: Math.min(box.r, c.right), t: Math.max(box.t, c.top), b: Math.min(box.b, c.bottom) }; }
    if (box.r - box.l > 1 && box.b - box.t > 1 && box.l < t.right - 1 && box.r > t.left + 1 && box.t < t.bottom - 1 && box.b > t.top + 1) out.push(`${el.className || el.tagName} "${el.textContent.trim().slice(0, 30)}"`);
  }
  return out;
});
const top = (p, s) => p.evaluate((q) => { const r = document.querySelector(q)?.getBoundingClientRect(); return r ? Math.round(r.top) : null; }, s);
const bottom = (p, s) => p.evaluate((q) => { const r = document.querySelector(q)?.getBoundingClientRect(); return r ? Math.round(r.bottom) : null; }, s);

(async () => {
  const browser = await chromium.launch();
  const data = base({ tasks: Array.from({ length: 14 }, (_, i) => task('t' + i, 'Task number ' + i, { order: i })), habits: [habit('h1', 'Stretch'), habit('h2', 'Read', { order: 2 })], exercises: [{ id: 'e1', name: 'Bench press', type: 'strength', implement: 'barbell', createdAt: 1 }] });

  // ===== A: the Guide =====
  {
    const { ctx, p } = await open(browser, { data, clock: false });
    await p.evaluate(() => { localStorage.setItem('dailyTracker:guide', '1'); location.hash = '#guide'; }); await p.reload(); await p.waitForSelector('.gd');
    for (const l of LOOKS) {
      await p.evaluate(async (id) => { (await import('./js/guide/looks.js')).setGuideLook(id); (await import('./js/ctx.js')).ctx.rerender(); }, l);
      await p.locator('.gd-home').click(); await p.waitForTimeout(900);
      const was = await bottom(p, '.gd-stage'), btn = await top(p, '.gd-pill');
      for (const [n, t, a] of [['short', 'Done: Stretch', 'Undo'], ['long', LONG, 'Undo'], ['plain', 'Saved', null]]) {
        await say(p, t, a); await settle(p); if (n !== 'long') await shot(p, `${l}-start-${n}`);
        const bad = await covered(p);
        assert(!bad.length, `A1 ${l}, Start, ${n}: covers nothing: ${bad.join(', ')}`);
        assert(await top(p, '.toast') >= await bottom(p, '.gd-stage') && await bottom(p, '.toast') < await top(p, '.gd-pill') && await top(p, '.gd-pill') === btn, `A2 ${l}, ${n}: between the cards and the buttons, which stay put`);
      }
      await p.locator('.toast').click(); await p.waitForTimeout(700);
      assert(await p.locator('.toast').count() === 0 && await bottom(p, '.gd-stage') === was, `A3 ${l}: gone, and the cards have their room back`);
      await p.locator('.gd-pick', { hasText: 'on the schedule' }).click(); await p.waitForFunction(() => !document.querySelector('.gd-pills')); await p.waitForTimeout(900);
      await say(p, 'Done: Stretch'); await settle(p); await shot(p, `${l}-today`);
      const bad = await covered(p); assert(!bad.length, `A4 ${l}, a screen without the two buttons: covers nothing: ${bad.join(', ')}`);
      await p.evaluate(async () => (await import('./js/ctx.js')).ctx.rerender()); await settle(p);
      assert(await p.locator('.toast-action:last-child').count() === 1 && !(await covered(p)).length, `A5 ${l}: still there and clear after the screen is drawn again`);
      await p.locator('.toast-action:last-child').click(); await p.waitForTimeout(500);
      assert(await p.evaluate(() => { const u = window.__undone; window.__undone = false; return u; }), `A6 ${l}: Undo works`);
    }
    // Over a form: above its buttons, back on the page once it closes.
    await p.evaluate(async () => { (await import('./js/forms.js')).openTaskForm(); }); await p.waitForTimeout(700);
    const add = await top(p, '.sheet-foot'); await say(p, 'Couldn’t save it', null); await settle(p); await shot(p, 'form');
    assert(!(await covered(p)).length && await top(p, '.sheet-foot') === add && await bottom(p, '.toast') <= add, 'B1 in a form it sits above the form’s buttons, which stay put: ' + (await covered(p)).join(', '));
    await say(p, 'Added: Buy milk'); await p.keyboard.press('Escape'); await p.waitForTimeout(700);
    assert(await p.evaluate(() => document.querySelector('.toast')?.closest('.toasts').parentNode === document.body) && !(await covered(p)).length, 'B2 once the form closes it is on the page behind it');
    await p.evaluate(async () => { (await import('./js/ui.js')).confirmDialog('Delete it?', 'You can undo it.', { ok: 'Delete' }); }); await p.waitForTimeout(600);
    assert(!(await covered(p)).length && await p.locator('.sheet .toast').count() === 1, 'B3 a question that opens meanwhile makes room for it: ' + (await covered(p)).join(', ')); await shot(p, 'question');
    await p.keyboard.press('Escape'); await p.waitForTimeout(500); await ctx.close();
  }

  // ===== C: the full app =====
  for (const [w, h, n] of [[390, 844, 'phone'], [1200, 800, 'desktop']]) {
    const { ctx, p } = await open(browser, { data, hash: '#today', width: w, height: h, touch: w < 900, clock: false });
    const fab = await bottom(p, '.fab');
    for (const [k, t, a] of [['undo', 'Deleted “Task number 3”', 'Undo'], ['plain', 'Saved', null]]) {
      await say(p, t, a); await settle(p); await shot(p, `app-${n}-${k}`);
      const bad = await covered(p); assert(!bad.length, `C1 ${n}, ${k}: covers nothing: ${bad.join(', ')}`);
      assert(await bottom(p, '.fab') < await top(p, 'body > .toasts'), `C2 ${n}: the + button moves up`);
    }
    await p.evaluate(() => scrollTo(0, 1e6)); await p.waitForTimeout(200);
    assert(await p.evaluate(() => { const r = [...document.querySelectorAll('.main .task')].at(-1).getBoundingClientRect(); return r.bottom <= document.querySelector('body > .toasts').getBoundingClientRect().top; }), `C3 ${n}: the last row can still be scrolled clear of it`);
    await say(p, 'Saved', null); await settle(p); await p.locator('.toast').click(); await p.waitForTimeout(600);
    assert(await bottom(p, '.fab') === fab, `C4 ${n}: and the + button comes back down`);
    if (w < 900) {
      await say(p, 'Saved', null); await settle(p); await p.locator('.fab').click(); await p.waitForTimeout(500);
      const at = () => p.evaluate(() => { const c = (s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, a = c('.fab'), b = c('.arc-btn'); return Math.round(Math.hypot(a[0] - b[0], a[1] - b[1])); });
      const d = await at(); await p.waitForFunction(() => !document.querySelector('.toast'), null, { timeout: 8000 }); await p.waitForTimeout(200);
      const d2 = await at(); assert(Math.abs(d2 - d) < 8, `C5 the + menu follows its button when the message goes: ${d}, then ${d2}`); // a hovered button sits 2 px higher
      await p.keyboard.press('Escape'); await p.waitForTimeout(300);
      // The workout screen
      await p.evaluate(async () => { const A = await import('./js/activeWorkout.js'); localStorage.setItem('dailyTracker:active:p', JSON.stringify({ exerciseId: 'e1', sets: 3, reps: 5, weight: 185, bar: 45, startedAt: Date.now(), stepStart: Date.now(), cur: 0, view: 0, times: [] })); A.openWorkoutScreen(); }); await p.waitForSelector('.aw'); await p.waitForTimeout(500);
      const next = await top(p, '#aw-next'); await say(p, 'Saved', null); await settle(p); await shot(p, 'workout');
      assert(!(await covered(p)).length && await top(p, '#aw-next') === next, 'C6 in a workout it sits above Next, which stays put: ' + (await covered(p)).join(', '));
    }
    await ctx.close();
  }
  await browser.close(); finish();
})();
