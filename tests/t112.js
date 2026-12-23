// Release 2.0.0 (BACKLOG #171 items 6 and 7): closed-app reminders without a switch, and the upcoming-reminders sheet.
// No server needed: push.js `pushNeeds()` decides what Settings › Reminders says (signed out / Allow notifications / blocked /
// iPhone browser tab / turns itself on), `autoEnablePush` only acts when the permission is already granted, and "N reminders set"
// opens a sheet of the next 7 days (own reminders and, through the household provider, items assigned to you).
const { chromium } = require('playwright');
const APP = 'http://localhost:8080/';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const pad = (n) => String(n).padStart(2, '0');
const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const day = (n) => keyOf(new Date(Date.now() + n * 86400000));
const task = (id, title, date, time) => ({ id, title, notes: '', date, time, duration: null, priority: 0, category: null, reminder: 0, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, createdAt: 1 });
const data = (o = {}) => ({ version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1, notifications: true, timeFormat: '24' }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });
const UA_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

async function openApp(browser, { hash = '', perm = 'default', registerKey = true, ua = null, profile = data() } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', colorScheme: 'light', ...(ua ? { userAgent: ua } : {}) });
  const calls = [];
  await ctx.route('**/api/**', (r) => { calls.push(r.request().method() + ' ' + new URL(r.request().url()).pathname); r.abort(); });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => { calls.push(r.request().method() + ' ' + new URL(r.request().url()).pathname); r.abort(); });
  await ctx.addInitScript(([perm0, rk, prof]) => {
    if (!window.PushManager) window.PushManager = function PushManager() {};
    // A fake service worker registration: it only notes that something tried to subscribe this device (then stops).
    try { Object.defineProperty(navigator.serviceWorker, 'ready', { configurable: true, get: () => Promise.resolve({ pushManager: { getSubscription: async () => null, subscribe: async () => { sessionStorage.setItem('__subscribed', '1'); throw new Error('stop here'); } } }) }); } catch { /* ignore */ }
    if (window.Notification) { Object.defineProperty(Notification, 'permission', { configurable: true, get: () => sessionStorage.getItem('__perm') || perm0 }); Notification.requestPermission = async () => { sessionStorage.setItem('__perm', 'granted'); return 'granted'; }; }
    if (localStorage.getItem('dailyTracker:profiles')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p', profiles: [{ id: 'p', name: 'Me', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:p', JSON.stringify(prof));
    if (rk) localStorage.setItem('dailyTracker:pushConfig', JSON.stringify({ registerKey: 'a-register-key-123' }));
  }, [perm, registerKey, profile]);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(m.text()); });
  await p.goto(APP + hash); await p.waitForTimeout(700);
  return { ctx, p, calls };
}
const go = (p, hash) => p.evaluate((x) => { location.hash = x; }, hash).then(() => p.waitForTimeout(500));
const needs = (p) => p.evaluate(async () => (await import('./js/push.js')).pushNeeds());
const text = (p, sel) => p.textContent(sel).then((t) => (t || '').replace(/\s+/g, ' ')).catch(() => '');

