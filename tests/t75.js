// v1.26.0 (#100): Tooz the bear in What's new. The "Meet Tooz" card with a portrait and a Show me button; Show me closes the tour,
// goes to Today and runs Tooz under a stepped clock until he leaves; Settings › What's new has Show me too; sw.js precaches tooz.js.
// Phone size. Real timers (Tooz time is stepped by hand).
const { chromium, assert, base, habit, open, finish } = require('./h118.js');
const fs = require('fs');
const seed = () => base({ habits: [habit('h1', 'Floss')] });
const count = (p, sel) => p.locator(sel).count();

(async () => {
  const browser = await chromium.launch();

  // ===== The tour card + Show me =====
  {
    const { ctx, p } = await open(browser, { data: seed(), clock: false });
    const warns = [];
    p.on('console', (m) => { if (/\[Tooz\]/.test(m.text())) warns.push(m.text()); });
    await p.evaluate(() => { localStorage.setItem('dailyTracker:whatsNewTest', '1'); localStorage.removeItem('dailyTracker:whatsNewSeen'); });
    await p.reload(); await p.waitForTimeout(2600);
    // 1.27.0 is the current release now, so the auto tour is 1.27.0's; open the 1.26.0 tour (Meet Tooz) directly.
    assert(await count(p, '.ob-whatsnew') === 1, 'A0 the auto tour shows');
    await p.click('.ob-whatsnew .ob-skip'); await p.waitForTimeout(500);
    await p.evaluate(async () => { const W = await import('./js/whatsNew.js'); W.showWhatsNewTour(W.RELEASES.find((r) => r.version === '1.26.0')); });
    await p.waitForTimeout(1200);
    assert(/What’s new in 1\.26\.0/.test(await p.textContent('.ob-whatsnew .ob-brand')), 'A1 the tour shows "What’s new in 1.26.0"');
    const card = p.locator('.ob-whatsnew .wn-card', { hasText: 'Meet Tooz' });
    assert(await card.count() === 1, 'A2 a "Meet Tooz" card');
    await card.locator('.tooz-portrait svg').waitFor({ timeout: 5000 });
    assert(await card.locator('.snip-tooz .tooz-portrait svg').count() === 1, 'A3 the card shows the Tooz portrait');
    assert(await card.locator('button.wn-showme').count() === 1 && /Show me/.test(await card.locator('button.wn-showme').textContent()), 'A4 the card has a Show me button');
    assert(await count(p, '.tooz-stage') === 0, 'A5 Tooz does not start on his own');

    // Load the same module instance the app will import, and step its clock by hand.
    await p.evaluate(() => import(new URL('vendor/tooz/tooz.js', location.href).href).then((m) => { window.__T = m.default; m.default.clock.setManual(true); }));
    await card.locator('button.wn-showme').click();
    await p.waitForSelector('.tooz-stage', { timeout: 5000 });
    assert(await count(p, '.ob-whatsnew') === 0 || await p.evaluate(() => !document.querySelector('.ob-whatsnew.show')), 'B1 Show me closes the tour');
    assert(await p.evaluate(() => location.hash) === '#today' && (await count(p, '.fab')) === 1, 'B2 on the Today screen');
    const ms = await p.evaluate(async () => {
      let t = 0;
      while (document.querySelector('.tooz-stage') && t < 40000) { window.__T.clock.advance(50); t += 50; await new Promise((r) => setTimeout(r, 0)); }
      return t;
    });
    assert(await count(p, '.tooz-stage') === 0 && ms < 40000, `B3 the tour finished and Tooz left (after ${ms} ms of Tooz time)`);
    assert(warns.length === 0, 'B4 no [Tooz] warnings: ' + warns.join(' | '));
    assert(await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:p')).habits.length) === 1 && await p.evaluate(() => JSON.stringify(JSON.parse(localStorage.getItem('dailyTracker:data:p')).tasks)) === '[]', 'B5 acting it out changed no data');
    await ctx.close();
  }

  // ===== Settings › What's new =====
  {
    const { ctx, p } = await open(browser, { data: seed(), clock: false });
    await p.evaluate(() => { location.hash = '#settings/all'; }); await p.waitForTimeout(700);
    await p.click('#whatsnew-open'); await p.waitForTimeout(500);
    const rel = p.locator('.wn-rel', { hasText: 'Version 1.26.0' });
    assert(await rel.locator('button.wn-showme').count() === 1, 'C1 Settings › What’s new has a Show me button for 1.26.0');
    assert(await count(p, '.wn-rel .wn-showme') === 1, 'C2 only items with Tooz get one');
    await ctx.close();
  }

  // ===== sw.js =====
  {
    const sw = fs.readFileSync(__dirname + '/../sw.js', 'utf8');
    assert(/SHELL = \[[^\]]*'\.\/vendor\/tooz\/tooz\.js'/.test(sw), 'D1 sw.js SHELL precaches ./vendor/tooz/tooz.js');
  }
  await browser.close();
  finish('t75');
})();
