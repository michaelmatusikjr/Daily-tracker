// 1.32.0: #123 habit drag handles (Anytime only), #124 Bible plan offer on first completion, #125 first-run preferences (nothing preselected),
// #126 accent colours, #128 colour sheet, #129 no task priority (data included), #131 Erase this device, #132 friends list needs sign-in. Phone size.
const { chromium, assert, habit, task, base, open, stored, go, errs, TODAY } = require('./h118.js');
const URL = 'http://127.0.0.1:8080/';

(async () => {
  const browser = await chromium.launch();

  // ===== A. #129 priority is gone, data included =====
  {
    const old = base({ version: 15, tasks: [task('t1', 'Old flagged', { priority: 3 }), task('t2', 'Plain')] });
    const { ctx, p } = await open(browser, { data: old });
    const s = await stored(p);
    assert(s.version === 26 && s.tasks.length === 2 && s.tasks.every((t) => !('priority' in t)), 'A1 the migration strips priority from every task: ' + JSON.stringify(s.tasks.map((t) => Object.keys(t).includes('priority'))));
    const imp = await p.evaluate(async () => { const S = await import('./js/store.js'); const r = S.validateImport({ version: 15, tasks: [{ id: 'x', title: 'Imp', priority: 2 }], habits: [] }); return Object.keys(r.data.tasks[0]).includes('priority'); });
    assert(imp === false, 'A2 an import from an older version drops priority');
    const syn = await p.evaluate(async () => { const S = await import('./js/store.js'); return Object.keys(S.migrate({ version: 15, tasks: [{ id: 'y', title: 'Rec', priority: 1 }] }).tasks[0]).includes('priority'); });
    assert(syn === false, 'A3 a synced record from an older version drops priority');
    await p.click('.fab'); await p.waitForTimeout(400);
    assert(!/!!/.test(await p.textContent('.sheet-root.open')), 'A4 quick add has no “!!” hint');
    await p.fill('.sheet-root.open input', 'Pay rent !! tomorrow'); await p.waitForTimeout(200);
    assert(await p.locator('.sheet-root.open .pchip:has(svg)').count() >= 0 && !/High|Medium|Low/.test(await p.textContent('.sheet-root.open .qa-preview, .sheet-root.open')), 'A5 “!!” sets nothing');
    await p.keyboard.press('Escape'); await p.waitForTimeout(300);
    await p.evaluate(async () => (await import('./js/forms.js')).openTaskForm?.(null));
    await p.waitForTimeout(400);
    assert(await p.locator('.sheet-root.open :text("Priority")').count() === 0, 'A6 the task form has no Priority field');
    await ctx.close();
  }

  // ===== B. #123 drag handles on Anytime habits only; #124 Bible plan offer =====
  {
    const hs = [habit('h1', 'Timed one', { target: '20:00', order: 1 }), habit('h2', 'Anytime A', { order: 2 }), habit('h3', 'Anytime B', { order: 3 })];
    const { ctx, p } = await open(browser, { data: base({ habits: hs }), hash: '#habits' });
    assert(await p.locator('button:has-text("Reorder")').count() === 0, 'B1 no Reorder button on Habits');
    assert(await p.locator('.habit-card .drag-handle').count() === 3, 'B2 (2.5.5) a handle on every habit, timed ones too');
    await p.locator('.habit-card[data-id="h2"] .drag-handle').focus();
    await p.keyboard.press('ArrowDown'); await p.waitForTimeout(400);
    const o = (await stored(p)).habits.sort((a, b) => a.order - b.order).map((x) => x.id);
    assert(o.join() === 'h1,h3,h2', 'B3 keyboard reorder moves Anytime B above Anytime A: ' + o);
    // drag the timed habit to the bottom with a finger-style pointer drag
    const hd = await p.locator('.habit-card[data-id="h1"] .drag-handle').boundingBox(), last = await p.locator('.habit-card[data-id="h2"]').boundingBox();
    await p.mouse.move(hd.x + hd.width / 2, hd.y + hd.height / 2); await p.mouse.down();
    await p.mouse.move(hd.x + hd.width / 2, hd.y + 20, { steps: 4 }); await p.mouse.move(hd.x + hd.width / 2, last.y + last.height - 4, { steps: 10 });
    await p.mouse.up(); await p.waitForTimeout(400);
    const o2 = (await stored(p)).habits.sort((a, b) => a.order - b.order).map((x) => x.id);
    assert(o2.join() === 'h3,h2,h1', 'B3b dragging moves a timed habit too: ' + o2);
    await ctx.close();
  }
  {
    const { ctx, p } = await open(browser, { data: base(), hash: '#habits' });
    await p.evaluate(async () => { (await import('./js/forms.js')).openHabitForm(null); }); await p.waitForTimeout(400);
    await p.fill('.sheet-root.open input[type=text]', 'Read Bible'); await p.click('.sheet-root.open .btn.primary:has-text("Create habit")'); await p.waitForTimeout(900);
    assert(await p.locator('.sheet.bible-setup').count() === 0 && (await stored(p)).habits[0].planOffer === true, 'C1 creating a Bible habit no longer opens the plan sheet');
    const id = (await stored(p)).habits[0].id;
    await p.evaluate(async (i) => (await import('./js/actions.js')).bumpHabit(i, new Date().toISOString() && (await import('./js/dates.js')).todayKey(), 1), id);
    await p.waitForTimeout(1300);
    assert(await p.locator('.sheet.bible-setup').count() === 1, 'C2 the first completion offers the reading plan');
    await p.keyboard.press('Escape'); await p.waitForTimeout(500);
    assert(!(await stored(p)).habits[0].planOffer, 'C3 asked once: the flag is gone after the answer');
    await p.evaluate(async (i) => { const A = await import('./js/actions.js'); const D = await import('./js/dates.js'); A.bumpHabit(i, D.todayKey(), 1); A.bumpHabit(i, D.todayKey(), 1); }, id);
    await p.waitForTimeout(1300);
    assert(await p.locator('.sheet.bible-setup').count() === 0, 'C4 never asked again');
    await ctx.close();
  }

  // ===== D. #125 first-run preferences =====
  {
    const mk = async () => {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
      await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
      await ctx.addInitScript(() => localStorage.setItem('dailyTracker:firstRunTest', '1'));
      const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
      await p.goto(URL); await p.waitForTimeout(800);
      await p.click('#ob-device-only'); await p.waitForTimeout(500); await p.click('.sheet-root.open .btn.primary'); await p.waitForTimeout(700);
      return { ctx, p };
    };
    const { ctx, p } = await mk();
    for (const step of ['reminders', 'workouts', 'week', 'look']) {
      assert(await p.getAttribute('.ob-firstrun', 'data-step') === step, 'D0 step ' + step);
      assert(await p.locator('.ob-firstrun [aria-checked="true"]').count() === 0, `D1 nothing is selected on the ${step} step`);
      assert(/preferences/i.test(await p.textContent('.ob-firstrun .fr-intro')), `D2 the ${step} step says these are your preferences`);
      if (step === 'week') {
        const labels = await p.locator('.ob-firstrun .segmented button').allTextContents();
        assert(labels.join() === 'Sunday,Monday', 'D3 Sunday is on the left: ' + labels);
      }
      if (step !== 'look') await p.click('#fr-next'); await p.waitForTimeout(250);
    }
    await p.click('.ob-firstrun .swatch[aria-label="Cyan"]');
    assert(await p.locator('.ob-firstrun .swatch[aria-checked="true"]').count() === 1, 'D4 a picked swatch shows as selected');
    await p.click('#fr-skip-all'); await p.waitForTimeout(600);
    const s = await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:' + JSON.parse(localStorage.getItem('dailyTracker:profiles')).activeId)));
    assert(s.settings.weekStart === 0 && s.settings.accent === 'cyan', 'D5 a skipped week start is Sunday; a picked accent is kept');
    await ctx.close();
  }

  // ===== E. #126 every accent applies; #128 colour sheet =====
  {
    const { ctx, p } = await open(browser, { data: base(), hash: '#settings/general' });
    const res = await p.evaluate(async () => {
      const { ACCENTS } = await import('./js/theme.js');
      const out = [];
      for (const a of ACCENTS) { document.documentElement.dataset.accent = a.id; out.push([a.id, getComputedStyle(document.documentElement).getPropertyValue('--accent-l').trim().toLowerCase(), getComputedStyle(document.documentElement).getPropertyValue('--accent-d').trim().toLowerCase()]); }
      return out;
    });
    const keys = new Set(res.map((r) => r[1] + r[2]));
    assert(keys.size === res.length, 'E1 every accent has its own colours: ' + JSON.stringify(res));
    const want = { cyan: '#0e7490', graphite: '#475569', violet: '#7c3aed' };
    assert(Object.entries(want).every(([id, c]) => res.find((r) => r[0] === id)[1] === c), 'E2 violet, cyan and graphite are not the default purple');
    await p.setViewportSize({ width: 320, height: 568 });
    await p.click('.swatch-custom'); await p.waitForTimeout(500);
    await p.fill('.sheet-root.open .color-hex', '#12ab34'); await p.waitForTimeout(200);
    const box = await p.locator('#color-done').boundingBox();
    assert(box && box.x >= 0 && box.x + box.width <= 320 && box.y + box.height <= 568, 'E3 Done fits at 320 px: ' + JSON.stringify(box));
    await p.click('#color-done'); await p.waitForTimeout(500);
    assert((await stored(p)).settings.accentCustom === '#12ab34', 'E4 typing a colour code and tapping Done saves it');
    await ctx.close();
  }

  // ===== F. #132 friends list needs a signed-in owner =====
  {
    const { ctx, p } = await open(browser, { data: base(), hash: '#settings/account' });
    await p.evaluate(() => localStorage.setItem('dailyTracker:pushConfig', JSON.stringify({ registerKey: 'secret-key' })));
    await go(p, '#settings/general'); await go(p, '#settings/advanced');
    assert(await p.locator('#friends-block').count() === 0, 'F1 signed out (even with a register key): no Friends list');
    await ctx.close();
  }

  // ===== G. #131 Erase this device =====
  {
    // Seed once only (window.name survives the reload): the shared helper would re-seed the profile after the erase.
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
    await ctx.addInitScript((d) => {
      if (window.name === 'seeded' || !location.protocol.startsWith('http')) return;
      localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p', profiles: [{ id: 'p', name: 'Mick', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
      localStorage.setItem('dailyTracker:data:p', d); localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}'); window.name = 'seeded';
    }, JSON.stringify(base({ tasks: [task('t1', 'Keep me')] })));
    const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    await p.goto(URL + '#settings/advanced'); await p.waitForTimeout(800);
    await p.evaluate(async () => (await import('./js/attachments.js')).fileIds()); // opens (and caches) the photo database, as the app does
    const p2 = await ctx.newPage(); await p2.goto(URL + '#today'); await p2.waitForTimeout(800); await p2.evaluate(() => { window.__still = 1; });
    await p.click('#erase-device'); await p.waitForTimeout(400);
    assert(/Export a backup first/.test(await p.textContent('.sheet-root.open')) && /tasks, habits, workouts and journal/.test(await p.textContent('.sheet-root.open')), 'G1 step one names what goes and offers an export');
    await p.click('.sheet-root.open button:has-text("Export a backup first")'); await p.waitForTimeout(800);
    assert(/Did the backup save\?/.test(await p.textContent('.sheet-root.open')), 'G1b after the export it asks whether the backup saved');
    await p.click('.sheet-root.open button:has-text("No, stop")'); await p.waitForTimeout(400);
    assert(await p.evaluate(() => !!localStorage.getItem('dailyTracker:data:p')), 'G1c “No, stop” erases nothing');
    await p.click('#erase-device'); await p.waitForTimeout(400);
    await p.click('.sheet-root.open button:has-text("Continue without a backup")'); await p.waitForTimeout(400);
    assert(/fresh install/.test(await p.textContent('.sheet-root.open')), 'G2 step two confirms');
    await Promise.all([p.waitForNavigation({ timeout: 15000 }).catch(() => {}), p.click('.sheet-root.open button:has-text("Erase this device")')]);
    await p.waitForTimeout(1500);
    const left = await p.evaluate(async () => ({ keys: Object.keys(localStorage).filter((k) => /^dailyTracker:data:p$/.test(k)).concat(/Mick/.test(localStorage.getItem('dailyTracker:profiles') || '') ? ['Mick'] : []), dbs: (await indexedDB.databases()).map((d) => d.name).filter((n) => /files|sync/.test(n)) }));
    assert(left.keys.length === 0 && left.dbs.length === 0, 'G3 profiles and databases are gone: ' + JSON.stringify(left));
    assert(await p.locator('#ob-device-only').count() === 1, 'G4 the app reloads into the fresh-install first screen');
    await p2.waitForTimeout(800);
    assert(await p2.evaluate(() => window.__still === undefined && !localStorage.getItem('dailyTracker:data:p')), 'G5 another open window reloads and does not write the erased data back');
    // A window frozen by an erase whose window died: overlay, nothing written, reload after the watchdog; a stale marker is cleared on load.
    const p3 = await ctx.newPage(); await p3.clock.install(); await p3.goto(URL + '#today'); await p3.waitForTimeout(800);
    await p3.evaluate(() => { window.__s = 1; });
    await p2.evaluate(() => localStorage.setItem('dailyTracker:erasing', 'start:' + Date.now())); await p3.waitForTimeout(500);
    assert(await p3.locator('.erasing-overlay').count() === 1, 'G6 another window shows the “Erasing this device in another window…” overlay');
    const before = await p3.evaluate(() => JSON.stringify(Object.keys(localStorage).filter((k) => k !== 'dailyTracker:erasing').sort()));
    await p3.evaluate(async () => { try { (await import('./js/store.js')).update((x) => { x.settings.theme = 'dark'; }); } catch { /* ignore */ } });
    assert(await p3.evaluate(() => !/"dark"/.test(Object.values(localStorage).join(''))), 'G7 a frozen window writes nothing');
    await p3.clock.fastForward(61000); await p3.waitForTimeout(1500);
    assert(await p3.evaluate(() => window.__s === undefined), 'G8 with no “done”, the watchdog reloads the window');
    await p2.evaluate(() => localStorage.setItem('dailyTracker:erasing', 'start:1'));
    const p4 = await ctx.newPage(); await p4.goto(URL + '#today'); await p4.waitForTimeout(800);
    assert(await p4.evaluate(() => localStorage.getItem('dailyTracker:erasing')) === null, 'G9 a stale start marker is cleared on load');
    await ctx.close();
  }

  await browser.close();
  if (errs.length) { console.log('ERRORS', errs); process.exitCode = 1; }
})();
