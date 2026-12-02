// v1.26.0 (#100) → v1.28.0 (#102): Tooz in What's new. 1.28.0 replaced the live-app "Show me" with the viewer: Settings › What's new has a
// "Show me" on each item that has a demo, and it opens the viewer at that item. The 1.26.0 "Meet Tooz" card stays (portrait), with no Show me.
// The vendored Tooz is 1.3.0 and is precached along with the practice copy. Phone size. Real timers.
const { chromium, assert, openApp, stateOf, finish } = require('./h127.js');
const fs = require('fs');
const count = (p, sel) => p.locator(sel).count();

(async () => {
  const browser = await chromium.launch();

  // ===== Settings › What's new: Show me opens the viewer at that item =====
  {
    const { ctx, p, warns } = await openApp(browser);
    await p.evaluate(() => { location.hash = '#settings/all'; }); await p.waitForTimeout(700);
    await p.click('#whatsnew-open'); await p.waitForTimeout(500);
    const rel = p.locator('.wn-rel', { hasText: 'Version 1.28.0' });
    assert(await rel.locator('button.wn-showme').count() === 6, 'A1 1.28.0 lists six items with a Show me button');
    assert(await p.locator('.wn-rel', { hasText: 'Version 1.26.0' }).locator('button.wn-showme').count() === 0, 'A2 1.26.0 (Meet Tooz) has no Show me any more: the live-app version is gone');
    assert(await count(p, '.wn-rel .wn-showme') === 6, 'A3 only items with a demo get one');
    assert(/Recently added/.test(await rel.textContent()), 'A4 the recap items carry the "Recently added" label');
    await rel.locator('li', { hasText: 'Sleep tracking' }).locator('button.wn-showme').click();
    await p.waitForSelector('.wn-viewer.show', { timeout: 5000 });
    assert(await count(p, '.sheet-root .sheet') === 0 || await p.evaluate(() => !document.querySelector('.sheet.wn-sheet')), 'A5 Show me closes the sheet');
    assert(await p.textContent('.wn-viewer .wn-count') === '6 of 7' && await p.textContent('.wn-viewer .wn-card.active h2') === 'Sleep tracking', 'A6 the viewer opens at that item (6 of 7, Sleep tracking)');
    await p.waitForFunction(() => document.querySelector('.wn-viewer').dataset.demo === 'playing', null, { timeout: 20000 });
    assert(await count(p, '.tooz-stage') === 0 && await p.evaluate(() => location.hash) === '#settings/all', 'A7 the app’s own screen is left alone: Tooz acts in the practice copy only');
    await p.click('.wn-viewer .ob-skip'); await p.waitForTimeout(400);
    assert(await count(p, '.wn-viewer') === 0 && await p.evaluate(() => location.hash) === '#settings/all', 'A8 Skip returns to Settings');
    assert(warns.length === 0, 'A9 no [Tooz] warnings: ' + warns.join(' | '));
    await ctx.close();
  }

  // ===== The 1.26.0 card =====
  {
    const { ctx, p } = await openApp(browser);
    await p.evaluate(async () => { const m = await import('./js/whatsNew.js'); m.showWhatsNewTour(m.RELEASES.find((r) => r.version === '1.26.0')); });
    await p.waitForSelector('.wn-viewer.show');
    const card = p.locator('.wn-viewer .wn-card', { hasText: 'Meet Tooz' });
    await card.locator('.tooz-portrait svg').waitFor({ timeout: 5000 });
    assert(await card.locator('.snip-tooz .tooz-portrait svg').count() === 1 && await card.locator('button.wn-showme').count() === 0, 'B1 “Meet Tooz” shows the portrait and no Show me');
    assert(await p.evaluate(() => document.querySelector('.wn-viewer').classList.contains('wn-nostage')) && await p.locator('.wn-viewer .wn-stage').isHidden(), 'B2 an item without a demo has no stage');
    assert(await count(p, '.tooz-stage') === 0, 'B3 Tooz does not start on his own');
    await ctx.close();
  }

  // ===== Files =====
  {
    const root = __dirname + '/..';
    const sw = fs.readFileSync(root + '/sw.js', 'utf8');
    const shell = sw.slice(sw.indexOf('SHELL = ['), sw.indexOf('];', sw.indexOf('SHELL = [')));
    for (const f of ['./vendor/tooz/tooz.js', './demo.html', './js/demo-boot.js', './js/demo.js', './js/demoData.js', './js/demoApi.js', './js/demos.js', './js/tourViewer.js']) assert(shell.includes(`'${f}'`), `C1 sw.js SHELL precaches ${f}`);
    assert(fs.readFileSync(root + '/vendor/tooz/VERSION', 'utf8').trim() === '1.3.0' && !fs.existsSync(root + '/vendor/tooz/tooz.iife.js'), 'C2 vendored Tooz 1.3.0, no iife build');
    const wn = fs.readFileSync(root + '/js/whatsNew.js', 'utf8');
    assert(!/showMeTooz|meetToozSteps/.test(wn), 'C3 the live-app Show me code is gone from whatsNew.js');
    assert(/noindex/.test(fs.readFileSync(root + '/demo.html', 'utf8')) && /js\/demo-boot\.js/.test(fs.readFileSync(root + '/demo.html', 'utf8')), 'C4 demo.html is noindex and loads demo-boot.js');
  }
  await browser.close();
  finish('t75');
})();