(async () => {
  const browser = await chromium.launch();

  // ===== #6 closed-app reminders: no switch =====
  {
    const { ctx, p } = await openApp(browser, { perm: 'default', registerKey: false });
    assert((await needs(p)) === 'signin', 'N1 signed out (no account, no register key): "signin"');
    await go(p, '#settings/reminders');
    assert(/Sign in to get reminders when the app is closed/.test(await text(p, '.view-settings')) && await p.locator('[aria-label="Remind me even when the app is closed"]').count() === 0, 'N2 signed out: one line, no switch');
    assert(await p.locator('#push-allow').count() === 0, 'N3 …and no Allow button');
    await ctx.close();
  }
  {
    const { ctx, p } = await openApp(browser, { perm: 'default' });
    assert((await needs(p)) === 'allow', 'A1 permission not asked yet: "allow"');
    await go(p, '#settings/reminders');
    assert(await p.locator('#push-allow').count() === 1 && await p.locator('[aria-label="Remind me even when the app is closed"]').count() === 0, 'A2 one "Allow notifications" button and no switch');
    assert(await p.evaluate(() => sessionStorage.getItem('__subscribed')) === null, 'A3 nothing was started without a tap (never asks for permission by itself)');
    assert(await p.evaluate(() => (sessionStorage.getItem('__perm') || 'default')) === 'default', 'A3b the permission was not requested');
    await p.click('#push-allow'); await p.waitForTimeout(800);
    assert(await p.evaluate(() => sessionStorage.getItem('__perm')) === 'granted', 'A4 the tap asks for permission');
    await ctx.close();
  }
  {
    const { ctx, p } = await openApp(browser, { perm: 'denied' });
    assert((await needs(p)) === 'denied', 'D1 blocked: "denied"');
    await go(p, '#settings/reminders');
    const t = await text(p, '.push-status');
    assert(/blocked/i.test(t) && /Settings|lock|site/i.test(t) && await p.locator('#push-allow').count() === 0, 'D2 blocked: how to re-allow it, no button: ' + t.slice(0, 120));
    await ctx.close();
  }
  {
    const { ctx, p } = await openApp(browser, { perm: 'default', ua: UA_IPHONE });
    assert((await needs(p)) === 'install', 'I1 iPhone browser tab: "install"');
    await go(p, '#settings/reminders');
    const t = await text(p, '.push-status');
    assert(/add ToozDaily to your Home Screen/i.test(t) && await p.locator('#push-allow').count() === 0, 'I2 only Add to Home Screen steps, no Allow button: ' + t.slice(0, 120));
    await ctx.close();
  }
  {
    const { ctx, p } = await openApp(browser, { perm: 'granted' });
    assert((await needs(p)) === 'auto', 'G1 permission granted + register key: "auto" (turns on by itself)');
    await p.waitForTimeout(800);
    assert(await p.evaluate(() => sessionStorage.getItem('__subscribed')) === '1', 'G2 it tried to subscribe this device on its own (no tap, no switch)');
    await go(p, '#settings/reminders');
    assert(await p.locator('#push-allow').count() === 0 && await p.locator('[aria-label="Remind me even when the app is closed"]').count() === 0, 'G3 no button and no switch');
    assert(/How reminders work/.test(await text(p, '.view-settings')), 'G4 the "How reminders work" row is still there');
    await p.locator('.view-settings .info-btn, .view-settings [aria-label*="How reminders work"]').first().click().catch(() => {});
    await p.waitForTimeout(300);
    const how = await text(p, '.sheet-root.open');
    assert(!how || (/turns on by itself/.test(how) && !/switch/.test(how)), 'G5 its text no longer mentions a switch: ' + how.slice(0, 160));
    await ctx.close();
  }

  // ===== 4.4.0: signing up at every open, unless switched off on purpose =====
  {
    const off = data(); off.settings.notifications = false;
    const tried = (p) => p.evaluate(() => sessionStorage.getItem('__subscribed'));
    const { ctx, p } = await openApp(browser, { perm: 'granted', profile: off, hash: '#settings/reminders' });
    assert(await tried(p) === null, 'S1 in use with notifications off when the update arrives: left off');
    await p.evaluate(() => localStorage.setItem('dailyTracker:notifChoice', 'auto'));
    await p.reload(); await p.waitForFunction(() => sessionStorage.getItem('__subscribed') === '1', null, { timeout: 5000 }).catch(() => {});
    assert(await tried(p) === '1', 'S2 never switched off: the next open signs it up, though the setting was never on');
    await p.evaluate(async () => { (await import('./js/store.js')).update((s) => { s.settings.notifications = true; }); await (await import('./js/notifSwitch.js')).switchNotifications(false); sessionStorage.removeItem('__subscribed'); });
    await p.reload(); await p.waitForTimeout(1000);
    assert(await tried(p) === null, 'S3 switched off in the app: the next open leaves it off');
    await p.evaluate(async () => { await (await import('./js/notifSwitch.js')).switchNotifications(true); });
    await p.waitForFunction(() => sessionStorage.getItem('__subscribed') === '1', null, { timeout: 5000 }).catch(() => {});
    assert(await tried(p) === '1', 'S4 switched back on: signed up right away');
    await ctx.close();
  }
  {
    const { ctx, p } = await openApp(browser, { perm: 'default', profile: (() => { const d = data(); d.settings.notifications = false; return d; })() });
    await p.evaluate(() => localStorage.setItem('dailyTracker:noticeTest', '1'));
    await p.reload(); await p.waitForTimeout(700);
    assert(/Notifications aren’t set up on this phone/.test(await text(p, '.rem-notice')), 'S5 never asked: Today offers it even with no reminders');
    await p.click('#rem-turn-on'); await p.waitForFunction(() => sessionStorage.getItem('__subscribed') === '1', null, { timeout: 5000 }).catch(() => {});
    assert(await p.evaluate(() => sessionStorage.getItem('__perm') + sessionStorage.getItem('__subscribed')) === 'granted1' && await p.locator('.rem-notice').count() === 0, 'S6 one tap asks, signs up and closes the notice');
    await ctx.close();
  }

  // ===== #7 (2.4.0): no "N reminders set" banner / upcoming list; My Reminders lists your own reminders instead =====
  {
    const prof = data({ tasks: [task('t1', 'Dentist', day(1), '10:00'), task('t2', 'Soon one', day(2), '09:30'), task('t3', 'Far away', day(12), '09:00'), task('t4', 'Done one', day(1), '08:00')] });
    prof.tasks[3].done = true;
    const { ctx, p } = await openApp(browser, { perm: 'granted', profile: prof });
    await go(p, '#settings/reminders');
    assert(await p.locator('#rem-count').count() === 0 && await p.locator('.reminder-banner').count() === 0, 'U1 (2.4.0) no reminder count banner while notifications work');
    const rows = (await p.locator('#set-my-reminders .rem-row').allInnerTexts()).join(' | ');
    assert(/Dentist/.test(rows) && /Soon one/.test(rows) && /Far away/.test(rows) && !/Done one/.test(rows), 'U2 My Reminders lists the open one-time tasks, not the done one: ' + rows);
    await ctx.close();
  }

  assert(errs.length === 0, 'no page errors: ' + errs.slice(0, 3).join(' | '));
  await browser.close();
})().catch((e) => { console.log('FAIL: ' + (e && e.stack || e)); process.exit(1); });
