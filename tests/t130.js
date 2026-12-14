// Stats Last week and the custom range calendar: menus, taps, mouse and touch drags and scrolling while dragging need a real browser.
const { chromium, assert, habit, base, open, finish } = require('./h118.js');

// Today in these suites is Wed Nov 18 2026; weeks start on Monday, so last week is Nov 9 to Nov 15.
const logs = { h1: { '2026-11-10': 1, '2026-11-11': 1, '2026-11-03': 1 } };
const data = () => base({ habits: [habit('h1', 'Water', { createdAt: '2026-06-01' })], logs });
const txt = (p, sel) => p.evaluate((s) => document.querySelector(s)?.textContent ?? null, sel);
const pickMenu = async (p, id) => { await p.click('#st-per-btn'); await p.waitForTimeout(350); await p.click('#st-per-' + id); await p.waitForTimeout(450); };
const day = (k) => `.rp-day[data-k="${k}"]`;
const centre = (p, k) => p.evaluate((s) => { const el = document.querySelector(s); el.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, day(k));
const summary = (p) => txt(p, '#rp-sum');

/** Synthetic touch on the calendar: start on a day, then each move is a separate step so a test can wait between them. */
const touch = {
  start: (p, k) => p.evaluate((s) => {
    const el = document.querySelector(s); const r = el.getBoundingClientRect();
    window.__tEl = el; window.__tAt = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    const t = new Touch({ identifier: 9, target: el, clientX: window.__tAt.x, clientY: window.__tAt.y });
    el.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [t], targetTouches: [t], changedTouches: [t] }));
  }, day(k)),
  moveTo: (p, k, steps = 4) => p.evaluate(([s, steps]) => {
    const r = document.querySelector(s).getBoundingClientRect(), to = { x: r.left + r.width / 2, y: r.top + r.height / 2 }, from = window.__tAt;
    let prevented = false;
    for (let i = 1; i <= steps; i++) {
      const t = new Touch({ identifier: 9, target: window.__tEl, clientX: from.x + ((to.x - from.x) * i) / steps, clientY: from.y + ((to.y - from.y) * i) / steps });
      const ev = new TouchEvent('touchmove', { bubbles: true, cancelable: true, touches: [t], targetTouches: [t], changedTouches: [t] });
      window.__tEl.dispatchEvent(ev); prevented ||= ev.defaultPrevented;
    }
    window.__tAt = to;
    return prevented;
  }, [day(k), steps]),
  end: (p) => p.evaluate(() => {
    const t = new Touch({ identifier: 9, target: window.__tEl, clientX: window.__tAt.x, clientY: window.__tAt.y });
    window.__tEl.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true, touches: [], targetTouches: [], changedTouches: [t] }));
  }),
};

