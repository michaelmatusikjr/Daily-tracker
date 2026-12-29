// Guide: the full-screen moment when something is checked off, in each look. Needs a browser: animations, taps and layers.
// SHOTS=dir saves a strip of frames for each look.
const { chromium } = require('playwright');
const APP = 'http://localhost:8080/';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const pad = (n) => String(n).padStart(2, '0');
const plus = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const LOOKS = ['fields', 'bento', 'editorial', 'talk', 'orbit'];
const LONG = 'Pick up the dry cleaning and return the library books before it closes <b>today</b>';
const task = (id, title, o = {}) => ({ id, title, notes: '', date: plus(0), time: null, duration: null, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, createdAt: 1, ...o });
const habit = (id, name, o = {}) => ({ id, name, emoji: '📖', color: '#16a34a', schedule: { type: 'daily' }, goal: { type: 'check' }, target: null, reminder: null, order: 1, createdAt: plus(-5), archived: false, ...o });
const data = () => ({ version: 6, settings: { onboarded: true, theme: 'light', notifications: false, timeFormat: '12' }, logs: {}, journal: {}, exercises: [], workouts: [],
  tasks: [...LOOKS.flatMap((l) => [task(`a-${l}`, `Task ${l}`), task(`l-${l}`, `${LONG} ${l}`)]), task('un', 'Undo me'), task('menu', 'From the menu'), task('early', 'Next week', { date: plus(3) }), task('late', 'Left over', { date: plus(-1) })],
  habits: [habit('morning', 'Morning Prayer'), habit('water', 'Water', { goal: { type: 'count', target: 2, unit: 'cups' } }), habit('plan', 'Read Bible', { bible: { plan: 'canonical', start: plus(0), mode: 'any' } })] });

async function openApp(browser, o = {}) {
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', hasTouch: true, ...o });
  await c.route('**/*.workers.dev/**', (r) => r.abort());
  await c.addInitScript((d) => {
    if (localStorage.getItem('dailyTracker:profiles')) return;
    localStorage.setItem('dailyTracker:guide', '1');
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p1', profiles: [{ id: 'p1', name: 'Sam', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:p1', JSON.stringify(d));
  }, data());
  const p = await c.newPage(); p.errs = [];
  p.on('pageerror', (e) => p.errs.push(e.message));
  await p.goto(APP + '#guide'); await p.waitForSelector('.gd');
  return p;
}
const setLook = (p, l) => p.evaluate(async (id) => { const L = await import('./js/guide/looks.js'), { ctx } = await import('./js/ctx.js'); L.setGuideLook(id); ctx.rerender(); }, l);
// A card's typing dots come a frame after the card, and a tap on them only skips them.
const mine = async (p) => {
  await p.locator('.gd-home').click(); await p.locator('.gd-pick', { hasText: 'on the schedule' }).click();
  await p.waitForFunction(() => /Which one/.test(document.querySelector('.gd h1')?.textContent));
  await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await p.waitForFunction(() => !document.querySelector('.gd-flood, .gd-dots'));
};
const tile = (p, t) => p.locator('.gd-pick', { hasText: t }).first();
const shown = (p) => p.evaluate(() => document.querySelector('.gd-cheer')?.innerText.replace(/\n+/g, ' | ') ?? null);
const over = (p) => p.waitForFunction(() => !document.querySelector('.gd-cheer'));
const done = (p, id) => p.evaluate(async (x) => { const { getState } = await import('./js/store.js'), t = getState().tasks.find((y) => y.id === x); return !!t?.done; }, id);

/** Stops the moment at a time of its own, so a frame is the same on any machine. */
const hold = (p) => p.evaluate(() => { const real = window.setTimeout; window.__held = []; window.setTimeout = (fn, ms, ...a) => ([1000, 340].includes(ms) ? (window.__held.push(fn), 0) : real(fn, ms, ...a)); window.__real = real; });
const letGo = (p) => p.evaluate(() => { window.__held.splice(0).forEach((f) => f()); });
const at = (p, t) => p.evaluate((ms) => { for (const a of document.querySelector('.gd-cheer').getAnimations({ subtree: true })) { a.pause(); a.currentTime = ms; } }, t);
const cut = (p) => p.evaluate(() => {
  const out = [], q = document.querySelector('.gd-cheer');
  const n = document.createRange();
  for (const el of q.querySelectorAll('b, span, .gd-said, .gd-stamp')) { n.selectNodeContents(el); for (const r of n.getClientRects()) if (r.width > 1 && (r.left < 4 || r.right > innerWidth - 4) && getComputedStyle(el).display !== '-webkit-box') out.push(`${el.className || el.tagName} ${Math.round(r.left)}–${Math.round(r.right)}`); }
  const kids = [...q.querySelectorAll('.gd-tick, .gd-words, .gd-hero > b, .gd-hero > i, .gd-hero > span, .gd-said, .gd-heard, .gd-stamp, .gd-page > b')].filter((x) => !x.closest('.gd-hero > i, .gd-heard > i') || x.matches('i')).map((x) => [x, x.getBoundingClientRect()]);
  kids.forEach(([a, r], i) => { if (r.top < 0 || r.bottom > innerHeight) out.push(`${a.getAttribute('class') || a.tagName} leaves the screen`); kids.slice(i + 1).forEach(([b, s]) => { if (!a.contains(b) && !b.contains(a) && r.left < s.right && s.left < r.right && r.top < s.bottom - 1 && s.top < r.bottom - 1) out.push(`${a.getAttribute('class') || a.tagName} covers ${b.getAttribute('class') || b.tagName}`); }); });
  return out;
});

