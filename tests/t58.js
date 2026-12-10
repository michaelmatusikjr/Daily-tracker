// What's new (backlog #76; text only since 2.2.2, banner since 2.2.3): after an update a banner shows once; tap = the unseen releases as text, swipe/× = dismiss; Settings lists all.
const { chromium, assert, base, habit, open, finish } = require('./h118.js');
const KEY = 'dailyTracker:whatsNewSeen';
const V = '2.3.0';
const seed = () => base({ habits: [habit('h1', 'Floss')] });
// Open with the test flag set (automation otherwise suppresses the automatic notes) and real timers.
async function openWith(browser, data, { preset } = {}) {
  const { ctx, p } = await open(browser, { data, clock: false });
  await p.evaluate((pre) => { localStorage.setItem('dailyTracker:whatsNewTest', '1'); if (pre === null) localStorage.removeItem('dailyTracker:whatsNewSeen'); else if (pre) localStorage.setItem('dailyTracker:whatsNewSeen', pre); }, preset ?? null);
  await p.reload(); await p.waitForTimeout(2200);
  return { ctx, p };
}
const upd = (p) => p.locator('.wn-update').count();
const banner = (p) => p.locator('.wn-toast').count();
async function swipe(p, dx, dy) { const b = await p.locator('.wn-toast').boundingBox(); const x = b.x + b.width / 2, y = b.y + b.height / 2; await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 }); await p.mouse.move(x + dx, y + dy, { steps: 4 }); await p.mouse.up(); await p.waitForTimeout(500); }
(async () => {
  const browser = await chromium.launch();

  // Update with no version recorded: only the current release; one release back: only that one, as text.
  for (const [pre, expect] of [[null, [V]], ['2.2.3', [V]], ['2.2.2', [V, '2.2.3']]]) {
    const { ctx, p } = await openWith(browser, seed(), { preset: pre });
    const before = await p.evaluate(() => localStorage.getItem('dailyTracker:data:p'));
    assert(await banner(p) === 1 && await upd(p) === 0 && new RegExp('Updated to ' + V.replace(/\./g, '\\.')).test(await p.textContent('.wn-toast')), `A0 updating shows the banner, no sheet (seen=${pre})`);
    await p.click('.wn-toast-open'); await p.waitForTimeout(700);
    assert(await upd(p) === 1 && await banner(p) === 0, `A1 tapping the banner opens the notes sheet (seen=${pre})`);
    const t = await p.locator('.wn-update .wn-rel-title').allTextContents();
    assert(t.length === expect.length && expect.every((v, i) => t[i].startsWith('Version ' + v)), `A2 the unseen releases, newest first (seen=${pre}): ${t.join('|')}`);
    assert(await p.locator('.onboarding, .snip, [class*="snip"]').count() === 0, 'A3 no tour, no animated pictures');
    assert(await p.evaluate((k) => localStorage.getItem(k), KEY) === V, 'A4 seen version recorded');
    assert(await p.evaluate(() => localStorage.getItem('dailyTracker:data:p')) === before, 'A5 profile data untouched');
    await p.reload(); await p.waitForTimeout(2200);
    assert(await banner(p) === 0 && await upd(p) === 0, 'A6 not shown again after reload');
    await ctx.close();
  }

  // Not on a fresh install; version recorded silently.
  {
    const { ctx, p } = await openWith(browser, base({ settings: { onboarded: false, theme: 'light', accent: 'indigo', weekStart: 1, timeFormat: '12', notifications: false } }), { preset: null });
    assert(await banner(p) === 0, 'B1 no banner on a new install');
    assert(await p.evaluate((k) => localStorage.getItem(k), KEY) === V, 'B2 version recorded silently');
    await ctx.close();
  }

  // The banner isn't held back by an open sheet and isn't replaced by other toasts; swipes and × dismiss it.
  for (const how of ['left', 'right', 'up', 'x']) {
    const { ctx, p } = await open(browser, { data: seed(), clock: false });
    await p.evaluate(() => { localStorage.setItem('dailyTracker:whatsNewTest', '1'); localStorage.removeItem('dailyTracker:whatsNewSeen'); });
    await p.reload(); await p.waitForTimeout(300);
    await p.evaluate(async () => (await import('./js/ui.js')).openSheet({ title: 'Blocker', content: 'x' }));
    await p.waitForTimeout(1500);
    if (how === 'left') assert(await banner(p) === 1 && await p.evaluate((k) => localStorage.getItem(k), KEY) === V, 'C1 the banner shows over an open sheet; version recorded');
    await p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets()); await p.waitForTimeout(400);
    await p.evaluate(async () => (await import('./js/ui.js')).toast('Saved', { force: true })); await p.waitForTimeout(400);
    if (how === 'left') assert(await banner(p) === 1, 'C2 another toast doesn’t replace it');
    if (how === 'x') { await p.click('.wn-toast .icon-btn'); await p.waitForTimeout(500); } else await swipe(p, how === 'left' ? -120 : how === 'right' ? 120 : 0, how === 'up' ? -28 : 0);
    assert(await banner(p) === 0 && await upd(p) === 0, `C3 dismissed by ${how}, no sheet opened`);
    await ctx.close();
  }
  // A short drag springs back.
  {
    const { ctx, p } = await openWith(browser, seed(), { preset: '2.2.3' });
    await swipe(p, 15, 0);
    assert(await banner(p) === 1 && await upd(p) === 0, 'C4 a small drag neither dismisses nor opens');
    await ctx.close();
  }

  // All updates (from the update sheet) and Settings › What's new.
  {
    const { ctx, p } = await openWith(browser, seed(), { preset: '2.2.3' });
    await p.click('.wn-toast-open'); await p.waitForTimeout(600);
    await p.click('#wn-all'); await p.waitForTimeout(800);
    assert(await upd(p) === 0 && await p.locator('.wn-sheet .wn-rel-title').count() > 40, 'D1 All updates opens the full list');
    await p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets()); await p.waitForTimeout(400);
    await p.evaluate(() => { location.hash = '#settings/all'; }); await p.waitForTimeout(700);
    await p.click('#whatsnew-open'); await p.waitForTimeout(500);
    const titles = await p.locator('.wn-rel-title').allTextContents();
    const expectTitles = ['Version 2.3.0', 'Version 2.2.3', 'Version 2.2.2', 'Version 2.2.1', 'Version 2.2.0', 'Version 2.1.0', 'Version 2.0.0', 'Version 1.49.0', 'Version 1.48.0', 'Version 1.47.0', 'Version 1.46.0', 'Version 1.45.0', 'Version 1.44.0', 'Version 1.43.0', 'Version 1.42.0', 'Version 1.41.0', 'Version 1.40.0', 'Version 1.39.1', 'Version 1.39.0', 'Version 1.38.2', 'Version 1.38.1', 'Version 1.38.0', 'Version 1.37.0', 'Version 1.36.0', 'Version 1.35.0', 'Version 1.34.0', 'Version 1.33.1', 'Version 1.33.0', 'Version 1.32.0', 'Version 1.31.1', 'Version 1.31.0', 'Version 1.30.0', 'Version 1.29.0', 'Version 1.28.2', 'Version 1.28.1', 'Version 1.27.0', 'Version 1.26.0', 'Version 1.25.4', 'Version 1.25.3', 'Version 1.25.2', 'Version 1.25.1', 'Version 1.25.0', 'Version 1.24.0', 'Version 1.23.1', 'Version 1.23.0', 'Version 1.22.0', 'Version 1.21.0', 'Version 1.20.0', 'Initial release'];
    assert(titles.length === 49 && expectTitles.every((v, i) => titles[i].startsWith(v)), 'D2 notes newest first, Initial release last (' + titles.join('|') + ')');
    assert((await p.textContent('.wn-notes')).includes('Press and hold') && (await p.textContent('.wn-notes')).includes('Dec 1') && (await p.textContent('.wn-notes')).includes('Sleep tracking'), 'D3 notes text and short date');
    assert(await p.locator('button:has-text("Replay tour")').count() === 0, 'D4 no Replay tour');
    assert(await p.evaluate(() => JSON.stringify(Object.keys(JSON.parse(localStorage.getItem('dailyTracker:data:p'))).includes('whatsNewSeen'))) === 'false', 'D5 not in profile data');
    await ctx.close();
  }
  await browser.close();
  finish('t58');
})();