(async () => {
  const browser = await chromium.launch();

  // ===== A: Last week =====
  {
    const { ctx, p } = await open(browser, { data: data(), hash: '#stats' });
    await p.click('#st-per-btn'); await p.waitForTimeout(350);
    const items = await p.$$eval('.action-menu .menu-item span', (e) => e.map((x) => x.textContent.trim()));
    assert(items[1] === 'Last week' && items.at(-1) === 'Custom…', 'A1 the menu offers Last week after This week, and Custom at the end: ' + items.join(', '));
    await p.click('#st-per-lweek'); await p.waitForTimeout(450);
    assert(/Last week/.test(await txt(p, '#st-per-btn')) && /Last week/.test(await txt(p, '#pulse-habits')), 'A2 Last week is on the button and the cards');
    assert(/2 of 7 due so far/.test(await txt(p, '#kpi-habits')), 'A3 Last week counts Mon Nov 9 to Sun Nov 15: ' + await txt(p, '#kpi-habits'));
    assert((await p.getAttribute('#pulse-kpis', 'aria-label')) === 'Compared with the week before', 'A4 it is compared with the week before');
    await ctx.close();
  }

  // ===== B: custom range by two taps in either order (mouse, desktop size) =====
  {
    const { ctx, p } = await open(browser, { data: data(), hash: '#stats', width: 1100, height: 820, touch: false });
    await pickMenu(p, 'custom');
    assert(await p.locator('.range-sheet #rp-scroll').count() === 1, 'B1 Custom opens the calendar');
    assert(/This week/.test(await txt(p, '#st-per-btn')), 'B2 nothing changes until Done');
    assert(await p.isDisabled('#rp-done') && await p.isDisabled(day('2026-11-19')) && !(await p.isDisabled(day('2026-11-18'))), 'B3 Done waits for a day; days after today are off');
    await p.click(day('2026-11-13')); await p.waitForTimeout(150);
    assert(/Nov 13: now tap the last day/.test(await summary(p)), 'B4 the first tap asks for the last day');
    await p.click(day('2026-11-09')); await p.waitForTimeout(150);
    assert(/Nov 9 – Nov 13 · 5 days/.test(await summary(p)) && await p.locator('.rp-day.in').count() === 5, 'B5 a later day then an earlier one gives the range between them: ' + await summary(p));
    await p.click('#rp-done'); await p.waitForTimeout(500);
    assert(await p.locator('.range-sheet').count() === 0 && /Nov 9 – Nov 13/.test(await txt(p, '#st-per-btn')), 'B6 Done closes it and the button shows the dates: ' + await txt(p, '#st-per-btn'));
    assert(/Nov 9 – Nov 13/.test(await txt(p, '#pulse-habits')) && /2 of 5 due so far/.test(await txt(p, '#kpi-habits')), 'B7 the numbers follow the range');
    assert((await p.getAttribute('#pulse-kpis', 'aria-label')) === 'Compared with the 5 days before', 'B8 it is compared with as many days before');

    // ===== C: mouse drag, both directions, and scrolling to earlier months while dragging =====
    await pickMenu(p, 'custom');
    assert(await p.locator('.rp-day.in').count() === 5, 'C1 reopening Custom shows the range picked before');
    let a = await centre(p, '2026-11-06'), b = await centre(p, '2026-11-03');
    await p.mouse.move(a.x, a.y); await p.mouse.down();
    await p.mouse.move(a.x - 20, a.y, { steps: 3 }); await p.mouse.move(b.x, b.y, { steps: 6 }); await p.waitForTimeout(100);
    assert(await p.locator('.rp-day.in').count() === 4, 'C2 the range follows the mouse while dragging');
    await p.mouse.up(); await p.waitForTimeout(200);
    assert(/Nov 3 – Nov 6 · 4 days/.test(await summary(p)), 'C3 a drag from a later day back to an earlier one selects on release: ' + await summary(p));
    a = await centre(p, '2026-11-17');
    await p.mouse.move(a.x, a.y); await p.mouse.down(); await p.mouse.move(a.x + 10, a.y - 10, { steps: 3 });
    const box = await p.locator('#rp-scroll').boundingBox();
    const top0 = await p.$eval('#rp-scroll', (e) => e.scrollTop);
    await p.mouse.move(a.x, box.y + 6, { steps: 8 });
    await p.waitForTimeout(1500);
    const top1 = await p.$eval('#rp-scroll', (e) => e.scrollTop);
    assert(top1 < top0 - 150, `C4 holding the drag at the top scrolls to earlier months (${top0} -> ${top1})`);
    await p.mouse.up(); await p.waitForTimeout(200);
    const s = await summary(p);
    assert(/^(Jun|Jul|Aug|Sep|Oct) \d+ – Nov 17 · \d+ days$/.test(s), 'C5 the range reaches back into an earlier month and ends where the drag began: ' + s);
    a = await centre(p, '2026-11-02'); b = await centre(p, '2026-11-04');
    await p.mouse.move(a.x, a.y); await p.mouse.down(); await p.mouse.move(b.x, b.y, { steps: 6 }); await p.mouse.up(); await p.waitForTimeout(200);
    assert(/Nov 2 – Nov 4 · 3 days/.test(await summary(p)), 'C6 a drag forward works the same: ' + await summary(p));
    await p.click('#rp-clear'); await p.waitForTimeout(100);
    assert(await p.locator('.rp-day.in').count() === 0 && await p.isDisabled('#rp-done'), 'C7 Clear empties the calendar');
    await p.keyboard.press('Escape'); await p.waitForTimeout(400);
    assert(/Nov 9 – Nov 13/.test(await txt(p, '#st-per-btn')), 'C8 closing without Done keeps the range you had');
    await pickMenu(p, 'week');
    assert(/This week/.test(await txt(p, '#st-per-btn')), 'C9 picking another period leaves the custom range');
    await ctx.close();
  }

  // ===== D: touch on the phone =====
  {
    const { ctx, p } = await open(browser, { data: data(), hash: '#stats' });
    await pickMenu(p, 'custom');
    await p.waitForTimeout(700); // the sheet slides up; positions settle first
    await centre(p, '2026-11-09');
    await touch.start(p, '2026-11-09');
    const prevented = await touch.moveTo(p, '2026-11-12');
    await touch.end(p); await p.waitForTimeout(200);
    assert(prevented && /Nov 9 – Nov 12 · 4 days/.test(await summary(p)), 'D1 a sideways drag selects at once: ' + await summary(p));
    await touch.start(p, '2026-11-12');
    const scrolled = await touch.moveTo(p, '2026-11-05', 3);
    await touch.end(p); await p.waitForTimeout(200);
    assert(!scrolled && /Nov 9 – Nov 12/.test(await summary(p)), 'D2 a quick up-or-down swipe is left to scroll the calendar');
    await touch.start(p, '2026-11-12');
    await p.waitForTimeout(400);
    const held = await touch.moveTo(p, '2026-11-05', 3);
    await touch.end(p); await p.waitForTimeout(200);
    assert(held && /Nov 5 – Nov 12 · 8 days/.test(await summary(p)), 'D3 a short press, then a drag up, selects: ' + await summary(p));
    await p.tap(day('2026-11-16')); await p.waitForTimeout(150); await p.tap(day('2026-11-02')); await p.waitForTimeout(150);
    assert(/Nov 2 – Nov 16 · 15 days/.test(await summary(p)), 'D4 two taps work on the phone too: ' + await summary(p));
    await p.tap('#rp-done'); await p.waitForTimeout(500);
    assert(/Nov 2 – Nov 16/.test(await txt(p, '#st-per-btn')), 'D5 Done applies it');
    await ctx.close();
  }

  await browser.close();
  finish('t130');
})().catch((e) => { console.log('FAIL: ' + (e.stack || e)); process.exit(1); });
