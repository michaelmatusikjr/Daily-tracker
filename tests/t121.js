// 2.9.2: the tab bar and + button stay on the bottom edge when iOS strands them mid-screen (needs real layout).
// A shrunken window stands in for iOS's stuck viewport.
const { chromium } = require('playwright');
const URL = 'http://127.0.0.1:8080/';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const D = new Date(); const TODAY = `${D.getFullYear()}-${String(D.getMonth() + 1).padStart(2, '0')}-${String(D.getDate()).padStart(2, '0')}`;
const task = (i) => ({ id: 't' + i, title: 'Task ' + i, notes: '', date: TODAY, time: null, duration: null, priority: 0, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: i, createdAt: 1 });
const data = { version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1, timeFormat: '12' }, categories: [], tasks: Array.from({ length: 20 }, (_, i) => task(i + 1)), habits: [], logs: {}, journal: {}, exercises: [], workouts: [] };

async function open(browser, standalone) {
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, screen: { width: 393, height: 852 }, serviceWorkers: 'block', colorScheme: 'light' });
  await ctx.addInitScript(([d, s]) => {
    if (s) Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true, configurable: true });
    if (localStorage.getItem('dailyTracker:profiles')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p', profiles: [{ id: 'p', name: 'Me', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:p', d);
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
  }, [JSON.stringify(data), standalone]);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(URL); await p.waitForTimeout(500);
  return { ctx, p };
}
const read = (p) => p.evaluate(() => ({
  pin: document.documentElement.style.getPropertyValue('--pin-y'),
  nav: Math.round(document.getElementById('nav').getBoundingClientRect().bottom),
  fab: Math.round(document.querySelector('.fab').getBoundingClientRect().bottom),
  y: window.scrollY,
}));
const until = async (p, fn, ms = 2000) => { const end = Date.now() + ms; let r; while (Date.now() < end) { r = await read(p); if (fn(r)) return r; await p.waitForTimeout(50); } return r; };

(async () => {
  const browser = await chromium.launch();
  const { ctx, p } = await open(browser, true);
  let r = await read(p);
  assert(r.pin === '' && r.nav === 852, `normal: bar on the bottom edge, no shift (${JSON.stringify(r)})`);
  const fab0 = r.fab;
  await p.evaluate(() => window.scrollTo(0, 300)); await p.waitForTimeout(100);

  await p.setViewportSize({ width: 393, height: 525 });
  r = await until(p, (x) => x.pin === '327px');
  assert(r.pin === '327px', `stuck viewport: shifted by the lost height (${r.pin})`);
  assert(r.nav === 852 && r.fab === fab0, `bar and + back on the bottom edge (${r.nav}, ${r.fab})`);
  assert(Math.abs(r.y - 300) < 2, `scroll position kept (${r.y})`);

  await p.evaluate(() => { const i = document.createElement('input'); i.id = 'kb'; document.body.append(i); i.focus(); window.dispatchEvent(new Event('resize')); });
  r = await until(p, (x) => x.pin === '');
  assert(r.pin === '', 'typing: no shift (the keyboard owns the bottom)');
  await p.evaluate(() => document.getElementById('kb').blur());
  r = await until(p, (x) => x.pin === '327px');
  assert(r.pin === '327px', 'keyboard closed while still stuck: shifted again');

  await p.setViewportSize({ width: 393, height: 852 });
  r = await until(p, (x) => x.pin === '');
  assert(r.pin === '' && r.nav === 852, `viewport recovers: shift removed (${JSON.stringify(r)})`);

  await p.goto(URL + '#/stats'); await p.waitForTimeout(400);
  await p.setViewportSize({ width: 393, height: 600 });
  r = await until(p, (x) => x.pin === '252px');
  assert(r.pin === '252px' && r.nav === 852, `Stats (no + button): shift still right (${JSON.stringify(r)})`);
  await ctx.close();

  const tab = await open(browser, false);
  await tab.p.setViewportSize({ width: 393, height: 525 }); await tab.p.waitForTimeout(300);
  r = await read(tab.p);
  assert(r.pin === '' && r.nav === 525, 'Safari tab (not the Home Screen app): never shifted');
  await tab.ctx.close();

  assert(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await browser.close();
})();
