// v1.28.0 (#102): the welcome tour is run by Tooz in the same viewer as What's new (js/tourViewer.js). First run shows it; its three pages play on
// the practice copy; the name field and the "example habits" box still work; Skip works; a replay from Settings never seeds again.
// Phone size. Real app timers; Tooz's clock (inside the iframe) is stepped by hand (tests/h127.js).
const { chromium, assert, base, habit, open, stored, playPage, inFrame, finish } = require('./h127.js');

const fresh = () => base({ settings: { onboarded: false, theme: 'light', accent: 'indigo', weekStart: 1, timeFormat: '12', notifications: false } });
const count = (p, sel) => p.locator(sel).count();
const openFresh = async (browser, data = fresh()) => {
  const { ctx, p } = await open(browser, { data, clock: false });
  const warns = [];
  p.on('console', (m) => { if (/\[Tooz\]/.test(m.text())) warns.push(m.text()); });
  await p.waitForSelector('.onboarding.ob-welcome.show', { timeout: 8000 }).catch(() => {});
  return { ctx, p, warns };
};
const onPage = (p, n, st = 'playing') => p.waitForFunction(([n, st]) => /^(\d+) of/.exec(document.querySelector('.ob-welcome .wn-count')?.textContent || '')?.[1] === String(n) && (!st || document.querySelector('.ob-welcome').dataset.demo === st), [n, st], { timeout: 20000 });
const goNext = async (p) => { await p.click('.ob-welcome .ob-next'); };

