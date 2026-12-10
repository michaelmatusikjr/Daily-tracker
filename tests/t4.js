const __ROOT = require('path').resolve(__dirname, '..');
const { chromium } = require('./testprep');
const fs = require('fs');
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage();
  const errs = [];
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto('http://127.0.0.1:8081/Daily-tracker-/');
  await p.waitForFunction(() => navigator.serviceWorker.controller || new Promise((r) => navigator.serviceWorker.addEventListener('controllerchange', r)));
  console.log('scope', await p.evaluate(async () => (await navigator.serviceWorker.getRegistration()).scope));
  await ctx.setOffline(true);
  await p.reload(); await p.waitForTimeout(800);
  console.log('offline reminders module:', await p.evaluate(async () => (await fetch('js/reminders.js')).status));
  await p.goto('http://127.0.0.1:8081/Daily-tracker-/#journal'); await p.waitForTimeout(500);
  console.log('offline journal page:', await p.locator('.page-title').first().textContent());
  console.log('offline render:', await p.locator('.page-title').first().textContent(), await p.locator('.nav-item').count());
  await ctx.setOffline(false);
  const swPath = (__ROOT + '/sw.js');
  const orig = fs.readFileSync(swPath, 'utf8');
  fs.writeFileSync(swPath, orig.replace(/const VERSION = '([^']+)'/, "const VERSION = '$1-test'"));
  try {
    // While a sheet is open the update waits; once it closes the page reloads by itself.
    await p.evaluate(async () => { window.__old = 1; (await import('./js/ui.js')).openSheet({ title: 'Busy', content: 'x' }); });
    await p.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update());
    await p.waitForTimeout(4000);
    console.log(await p.evaluate(() => window.__old === 1) ? 'update waits while a sheet is open' : 'FAIL: reloaded while a sheet was open');
    await p.evaluate(async () => (await import('./js/ui.js')).closeAllSheets());
    // No button any more: the new worker is activated and the page reloads by itself (nothing open, nothing typed).
    await p.waitForEvent('load', { timeout: 15000 });
    console.log('reloaded automatically after update');
    await p.waitForTimeout(500);
    console.log('reloaded after update; caches:', await p.evaluate(() => caches.keys()));
  } finally { fs.writeFileSync(swPath, orig); }
  console.log(errs.length ? 'FAIL: errors:\n' + errs.join('\n') : 'no errors');
  await b.close();
})();