(async () => {
  const browser = await chromium.launch();
  const p = await openApp(browser);
  await hold(p);
  for (const l of LOOKS) {
    await setLook(p, l); await mine(p);
    for (const [t, id] of [[`Task ${l}`, `a-${l}`], [`${LONG} ${l}`, `l-${l}`]]) {
      const long = t.startsWith('Pick');
      if (process.env.SHOTS && !long) await p.screenshot({ path: `${process.env.SHOTS}/${l}-0.png` });
      await tile(p, t).click(); await p.waitForSelector('.gd-cheer', { timeout: 6000 }).catch(async (e) => { e.stack = `${l}, ${t}: ${await p.evaluate(() => document.querySelector('.gd h1').textContent + ' dots ' + document.querySelectorAll('.gd-dots').length)} ${e.stack}`; throw e; });
      if (!long) assert(new RegExp(`^${t}[ |]+done$`, 'i').test(await shown(p)) && await done(p, id), `A ${l}: it is saved, and the screen says what was checked off: ${await shown(p)}`);
      if (process.env.SHOTS && !long) for (const ms of [90, 200, 340, 480, 700]) { await at(p, ms); await p.screenshot({ path: `${process.env.SHOTS}/${l}-${pad(ms / 10)}.png` }); }
      await at(p, 1000);
      if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${l}-${long ? 'long' : '99'}.png` });
      const bad = await cut(p); assert(!bad.length, `A2 ${l}: everything fits, ${long ? 'also with a long name' : 'nothing covered'}: ${bad.join(', ')}`);
      assert(await p.evaluate(() => { const b = document.querySelector('.toast-action:last-child')?.getBoundingClientRect(); return b && !!document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)?.closest('.toast'); }), `A3 ${l}: Undo can be tapped meanwhile`);
      await letGo(p); // it leaves
      if (process.env.SHOTS && !long) for (const ms of [120, 240]) { await at(p, ms); await p.screenshot({ path: `${process.env.SHOTS}/${l}-x${ms}.png` }); }
      await letGo(p); await over(p);
    }
    assert(!(await p.locator('.gd-pick', { hasText: l }).count()), `A4 ${l}: then the list without them`);
  }
  await p.evaluate(() => { window.setTimeout = window.__real; });

  await setLook(p, 'fields'); await mine(p);
  await tile(p, 'Undo me').click(); await p.waitForSelector('.gd-cheer'); await p.locator('.toast-action:last-child').click(); await over(p);
  assert(!(await done(p, 'un')) && await tile(p, 'Undo me').count() === 1, 'B1 Undo during it ends it and brings the item back');
  await tile(p, 'Undo me').click(); await p.locator('.gd-cheer').click(); const t0 = Date.now(); await over(p);
  assert(Date.now() - t0 < 800 && await done(p, 'un'), 'B2 a tap skips the rest');
  await tile(p, 'Water').click(); await p.waitForFunction(() => [...document.querySelectorAll('.gd-pick')].some((b) => /1 of 2/.test(b.textContent)));
  assert(await shown(p) === null, 'B3 one more of a count is not the big moment'); await tile(p, 'Water').click(); await p.waitForSelector('.gd-cheer');
  assert(/^Water/.test(await shown(p)), 'B4 reaching the goal is'); await over(p);
  await tile(p, 'Read Bible').click(); await p.waitForSelector('.bible-reading'); await p.locator('.bible-reading button').first().click(); await p.waitForTimeout(300);
  assert(await shown(p) === null, 'B5 not over a form that is open'); await p.locator('#bible-done').click(); await p.waitForSelector('.gd-cheer'); assert(/^Read Bible/.test(await shown(p)), 'B6 but once it is closed'); await over(p);
  await p.evaluate(async () => { (await import('./js/actions.js')).toggleTask('menu', (await import('./js/dates.js')).todayKey()); }); await p.waitForSelector('.gd-cheer');
  assert(/^From the menu/.test(await shown(p)), 'B7 from a menu too'); await over(p);

  await tile(p, 'Left over').click(); await p.waitForFunction(() => /When did you finish it/.test(document.querySelector('.gd h1')?.textContent)); await p.locator('.gd-pick', { hasText: 'Just now' }).click(); await p.waitForSelector('.gd-cheer'); await over(p);
  await tile(p, 'Morning Prayer').click(); await p.waitForSelector('.gd-cheer');
  assert(await p.locator('.takeover').count() === 0, 'C1 the day’s last item gets its own moment first'); await p.waitForSelector('.takeover');
  assert(await p.locator('.gd-cheer').count() === 0 && /Everything done/.test(await p.locator('.takeover').innerText()), 'C2 then everything is done'); await p.keyboard.press('Escape'); await p.waitForFunction(() => !document.querySelector('.takeover'));

  await p.evaluate(() => { document.querySelector('.gd-home').click(); }); await p.locator('.gd-date').click(); await tile(p, 'Yesterday').click(); await p.waitForFunction(() => !document.querySelector('.gd-flood'));
  await tile(p, 'Morning Prayer').click(); await p.waitForSelector('.gd-cheer'); assert(/^Morning Prayer/.test(await shown(p)), 'D1 on an earlier day'); await over(p);
  await tile(p, 'Morning Prayer').click(); await p.waitForTimeout(200); assert(await shown(p) === null, 'D2 taking it back is quiet');
  await p.locator('.gd-home').click(); await p.locator('.gd-pill', { hasText: 'Full app' }).click(); await p.waitForSelector('.view-today'); await p.evaluate(async () => { (await import('./js/actions.js')).completeTaskEarly('early', (await import('./js/store.js')).getState().tasks.find((t) => t.id === 'early').date); }); await p.waitForTimeout(200);
  assert(await shown(p) === null, 'D3 the full app is as it was');

  // Scrolling with a thumb on a tile: real touches, in every look.
  const s = await openApp(browser, { hasTouch: true, isMobile: true, viewport: { width: 390, height: 600 } }), cdp = await s.context().newCDPSession(s);
  const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: 200, y }] });
  const face = (el) => { const c = getComputedStyle(el), next = el.nextElementSibling.getBoundingClientRect(); return [c.filter, c.transform, c.zIndex, c.backgroundImage, c.backgroundColor, c.color, document.elementFromPoint(next.left + next.width / 2, next.top + 4) === el].join(); };
  for (const l of LOOKS) {
    await setLook(s, l); await mine(s); await s.waitForTimeout(700);
    const third = s.locator('.gd-pick').nth(l === 'talk' ? 1 : 2), b = await third.boundingBox(), y = Math.min(b.y + 20, 500), was = await third.evaluate(face), top = () => s.evaluate(() => Math.max(document.querySelector('.gd-scene').scrollTop, document.querySelector('.gd-rest').scrollTop)), from = await top();
    await touch('touchStart', y); await new Promise((r) => setTimeout(r, l === 'fields' || l === 'bento' ? 200 : 40)); const seen = []; // a thumb that rests first, or not
    for (let i = 1; i <= 6; i++) { await touch('touchMove', y - i * 15); await new Promise((r) => setTimeout(r, 60)); if (i > 3) seen.push(await third.evaluate(face)); } // a held tile takes 0.12 s to let go
    assert(await top() > from + 20 && seen.every((x) => x === was), `F1 ${l}: the tile under the thumb stays as it is while the list scrolls: ${was} / ${seen.find((x) => x !== was)} (${await top()})`);
    await touch('touchEnd');
    await s.evaluate(() => { document.querySelectorAll('.gd-scene, .gd-rest').forEach((x) => { x.scrollTop = 0; }); });
  }
  await setLook(s, 'fields'); await mine(s); await s.waitForTimeout(700);
  const b2 = await s.locator('.gd-pick').nth(1).boundingBox(); await touch('touchStart', b2.y + 20); await new Promise((r) => setTimeout(r, 160));
  assert(await s.locator('.gd-pick.press').count() === 1 && await s.locator('.gd-pick').nth(1).evaluate((el) => { const c = getComputedStyle(el); return c.filter === 'none' && c.transform === 'none'; }), 'F2 a tile that is held shows it, without coming to the top'); await touch('touchEnd');

  const r = await openApp(browser, { reducedMotion: 'reduce' }); await mine(r); await tile(r, 'Undo me').click(); await r.waitForFunction(() => /Done: Undo me/.test(document.querySelector('#toasts')?.textContent));
  assert(await shown(r) === null, 'E1 with Reduce Motion only the message');
  assert(!p.errs.length && !r.errs.length && !s.errs.length, 'no page errors: ' + [...p.errs, ...r.errs, ...s.errs].join(' | '));
  await browser.close();
})().catch((e) => { console.log('FAIL: crashed: ' + e.stack); process.exit(1); });
