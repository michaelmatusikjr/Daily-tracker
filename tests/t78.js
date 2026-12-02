// v1.28.0 (#102): the What's new viewer. Skip / swipe / Next / Done / Replay / dots / counter / keys / focus trap, the practice copy in one
// iframe, every page played to its end with its key UI effect really happening inside the copy, reduced motion.
// Phone size. Real timers for the app; Tooz's clock (inside the iframe) is stepped by hand (see tests/h127.js).
const { chromium, assert, openApp, openViewer, stateOf, playPage, inFrame, finish } = require('./h127.js');

const count = (p, sel) => p.locator(sel).count();
const counter = (p) => p.textContent('.wn-viewer .wn-count');
const title = (p) => p.textContent('.wn-viewer .wn-card.active h2');
/** Wait for the viewer to show page n (1-based) and its demo to start (or the page to have none). */
const onPage = async (p, n, st = 'playing') => {
  await p.waitForFunction((n) => /^(\d+) of/.exec(document.querySelector('.wn-viewer .wn-count')?.textContent || '')?.[1] === String(n), n, { timeout: 8000 });
  if (st) await p.waitForFunction((st) => document.querySelector('.wn-viewer')?.dataset.demo === st, st, { timeout: 20000 });
};
const swipeStage = async (p, dx) => {
  const b = await p.locator('.wn-catcher').boundingBox();
  const y = b.y + b.height / 2, x = b.x + b.width / 2;
  await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + dx, y, { steps: 6 }); await p.mouse.up();
};

