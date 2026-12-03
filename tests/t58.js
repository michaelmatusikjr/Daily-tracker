// v1.20.0 (updated for 1.22.0): What's new tour + release notes (backlog #76). Phone size. SHOTS=<dir> saves the tour card screenshot.
const { chromium, assert, base, habit, open, finish } = require('./h118.js');
const SHOTS = process.env.SHOTS || '';
const KEY = 'dailyTracker:whatsNewSeen';
const seed = () => base({ habits: [habit('h1', 'Floss')] });
const flag = (p) => p.evaluate(() => localStorage.setItem('dailyTracker:whatsNewTest', '1'));
// Open with the test flag set (automation otherwise suppresses the automatic tour) and real timers.
async function openWith(browser, data, { preset, reduce = false } = {}) {
  const { ctx, p } = await open(browser, { data, clock: false });
  await p.evaluate((pre) => { localStorage.setItem('dailyTracker:whatsNewTest', '1'); if (pre === null) localStorage.removeItem('dailyTracker:whatsNewSeen'); else if (pre) localStorage.setItem('dailyTracker:whatsNewSeen', pre); }, preset ?? null);
  if (reduce) await p.emulateMedia({ reducedMotion: 'reduce' });
  await p.reload(); await p.waitForTimeout(2200);
  return { ctx, p };
}
(async () => {
  const browser = await chromium.launch();

  // Update: existing user (onboarded) with the previous version recorded, or none at all.
  for (const pre of ['1.19.0', null]) {
    const { ctx, p } = await openWith(browser, seed(), { preset: pre });
    const before = await p.evaluate(() => localStorage.getItem('dailyTracker:data:p'));
    assert(await p.locator('.ob-whatsnew').count() === 1, `A1 tour shows after an update (seen=${pre})`);
    assert(await p.evaluate((k) => localStorage.getItem(k), KEY) === '1.31.1', 'A2 seen version recorded');
    const titles = await p.$$eval('.ob-whatsnew .wn-card h2, .ob-whatsnew .wn-card h3, .ob-whatsnew .wn-card .wn-title', (e) => e.map((x) => x.textContent));
    assert(await p.locator('.ob-whatsnew .wn-card').count() === 5 && await p.locator('.ob-whatsnew .wn-fixes').count() === 0 && /Workouts as tiles/.test(await p.textContent('.ob-whatsnew .wn-card')) && !/Marathons removed|Habit insights/.test(await p.textContent('.ob-whatsnew')), 'A3 v1.31.1 (fix-only) tours 1.31.0: the tour has the five tour cards (no fixes card, no notes-only items): ' + titles.join(' / '));
    if (pre === '1.19.0' && SHOTS) { await p.waitForTimeout(1800); await p.screenshot({ path: SHOTS + '/r1-whatsnew.png' }); }
    await p.click('.ob-whatsnew .ob-skip'); await p.waitForTimeout(400);
    assert(await p.locator('.ob-whatsnew').count() === 0, 'A5 skip closes the tour');
    assert(await p.evaluate(() => localStorage.getItem('dailyTracker:data:p')) === before, 'A6 profile data untouched');
    await p.reload(); await p.waitForTimeout(2200);
    assert(await p.locator('.ob-whatsnew').count() === 0, 'A7 not shown again after reload');
    await ctx.close();
  }

  // Not on a fresh install; version recorded silently.
  {
    const { ctx, p } = await openWith(browser, base({ settings: { onboarded: false, theme: 'light', accent: 'indigo', weekStart: 1, timeFormat: '12', notifications: false } }), { preset: null });
    assert(await p.locator('.ob-whatsnew').count() === 0, 'B1 no What’s new tour on a new install');
    assert(await p.evaluate((k) => localStorage.getItem(k), KEY) === '1.31.1', 'B2 version recorded silently');
    await ctx.close();
  }

  // Deferred while a sheet is open; shows once it closes.
  {
    const { ctx, p } = await open(browser, { data: seed(), clock: false });
    await p.evaluate(() => { localStorage.setItem('dailyTracker:whatsNewTest', '1'); localStorage.removeItem('dailyTracker:whatsNewSeen'); });
    await p.reload(); await p.waitForTimeout(300);
    await p.evaluate(async () => (await import('./js/ui.js')).openSheet({ title: 'Blocker', content: 'x' }));
    await p.waitForTimeout(2500);
    assert(await p.locator('.ob-whatsnew').count() === 0, 'C1 not stacked over an open sheet');
    await p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());
    await p.waitForTimeout(2200);
    assert(await p.locator('.ob-whatsnew').count() === 1, 'C2 shows after the sheet closes');
    await ctx.close();
  }

  // Settings: release notes + replay.
  {
    const { ctx, p } = await openWith(browser, seed(), { preset: '1.31.0' });
    assert(await p.locator('.ob-whatsnew').count() === 0, 'D1 no auto tour when already seen (1.31.0 seen, now 1.31.1)');
    await p.waitForTimeout(1500);
    assert(await p.evaluate((k) => localStorage.getItem(k), KEY) === '1.31.1', 'D1b the patch version is recorded silently');
    await p.evaluate(() => { location.hash = '#settings/all'; }); await p.waitForTimeout(700);
    await p.click('#whatsnew-open'); await p.waitForTimeout(500);
    const titles = await p.locator('.wn-rel-title').allTextContents();
    assert(titles.length === 20 && titles[0].startsWith('Version 1.31.1') && titles[1].startsWith('Version 1.31.0') && titles[2].startsWith('Version 1.30.0') && titles[3].startsWith('Version 1.29.0') && titles[4].startsWith('Version 1.28.2') && titles[5].startsWith('Version 1.28.1') && titles[6].startsWith('Version 1.27.0') && titles[7].startsWith('Version 1.26.0') && titles[8].startsWith('Version 1.25.4') && titles[9].startsWith('Version 1.25.3') && titles[10].startsWith('Version 1.25.2') && titles[11].startsWith('Version 1.25.1') && titles[12].startsWith('Version 1.25.0') && titles[13].startsWith('Version 1.24.0') && titles[14].startsWith('Version 1.23.1') && titles[15].startsWith('Version 1.23.0') && titles[16].startsWith('Version 1.22.0') && titles[17].startsWith('Version 1.21.0') && titles[18].startsWith('Version 1.20.0') && titles[19].startsWith('Initial release'), 'D2 notes newest first, Initial release last (' + titles.join('|') + ')');
    assert((await p.textContent('.wn-notes')).includes('Press and hold') && (await p.textContent('.wn-notes')).includes('Dec 1') && (await p.textContent('.wn-notes')).includes('Sleep tracking'), 'D3 notes text and short date');
    await p.click('.sheet-foot button:has-text("Replay tour")'); await p.waitForTimeout(900);
    assert(await p.locator('.ob-whatsnew').count() === 1, 'D4 Replay tour opens the tour');
    await p.keyboard.press('Escape'); await p.waitForTimeout(400);
    assert(await p.locator('.ob-whatsnew').count() === 0, 'D5 Escape closes');
    assert(await p.evaluate(() => JSON.stringify(Object.keys(JSON.parse(localStorage.getItem('dailyTracker:data:p'))).includes('whatsNewSeen'))) === 'false', 'D6 not in profile data');
    await ctx.close();
  }

  // Reduced motion: no animation on snips.
  {
    const { ctx, p } = await openWith(browser, seed(), { preset: '1.31.0', reduce: true });
    await p.evaluate(async () => { const m = await import('./js/whatsNew.js'); const r = m.RELEASES.find((x) => x.version === '1.25.0'); m.showWhatsNewTour({ ...r, items: r.items.map((it) => ({ ...it, tour: true })) }); }); await p.waitForTimeout(900);
    const names = await p.evaluate(() => [...document.querySelectorAll('.ob-whatsnew .snip-cat.on, .ob-whatsnew .snip-finger, .ob-whatsnew .snip-pad, .ob-whatsnew .snip-plus, .ob-whatsnew .snip-in, .ob-whatsnew .snip-pick-on, .ob-whatsnew .snip-month, .ob-whatsnew .snip-custom, .ob-whatsnew .snip-emoji, .ob-whatsnew .snip-liftrow, .ob-whatsnew .snip-well, .ob-whatsnew .snip-gbtn, .ob-whatsnew .snip-pass, .ob-whatsnew .snip-unlock, .ob-whatsnew .snip-rate-on, .ob-whatsnew .snip-bible-tick, .ob-whatsnew .snip-box-on, .ob-whatsnew .snip-fbtn, .ob-whatsnew .snip-newplan')].map((e) => getComputedStyle(e).animationName));
    assert(names.length > 0 && names.every((n) => n === 'none'), 'E1 reduced motion: no snip animation (' + names.join(',') + ')');
    await ctx.close();
  }
  // Motion on: the hold snip animates.
  {
    const { ctx, p } = await openWith(browser, seed(), { preset: '1.31.0' });
    await p.evaluate(async () => { const m = await import('./js/whatsNew.js'); const r = m.RELEASES.find((x) => x.version === '1.25.0'); m.showWhatsNewTour({ ...r, items: r.items.map((it) => ({ ...it, tour: true })) }); }); await p.waitForTimeout(900);
    const n = await p.evaluate(() => getComputedStyle(document.querySelector('.ob-whatsnew .wn-card.active .snip-fbtn')).animationName);
    assert(n === 'snipGPress', 'E2 snip animates normally (' + n + ')');
    assert(/Sign in with/.test(await p.textContent('.ob-whatsnew .wn-card.active .snip-fbtn')), 'E3 v1.25.0 snip: a "Sign in with Face ID" button');
    await ctx.close();
  }
  await browser.close();
  finish('t58');
})();
