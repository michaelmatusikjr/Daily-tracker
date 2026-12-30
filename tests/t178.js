// 4.31.1, one person: a typed number is saved as typed or the form says what is allowed; Undo brings a missed mark back; a backup that is
// added, or a profile combined, keeps the parts of a changed repeat together. SHOTS=dir saves pictures.
const { chromium, TODAY, assert, task, habit, base, open, stored, go, finish } = require('./h118.js');
const shot = (p, n) => process.env.SHOTS && p.screenshot({ path: `${process.env.SHOTS}/${n}.png` });
const app = (p, src, a) => p.evaluate(async ([s, x]) => { const T = await import('./js/store.js'), L = await import('./js/logic.js'), A = await import('./js/actions.js'), F = await import('./js/forms.js'), V = await import('./js/taskView.js'), E = await import('./js/taskEdit.js'), C = await import('./js/combine.js'), P = await import('./js/counterPad.js'); return new Function('T', 'L', 'A', 'F', 'V', 'E', 'C', 'P', 'a', `return (async () => {${s}})()`)(T, L, A, F, V, E, C, P, x); }, [src, a]);
const settle = (p) => p.waitForTimeout(500);
const button = (p, t) => p.locator('button:visible', { hasText: t }).last();
const sheet = (p) => p.evaluate(() => [...document.querySelectorAll('.sheet-root.open')].at(-1)?.innerText.replace(/\s+/g, ' ') ?? '');
const eq = (a, b, m) => assert(a === b, `${m}${a === b ? '' : `: ${a} (wanted ${b})`}`);
const DAILY = { type: 'daily', days: [], interval: 2 };

