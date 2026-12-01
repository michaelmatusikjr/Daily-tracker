// v1.25.1: weather falls back to the US National Weather Service when Open-Meteo fails (it answered
// HTTP 503 "The service is overloaded"); a habit tapped on a future day says why nothing happened;
// the Bible plan's read-ahead button says "the next day's readings".
const { chromium } = require('playwright');
const APP = 'http://127.0.0.1:8080/';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const NOW = new Date(2026, 11, 1, 8, 0); // Tue Dec 1 2026, 08:00
const CORS = { 'access-control-allow-origin': '*' };
const base = () => ({
  version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1 }, categories: [], tasks: [],
  habits: [{ id: 'h1', name: 'Stretch', color: '#10b981', emoji: '🧘', schedule: { type: 'daily' }, goal: { type: 'check' }, createdAt: '2026-11-01' }],
  logs: {}, journal: {}, exercises: [], workouts: [],
});
const per = (name, start, end, day, t, pop, text) => ({ name, startTime: start, endTime: end, isDaytime: day, temperature: t, temperatureUnit: 'F', probabilityOfPrecipitation: { unitCode: 'wmoUnit:percent', value: pop }, shortForecast: text });
const PERIODS = [
  per('Today', '2026-12-01T08:00:00-06:00', '2026-12-01T18:00:00-06:00', true, 60, 30, 'Partly Sunny'),
  per('Tonight', '2026-12-01T18:00:00-06:00', '2026-12-02T06:00:00-06:00', false, 41, 10, 'Mostly Clear'),
  per('Wednesday', '2026-12-02T06:00:00-06:00', '2026-12-02T18:00:00-06:00', true, 65, 70, 'Chance Rain Showers'),
  per('Wednesday Night', '2026-12-02T18:00:00-06:00', '2026-12-03T06:00:00-06:00', false, 45, 20, 'Cloudy'),
  per('Thursday', '2026-12-03T06:00:00-06:00', '2026-12-03T18:00:00-06:00', true, 50, null, 'Sunny'),
];

async function open(browser, { meteo = 503, nws = 'ok' } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', geolocation: { latitude: 33.0198, longitude: -96.6989 }, permissions: ['geolocation'] });
  const net = { meteo: 0, points: [], nws: 0 };
  await ctx.route(/api\.open-meteo\.com\/v1\/forecast/, (r) => { net.meteo++; return r.fulfill({ status: meteo, headers: CORS, contentType: 'application/json', body: '{"error":true,"reason":"The service is overloaded"}' }); });
  await ctx.route(/api\.weather\.gov\/points\//, (r) => {
    net.points.push(r.request().url());
    if (nws === 'fail') return r.fulfill({ status: 500, headers: CORS, body: '{}' });
    return r.fulfill({ status: 200, headers: CORS, contentType: 'application/geo+json', body: JSON.stringify({ properties: { forecast: 'https://api.weather.gov/gridpoints/FWD/90,120/forecast', timeZone: 'America/Chicago' } }) });
  });
  await ctx.route(/api\.weather\.gov\/gridpoints\//, (r) => { net.nws++; return r.fulfill({ status: 200, headers: CORS, contentType: 'application/geo+json', body: JSON.stringify({ properties: { periods: PERIODS } }) }); });
  await ctx.route(/nominatim\.openstreetmap\.org/, (r) => r.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify({ address: { city: 'Plano' } }) }));
  for (const re of [/bigdatacloud/, /zippopotam/, /geocoding-api/]) await ctx.route(re, (r) => r.abort());
  await ctx.addInitScript((d) => {
    if (localStorage.getItem('dailyTracker:profiles')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p', profiles: [{ id: 'p', name: 'Me', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:p', d);
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
    localStorage.setItem('dailyTracker:whatsNewSeen', '9.9.9');
  }, JSON.stringify(base()));
  const p = await ctx.newPage();
  await p.clock.install({ time: NOW });
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  await p.goto(APP); await p.waitForTimeout(700);
  return { ctx, p, net };
}
const line = (p) => p.locator('.weather-slot').first().textContent().catch(() => null);

