// 3.9.0 review release 3 (issues 6, 8, 19, 22, 24): menus, toasts and Stats tiles need real rendering, so a browser.
// Issue 16 is in t125 (it needs an account) and issue 17 in t114 (it needs a household).
const { chromium, assert, task, habit, base, open, go, finish } = require('./h118.js');
const daily = { type: 'daily', days: [], interval: 2 };
const startDelete = (p, id, k) => p.evaluate(([id, k]) => { import('./js/actions.js').then((A) => { window.__del = A.deleteTask(id, k); }); }, [id, k]).then(() => p.waitForTimeout(400));

(async () => {
  const browser = await chromium.launch();

  // ===== A: task details More menu (22), the dated delete choices and the Undo toast (8) =====
  {
    const data = base({ tasks: [task('t1', 'Water plants', { date: '2026-11-10', recur: daily }), task('t2', 'Call mom')] });
    const { ctx, p } = await open(browser, { data, hash: '#today' });
    await p.evaluate(async () => (await import('./js/taskView.js')).openTaskView('t2', '2026-11-18'));
    await p.waitForTimeout(500);
    await p.click('button[aria-label="More actions"]'); await p.waitForTimeout(300);
    const items = await p.$$eval('.menu-item span', (e) => e.map((x) => x.textContent.trim()));
    assert(items.length > 0 && !items.some((x) => /^(Edit|Mark done|Mark not done)$/.test(x)), 'A1 More in task details leaves out Edit and Mark done (already buttons there): ' + items.join(','));
    await p.keyboard.press('Escape'); await p.waitForTimeout(250);
    await p.keyboard.press('Escape'); await p.waitForTimeout(350);
    await startDelete(p, 't1', '2026-11-18');
    const labels = await p.$$eval('.sheet.dialog button', (e) => e.map((x) => x.textContent.trim()));
    assert(labels.includes('Just Wed, Nov 18') && labels.includes('Wed, Nov 18 and every one after'), 'A2 the choices name the date: ' + labels.join(' | '));
    await p.locator('.sheet.dialog button', { hasText: 'Just ' }).first().click(); await p.waitForTimeout(600);
    const t = await p.evaluate(() => { const el = document.querySelector('.toast-action:last-child')?.closest('.toast'); const r = el?.getBoundingClientRect(); return r && { top: r.top, bottom: r.bottom, h: innerHeight, text: el.textContent }; });
    assert(t && /Removed from Nov 18/.test(t.text), 'A3 the toast says which day was removed: ' + (t && t.text));
    assert(t && t.top > t.h / 2 && t.bottom < t.h - 64, 'A4 the Undo toast sits low, above the tab bar, clear of the header: ' + JSON.stringify(t));
    await ctx.close();
  }

  // ===== B: Stats tiles and the Tasks card (6), the screen-reader label on All time (24) =====
  {
    const data = base({ habits: [habit('h1', 'Water'), habit('h2', 'Read', { order: 2 })], logs: { h1: { '2026-11-18': 1 } }, tasks: [task('t1', 'Pay bill')] });
    const { ctx, p } = await open(browser, { data, hash: '#stats' });
    const sub = (await p.textContent('#kpi-habits .stat-sub').catch(() => '')).trim();
    assert(/^\d+ of \d+ due so far$/.test(sub), 'B1 the Habits tile says how many were due so far: ' + sub);
    assert(/Still to do today\s*1/.test(await p.textContent('#st-line-open').catch(() => '')), 'B2 the Tasks card counts what is still to do today');
    await p.click('#st-per-btn'); await p.waitForTimeout(350); await p.click('#st-per-all'); await p.waitForTimeout(400);
    const lbl = await p.getAttribute('#pulse-kpis', 'aria-label');
    assert(lbl === 'Summary', 'B3 All time no longer reads "Compared with null": ' + lbl);
    await ctx.close();
  }
  {
    const { ctx, p } = await open(browser, { data: base(), hash: '#stats' });
    assert(/No tasks were due in this period yet\./.test(await p.textContent('#pulse-tasks')), 'B4 an empty Tasks card says no tasks were due yet');
    await ctx.close();
  }

  // ===== C: the Account sheet offers a backup when nothing is signed in (19) =====
  {
    const { ctx, p } = await open(browser, { data: base(), hash: '#today' });
    await p.click('.avatar-btn'); await p.waitForTimeout(400);
    const box = await p.textContent('#acct-backup').catch(() => '');
    const btn = (await p.textContent('#acct-backup-btn').catch(() => '')).trim();
    assert(/saved only on this phone/.test(box) && /^Back up( or sign in)?$/.test(btn), 'C1 the Account sheet explains the risk and offers: ' + btn);
    await p.click('#acct-backup-btn'); await p.waitForTimeout(600);
    assert(/^#settings\/(account|data)/.test(await p.evaluate(() => location.hash)), 'C2 the button opens the right Settings page');
    await ctx.close();
  }

  await browser.close();
  finish('t128');
})().catch((e) => { console.log('FAIL: ' + (e.stack || e)); process.exit(1); });