(async () => {
  const browser = await chromium.launch();
  const run = async (o, fn, hash) => { const { ctx, p } = await open(browser, { data: base(o), hash }); await fn(p, ctx); await ctx.close(); };

  // ===== F7: numbers =====
  await run({ tasks: [task('t3', 'Every third', { date: '2026-11-15', recur: { type: 'interval', days: [], interval: 3 } })], habits: [habit('h2', 'Water', { goal: { type: 'count', target: 8, unit: 'glasses' } })] }, async (p) => {
    const last = async () => (await stored(p)).tasks.at(-1);
    const every = async (n) => { await app(p, `F.openTaskForm(null, { title: 'Pill ' + a, date: '${TODAY}', recur: { type: 'interval', days: [], interval: 2 } });`, n); await settle(p); await p.locator('[aria-label="Repeat every N days"]').fill(n); await button(p, /^(Save|Add task)$/).click(); await settle(p); return sheet(p); };
    for (const n of ['0', '-3', '2.5', '400', '']) { const t = await every(n), count = (await stored(p)).tasks.length; assert(/whole number from 1 to 365/.test(t) && count === 1, `F7 every “${n}” days: the form stays and says why: ${t.slice(0, 80)}`); if (n === '400') await shot(p, 'f7-days'); await app(p, `document.querySelector('.sheet-root.open .sheet-close, .sheet-root.open [aria-label="Close"]')?.click();`); await settle(p); if (/Keep editing|Discard/.test(await sheet(p))) { await button(p, /Discard|Don.t save|Throw/).click().catch(() => {}); await settle(p); } await p.reload(); await p.waitForTimeout(700); }
    eq(await every('1'), '', 'F7 every 1 days is saved'); eq((await last()).recur.type, 'daily', 'F7 as every day'); assert((await app(p, `return [0, 1, 2].map((i) => L.occursOn(T.getState().tasks.at(-1), ['2026-11-18', '2026-11-19', '2026-11-20'][i])).join();`)) === 'true,true,true', 'F7 and it is due each day');
    await every('365'); eq((await last()).recur.interval, 365, 'F7 365 is kept'); await every('3'); eq((await last()).recur.interval, 3, 'F7 3 is kept');
    await app(p, `F.openTaskForm(T.getState().tasks[0]);`); await settle(p); await p.locator('[aria-label="Repeat every N days"]').fill('0'); await button(p, /^Save$/).click(); await settle(p); assert(/whole number/.test(await sheet(p)) && (await stored(p)).tasks[0].recur.interval === 3, 'F7 editing says so, too, and keeps 3'); await p.reload(); await p.waitForTimeout(700);
    const goal = async (n) => { await app(p, `F.openHabitForm(T.getState().habits.find((x) => x.id === 'h2'));`); await settle(p); await p.locator('[aria-label="Daily target"]').fill(n); await button(p, /^Save$/).click(); await settle(p); const t = await sheet(p), v = (await stored(p)).habits[0].goal.target; return [t, v]; };
    for (const n of ['2.5', '0', '-1', '', '100000']) { const [t, v] = await goal(n); assert(/whole number from 1 to 99,999/.test(t) && v === 8, `F7 a goal of “${n}”: the form stays and says why (${v})`); if (n === '2.5') await shot(p, 'f7-goal'); await p.reload(); await p.waitForTimeout(700); }
    const [t, v] = await goal('12'); assert(t === '' && v === 12, 'F7 12 is kept');
    await app(p, `P.askCount({ name: 'Steps', n: 0, target: 8000 }, (n) => { window.said = n; });`); await settle(p); await p.locator('[aria-label="How many"]').fill('2.5'); await button(p, /^Save$/).click(); await settle(p); assert(/whole number/.test(await sheet(p)) && (await p.evaluate(() => window.said)) === undefined, 'F7 a typed count says so, too');
    await p.locator('[aria-label="How many"]').fill('250'); await button(p, /^Save$/).click(); await settle(p); eq(await p.evaluate(() => window.said), 250, 'F7 and takes 250');
  });

  // ===== F8: Undo and a missed mark =====
  const NOW = [task('a', 'Call the bank', { missedDates: { [TODAY]: true } }), task('b', 'Stretch', { date: '2026-11-10', recur: DAILY, missedDates: { [TODAY]: true, '2026-11-12': true } }), task('c', 'Post letter', { date: '2026-11-16', missedDates: { '2026-11-16': true } }), task('z', 'Something else')];
  await run({ tasks: NOW, habits: [habit('h1', 'Read', { missed: { [TODAY]: true } })] }, async (p) => {
    const flags = async (id) => { const x = (await stored(p)).tasks.find((t) => t.id === id); return JSON.stringify([!!x.done, !!x.doneDates?.[TODAY], x.missedDates ? Object.keys(x.missedDates).sort() : null]); };
    for (const id of ['a', 'b']) { const was = await flags(id);
      await app(p, `V.openTaskView(a[0], a[1]);`, [id, TODAY]); await settle(p); await p.locator('.tv-done').click(); await settle(p); assert((await flags(id)) !== was, `F8 ${id}: done`); if (id === 'a') await shot(p, 'f8-done');
      await p.locator('#toasts button', { hasText: 'Undo' }).last().click(); await settle(p); eq(await flags(id), was, `F8 ${id}: Undo marks it missed again`); if (id === 'a') await shot(p, 'f8'); await p.reload(); await p.waitForTimeout(700); }
    // From a notice: the banner's own Undo.
    const was = await flags('a'); await app(p, `V.openTaskView('a', '${TODAY}', { fromNotification: true });`); await settle(p); await p.locator('.tv-done').click(); await settle(p); await p.locator('.tv-undo').click(); await settle(p); eq(await flags('a'), was, 'F8 the page’s own Undo, too');
    // Not missed before: Undo leaves it open. Marked not done later: open, as before.
    await app(p, `A.toggleTask('z', '${TODAY}');`); await settle(p); await app(p, `A.undoDone('z', '${TODAY}');`); await settle(p); eq(await flags('z'), '[false,false,null]', 'F8 one that wasn’t missed is just open again');
    await p.reload(); await p.waitForTimeout(700); await app(p, `A.toggleTask('a', '${TODAY}'); A.toggleTask('a', '${TODAY}');`); await settle(p); eq(await flags('a'), '[false,false,null]', 'F8 “Mark not done” leaves it open');
    // An earlier day asks when.
    await app(p, `A.finishTask('c', '2026-11-16', { day: '2026-11-18', at: null });`); await settle(p); await p.locator('#toasts button', { hasText: 'Undo' }).last().click(); await settle(p); eq(JSON.stringify((await stored(p)).tasks.find((t) => t.id === 'c').missedDates), '{"2026-11-16":true}', 'F8 an earlier day: missed again');
    await app(p, `const G = await import('./js/guide/act.js'); await G.markDone({ own: true, kind: 'habit', id: 'h1', k: '${TODAY}', item: T.getState().habits[0], title: 'Read', target: 1 });`); await settle(p); await p.locator('#toasts button', { hasText: 'Undo' }).last().click(); await settle(p);
    eq(JSON.stringify([(await stored(p)).habits[0].missed, (await stored(p)).logs.h1 || {}]), JSON.stringify([{ [TODAY]: true }, {}]), 'F8 the Guide, a habit: missed again');
  });

  // ===== F9: a backup keeps a changed repeat together =====
  await run({ tasks: [task('v', 'Vitamins', { date: '2026-11-08', recur: DAILY, doneDates: { '2026-11-09': true, '2026-11-10': true } })] }, async (p) => {
    await app(p, `const t = T.getState().tasks[0]; T.update((s) => E.editTask(s, 'v', { ...t, recur: { type: 'interval', days: [], interval: 3 } }, { today: '${TODAY}', now: 5, newId: 'v-old', keep: true }));`); await settle(p);
    await app(p, `T.update((s) => E.editTask(s, 'v', { ...s.tasks.find((t) => t.id === 'v'), recur: { type: 'weekly', days: [1], interval: 2 } }, { today: '2026-11-25', now: 6, newId: 'v-mid', keep: true }));`); await settle(p);
    eq(await app(p, `const s = T.getState().tasks; return E.halvesOf(s, s[0]).length;`), 3, 'F9 three parts before'); const file = JSON.stringify(await app(p, 'return T.exportPayload();'));
    await run({ tasks: [task('x', 'Other phone')] }, async (q) => {
      await go(q, '#settings/data'); await q.setInputFiles('input[type=file]', { name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(file.replaceAll('"p"', '"other"')) }); await q.waitForTimeout(800); await button(q, 'Add to my data').click(); await q.waitForTimeout(800);
      const parts = () => app(q, `const s = T.getState().tasks.filter((t) => t.title === 'Vitamins'); return [s.length, s.length && E.halvesOf(T.getState().tasks, s[0]).length].join();`); eq(await parts(), '3,3', 'F9 added to another phone: still one task in three parts');
      await go(q, '#today'); app(q, `const s = T.getState().tasks.filter((t) => t.title === 'Vitamins'); const R = await import('./js/repeatDelete.js'); void R; A.deleteTask(E.latestHalf(s).id, '2026-11-30');`).catch(() => {}); await q.waitForTimeout(800); await shot(q, 'f9-ask'); await button(q, /whole series/i).click(); await q.waitForTimeout(700); eq((await parts()).split(',')[0], '0', 'F9 “The whole series” takes all three'); await shot(q, 'f9');
      await q.locator('#toasts button', { hasText: 'Undo' }).last().click(); await q.waitForTimeout(600); eq(await parts(), '3,3', 'F9 and Undo brings all three back');
    });
    const c = await app(p, `const d = T.getState(), r = C.planCombine({ target: { pid: 'T1', meta: { name: 'One' }, data: T.defaultState() }, sources: [{ pid: 'S1', meta: { name: 'Two' }, data: d }], settingsFrom: 'T1' }), s = r.data.tasks.filter((t) => t.title === 'Vitamins');
      const live = C.redirectValue('S1', r.markers.S1, 'S1/task/v', d.tasks.find((t) => t.id === 'v')); return [s.length, new Set(s.map((t) => t.series || t.id)).size, s.find((t) => t.id === live.id) ? (live.series || live.id) === (s[0].series || s[0].id) : 'gone'].join();`); eq(c, '3,1,true', 'F9 two profiles combined: the same, and a later change from the old one keeps the link');
  });
  await browser.close(); finish('t178');
})().catch((e) => { console.log('FAIL: crashed: ' + e.stack); process.exit(1); });
