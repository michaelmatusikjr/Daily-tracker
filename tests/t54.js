// Merged suite (BACKLOG #111): t54 + t57. Keyboard avoidance, habit/task polish. Each part below is the original file, run one after the other in this process.
(async () => {
// ================= from t54.js =================
{ try {
// v1.18.0 #43: the focused text box always sits above the on-screen keyboard. The keyboard is emulated the way iOS does it:
// the layout viewport keeps its height and only window.visualViewport shrinks. For many fields across the app the focused
// field must end up fully inside the visible area, sheets must end above the keyboard, and the page must not jump afterwards.
const { chromium, assert, task, habit, base, open, finish } = require('./h118.js');
const KB = 400; // px of keyboard on a 667 px tall phone (iPhone SE size): 267 px stay visible
const data = base({
  tasks: Array.from({ length: 10 }, (_, i) => task('t' + (i + 1), 'Task ' + (i + 1))),
  habits: [habit('h1', 'Stretch')],
});
const setKb = (p, kb) => p.evaluate((kb) => {
  const vv = window.visualViewport;
  Object.defineProperty(vv, 'height', { configurable: true, get: () => window.innerHeight - kb });
  vv.dispatchEvent(new Event('resize'));
}, kb);
const measure = (p, sel) => p.evaluate((sel) => {
  const el = document.querySelector(sel); const r = el.getBoundingClientRect();
  const vvh = window.visualViewport.height, sheet = el.closest('.sheet');
  const sb = sheet ? sheet.getBoundingClientRect().bottom : null;
  const foot = sheet?.querySelector('.sheet-foot')?.getBoundingClientRect().bottom ?? null;
  return { top: Math.round(r.top), bottom: Math.round(r.bottom), vvh, sheetBottom: sb && Math.round(sb), footBottom: foot && Math.round(foot), kb: document.documentElement.classList.contains('kb-open'), active: document.activeElement === el };
}, sel);

await (async () => {
  const browser = await chromium.launch();
  const checked = [];
  /** open(): JS run in the page; sel: the field to focus; before(): optional page setup. */
  async function place(name, openJs, sel, o = {}) {
    try { await place1(name, openJs, sel, o); } catch (e) { assert(false, `${name}: ${String(e.message).split('\n')[0]}`); }
  }
  async function place1(name, openJs, sel, { setup = null, after = null, hash = '', d = data } = {}) {
    const { ctx, p } = await open(browser, { data: d, height: 667, hash });
    if (setup) await setup(p);
    await p.evaluate(openJs); await p.waitForTimeout(700);
    if (after) await after(p);
    await p.evaluate((sel) => { const e = document.querySelector(sel); e.scrollIntoView({ block: 'center' }); }, sel).catch(() => {});
    await p.evaluate((sel) => document.querySelector(sel).focus(), sel);
    await p.waitForTimeout(100);
    await setKb(p, KB); await p.waitForTimeout(900);
    const m = await measure(p, sel);
    const ok = m.active && m.kb && m.top >= 0 && m.bottom <= m.vvh && (m.sheetBottom === null || m.sheetBottom <= m.vvh + 1) && (m.footBottom === null || m.footBottom <= m.vvh + 1);
    assert(ok, `${name}: field ${m.top}..${m.bottom} inside 0..${m.vvh}${m.sheetBottom !== null ? `, sheet bottom ${m.sheetBottom}` : ''}${m.footBottom ? `, footer ${m.footBottom}` : ''}, kb class ${m.kb}`);
    checked.push(name);
    await ctx.close();
  }
  const imp = (mod, call) => `(async () => { const m = await import('./js/${mod}'); ${call} })()`;
  await place('Quick add', imp('forms.js', 'm.openQuickAdd();'), '.sheet input, .sheet textarea');
  await place('New habit: name', imp('forms.js', 'm.openHabitForm(null);'), '.sheet input[placeholder^="e.g. Drink"]');
  await place('New habit: unit (below the fold)', imp('forms.js', 'm.openHabitForm(null);'), '.sheet input[aria-label="Unit"]', {
    after: (p) => p.locator('.sheet [role="radio"], .sheet .seg-btn', { hasText: 'Count' }).first().click() });
  await place('New task: notes', imp('forms.js', 'm.openTaskForm(null);'), '.sheet textarea');
  await place('New task: title', imp('forms.js', 'm.openTaskForm(null);'), '.sheet input[type=text]');
  await place('Journal entry', imp('journalForm.js', 'm.openJournalForm("2026-11-18");'), '.sheet textarea');
  await place('Log workout', imp('workoutForm.js', 'm.openWorkoutForm(null);'), '.sheet input');
  await place('Invite someone: name', imp('invites.js', 'm.openInviteSheet();'), '.sheet input[aria-label="Friend’s name"]');
  await place('Add profile: name', imp('profiles.js', 'm.openProfileEditor(null);'), '.sheet input[type=text]');
  await place('Create account (invite): username', imp('account.js', 'm.openCreateWithInvite({ code: "ABCD-EFGH", onDone() {}, onCancel() {} });'), '.sheet input[autocomplete="username"], .sheet input[type=text]');
  await place('Create account (invite): password', imp('account.js', 'm.openCreateWithInvite({ code: "ABCD-EFGH", onDone() {}, onCancel() {} });'), '.sheet input[type=password]');
  await place('Add weather location', imp('weatherUi.js', 'm.openAddLocation();'), '.sheet input');
  await place('Settings: new category (page)', '0', 'input[aria-label="New category name"]', { hash: '#settings/all' });
  await place('Settings: push server URL (page)', 'document.querySelector("details.push-advanced").open = true', 'details.push-advanced input', { hash: '#settings/all' });
  await place('Journal tab: search (header)', '0', '.journal-search', { hash: '#journal', d: { ...data, journal: { '2026-11-17': { mood: 3, note: 'hello', updatedAt: 1 } } } });
  await place('Completed: search (header)', '0', '.completed-search input, .view input[type=search], .view input', { hash: '#completed' });
  await place('First-run welcome screen', '0', '.onboarding input', { d: base({ settings: { onboarded: false, theme: 'light', accent: 'indigo', weekStart: 1, timeFormat: '12', notifications: false } }) });
  await place('Setup wizard (invite): code', imp('onboarding.js', 'm.startInviteFlow({});'), '.onboarding input', { d: base({ settings: { onboarded: true, theme: 'light', accent: 'indigo', weekStart: 1, timeFormat: '12', notifications: false } }) });

  // page must not jump when the keyboard closes
  {
    const { ctx, p } = await open(browser, { data, height: 667, hash: '#settings/all' });
    await p.evaluate(() => { const e = document.querySelector('input[aria-label="New category name"]'); e.scrollIntoView({ block: 'end' }); e.focus(); });
    await p.waitForTimeout(200);
    const y1 = await p.evaluate(() => window.scrollY);
    await setKb(p, KB); await p.waitForTimeout(900);
    const y2 = await p.evaluate(() => window.scrollY);
    await p.evaluate(() => document.activeElement.blur()); await setKb(p, 0); await p.waitForTimeout(800);
    const y3 = await p.evaluate(() => window.scrollY);
    assert(y2 > y1 && Math.abs(y3 - y1) <= 2, `J1 page scrolled to reveal the field (${y1} → ${y2}) and returned when the keyboard closed (${y3})`);
    assert(!(await p.evaluate(() => document.documentElement.classList.contains('kb-open'))), 'J2 kb-open class removed');
    await ctx.close();
  }
  // no keyboard (desktop / hardware): nothing changes
  {
    const { ctx, p } = await open(browser, { data, height: 667, hash: '#settings/all', touch: false });
    await p.evaluate(() => document.querySelector('input[aria-label="New category name"]').focus()); await p.waitForTimeout(700);
    assert(!(await p.evaluate(() => document.documentElement.classList.contains('kb-open'))), 'K1 no keyboard: no kb-open, no layout change');
    await ctx.close();
  }
  console.log('places checked: ' + checked.join('; '));
  await browser.close(); finish('t54');
})();
} catch (e) { console.log('FAIL: t54 crashed: ' + (e.stack || e)); process.exitCode = 1; } }
// ================= from t57.js =================
{ try {
// v1.20.0 checks (phone size): habit/task polish from Release 1. Letter codes match BACKLOG.md 1.20.0 items.
// With SHOTS=<dir> it also saves the 390px screenshots for the dot ring (C) and the long habit name (F).
const { chromium, assert, task, habit, base, open, stored, go, swipe, hold, finish, TODAY } = require('./h118.js');
const SHOTS = process.env.SHOTS || '';
const LONG = 'Drink a very long habit name that keeps going and going well past one line'; // ~80 chars
const UNIT = 'a very long unit name for wrapping';
const seed = () => base({
  tasks: [task('t1', 'Call the dentist'), task('t2', 'Water the plants'), task('t3', 'Pay rent')],
  habits: [
    habit('h1', 'Floss', { target: '08:00', schedule: { type: 'daily', days: [], times: 3 } }),
    habit('h2', 'Water', { goal: { type: 'count', target: 3, unit: 'glasses' }, order: 2 }),
    habit('h3', LONG, { goal: { type: 'count', target: 5, unit: UNIT }, order: 3 }),
    habit('h4', 'Stretch', { order: 4, missed: { '2026-11-12': true } }),
  ],
  logs: { h2: { [TODAY]: 1, '2026-11-17': 2 }, h4: { '2026-11-17': 1 } },
});
const lh = (el) => el.evaluate((e) => { const cs = getComputedStyle(e); return parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2; });

await (async () => {
  const browser = await chromium.launch();

  // A (54): welcome-tour habits.
  {
    const { ctx, p } = await open(browser, { expandMc: true, data: base() });
    const names = await p.evaluate(async () => { (await import('./js/actions.js')).seedExamples(); await new Promise((r) => setTimeout(r, 200)); return JSON.parse(localStorage.getItem('dailyTracker:data:p')).habits.map((x) => x.name); });
    const tg = await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:p')).habits.reduce((o, x) => ({ ...o, [x.name]: x.target }), {}));
    assert(names.includes('Morning prayer') && names.includes('Evening prayer') && !names.includes('Morning stretch'), 'A1 welcome habits: Morning prayer + Evening prayer, no Morning stretch (' + names.join(', ') + ')');
    assert(tg['Morning prayer'] === '09:00' && tg['Evening prayer'] === '23:59', `A2 prayer complete-by times 9:00 AM and 11:59 PM (${tg['Morning prayer']}, ${tg['Evening prayer']})`);
    await ctx.close();
  }

  // B (59): a timed habit shows its time once (in the rail), not again under the title.
  {
    const { ctx, p } = await open(browser, { expandMc: true, data: seed() });
    const rail = await p.textContent('.habit-row.timed:has-text("Floss") .task-time');
    const sub = await p.locator('.habit-row:has-text("Floss") .sub-text').allTextContents();
    assert(rail.includes('by') && sub.every((t) => !/by\s*\d/.test(t)), `B1 timed habit time only in the rail (rail "${rail.trim()}", sub "${sub.join('|')}")`);
    await ctx.close();
  }

  // C (61): the partial week dot is clipped and painted inside its border box.
  {
    const { ctx, p } = await open(browser, { expandMc: true, data: seed(), hash: '#habits' });
    const cs = await p.evaluate(() => { const el = document.querySelector('.wd.partial .wd-dot'); const s = getComputedStyle(el); return { o: s.backgroundOrigin, c: s.backgroundClip }; });
    assert(cs.o.includes('border-box') && cs.c.includes('border-box'), `C1 partial dot painted in its border box (origin ${cs.o}, clip ${cs.c})`);
    if (SHOTS) await p.locator('.wd.partial').first().screenshot({ path: SHOTS + '/habits-partial-dots.png' });
    await ctx.close();
  }

  // D (62): no stray minus button on a counted habit; press and hold opens the -/+ pad, whose minus removes one.
  {
    const { ctx, p } = await open(browser, { expandMc: true, data: seed() });
    const routes = [['#today', '.habit-row:has-text("Water") .habit-count'], ['#habits', '.habit-card:has-text("Water") .habit-count'], ['#habit/h2', '.habit-count']];
    for (const [hash, sel] of routes) {
      await go(p, hash);
      const v0 = (await stored(p)).logs.h2?.[TODAY] || 0;
      await p.tap(sel); await p.waitForTimeout(250); // the tap re-renders the row, so tag it after
      const minus = await p.locator('.minus-btn').count();
      await p.locator(sel).first().evaluate((e) => e.setAttribute('data-t57', '1')); // hold() takes a plain CSS selector
      const tsel = '[data-t57="1"]';
      await hold(p, tsel);
      const pad = await p.locator('.counter-pad').count();
      if (pad) { await p.click('.counter-pad .cp-minus'); await p.waitForTimeout(250); }
      const v1 = (await stored(p)).logs.h2?.[TODAY] || 0;
      assert(minus === 0 && pad === 1 && v1 === v0, `D ${hash}: no minus button, hold opens the pad, its minus removes one (${v0} -> ${v0 + 1} -> ${v1})`);
    }
    await ctx.close();
  }

  // E (63): un-completing a check habit animates the check out (touch: no sticky hover).
  {
    const { ctx, p } = await open(browser, { expandMc: true, data: seed() });
    const sel = '.habit-row:has-text("Stretch") .habit-check';
    await p.tap(sel); await p.waitForTimeout(300);
    await p.tap(sel);
    const uncheck = await p.locator('.habit-row:has-text("Stretch") .habit-check.uncheck').count();
    assert(uncheck === 1, 'E1 right after un-completing, the check has the uncheck class');
    await p.waitForTimeout(600);
    const op = await p.locator('.habit-row:has-text("Stretch") .habit-check svg').evaluate((e) => getComputedStyle(e).opacity);
    assert(op === '0', `E2 the check mark fades out (opacity ${op})`);
    await ctx.close();
  }

  // F (64): long habit name and unit wrap on Today and Habits; no sideways scroll.
  {
    const { ctx, p } = await open(browser, { expandMc: true, data: seed() });
    const name = p.locator('.habit-row .habit-name', { hasText: 'Drink a very long' });
    const r = await name.evaluate((e) => { const s = getComputedStyle(e); return { ws: s.whiteSpace, to: s.textOverflow, h: e.getBoundingClientRect().height }; });
    const lineH = await lh(name);
    const sub = await p.locator('.habit-row:has-text("Drink a very long") .sub-text').evaluate((e) => getComputedStyle(e).whiteSpace);
    const ov = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert(r.ws !== 'nowrap' && r.to !== 'ellipsis' && r.h > 1.6 * lineH && sub !== 'nowrap' && ov <= 0, `F1 Today: long name wraps (${r.h.toFixed(0)}px, line ${lineH.toFixed(0)}px), no sideways scroll (${ov})`);
    if (SHOTS) await p.screenshot({ path: SHOTS + '/today-long-habit.png' });
    await go(p, '#habits');
    const ov2 = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const hn = p.locator(".habit-card .habit-name", { hasText: 'Drink a very long' });
    const r2 = await hn.evaluate((e) => ({ ws: getComputedStyle(e).whiteSpace, to: getComputedStyle(e).textOverflow, h: e.getBoundingClientRect().height }));
    assert(r2.ws !== 'nowrap' && r2.to !== 'ellipsis' && ov2 <= 0, `F2 Habits: long name wraps (${r2.h.toFixed(0)}px), no sideways scroll (${ov2})`);
    if (SHOTS) await p.screenshot({ path: SHOTS + '/habits-long-habit.png' });
    await ctx.close();
  }

  // G (65): an open task row closes with an opposite swipe; a same-direction nudge keeps it open.
  {
    const { ctx, p } = await open(browser, { expandMc: true, data: seed() });
    const row = '.task[data-id="t1"]';
    await swipe(p, row + ' .task-main', 90, { end: true });
    const open1 = await p.evaluate((s) => ({ t: document.querySelector(s).style.transform, under: !!document.querySelector(s + ' .swipe-under') }), row);
    assert(open1.t !== '' && open1.under, `G1 swipe right opens the row (transform "${open1.t}")`);
    await swipe(p, row + ' .task-main', -40, { end: true });
    await p.waitForTimeout(300);
    const closed = await p.evaluate((s) => ({ t: document.querySelector(s).style.transform, under: !!document.querySelector(s + ' .swipe-under') }), row);
    assert(closed.t === '' && !closed.under, 'G2 swipe back toward the closed side closes the open row');
    await swipe(p, row + ' .task-main', 90, { end: true });
    await swipe(p, row + ' .task-main', 12, { end: true }); // a small same-direction nudge (a long one would run the outer action)
    const stays = await p.evaluate((s) => ({ t: document.querySelector(s).style.transform, under: !!document.querySelector(s + ' .swipe-under') }), row);
    assert(stays.t !== '' && stays.under, 'G3 swiping further the same way keeps the row open');
    await ctx.close();
  }

  // H (52): the Today chip and the calendar's Today chip collapse an expanded calendar.
  {
    const { ctx, p } = await open(browser, { expandMc: true, data: seed() });
    await swipe(p, '.week-strip', 0, { dy: 70 });
    await p.evaluate(async () => (await import('./js/ctx.js')).ctx.setDate('2026-11-20'));
    await p.waitForTimeout(300);
    await p.click('.app-head .head-actions .chip-btn:has-text("Today")'); await p.waitForTimeout(400);
    const h1 = await p.evaluate(() => ({ aria: document.querySelector('.cal-grab')?.getAttribute('aria-expanded'), head: document.querySelector('.app-head').classList.contains('cal-open')  }));
    assert(h1.aria === 'false' && !h1.head, `H1 header Today chip collapses the calendar (aria-expanded ${h1.aria})`);
    await p.locator('.cal-grab').click(); await p.waitForTimeout(300);
    await p.click('[aria-label="Next month"]'); await p.waitForTimeout(200);
    await p.click('.cal-nav .chip-btn'); await p.waitForTimeout(400);
    const h2 = await p.evaluate(() => ({ aria: document.querySelector('.cal-grab')?.getAttribute('aria-expanded'), head: document.querySelector('.app-head').classList.contains('cal-open') }));
    assert(h2.aria === 'false' && !h2.head, `H2 calendar Today chip collapses the calendar (aria-expanded ${h2.aria})`);
    await ctx.close();
  }

  // I (58): no rubber-band pull at the very top.
  {
    const { ctx, p } = await open(browser, { expandMc: true, data: seed() });
    const ob = await p.evaluate(() => getComputedStyle(document.documentElement).overscrollBehaviorY);
    assert(ob === 'none', `I1 overscroll-behavior-y is none on html (${ob})`);
    await ctx.close();
  }

  // J (74): the habit month calendar shows no missed mark.
  {
    const { ctx, p } = await open(browser, { expandMc: true, data: seed() });
    await go(p, '#habit/h4');
    const marks = await p.locator('.mc-day.missed').count();
    const nov12 = await p.getAttribute('.mc-day:has-text("12")', 'aria-label');
    assert(marks === 0 && !String(nov12).includes('missed'), `J1 habit calendar has no missed mark (aria "${nov12}")`);
    await ctx.close();
  }

  // K (48): a select keeps no focus after a choice, and the choice is saved.
  {
    const { ctx, p } = await open(browser, { expandMc: true, data: seed() });
    await go(p, '#settings/all');
    const sel = '.swipe-select[data-side="right"][data-pos="outer"]';
    await p.focus(sel);
    await p.selectOption(sel, 'edit'); await p.waitForTimeout(300);
    const active = await p.evaluate(() => document.activeElement?.tagName);
    const saved = (await stored(p)).settings.swipe.right.outer;
    assert(active !== 'SELECT' && saved === 'edit', `K1 swipe select blurs after choosing and saves (focus ${active}, saved ${saved})`);
    await p.focus('#set-habit-warn');
    await p.selectOption('#set-habit-warn', { index: 1 }); await p.waitForTimeout(300);
    const active2 = await p.evaluate(() => document.activeElement?.tagName);
    assert(active2 !== 'SELECT', `K2 habit warning select blurs after choosing (focus ${active2})`);
    await ctx.close();
  }

  // L (71): on resume, stale keyboard/zoom/scroll-lock state is cleared and the header stays pinned.
  {
    const data = seed();
    for (let i = 0; i < 25; i++) data.tasks.push(task('x' + i, 'Filler task ' + i));
    const { ctx, p } = await open(browser, { expandMc: true, data });
    await p.evaluate(() => { document.documentElement.classList.add('kb-open'); document.body.classList.add('sheet-open'); document.dispatchEvent(new Event('visibilitychange')); });
    await p.waitForTimeout(300);
    const st = await p.evaluate(() => ({ kb: document.documentElement.classList.contains('kb-open'), sheet: document.body.classList.contains('sheet-open'), pos: getComputedStyle(document.querySelector('.app-head')).position }));
    assert(!st.kb && !st.sheet && st.pos === 'sticky', `L1 resume clears stale state (kb ${st.kb}, sheet ${st.sheet}, head ${st.pos})`);
    await p.evaluate(() => window.scrollTo(0, 300)); await p.waitForTimeout(300);
    const top = await p.evaluate(() => Math.round(document.querySelector('.app-head').getBoundingClientRect().top));
    assert(top === 0, `L2 header stays pinned after scrolling (top ${top})`);
    await ctx.close();
  }

  await browser.close();
  finish('t57');
})();
} catch (e) { console.log('FAIL: t57 crashed: ' + (e.stack || e)); process.exitCode = 1; } }
})();
