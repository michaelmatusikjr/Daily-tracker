// v1.12.1: Settings Defaults layout, habit reminder removed, retired weather settings/caches are dropped on load.
const { chromium } = require('playwright');
const APP = 'http://127.0.0.1:8080/';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const NOW = new Date(2026, 10, 18, 10, 0);
const dkey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const habit = (id, name, o = {}) => ({ id, name, emoji: '✅', color: '#6366f1', schedule: { type: 'daily', days: [] }, goal: { type: 'check', target: 1, unit: '' }, reminder: null, target: null, archived: false, order: 1, createdAt: '2026-11-01', ...o });
const base = (o = {}) => ({ version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1, notifications: true, ...(o.settings || {}) }, categories: [], tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o, ...(o.settings ? { settings: { onboarded: true, theme: 'light', weekStart: 1, notifications: true, ...o.settings } } : {}) });
async function open(browser, { data = base(), width = 390, init = null } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 844 }, serviceWorkers: 'block', hasTouch: true, permissions: ['notifications'] });
  await ctx.addInitScript(([d, x]) => {
    if (localStorage.getItem('dailyTracker:profiles')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p', profiles: [{ id: 'p', name: 'Me', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:p', d);
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
    if (x) for (const [k, v] of Object.entries(x)) localStorage.setItem(k, v);
  }, [JSON.stringify(data), init]);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(m.text()); });
  await p.goto(APP); await p.waitForTimeout(900);
  return { ctx, p };
}
const go = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash).then(() => p.waitForTimeout(350));
const stored = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:p')));
const touch = async (cdp, type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });

(async () => {
  const browser = await chromium.launch();

  // ===== 1. Settings Defaults layout =====
  {
    const { ctx, p } = await open(browser);
    await go(p, '#settings/all');
    const r = await p.evaluate(() => {
      const out = {};
      for (const id of ['set-anytime-reminder', 'set-habit-warn']) {
        const el = document.getElementById(id), row = el.closest('.set-row'), text = row.querySelector('.set-text');
        const a = text.getBoundingClientRect(), b = el.getBoundingClientRect(), rr = row.getBoundingClientRect();
        out[id] = { textW: a.width, textRight: a.right, ctlLeft: b.left, ctlRight: b.right, rowRight: rr.right, ctlW: b.width };
      }
      return out;
    });
    for (const [id, v] of Object.entries(r)) {
      assert(v.textW > 150, `A1 ${id}: label column ${Math.round(v.textW)}px wide (>150)`);
      assert(v.ctlLeft >= v.textRight - 0.5 && v.ctlRight <= v.rowRight + 0.5, `A2 ${id}: control sits right of the text, inside the row`);
      assert(v.ctlW <= 0.46 * (v.rowRight - 0) + 1, `A3 ${id}: control is compact (${Math.round(v.ctlW)}px)`);
    }
    await ctx.close();
  }

  // ===== 2. Habit reminder removed =====
  {
    const data = base({ habits: [habit('h1', 'Read', { reminder: '21:00', target: '22:00', warn: 30 }), habit('h2', 'Stretch', { reminder: '07:00' })] });
    const { ctx, p } = await open(browser, { data });
    await go(p, '#habits');
    await p.click('.habit-open:has-text("Read")'); await p.waitForTimeout(300);
    assert(!/Reminder at/.test(await p.textContent('.detail-hero')), 'B1 habit detail has no "Reminder at" line for legacy data');
    await go(p, '#habits');
    await p.click('button[aria-label="Add habit"], .page-head button:has-text("Add")').catch(() => {});
    await p.evaluate(async () => { const F = await import('./js/forms.js'); const S = await import('./js/store.js'); F.openHabitForm(S.getState().habits.find((x) => x.id === 'h1')); });
    await p.waitForTimeout(400);
    const labels = await p.$$eval('.sheet .field-label, .sheet .group-label, .sheet label, .sheet legend', (e) => e.map((x) => x.textContent.trim()));
    assert(labels.length > 3 && !labels.some((t) => /^Reminder$/.test(t)), 'B2 habit form has no "Reminder" field: ' + labels.join('|'));
    assert(labels.some((t) => /Warn me before/.test(t)), 'B3 habit form still has "Warn me before"');
    await p.click('.sheet button:has-text("Save")'); await p.waitForTimeout(400);
    const s = await stored(p);
    assert(s.habits.find((x) => x.id === 'h1').reminder === null && s.habits.find((x) => x.id === 'h2').reminder === '07:00', 'B4 saving clears the old reminder on the edited habit only');
    const info = await p.evaluate(async () => {
      const N = await import('./js/notify.js'); const P = await import('./js/push.js');
      const occ = N.reminderOccurrences(new Date(2026, 10, 17, 0, 0).getTime(), new Date(2026, 10, 19, 23, 0).getTime()).map((o) => o.key);
      const rules = P.buildRules({ today: '2026-11-18' }).rules;
      return { occ, rules: rules.map((r) => r.id) };
    });
    assert(!info.occ.some((k) => /:h:h2:/.test(k)) && !info.occ.some((k) => /:h:h1:/.test(k)), 'B5 no local time-of-day habit timers: ' + info.occ.length);
    assert(!info.rules.some((id) => /:h:h[12]$/.test(id)), 'B6 no push rule for habit reminders');
    await ctx.close();
  }
  {
    // Warning still produces a rule/timer.
    const data = base({ settings: { habitWarnDefault: 0 }, habits: [habit('h1', 'Read', { reminder: '21:00', target: '22:00', warn: 30 })] });
    const { ctx, p } = await open(browser, { data });
    const info = await p.evaluate(async () => {
      const N = await import('./js/notify.js'); const P = await import('./js/push.js');
      return { occ: (() => { const d = new Date(); d.setHours(0, 0, 0, 0); return N.reminderOccurrences(d.getTime(), d.getTime() + 47 * 3600000); })().map((o) => o.key), rules: P.buildRules({ today: '2026-11-18' }).rules.map((r) => r.id) };
    });
    assert(info.occ.some((k) => /:hw:h1:/.test(k)) && !info.occ.some((k) => /:h:h1:/.test(k)), 'B7 warning timer exists, reminder timer does not: ' + info.occ.join(','));
    assert(info.rules.some((id) => /:hw:h1$/.test(id)) && !info.rules.some((id) => /:h:h1$/.test(id)), 'B8 warning push rule exists, reminder rule does not: ' + info.rules.join(','));
    await ctx.close();
  }

  // ===== 3. Retired weather data is dropped on load (2.2.0) =====
  {
    const data = base({ settings: { weather: { on: true, units: 'F', selected: 'a1', locations: [{ id: 'a1', name: 'Springfield', lat: 39.78, lon: -89.65 }] } } });
    const { ctx, p } = await open(browser, { data, init: { 'dailyTracker:weatherCache': '{"x":1}', 'dailyTracker:weatherPos': '{"lat":1,"lon":2}' } });
    await p.waitForTimeout(500);
    const r = await p.evaluate(async () => ({ st: (await import('./js/store.js')).getState().settings.weather, cache: localStorage.getItem('dailyTracker:weatherCache'), pos: localStorage.getItem('dailyTracker:weatherPos') }));
    assert(r.st === undefined, 'C1 settings.weather is undefined after load: ' + JSON.stringify(r.st));
    assert(r.cache === null && r.pos === null, 'C2 weatherCache / weatherPos removed from localStorage: ' + JSON.stringify([r.cache, r.pos]));
    assert(await p.locator('.weather-line, .weather-slot').count() === 0, 'C3 no weather line on Today');
    await ctx.close();
  }

  assert(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  await browser.close();
})();