(async () => {
  const browser = await chromium.launch();

  // ===== A. First run: the Tooz welcome tour; its pages play for real on the copy =====
  {
    const { ctx, p, warns } = await openFresh(browser);
    assert(await count(p, '.onboarding.ob-welcome') === 1 && await count(p, '.ob-welcome iframe.wn-frame') === 1 && /Daily Tracker/.test(await p.textContent('.ob-welcome .ob-brand')), 'A1 first run shows the welcome tour in the viewer (one iframe)');
    assert(await p.textContent('.ob-welcome .wn-count') === '1 of 3' && await count(p, '.ob-welcome .ob-dot') === 3, 'A2 three pages, counter "1 of 3"');
    assert((await p.$$eval('.ob-welcome .wn-card h2', (e) => e.map((x) => x.textContent))).join('|') === 'Plan your day in seconds|Build habits that stick|Everything stays on your device', 'A3 the three titles are unchanged');
    assert(await count(p, '.ob-welcome .ob-name') === 1 && await count(p, '.ob-welcome .ob-check input[type=checkbox]') === 1 && await p.isChecked('.ob-welcome .ob-check input'), 'A4 the name field and the (ticked) example-habits box are there');
    await onPage(p, 1);
    assert(await playPage(p) === 'done', 'A5 page 1 plays to the end');
    const gym = await inFrame(p, ([api]) => api.state().tasks.find((t) => /Gym/.test(t.title)));
    assert(gym && gym.time === '18:00' && gym.title === 'Gym', 'A6 page 1: he tapped +, typed "Gym 6pm" and added it: ' + JSON.stringify(gym && { t: gym.title, time: gym.time }));
    assert(await inFrame(p, () => [...document.querySelectorAll('#main li.task')].some((li) => /Gym/.test(li.textContent) && /6\s*PM/.test(li.textContent))), 'A7 and it shows at 6 PM on Today');
    await goNext(p); await onPage(p, 2);
    assert(await playPage(p) === 'done', 'A8 page 2 plays to the end');
    assert(await inFrame(p, async ([api]) => { const k = (await api.use('dates.js')).todayKey(); return [api.state().logs['dm-stretch'][k], api.state().logs['dm-water'][k]].join(); }) === '1,4', 'A9 page 2: a habit was checked off and the counted one went 3 → 4');
    await goNext(p); await onPage(p, 3);
    assert(await p.textContent('.ob-welcome .ob-next') === 'Get started', 'A10 the last page says "Get started"');
    assert(await playPage(p) === 'done', 'A11 page 3 plays to the end');
    const inputs = await p.evaluate(() => ['.ob-name', '.ob-check input'].map((s) => { const el = document.querySelector('.ob-welcome ' + s), r = el.getBoundingClientRect(); const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return el === top || el.contains(top) || top.closest('label') === el.closest('label'); }));
    assert(inputs.every(Boolean), 'A12 nothing covers the name field or the checkbox');
    // the real profile never saw the practice data
    const real = await stored(p);
    assert(!real.tasks.some((t) => /Gym/.test(t.title)) && real.habits.length === 0, 'A14 the real profile has none of the practice copy’s data');

    // finish: name + examples
    await p.fill('.ob-welcome .ob-name', 'Sam');
    await p.click('.ob-welcome .ob-next'); await p.waitForTimeout(600);
    const s = await stored(p);
    assert(await count(p, '.onboarding') === 0 && s.settings.onboarded === true && s.habits.length > 0, 'A15 Get started closes the tour, marks the profile onboarded and adds the example habits (' + s.habits.length + ')');
    assert(await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:profiles')).profiles[0].name) === 'Sam', 'A16 the name was saved');
    assert(await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:tips')).settingsMoved === true), 'A17 the settings tip is marked seen');
    assert(await p.evaluate(() => !document.querySelector('[inert]')), 'A18 the app is usable again');
    assert(warns.length === 0, 'A19 no [Tooz] warnings: ' + warns.join(' | '));
    await ctx.close();
  }

  // ===== B. Unticked box, and Skip =====
  {
    const { ctx, p } = await openFresh(browser);
    await onPage(p, 1, null);
    await p.locator('.ob-welcome .ob-dot').nth(2).click(); await onPage(p, 3, null);
    await p.uncheck('.ob-welcome .ob-check input');
    await p.click('.ob-welcome .ob-next'); await p.waitForTimeout(600);
    const s = await stored(p);
    assert(s.settings.onboarded === true && s.habits.length === 0, 'B1 with the box unticked, Get started adds no examples');
    await ctx.close();
  }
  {
    const { ctx, p } = await openFresh(browser);
    await p.locator('.ob-welcome .ob-dot').nth(2).click(); await onPage(p, 3, null);
    await p.fill('.ob-welcome .ob-name', 'Kim');
    await p.click('.ob-welcome .ob-skip'); await p.waitForTimeout(600);
    const s = await stored(p);
    assert(await count(p, '.onboarding') === 0 && s.settings.onboarded === true && s.habits.length === 0, 'B2 Skip closes the tour and adds no examples');
    assert(await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:profiles')).profiles[0].name) === 'Kim', 'B3 a typed name is kept on Skip (as before)');
    await ctx.close();
  }
  {
    const { ctx, p } = await openFresh(browser);
    await p.keyboard.press('Escape'); await p.waitForTimeout(500);
    assert(await count(p, '.onboarding') === 0 && (await stored(p)).settings.onboarded === true, 'B4 Escape skips');
    await ctx.close();
  }

  // ===== C. Replay from Settings: the same tour, no name field, never seeds again =====
  {
    const { ctx, p, warns } = await open(browser, { data: base({ habits: [habit('h1', 'Floss')] }), clock: false }).then((r) => ({ ...r, warns: [] }));
    await p.evaluate(() => { location.hash = '#settings/all'; }); await p.waitForTimeout(700);
    await p.click('button:has-text("Show welcome tour")'); await p.waitForSelector('.ob-welcome.show');
    assert(await count(p, '.ob-welcome .ob-name') === 0 && await count(p, '.ob-welcome iframe') === 1, 'C1 the replay is the same Tooz tour, without the name field');
    assert(await p.isChecked('.ob-welcome .ob-check input') === false, 'C2 the examples box starts unticked on a replay');
    await p.locator('.ob-welcome .ob-dot').nth(2).click(); await onPage(p, 3, null);
    await p.check('.ob-welcome .ob-check input');
    await p.click('.ob-welcome .ob-next'); await p.waitForTimeout(600);
    const s = await stored(p);
    assert(s.habits.length > 1, 'C3 ticking it on a replay still adds them (as before): ' + s.habits.length);
    await p.evaluate(() => { location.hash = '#settings/all'; }); await p.waitForTimeout(500);
    await p.click('button:has-text("Show welcome tour")'); await p.waitForSelector('.ob-welcome.show');
    await p.locator('.ob-welcome .ob-dot').nth(2).click(); await onPage(p, 3, null);
    await p.click('.ob-welcome .ob-next'); await p.waitForTimeout(600);
    assert((await stored(p)).habits.length === s.habits.length, 'C4 a replay with the box unticked seeds nothing');
    await ctx.close();
  }

  // ===== D. Keys and focus =====
  {
    const { ctx, p } = await openFresh(browser);
    await onPage(p, 1, null);
    await p.keyboard.press('ArrowRight'); await onPage(p, 2, null);
    await p.locator('.ob-welcome .ob-dot').nth(2).click(); await onPage(p, 3, null);
    await p.focus('.ob-welcome .ob-name'); await p.keyboard.type('Ann');
    assert(await p.inputValue('.ob-welcome .ob-name') === 'Ann' && /3 of 3/.test(await p.textContent('.ob-welcome .wn-count')), 'D1 typing in the name field works (arrow keys in it do not page)');
    await p.keyboard.press('ArrowLeft');
    assert(await p.evaluate(() => document.activeElement.classList.contains('ob-name')), 'D2 focus stays in the name field while Tooz plays');
    for (let i = 0; i < 12; i++) { await p.keyboard.press('Tab'); if (!await p.evaluate(() => !!document.activeElement.closest('.ob-welcome'))) { assert(false, 'D3 focus left the dialog'); break; } }
    assert(await p.evaluate(() => !!document.activeElement.closest('.ob-welcome')), 'D3 Tab stays inside the dialog');
    await ctx.close();
  }

  await browser.close();
  finish('t79');
})();
