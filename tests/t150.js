// Portrait on phones (js/portrait.js): needs a real browser for the turned viewport, the cover and what stays under it. SHOTS=dir saves pictures.
const { chromium } = require('playwright');
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const DATA = { version: 6, settings: { onboarded: true, theme: 'light', notifications: false }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [] };
const has = (p) => p.evaluate(() => !!document.querySelector('.turn-cover'));
const waitCover = (p, on) => p.waitForFunction((v) => !!document.querySelector('.turn-cover') === v, on, { timeout: 3000 }).then(() => true, () => false);

async function open(browser, w, h, o = {}) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, screen: { width: w, height: h }, hasTouch: true, isMobile: true, serviceWorkers: 'block', deviceScaleFactor: process.env.SHOTS ? 2 : 1, ...o });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
  await ctx.addInitScript((d) => {
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p1', profiles: [{ id: 'p1', name: 'Test', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    if (!localStorage.getItem('dailyTracker:data:p1')) localStorage.setItem('dailyTracker:data:p1', JSON.stringify(d));
  }, DATA);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => assert(false, 'page error: ' + e.message));
  await p.goto('http://localhost:8080/'); await p.waitForSelector('.view-today', { state: 'attached' });
  return p;
}
const shot = (p, n) => (process.env.SHOTS ? p.screenshot({ path: `${process.env.SHOTS}/${n}.png` }) : null);

(async () => {
  const browser = await chromium.launch();
  const p = await open(browser, 430, 932);
  assert(!(await has(p)), 'A1 upright phone: no cover');
  await p.evaluate(async () => { (await import('./js/forms.js')).openTaskForm(); });
  await p.waitForSelector('.sheet input');
  await p.locator('.sheet input[type="text"], .sheet input:not([type])').first().fill('Half typed');
  await p.setViewportSize({ width: 932, height: 430 });
  assert(await waitCover(p, true), 'A2 turned sideways: the cover shows');
  assert(await p.evaluate(() => ['.turn-cover'].includes('.' + document.elementFromPoint(466, 400).closest('div').className)), 'A3 it sits above the open sheet');
  await shot(p, 'phone-sideways');
  await p.setViewportSize({ width: 430, height: 932 });
  assert(await waitCover(p, false), 'A4 turned back: the cover goes');
  assert(await p.evaluate(() => [...document.querySelectorAll('.sheet input')].some((i) => i.value === 'Half typed')), 'A5 the open form kept its text');

  const q = await open(browser, 844, 390, { colorScheme: 'dark' });
  assert(await waitCover(q, true), 'B1 opened sideways: covered from the start');

  const t = await open(browser, 1133, 744);
  assert(!(await has(t)), 'C1 iPad mini in landscape: no cover');
  await shot(t, 'tablet-sideways');
  const d = await open(browser, 1200, 500, { hasTouch: false, isMobile: false, screen: { width: 1440, height: 900 } });
  assert(!(await has(d)), 'C2 short desktop window: no cover');
  await browser.close();
})().catch((e) => { console.log('FAIL: ' + e.stack); process.exit(1); });
