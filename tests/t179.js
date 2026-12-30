// 4.32, one person: paused habits on Today, the calendar and the Guide; the Repeat field; last done; Find. SHOTS=dir saves pictures.
const { chromium, TODAY, assert, task, habit, base, open, stored, go, finish } = require('./h118.js');
const { setRepeat, repeatOf, field } = require('./repeat.js');
const LOOKS = ['fields', 'bento', 'editorial', 'talk', 'orbit'];
const shot = (p, n) => process.env.SHOTS && p.screenshot({ path: `${process.env.SHOTS}/${n}.png` });
const D = (n) => { const d = new Date(2026, 10, 18 + n, 12); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }; // Nov 18 is a Wednesday
const on = (list, v = true) => Object.fromEntries(list.map((n) => [D(n), v]));
const span = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const text = (p, s) => p.evaluate((q) => { const l = [...document.querySelectorAll(q)]; return l.length ? l.at(-1).innerText.replace(/\s+/g, ' ').trim() : null; }, s);
const settle = (p) => p.waitForTimeout(400);
const app = (p, src, a) => p.evaluate(async ([s, x]) => { const T = await import('./js/store.js'), L = await import('./js/logic.js'), A = await import('./js/actions.js'), F = await import('./js/forms.js'); return new Function('T', 'L', 'A', 'F', 'a', `return (async () => {${s}})()`)(T, L, A, F, x); }, [src, a]);
const guide = async (p, look = 'fields') => { await p.evaluate((l) => { localStorage.setItem('dailyTracker:guide', '1'); localStorage.setItem('dailyTracker:guideLook', l); location.hash = '#guide'; }, look); await p.reload(); await p.waitForSelector('.gd'); await p.waitForTimeout(1200); };
const pick = async (p, t) => { await p.locator('.gd-pick, .gd-tool, .gd-next, .gd-row', { hasText: t }).first().click(); await p.waitForTimeout(1200); };
const close = async (p) => { await p.locator('.sheet-root.open [aria-label="Close"]').last().click(); await settle(p); };
const add = async (p) => { await p.locator('.sheet-root.open button', { hasText: /^(Add task|Save)$/ }).last().click(); await settle(p); };
const wide = (p, s) => p.evaluate((q) => { const r = document.querySelector(q); return [...r.querySelectorAll('*')].filter((e) => e.getClientRects().length && !e.closest('.sr-only') && (e.getBoundingClientRect().right > innerWidth + 1 || e.getBoundingClientRect().left < -1)).map((e) => e.className || e.tagName).slice(0, 4).join(); }, s);