(async () => {
  const browser = await chromium.launch();

  // ===== A. Open-Meteo overloaded (503) → NWS backup =====
  {
    const { ctx, p, net } = await open(browser);
    await p.clock.runFor(2500); await p.waitForTimeout(500);
    const t = await line(p);
    assert(net.meteo >= 1 && net.points.length === 1 && net.nws === 1, `A1 Open-Meteo tried (${net.meteo}), then NWS points + forecast`);
    assert(/points\/33\.02,-96\.7$/.test(net.points[0]), 'A2 NWS gets 2-decimal coordinates only: ' + net.points[0]);
    assert(t && t.includes('Plano') && t.includes('⛅') && t.includes('60° / 41°') && t.includes('💧 30%'), 'A3 today from NWS: "⛅ 60° / 41° · 💧 30%": ' + t);
    await p.click('button[aria-label="Next day"]'); await p.waitForTimeout(350);
    const t2 = await line(p);
    assert(t2 && t2.includes('🌧️') && t2.includes('65° / 41°') && t2.includes('💧 70%'), 'A4 tomorrow: high from the day, low from the night ending that morning, rain icon: ' + t2);
    const cache = await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:weatherCache')));
    const e = cache && cache['33.02,-96.70'];
    assert(e && e.tz === 'America/Chicago' && Math.abs(e.days['2026-12-01'].hi - 15.6) < 0.1 && e.days['2026-12-03'].pop === 20, 'A5 cached in °C with the NWS time zone: ' + JSON.stringify(cache).slice(0, 300));
    await ctx.close();
  }

  // ===== B. Both fail → error names both =====
  {
    const { ctx, p } = await open(browser, { nws: 'fail' });
    await p.clock.runFor(2500); await p.waitForTimeout(500);
    const t = await line(p);
    assert(t && /Weather unavailable/.test(t), 'B1 both down: "Weather unavailable · Retry": ' + t);
    await p.click('.weather-line button'); await p.waitForTimeout(400);
    const sheet = await p.locator('.sheet').last().textContent();
    assert(/HTTP 503/.test(sheet) && /backup: HTTP 500/.test(sheet), 'B2 the location menu shows both errors: ' + sheet.slice(0, 200));
    await ctx.close();
  }

  // ===== C. parseNws / nwsCode / coverage =====
  {
    const { ctx, p } = await open(browser, { meteo: 200 });
    const r = await p.evaluate(async () => {
      const m = await import('./js/weather.js');
      return {
        evening: m.parseNws([{ startTime: '2026-12-01T18:00:00-06:00', endTime: '2026-12-02T06:00:00-06:00', isDaytime: false, temperature: 41, temperatureUnit: 'F', shortForecast: 'Clear' }]),
        bad: m.parseNws('x'), junk: m.parseNws([{ startTime: 'nope', isDaytime: true, temperature: 'hot' }]),
        codes: ['Thunderstorms Likely', 'Light Snow', 'Patchy Fog', 'Mostly Cloudy', 'Mostly Sunny', 'Sunny', 'Windy'].map(m.nwsCode),
        area: [m.inNwsArea(33.02, -96.7), m.inNwsArea(21.3, -157.8), m.inNwsArea(52.5, 13.4), m.inNwsArea(-33.9, 151.2)],
      };
    });
    assert(r.evening === null && r.bad === null && r.junk === null, 'C1 no daytime high → no day (the old cached day is kept instead); junk → null');
    assert(JSON.stringify(r.codes) === JSON.stringify([95, 71, 45, 3, 1, 0, null]), 'C2 short forecast → weather code: ' + r.codes);
    assert(JSON.stringify(r.area) === '[true,true,false,false]', 'C3 backup only for US coordinates: ' + r.area);
    await ctx.close();
  }

  // ===== D. Habit on a future day → toast, nothing logged =====
  {
    const { ctx, p } = await open(browser, { meteo: 200 });
    await p.click('button[aria-label="Next day"]'); await p.waitForTimeout(350);
    const btn = p.locator('.habit-row .habit-check').first();
    assert(await btn.getAttribute('aria-disabled') === 'true', 'D1 future check looks disabled but still takes the tap: ' + (await btn.getAttribute('aria-disabled')) + ' ' + (await btn.isDisabled()));
    await btn.click({ force: true }); await p.waitForTimeout(300); // Playwright treats aria-disabled as disabled; a real tap still fires
    const toast = await p.locator('#toasts').textContent();
    assert(/Habits can only be completed today or on past days/.test(toast), 'D2 toast explains: ' + toast);
    const logs = await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:p')).logs);
    assert(!JSON.stringify(logs).includes('2026-12-02'), 'D3 nothing logged for the future day');
    await p.click('button[aria-label="Previous day"]'); await p.waitForTimeout(350);
    await p.locator('.habit-row .habit-check').first().click(); await p.waitForTimeout(300);
    assert(await p.locator('.habit-row .habit-check.done').count() === 1, 'D4 today still checks off normally');
    await ctx.close();
  }

  assert(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  await browser.close();
})();
