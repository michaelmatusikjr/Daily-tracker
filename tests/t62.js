// v1.23.0 Release 4: #51 Settings categories + info popups, #55 delete a profile, #69 first screen + backup nudge, #68 household removed,
// #77 no scroll bar, #78 counter pad taps, #79 calendar timing, #80 collapsed "Missed and completed", #81/#82 colour picker + habit custom colour.
// Phone size. SHOTS=<dir> saves screenshots.
const { chromium, assert, task, habit, base, open, stored, go, hold, finish, errs, URL } = require('./h118.js');
const fs = require('fs');
const SHOTS = process.env.SHOTS || '';
const shot = (p, name) => (SHOTS ? p.screenshot({ path: `${SHOTS}/${name}.png` }) : null);
const seed = () => base({ tasks: [task('t1', 'Write report')], habits: [habit('h1', 'Floss', { emoji: '🦷' }), habit('hc', 'Water', { goal: { type: 'count', target: 8, unit: 'glasses' } })] });
const count = (p, sel) => p.locator(sel).count();

(async () => {
  const browser = await chromium.launch();

  // ===== 51: Settings home + categories =====
  {
    const { ctx, p } = await open(browser, { data: seed() });
    await go(p, '#settings');
    const cats = await p.$$eval('.set-home .set-cat', (e) => e.map((x) => x.dataset.cat));
    assert(cats.join() === 'general,today,reminders,weather,workouts,journal,data,advanced', 'A1 Settings home lists the categories (Account & sync only behind the avatar card): ' + cats.join());
    assert(await count(p, '#set-home-account') === 1 && /Mick/.test(await p.textContent('#set-home-account')), 'A2 account card at the top shows the profile');
    assert(await count(p, '.set-home .set-group') === 0 && /Daily Tracker 1\.38\.0/.test(await p.textContent('.set-version')), 'A3 no settings on the home, version line at the bottom');
    assert((await p.textContent('.page-title')) === 'Settings' && /Back to Today/.test(await p.getAttribute('.head-back', 'aria-label')), 'A4 home title and back to Today');
    await shot(p, 'r4-settings-home');
    await p.click('#set-home-account'); await p.waitForTimeout(500);
    assert((await p.evaluate(() => location.hash)) === '#settings/account' && await count(p, '#prof-add') === 1, 'A2b the avatar card opens Account & sync, with the profiles');
    await p.click('.head-back'); await p.waitForTimeout(500);
    await p.click('.set-cat[data-cat="reminders"]'); await p.waitForTimeout(500);
    assert((await p.evaluate(() => location.hash)) === '#settings/reminders' && (await p.textContent('.page-title')) === 'Reminders', 'A5 a category opens its page');
    assert(await count(p, '.switch[aria-label="Notifications"]') === 1 && await count(p, '.set-home') === 0, 'A6 Reminders page holds the notification switch');
    await p.click('.head-back'); await p.waitForTimeout(500);
    assert((await p.evaluate(() => location.hash)) === '#settings' && await count(p, '.set-home') === 1, 'A7 back returns to the list');
    // where things live
    const where = { general: ['.swatches[aria-label="Accent color"]', '#set-install', '#whatsnew-open'], today: ['.swipe-mock', '#set-habit-warn', 'input[aria-label="New category name"]'], weather: ['.segmented[aria-label="Temperature unit"]'], workouts: ['.segmented[aria-label="Weight unit"]', '#wh-block', '#rec-strength'], data: ['#set-storage', 'button:has-text("Export JSON")'], advanced: ['details.push-advanced', '#own-server-open'], account: ['.acct-block', '.acct-prof', '#prof-add'], journal: ['button.switch[aria-label="Track my sleep"]'] };
    for (const [c, sels] of Object.entries(where)) {
      await go(p, '#settings/' + c);
      for (const s of sels) assert(await count(p, s) >= 1, `B1 ${c} page has ${s}`);
    }
    await go(p, '#settings/all');
    assert(await count(p, '.set-group') >= 8 && await count(p, '.set-home') === 0, 'B2 #settings/all still shows everything on one page');
    // #32: a setting change does not move the page
    await go(p, '#settings/today');
    await p.evaluate(() => window.scrollTo(0, 120)); await p.waitForTimeout(100);
    const y0 = await p.evaluate(() => window.scrollY);
    await p.click('.switch[aria-label="Default reminders for new tasks"]'); await p.waitForTimeout(500);
    assert(Math.abs((await p.evaluate(() => window.scrollY)) - y0) < 3, 'B3 no scroll jump when a setting changes (#32)');
    // ⓘ popups
    await go(p, '#settings/reminders');
    await p.click('.info-btn[aria-label="About: How reminders work"]'); await p.waitForTimeout(400);
    const dlg = await p.textContent('.sheet-root.open .sheet');
    assert(/How reminders work/.test(dlg) && /push notifications/.test(dlg) && await count(p, '.sheet-root.open button:has-text("Got it")') === 1, 'C1 the ⓘ opens an explanation with Got it');
    await shot(p, 'r4-settings-info');
    await p.click('.sheet-root.open button:has-text("Got it")'); await p.waitForTimeout(500);
    assert(await count(p, '.sheet-root.open') === 0, 'C2 Got it closes it');
    await ctx.close();
  }

  // ===== 55: delete a profile =====
  {
    const { ctx, p } = await open(browser, { data: seed() });
    await p.evaluate(async () => {
      const S = await import('./js/store.js');
      const id = S.addProfile({ name: 'Sam', avatar: { type: 'emoji', emoji: '', color: '#ef4444' } });
      S.switchProfile('p'); window.__sam = id;
    });
    await p.waitForTimeout(300);
    const sam = await p.evaluate(() => window.__sam);
    await go(p, '#settings/account');
    assert(await count(p, '.acct-prof-del') === 2 && /not be recovered|can’t be recovered/.test(await p.textContent('.set-view, .view-settings')), 'D1 Profiles page: a Delete button per profile with a not-recoverable note');
    await p.click('.acct-prof:has-text("Sam") .acct-prof-del'); await p.waitForTimeout(500);
    assert(/Delete Sam\?/.test(await p.textContent('.sheet-root.open .sheet')), 'D2 first confirm names the profile');
    await p.click('.sheet-root.open button:has-text("Continue")'); await p.waitForTimeout(500);
    assert(/not recoverable/.test(await p.textContent('.sheet-root.open .sheet')), 'D3 second confirm says it is not recoverable');
    await p.click('.sheet-root.open button.danger'); await p.waitForTimeout(600);
    const idx = await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:profiles')));
    assert(idx.profiles.length === 1 && idx.profiles[0].id === 'p' && !(await p.evaluate((i) => localStorage.getItem('dailyTracker:data:' + i), sam)), 'D4 only Sam is gone; Mick and his data are untouched');
    assert((await stored(p)).tasks.length === 1 && await count(p, '.acct-prof-del:not([disabled])') === 0, 'D5 the last profile can not be deleted (button disabled)');
    await ctx.close();
  }

  // ===== 69/68: first screen, nudge =====
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    await p.goto(URL); await p.waitForTimeout(800);
    const btns = await p.$$eval('.ob-first-actions button', (e) => e.map((x) => x.textContent.trim()));
    assert(btns.join() === 'Sign in with passkey,Sign in with password,I have an invite,Use without an account', 'E1 first screen leads with "Sign in with passkey" (1.25.0, #139), then password, invite, device-only: ' + btns.join());
    assert(await count(p, '#google-slot-first[hidden]') === 1 && await count(p, '.ob-first .info-btn') === 1, 'E2 hidden Google slot + an ⓘ explanation on the first screen');
    await shot(p, 'r4-first-screen');
    await p.click('#ob-device-only'); await p.waitForTimeout(500);
    const warn = await p.textContent('.sheet-root.open .sheet');
    assert(/only on this phone/.test(warn) && /closed-app reminders are off/.test(warn), 'E3 "Use without an account" is behind a warning');
    await p.click('.sheet-root.open button:has-text("Cancel")'); await p.waitForTimeout(500);
    assert(await count(p, '.ob-first') === 1, 'E4 Cancel stays on the first screen');
    await p.click('#ob-signin'); await p.waitForTimeout(500);
    assert(await count(p, '#google-slot-signin[hidden]') === 1, 'E5 the sign-in sheet has the hidden Google slot');
    // a failed sign-in: same error and the own-server hint (the server is unreachable here, so use the message path directly)
    await ctx.close();
    assert(!/ToozBudgeting|householdConfig/i.test(fs.readFileSync(__dirname + '/../js/household.js', 'utf8')) && !fs.existsSync(__dirname + '/../js/householdConfig.js'), 'E6 the ToozBudgeting household files are gone (js/household.js is now the #149 households module)');
    const sw = fs.readFileSync(__dirname + '/../sw.js', 'utf8');
    assert(/'\.\/js\/household\.js'/.test(sw) && /'\.\/js\/views\/household\.js'/.test(sw) && /ownServer\.js/.test(sw) && /google\.js/.test(sw) && /secUpdate\.js/.test(sw) && /deviceLink\.js/.test(sw) && /acctUi\.js/.test(sw) && /1\.38\.0/.test(sw), 'E7 sw.js: the household files cached (1.38.0), new files cached (google.js too), acctUi.js, secUpdate.js, deviceLink.js');
  }
  {
    // nudge: browser automation skips it unless dailyTracker:nudgeTest is set
    const { ctx, p } = await open(browser, { data: seed(), clock: false });
    await p.evaluate(() => localStorage.setItem('dailyTracker:nudgeTest', '1'));
    await p.reload(); await p.waitForTimeout(3600);
    const today = await p.evaluate(async () => (await import('./js/dates.js')).todayKey());
    assert(/Back up your data/.test(await p.textContent('.sheet-root.open .sheet').catch(() => '')) && (await p.evaluate(() => localStorage.getItem('dailyTracker:backupNudge'))) === today, 'F1 a device-only user with data gets the back-up nudge; today is stored');
    assert(await count(p, '.sheet-root.open button:has-text("Not now")') === 1 && await count(p, '.sheet-root.open button:has-text("Back up now")') === 1, 'F2 it is dismissable and offers Back up now');
    await p.click('.sheet-root.open button:has-text("Not now")'); await p.waitForTimeout(400);
    await p.reload(); await p.waitForTimeout(3600);
    assert(await count(p, '.sheet-root.open') === 0, 'F3 not shown again the same day');
    const old = await p.evaluate(async () => { const d = await import('./js/dates.js'); const t = new Date(); t.setDate(t.getDate() - 13); return d.toKey(t); });
    await p.evaluate((o) => localStorage.setItem('dailyTracker:backupNudge', o), old);
    const due13 = await p.evaluate(async () => (await import('./js/nudge.js')).nudgeDue());
    const old14 = await p.evaluate(async () => { const d = await import('./js/dates.js'); const t = new Date(); t.setDate(t.getDate() - 14); return d.toKey(t); });
    await p.evaluate((o) => localStorage.setItem('dailyTracker:backupNudge', o), old14);
    const due14 = await p.evaluate(async () => (await import('./js/nudge.js')).nudgeDue());
    assert(due13 === false && due14 === true, 'F4 due again only after 14 days');
    await p.evaluate(() => localStorage.setItem('dailyTracker:backupNudge', '2020-01-01'));
    await p.evaluate(async () => { const S = await import('./js/store.js'); S.replaceState({ ...S.getState(), tasks: [], habits: [], logs: {}, journal: {}, workouts: [], exercises: [] }); });
    assert(await p.evaluate(async () => (await import('./js/nudge.js')).nudgeDue()) === false, 'F5 no data, no nudge');
    await ctx.close();
  }

  // ===== 77–80 =====
  {
    const day = '2026-11-18';
    const d = seed();
    d.tasks.push(task('t2', 'Done thing', { done: true, completedAt: Date.now() }));
    d.logs.h1 = { [day]: 1 };
    const { ctx, p } = await open(browser, { data: d });
    assert(await p.evaluate(() => getComputedStyle(document.documentElement).scrollbarWidth) === 'none', 'G1 #77 scroll bar hidden');
    assert(await p.evaluate(async () => (await import('./js/views/today.js')) && true) && await p.evaluate(() => { const s = [...document.styleSheets].flatMap((x) => [...x.cssRules]).find((r) => r.selectorText === '.cal-open .cal-panel'); return s && s.style.animation; }).then((a) => /0\.32s|\.32s/.test(a)), 'G2 #79 the calendar panel animation is 0.32 s (was 0.26 s)');
    // 80
    assert(await count(p, '.missed-section') === 1 && await p.locator('.missed-section .mc-list').isHidden() && (await p.getAttribute('#mc-toggle', 'aria-expanded')) === 'false', 'G3 #80 Missed and completed starts collapsed');
    await p.click('#mc-toggle'); await p.waitForTimeout(200);
    assert(await p.locator('.missed-section .mc-list').isVisible(), 'G4 tapping expands it');
    await p.click('.missed-section .habit-row[data-id="h1"] .habit-check'); await p.waitForTimeout(500);
    assert(await p.locator('.missed-section .mc-list').count() === 0 || await p.locator('.missed-section .mc-list').isVisible(), 'G5 it stays open while you change things inside it');
    await go(p, '#habits'); await go(p, '#today');
    assert(await p.locator('.missed-section .mc-list').isHidden(), 'G6 collapsed again after leaving the tab');
    await p.click('#mc-toggle'); await p.waitForTimeout(150);
    await p.click('.fab'); await p.waitForTimeout(500);
    await p.keyboard.press('Escape'); await p.waitForTimeout(500);
    assert(await p.locator('.missed-section .mc-list').isHidden(), 'G7 collapsed after a sheet opened');
    await p.click('#mc-toggle'); await p.waitForTimeout(150);
    await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
    await p.waitForTimeout(300);
    assert(await p.locator('.missed-section .mc-list').isHidden(), 'G8 collapsed after the app went to the background');
    await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); });
    await p.click('#mc-toggle'); await p.reload(); await p.waitForTimeout(700);
    assert(await p.locator('.missed-section .mc-list').isHidden() && !(await p.evaluate(() => JSON.stringify(localStorage)).then((s) => /mcOpen/.test(s))), 'G9 collapsed after a reload; nothing stored');
    await ctx.close();
  }
  {
    // 78: the pad
    const { ctx, p } = await open(browser, { data: seed() });
    await go(p, '#today');
    await hold(p, '.habit-row[data-id="hc"] .habit-count', 700);
    assert(await count(p, '.counter-pad') === 1, 'H1 #78 the pad opens on press and hold');
    const ta = await p.evaluate(() => ['.counter-pad', '.cp-minus', '.cp-plus'].map((s) => getComputedStyle(document.querySelector(s)).touchAction));
    assert(ta.every((t) => t === 'manipulation'), 'H2 the pad and its buttons use touch-action: manipulation: ' + ta.join());
    const v0 = (await p.textContent('.cp-value')).trim();
    assert((await p.getAttribute('.cp-minus', 'aria-disabled')) === 'true', 'H3 − at the start (0 or 1 of target) …');
    await p.evaluate(() => { const m = document.querySelector('.cp-minus'); if (m.getAttribute('aria-disabled') === 'true') { m.click(); m.click(); } });
    await p.waitForTimeout(300);
    assert((await p.textContent('.cp-value')).trim() === v0 && await p.evaluate(() => !document.querySelector('.cp-minus').disabled), 'H4 … does nothing when pressed, and the button is not a dead disabled element');
    await p.click('.cp-plus'); await p.waitForTimeout(200);
    assert((await p.getAttribute('.cp-minus', 'aria-disabled')) === 'false', 'H5 after + the − works again');
    await ctx.close();
  }

  // ===== 81 / 82: colour sheet =====
  {
    const { ctx, p } = await open(browser, { data: seed() });
    await go(p, '#settings/general');
    const acc0 = await p.evaluate(() => document.documentElement.dataset.accent);
    await p.click('.swatch-custom'); await p.waitForTimeout(500);
    await p.fill('.sheet-root.open input[type=color]', '#e11d9a'); await p.waitForTimeout(200);
    assert(await p.evaluate(() => !!document.documentElement.style.getPropertyValue('--accent-l')) && (await stored(p)).settings.accent === acc0, 'I1 #81 the accent previews live but nothing is saved yet');
    await p.click('#color-cancel'); await p.waitForTimeout(500);
    assert(!(await p.evaluate(() => document.documentElement.style.getPropertyValue('--accent-l'))) && (await stored(p)).settings.accent === acc0, 'I2 Cancel restores the previous colour');
    await p.click('.swatch-custom'); await p.waitForTimeout(500);
    await p.fill('.sheet-root.open input[type=color]', '#e11d9a');
    await p.click('.sheet-root.open .sheet-title ~ button, .sheet-root.open button[aria-label="Close"]'); await p.waitForTimeout(500);
    assert((await stored(p)).settings.accent === acc0 && !(await p.evaluate(() => document.documentElement.style.getPropertyValue('--accent-l'))), 'I3 closing the picker without Done restores too');
    await p.click('.swatch-custom'); await p.waitForTimeout(500);
    await p.fill('.sheet-root.open input[type=color]', '#e11d9a'); await p.click('#color-done'); await p.waitForTimeout(500);
    const sv = await stored(p);
    assert(sv.settings.accent === 'custom' && sv.settings.accentCustom === '#e11d9a', 'I4 Done saves the colour');
    await shot(p, 'r4-color-sheet');
    // 82: habit colour
    await go(p, '#habits');
    await p.click('.fab'); await p.waitForTimeout(600);
    assert(await count(p, '.sheet-root.open .swatch-custom') === 1, 'J1 #82 the habit form has a custom colour swatch beside the presets');
    await p.fill('.sheet-root.open input[aria-label="Name"], .sheet-root.open input[name="name"]', 'Stretch').catch(() => {});
    await p.click('.sheet-root.open .swatch-custom'); await p.waitForTimeout(500);
    await p.locator('.sheet-root.open input[type=color]').last().fill('#12ab34'); await p.waitForTimeout(150);
    const pv = await p.evaluate(() => getComputedStyle(document.querySelector('.emoji-preview')).getPropertyValue('--c').trim());
    assert(pv === '#12ab34', 'J2 the habit preview follows the picker live: ' + pv);
    await p.click('#color-cancel'); await p.waitForTimeout(500);
    const back = await p.evaluate(() => getComputedStyle(document.querySelector('.emoji-preview')).getPropertyValue('--c').trim());
    assert(back !== '#12ab34', 'J3 Cancel puts the previous habit colour back: ' + back);
    await p.click('.sheet-root.open .swatch-custom'); await p.waitForTimeout(500);
    await p.locator('.sheet-root.open input[type=color]').last().fill('#12ab34'); await p.click('#color-done'); await p.waitForTimeout(500);
    const nm = p.locator('.sheet-root.open input.input').first(); await nm.fill('Stretch');
    await p.click('.sheet-root.open button:has-text("Create habit")'); await p.waitForTimeout(600);
    const hb = (await stored(p)).habits.find((x) => x.name === 'Stretch');
    assert(hb && hb.color === '#12ab34', 'J4 the custom colour is stored as the habit’s #rrggbb: ' + (hb && hb.color));
    const imp = await p.evaluate(async () => { const S = await import('./js/store.js'); const st = S.getState(); const r = S.validateImport({ version: 10, settings: { onboarded: true }, tasks: [], habits: st.habits.map((x) => ({ ...x })) }); return r.data.habits.find((x) => x.name === 'Stretch')?.color; });
    assert(imp === '#12ab34', 'J5 export/import keeps the custom habit colour');
    await ctx.close();
  }

  await browser.close();
  finish('t62');
})();