(async () => {
  const browser = await chromium.launch();
  const run = async (o, fn, more = {}) => { const { ctx, p } = await open(browser, { data: base(o), ...more }); await fn(p, ctx); await ctx.close(); };

  // ===== paused habits =====
  const paused = [{ from: D(-3), to: D(4) }];
  const read = habit('h1', 'Read', { createdAt: D(-20), paused, order: 1 }), walk = habit('h2', 'Walk', { createdAt: D(-20), order: 2 }), water = habit('h3', 'Water', { createdAt: D(-20), paused, order: 3, goal: { type: 'count', target: 8, unit: 'cups' } });
  await run({ habits: [read, walk, water], logs: { h1: on(span(-20, -4), 1), h2: on(span(-20, -1), 1), h3: on(span(-20, -4), 8) } }, async (p) => {
    let s = await text(p, 'main'); assert(/Paused habits \(2\) · through Nov 21/.test(s), `P1 folded on Today, with the last day: ${s.slice(-160)}`);
    assert(!/Read/.test(s) && /Walk/.test(s), 'P2 only the habits that go on are on the list');
    await p.locator('.paused-section .collapse-btn').click(); await settle(p); await shot(p, 'p1'); s = await text(p, '.paused-section'); assert(/Read/.test(s) && /Water/.test(s), 'P3 open, both are there');
    assert(await p.evaluate(async () => { const L = await import('./js/logic.js'), T = await import('./js/store.js'), st = T.getState(); return st.habits.map((h) => L.streaks(st, h).current).join(); }) === '17,20,17', 'P4 the streaks wait');
    await p.locator('.paused-section .habit-check, .paused-section [role="checkbox"], .paused-section .check').first().click(); await settle(p);
    assert((await stored(p)).logs.h1[TODAY] === 1, 'P5 one checked off anyway counts');
    await go(p, '#habit/h3'); s = await text(p, 'main'); assert(/Paused through Nov 21/.test(s) && /Paused while away\. It doesn’t count against you/.test(s), `P6 the habit’s page says so: ${s.slice(0, 260)}`);
    assert(await p.locator('.mini-cal .mc-day.paused').count() === 7, `P7 its paused days are marked: ${await p.locator('.mini-cal .mc-day.paused').count()}`); await shot(p, 'p7');
    await guide(p); await pick(p, 'What’s on the schedule'); s = await text(p, '.gd'); assert(!/Water/.test(s) && /Walk/.test(s) && /Paused habits/.test(s), `P8 the Guide’s list leaves them out: ${s}`);
    await pick(p, 'Paused habits'); s = await text(p, '.gd'); assert(/Water/.test(s), `P9 and shows them on their own card: ${s}`); await shot(p, 'p9');
  });

  // ===== the Repeat field =====
  for (const [width, height] of [[390, 844], [320, 640]]) await run({}, async (p) => {
    const rows = () => text(p, '.sheet-root.open .recur-field');
    await app(p, `F.openTaskForm(null, { title: 'Pay dues', date: '2026-12-08' });`); await settle(p);
    assert(await repeatOf(p) === 'Never' && await p.locator('#task-ends-on').isHidden(), `R1 ${width}: starts at Never`);
    await setRepeat(p, 'monthly'); assert(/On the 8th On the 2nd Tuesday Next: Fri, Jan 8 · Mon, Feb 8 · Mon, Mar 8/.test(await rows()), `R2 ${width}: monthly names both: ${await rows()}`);
    await setRepeat(p, 'nthDay'); assert(/Next: Tue, Jan 12 · Tue, Feb 9 · Tue, Mar 9/.test(await rows()), `R3 ${width}: the 2nd Tuesday: ${await rows()}`);
    assert(await wide(p, '.sheet-root.open .sheet') === '', `R4 ${width}: nothing runs off the side: ${await wide(p, '.sheet-root.open .sheet')}`); await field(p).scrollIntoViewIfNeeded(); await shot(p, `r3-${width}`);
    await p.getByLabel('Date', { exact: true }).fill('2026-12-29'); await settle(p); assert(/On the 29th On the last Tuesday/.test(await rows()) && await repeatOf(p) === 'Monthly > On the last Tuesday', `R5 ${width}: a 5th Tuesday is the last one: ${await rows()}`);
    await p.getByLabel('Date', { exact: true }).fill('2026-12-22'); await settle(p); assert(/On the 22nd On the 4th Tuesday/.test(await rows()) && !/last/.test(await rows()), `R6 ${width}: Dec 22 isn’t the last: ${await rows()}`);
    await p.getByLabel('Date', { exact: true }).fill('2027-01-27'); await settle(p); assert(/The 27th 4th Wednesday Last Wednesday/.test(await rows()), `R7 ${width}: three choices in the last week: ${await rows()}`); assert(await wide(p, '.sheet-root.open .sheet') === '', `R8 ${width}: they fit`); await shot(p, `r7-${width}`);
    await setRepeat(p, 'lastDay'); await add(p); const t = (await stored(p)).tasks[0]; assert(t.recur.type === 'nthDay' && t.recur.nth === -1 && t.date === '2027-01-27', `R9 ${width}: saved: ${JSON.stringify(t.recur)}`);
    await app(p, `F.openTaskForm(T.getState().tasks[0]);`); await settle(p); assert(await repeatOf(p) === 'Monthly > Last Wednesday', `R10 ${width}: and shown again: ${await repeatOf(p)}`);
    await setRepeat(p, 'yearly'); assert(/Every year on Jan 27 Next: Jan 27, 2028/.test(await rows()), `R11 ${width}: yearly: ${await rows()}`);
    await p.locator('#task-ends-on').fill('2027-12-31'); await p.locator('#task-ends-on').dispatchEvent('change'); await settle(p); assert(/Last one: Wed, Jan 27/.test(await text(p, '.sheet-root.open .task-end')), 'R12 the end date knows it'); await add(p);
    const y = (await stored(p)).tasks[0]; assert(y.recur.type === 'yearly' && !('nth' in y.recur), `R13 ${width}: saved: ${JSON.stringify(y.recur)}`);
  }, { width, height });
  await run({ tasks: [task('t1', 'Clean the gutters', { date: '2026-10-13' })] }, async (p) => {
    const date = () => p.getByLabel('Date', { exact: true }).inputValue();
    await app(p, `F.openTaskForm(T.getState().tasks[0]);`); await settle(p);
    await setRepeat(p, 'nthDay'); assert(await date() === '2026-12-08' && /2nd Tuesday/.test(await repeatOf(p)), `R14 an old one-time task made to repeat starts on its next one: ${await date()}, ${await repeatOf(p)}`);
    await setRepeat(p, 'yearly'); assert(await date() === '2027-10-13', `R15 yearly, too: ${await date()}`); await setRepeat(p, 'none'); assert(await date() === '2026-10-13', 'R16 Never: its own date again');
  });
  await run({ tasks: [task('t1', 'Trash', { date: D(-7), recur: { type: 'interval', days: [], interval: 3 } })] }, async (p) => {
    await app(p, `F.openTaskForm(T.getState().tasks[0]);`); await settle(p); const s = p.locator('.sheet-root.open'); await s.locator('[aria-label="Close"]').click(); await settle(p);
    assert(await p.locator('.sheet-root.open').count() === 0, 'R17 opened and closed with nothing changed: no question'); assert((await stored(p)).tasks[0].recur.interval === 3, 'R18 as it was');
  });

  // ===== last done =====
  const filter = task('t1', 'Change the filter', { date: D(-60), recur: { type: 'interval', days: [], interval: 20 }, doneDates: on([-60, -40]) });
  const late = task('late-t1-x', 'Change the filter', { date: D(-17), done: true, lateOf: { id: 't1', date: D(-20) } });
  await run({ tasks: [filter, late, task('t2', 'New one', { recur: { type: 'daily', days: [], interval: 2 } }), task('t3', 'Once')] }, async (p) => {
    await p.locator('.task[data-id="t1"] .task-main').click(); await settle(p); let s = await text(p, '.sheet-root.open .tv-last');
    assert(s === 'LAST DONE Nov 1, 17 days ago Oct 9, 40 days ago Sep 19, 60 days ago', `L1 the last three, a late one on the day it was done: ${s}`); await shot(p, 'l1'); await close(p);
    for (const id of ['t2', 't3']) { await p.locator(`.task[data-id="${id}"] .task-main`).click(); await settle(p); assert(await p.locator('.sheet-root.open .tv-last').count() === 0, `L2 ${id}: never done or no repeat, so nothing`); await close(p); }
    for (const look of process.env.SHOTS ? LOOKS : ['fields']) { await guide(p, look); await p.locator('.gd-glass').click(); await settle(p); await p.keyboard.type('filter'); await settle(p); await pick(p, 'Change the filter'); s = await text(p, '.gd'); assert(/Last done Nov 1, 17 days ago/.test(s), `L3 ${look}: on the Guide’s card: ${s}`); await shot(p, `l3-${look}`); }
  });

  // ===== Find =====
  const many = Array.from({ length: 30 }, (_, i) => task(`m${i}`, `Milk run ${i}`, { date: D(-40 + i), done: true }));
  const items = { tasks: [task('t1', 'Water the plants', { date: D(-8), recur: { type: 'interval', days: [], interval: 4 }, doneDates: on([-4]) }), task('t2', 'Pay the water bill', { date: D(9) }), task('t3', 'Call the plumber', { date: D(5), notes: 'Ask about the water heater and the slow drain' }), task('t4', 'Flush the water tank', { date: D(-200), done: true }), ...many],
    habits: [habit('h1', 'Drink water', { goal: { type: 'count', target: 8, unit: 'cups' } }), habit('h2', 'Water walk', { archived: true, archivedOn: D(-3) })] };
  await run(items, async (p) => {
    const rows = () => p.evaluate(() => [...document.querySelectorAll('.sheet-root.open .find-out > *')].map((e) => e.innerText.replace(/\s+/g, ' ').trim()));
    await p.locator('.today-head [aria-label="Find"]').click(); await settle(p);
    assert(await p.evaluate(() => document.activeElement?.getAttribute('aria-label')) === 'What to find', 'F1 ready to type'); await p.keyboard.type('water'); await settle(p);
    const r = await rows(); console.log('   ' + r.join(' / ')); await shot(p, 'f1');
    assert(r[0] === 'Tasks' && /Water the plants Today · last done Nov 14/.test(r[1]) && /Pay the water bill Fri, Nov 27/.test(r[2]) && /Call the plumber Mon, Nov 23 Note: Ask about the water heater/.test(r[3]) && r[4] === 'Habits' && /Drink water Every day$/.test(r[5]) && /Water walk Every day · archived/.test(r[6]) && r[7] === 'Finished' && /Flush the water tank Done May 2$/.test(r[8]) && r.length === 9, 'F2 each thing once, in three groups');
    await p.locator('.find-row', { hasText: 'Pay the water bill' }).click(); await settle(p); assert(await text(p, '.sheet-root.open .sheet-title') === 'Pay the water bill', 'F3 a tap opens its card');
    await p.locator('.sheet-root.open .tv-done').last().click(); await settle(p); await close(p); assert(/Finished/.test((await rows()).join()) && /Pay the water bill Done/.test((await rows()).join()), `F4 back on the list, it is up to date: ${(await rows()).join(' / ')}`);
    await p.locator('.find-row', { hasText: 'Flush the water tank' }).click(); await settle(p); assert(await text(p, '.sheet-root.open .sheet-title') === 'Flush the water tank', 'F5 a finished one opens, too'); await close(p);
    await p.locator('.find-box input').fill('zebra'); await settle(p); assert(/Nothing has “zebra”/.test((await rows()).join()), 'F6 says when there is nothing');
    await p.locator('.find-box input').fill('drink'); await settle(p); await p.locator('.find-row').click(); await settle(p); assert(await p.evaluate(() => location.hash) === '#habit/h1' && await p.locator('.sheet-root.open').count() === 0, 'F7 a habit opens its page');
  });
  for (const look of LOOKS) await run(items, async (p) => {
    await guide(p, look); assert(await wide(p, '.gd-top') === '', `F8 ${look}: the top row fits: ${await wide(p, '.gd-top')}`); await shot(p, `g0-${look}`);
    await p.locator('.gd-glass').click(); assert(await p.evaluate(() => document.activeElement?.getAttribute('aria-label')) === 'What to find', `F9 ${look}: ready to type right after the tap`);
    await p.waitForTimeout(900); await p.keyboard.type('wat'); await settle(p); await app(p, `T.update((s) => { s.tasks.push(a); });`, task('t9', 'Water softener', { date: D(3) })); await p.waitForTimeout(300); await p.keyboard.type('er'); await settle(p);
    const s = await text(p, '.gd-find'); assert(/Water softener/.test(s) && await p.locator('.gd .find-box input').inputValue() === 'water', `F10 ${look}: a change meanwhile doesn’t stop the typing: ${await p.locator('.gd .find-box input').inputValue()}`); await shot(p, `g1-${look}`);
    assert(/Water the plants Today · last done Nov 14/.test(s) && /Flush the water tank Done May 2/.test(s), `F11 ${look}: the same rows: ${s}`);
    await pick(p, 'Water the plants'); assert(/Edit it/.test(await text(p, '.gd')) && /Last done Nov 14, 4 days ago/.test(await text(p, '.gd')), `F12 ${look}: its card`);
    await p.locator('.gd-tab', { hasText: 'Find' }).click(); await p.waitForTimeout(1200); assert(await p.locator('.gd .find-box input').inputValue() === 'water', `F13 ${look}: back on Find, the word is still there`);
    await pick(p, 'Pay the water bill'); assert(/It’s already done/.test(await text(p, '.gd')), `F14 ${look}: one on a later day`); await p.locator('.gd-tab', { hasText: 'Find' }).click(); await p.waitForTimeout(1200);
    await pick(p, 'Water walk'); assert(/Bring it back/.test(await text(p, '.gd')), `F15 ${look}: an archived habit`);
    if (look === 'fields') { await p.locator('.gd-glass').click(); await p.waitForTimeout(900); await p.keyboard.type('milk'); await settle(p); await pick(p, 'Show more'); assert(await p.locator('.gd-find .gd-row:not(.gd-more)').count() === 30, `F16 all 30: ${await p.locator('.gd-find .gd-row:not(.gd-more)').count()}`); }
  });
  for (const width of [320, 360, 402, 430]) await run({ ...items, tasks: [...items.tasks, task('o1', 'Overdue thing', { date: D(-2) })] }, async (p) => {
    const cut = await p.evaluate(() => { const e = document.querySelector('.today-head .app-title'); return e.scrollWidth > e.clientWidth + 1; });
    assert(!cut && await wide(p, '.today-head') === '', `F17 ${width}: the date isn’t cut off: ${await text(p, '.today-head .app-title')}`); await shot(p, `w-${width}`);
    await p.click('.today-head [aria-label="Next day"]'); await settle(p); assert(!await p.evaluate(() => { const e = document.querySelector('.today-head .app-title'); return e.scrollWidth > e.clientWidth + 1; }), `F17b ${width}: nor on another day, beside Today`); await shot(p, `wn-${width}`);
    await guide(p); const o = await p.evaluate(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return r('.gd-date').left - (document.querySelector('.gd-needs') ? r('.gd-needs').right : r('.gd-home').right); });
    assert(await wide(p, '.gd-top') === '' && o >= -8, `F18 ${width}: nor is anything in the Guide’s top row: ${o}`); await shot(p, `gw-${width}`);
  }, { width });
  await browser.close(); finish('t179');
})().catch((e) => { console.log('FAIL: ' + e.stack); process.exit(1); });