(async () => {
  const browser = await chromium.launch();

  // ===== A. The viewer itself =====
  {
    const { ctx, p, warns } = await openApp(browser);
    const before = await p.evaluate(() => JSON.stringify({ ...localStorage }));
    await openViewer(p, 0);
    assert(/What’s new in 1\.28\.0/.test(await p.textContent('.wn-viewer .ob-brand')) && await counter(p) === '1 of 7', 'A1 full-screen dialog "What’s new in 1.28.0", counter "1 of 7"');
    assert(await count(p, '.wn-viewer .ob-dot') === 7 && await count(p, '.wn-viewer iframe.wn-frame') === 1 && await count(p, '.wn-viewer .wn-catcher') === 1, 'A2 seven dots, one iframe, the swipe-catcher');
    const bx = await p.locator('.wn-viewer').boundingBox();
    assert(bx.width >= 380 && bx.height >= 800, 'A3 it fills the phone screen');
    const titles = await p.$$eval('.wn-viewer .wn-card h2', (e) => e.map((x) => x.textContent));
    assert(titles.join('|') === 'What’s new, shown for real|Swipe a row|Counted habits: press and hold|Missed and completed|Bible reading plans|Sleep tracking|Bug fixes', 'A4 pages: ' + titles.join(' | '));
    await onPage(p, 1);
    assert(/demo\.html/.test(await p.getAttribute('.wn-frame', 'src')) && await p.evaluate(() => /demo\.html/.test(document.querySelector('.wn-frame').contentWindow.location.pathname)), 'A5 the iframe shows demo.html');
    assert(await count(p, '.tooz-stage') === 0, 'A6 Tooz lives inside the iframe, not in the app page');

    // taps on the stage are ignored (the person never operates the practice copy)
    await onPage(p, 1, 'playing');
    const tasks0 = await inFrame(p, ([api]) => JSON.stringify(api.state().tasks));
    const b = await p.locator('.wn-catcher').boundingBox();
    for (const [fx, fy] of [[.5, .3], [.85, .5], [.85, .7], [.5, .9]]) await p.mouse.click(b.x + b.width * fx, b.y + b.height * fy);
    await p.waitForTimeout(200);
    assert(await inFrame(p, ([api]) => JSON.stringify(api.state().tasks)) === tasks0 && await counter(p) === '1 of 7', 'A7 taps on the stage do nothing');

    // Next, swipe, dots, keys
    await p.click('.wn-viewer .ob-next'); await onPage(p, 2, null);
    assert(await title(p) === 'Swipe a row' && /Recently added/i.test(await p.textContent('.wn-viewer .wn-card.active .wn-badge')), 'A8 Next goes to page 2 (badge "Recently added")');
    await swipeStage(p, -150); await onPage(p, 3, null);
    assert(await title(p) === 'Counted habits: press and hold', 'A9 swiping the stage left goes to the next page');
    await swipeStage(p, 150); await onPage(p, 2, null);
    assert(await title(p) === 'Swipe a row', 'A10 swiping right goes back');
    await p.locator('.wn-viewer .ob-dot').nth(4).click(); await onPage(p, 5, null);
    assert(await p.getAttribute('.wn-viewer .ob-dot:nth-child(5)', 'aria-selected') === 'true', 'A11 a dot jumps to its page');
    await p.keyboard.press('ArrowLeft'); await onPage(p, 4, null);
    await p.keyboard.press('ArrowRight'); await onPage(p, 5, null);
    assert(await title(p) === 'Bible reading plans', 'A12 arrow keys page');
    assert(await p.evaluate(() => document.activeElement.closest('.wn-viewer') !== null), 'A13 focus is inside the viewer');
    for (let i = 0; i < 14; i++) { await p.keyboard.press('Tab'); if (!await p.evaluate(() => !!document.activeElement.closest('.wn-viewer'))) { assert(false, 'A14 focus escaped the viewer on Tab ' + i); break; } }
    for (let i = 0; i < 14; i++) { await p.keyboard.press('Shift+Tab'); if (!await p.evaluate(() => !!document.activeElement.closest('.wn-viewer'))) { assert(false, 'A14 focus escaped on Shift+Tab ' + i); break; } }
    assert(await p.evaluate(() => !!document.activeElement.closest('.wn-viewer')) , 'A14 Tab and Shift+Tab stay inside the viewer');

    // the fixes page: no stage, no Replay; the last page says Done
    await p.locator('.wn-viewer .ob-dot').nth(6).click(); await onPage(p, 7, 'none');
    assert(await p.locator('.wn-viewer .wn-stage').isHidden() && await p.locator('.wn-viewer .wn-replay').isHidden() && await count(p, '.wn-viewer .wn-card.active .wn-fixes li') === 1, 'A15 the fixes page has no stage and no Replay');
    assert((await p.textContent('.wn-viewer .ob-next')) === 'Done', 'A16 the last page says Done');
    await p.click('.wn-viewer .ob-next'); await p.waitForTimeout(500);
    assert(await count(p, '.wn-viewer') === 0 && await count(p, '.wn-frame') === 0, 'A17 Done closes the viewer and removes the iframe');
    assert(await p.evaluate(() => !document.querySelector('[inert]')), 'A18 the app behind is usable again (no inert left)');

    // Skip closes everything, even mid-demo; Escape too
    await openViewer(p, 1); await onPage(p, 2);
    await p.click('.wn-viewer .ob-skip'); await p.waitForTimeout(500);
    assert(await count(p, '.wn-viewer') === 0, 'A19 Skip closes mid-demo');
    await openViewer(p, 2); await p.waitForTimeout(300);
    await p.keyboard.press('Escape'); await p.waitForTimeout(500);
    assert(await count(p, '.wn-viewer') === 0, 'A20 Escape closes');
    assert(await p.evaluate(() => JSON.stringify({ ...localStorage })) === before, 'A21 the viewer changed nothing in the app’s own storage');
    assert(warns.length === 0, 'A22 no [Tooz] warnings: ' + warns.join(' | '));
    await ctx.close();
  }

  // ===== B. Every page plays to its end with its key effect =====
  {
    const { ctx, p, warns } = await openApp(browser);
    await openViewer(p, 0);
    const today = () => inFrame(p, async ([api]) => (await api.use('dates.js')).todayKey());
    const frameUrls = () => p.frames().slice(1).map((f) => f.url());
    const next = async (n) => { await p.click('.wn-viewer .ob-next'); await onPage(p, n); };

    // 1 intro
    await onPage(p, 1);
    await p.evaluate(() => { const w = document.querySelector('.wn-frame').contentWindow; w.__hashes = []; w.addEventListener('hashchange', () => w.__hashes.push(w.location.hash)); });
    assert(await playPage(p) === 'done', 'B1 page 1 (intro) plays to the end');
    const hashes = await inFrame(p, () => window.__hashes.join());
    assert(/#habits/.test(hashes) && /#today$/.test(hashes) && await inFrame(p, () => location.hash) === '#today', 'B2 intro: his real taps went to Habits and back to Today (' + hashes + ')');
    assert(await count(p, '.tooz-stage') === 0, 'B3 Tooz is only in the copy, never in the app page');

    // 2 swipe a row
    await next(2);
    assert(await inFrame(p, ([api]) => api.state().tasks.find((t) => t.id === 'dm-sam').done) === false, 'B4 the row starts open (not done)');
    assert(await playPage(p) === 'done', 'B5 page 2 (swipe) plays to the end');
    assert(await inFrame(p, ([api]) => api.state().tasks.find((t) => t.id === 'dm-sam').done) === true && await inFrame(p, () => !document.querySelector('#main .tasks:not(.mc-list) li[data-id="dm-sam"]') && !!document.querySelector('#mc-list li[data-id="dm-sam"]')), 'B6 swipe: his real swipe opened the buttons and Complete finished “Reply to Sam”');

    // 3 press and hold
    await next(3);
    assert(await inFrame(p, async ([api]) => api.state().logs['dm-water'][(await api.use('dates.js')).todayKey()]) === 3, 'B7 Water starts at 3/8');
    assert(await playPage(p) === 'done', 'B8 page 3 (hold) plays to the end');
    assert(await inFrame(p, async ([api]) => api.state().logs['dm-water'][(await api.use('dates.js')).todayKey()]) === 6 && await inFrame(p, () => !document.querySelector('.counter-pad')), 'B9 hold: the long press opened the pad, + was tapped three times (6/8), Done closed it');

    // 4 missed and completed
    await next(4);
    assert(await playPage(p) === 'done', 'B10 page 4 (missed and completed) plays to the end');
    assert(await inFrame(p, ([api]) => api.state().tasks.find((t) => t.id === 'dm-bill').done) === true
      && await inFrame(p, () => document.getElementById('mc-toggle').getAttribute('aria-expanded')) === 'true'
      && await inFrame(p, () => !!document.querySelector('#mc-list li.task[data-id="dm-bill"]') && document.querySelector('#mc-list li.task[data-id="dm-bill"]').offsetParent !== null), 'B11 missed: the task was completed, moved into Missed and completed, which is open and shows it');

    // 5 bible plan
    await next(5);
    assert(await inFrame(p, ([api]) => !!api.state().bible['dm-bible'][10]) === false, 'B12 today’s plan day has nothing ticked yet');
    assert(await playPage(p) === 'done', 'B13 page 5 (Bible plan) plays to the end');
    assert(await inFrame(p, ([api]) => (api.state().bible['dm-bible'][10] || [])[0] != null) && await inFrame(p, () => !document.querySelector('.sheet.bible-plan')), 'B14 bible: the plan sheet opened, the first chapter was ticked, the sheet closed');

    // 6 sleep
    await next(6);
    assert(await inFrame(p, () => !!document.querySelector('.sleep-sheet')), 'B15 the sleep check-in is open when the page starts');
    assert(await playPage(p) === 'done', 'B16 page 6 (sleep) plays to the end');
    assert(await inFrame(p, async ([api]) => api.state().sleep[(await api.use('dates.js')).todayKey()]?.rating) === 4 && await inFrame(p, () => !document.querySelector('.sleep-sheet')), 'B17 sleep: “Good” (4) was tapped and saved, the sheet closed');

    // Replay: a fresh copy, played again
    await inFrame(p, () => { window.__marker = 1; });
    await p.click('.wn-viewer .wn-replay');
    await p.waitForFunction(() => document.querySelector('.wn-viewer').dataset.demo === 'loading' || document.querySelector('.wn-viewer').dataset.demo === 'playing', null, { timeout: 5000 });
    await onPage(p, 6, 'playing');
    assert(await inFrame(p, () => window.__marker === undefined) && await inFrame(p, async ([api]) => api.state().sleep[(await api.use('dates.js')).todayKey()] === undefined), 'B18 Replay reloads the copy (fresh data) and plays the page again');
    assert(await playPage(p) === 'done', 'B19 the replay plays to the end too');

    assert(frameUrls().every((u) => /\/demo\.html/.test(u)) && frameUrls().length === 1, 'B20 the iframe only ever showed demo.html: ' + frameUrls().join(' '));
    assert(await p.evaluate(() => document.querySelector('.wn-frame').contentWindow.__DT_DEMO && true), 'B21 the iframe runs in demo mode');
    assert(warns.length === 0, 'B22 no [Tooz] warnings: ' + warns.join(' | '));
    await ctx.close();
  }

  // ===== C. Reduced motion: his calm mode, the viewer works the same =====
  {
    const { ctx, p, warns } = await openApp(browser, { reduce: true });
    await openViewer(p, 1);
    await onPage(p, 2);
    assert(await playPage(p, { max: 8000 }) === 'done', 'C1 reduced motion: the swipe page still plays to the end');
    assert(await inFrame(p, ([api]) => api.state().tasks.find((t) => t.id === 'dm-sam').done) === false, 'C2 calm mode only highlights and talks (no real gesture)');
    await p.click('.wn-viewer .ob-next'); await onPage(p, 3);
    assert(await title(p) === 'Counted habits: press and hold', 'C3 paging works the same (instantly)');
    await p.click('.wn-viewer .ob-skip'); await p.waitForTimeout(400);
    assert(await count(p, '.wn-viewer') === 0, 'C4 Skip closes');
    assert(warns.length === 0, 'C5 no [Tooz] warnings: ' + warns.join(' | '));
    await ctx.close();
  }

  await browser.close();
  finish('t77');
})();
