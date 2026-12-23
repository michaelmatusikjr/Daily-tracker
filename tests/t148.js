// The workout screen flips to its other side when the set changes. Needs a real browser: running animations, hit testing, reduced motion.
const { chromium, assert, base, open, go, swipe, finish } = require('./h118.js');
const SHOTS = process.env.SHOTS;
const wo = { id: 'a', date: '2026-11-04', exerciseId: 'sq', lines: [{ weight: 225, sets: 5, reps: 5 }], weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '', createdAt: Date.parse('2026-11-04') };
const set = (p) => p.evaluate(() => document.querySelector('.aw:not(.aw-side) .aw-set')?.textContent.replace(/\s+/g, ' ').trim() ?? null);
const sides = (p) => p.evaluate(() => ({ old: document.querySelectorAll('.aw-side').length, floor: document.querySelectorAll('.aw-floor').length, turning: document.querySelectorAll('.turning').length }));
const settled = (p) => p.waitForFunction(() => !document.querySelector('.aw-side, .aw-floor, .turning'), null, { timeout: 5000 }).then(() => true, () => false);
// Starts a change of set and holds every animation at `ms`.
const hold = (p, sel, ms) => p.evaluate(([s, t]) => { document.querySelector(s).click(); document.getAnimations().forEach((a) => { a.pause(); a.currentTime = t; }); }, [sel, ms]);
const release = (p) => p.evaluate(() => document.getAnimations().forEach((a) => a.play()));
const start = async (p) => {
  await go(p, '#exercise/sq');
  await p.click('#start-btn'); await p.waitForTimeout(450);
  await p.click('#start-go'); await p.waitForSelector('.aw');
};

(async () => {
  const browser = await chromium.launch();
  const data = () => base({ version: 15, exercises: [{ id: 'sq', name: 'Squat', type: 'strength' }], workouts: [wo] });
  {
    const { ctx, p } = await open(browser, { data: data(), flips: true });
    await start(p);
    for (let i = 0; i < 9 && !(await set(p)).startsWith('Work set'); i++) { await p.click('#aw-next'); await settled(p); }
    assert(await set(p) === 'Work set 1 of 5', 'A1 at the first work set: ' + await set(p));
    await hold(p, '#aw-next', 400);
    const mid = await p.evaluate(() => { const o = document.querySelector('.aw-side'); return { old: o?.querySelector('.aw-setnum').textContent, inert: o?.inert, ids: o?.querySelectorAll('[id]').length, live: o?.querySelectorAll('[aria-live]').length, focus: document.activeElement?.id }; });
    assert(await set(p) === 'Work set 2 of 5' && mid.old === '1', 'A2 the side turning away shows set 1, the other side set 2: ' + JSON.stringify(mid));
    assert(mid.inert && mid.ids === 0 && mid.live === 0, 'A3 the old side is inert, with no ids or live regions');
    if (SHOTS) await p.screenshot({ path: SHOTS + '/mid1.png' });
    await p.evaluate(() => document.getAnimations().forEach((a) => { a.currentTime = 600; }));
    if (SHOTS) await p.screenshot({ path: SHOTS + '/mid2.png' });
    await release(p);
    assert(await settled(p), 'A4 nothing of the flip is left after it lands');
    assert(await p.evaluate(() => document.activeElement?.id) === 'aw-next', 'A5 Next set keeps the focus');
    if (SHOTS) await p.screenshot({ path: SHOTS + '/end.png' });
    // going back turns the other way
    const angle = () => p.evaluate(() => { const m = new DOMMatrix(getComputedStyle(document.querySelector('.aw-side')).transform); return Math.sign(m.m13); });
    await hold(p, '#aw-next', 300); const fwd = await angle(); await release(p); await settled(p);
    await swipe(p, '.aw-panel', 120);
    await p.evaluate(() => document.getAnimations().forEach((a) => { a.pause(); a.currentTime = 300; }));
    const bwd = await angle();
    assert(await set(p) === 'Work set 2 of 5' && fwd === -bwd && fwd !== 0, `B1 swiping back flips the other way (${fwd}, ${bwd})`);
    await release(p); await settled(p);
    await p.click('.aw-review-back'); await settled(p);
    assert(await set(p) === 'Work set 3 of 5', 'B2 Back to current');
    // quick changes: each one lands on the right set
    await p.keyboard.press('ArrowRight'); await p.keyboard.press('ArrowRight');
    const q = await sides(p);
    assert(await set(p) === 'Work set 5 of 5' && q.old === 1 && q.floor === 1, 'C1 two quick presses move two sets with one flip on screen: ' + JSON.stringify(q));
    await settled(p);
    await p.keyboard.press('ArrowRight');
    assert((await sides(p)).old === 0, 'C2 no flip after the last set');
    // leaving in the middle of a flip
    await p.keyboard.press('ArrowLeft');
    await p.evaluate(() => document.querySelector('.aw:not(.aw-side) .aw-leave').click());
    assert(await p.locator('.aw, .aw-floor').count() === 0, 'C3 leaving mid-flip leaves nothing on screen');
    await ctx.close();
  }
  {
    const { ctx, p } = await open(browser, { data: data(), flips: true });
    await p.emulateMedia({ reducedMotion: 'reduce' });
    await start(p);
    await hold(p, '#aw-next', 100);
    const c = await p.evaluate(() => ({ t: getComputedStyle(document.querySelector('.aw-side')).transform, o: +getComputedStyle(document.querySelector('.aw-side')).opacity, floor: !!document.querySelector('.aw-floor') }));
    assert(c.t === 'none' && c.o > 0 && c.o < 1 && !c.floor, 'D1 Reduce Motion: a fade, nothing turns: ' + JSON.stringify(c));
    await release(p);
    assert(await settled(p), 'D2 and it clears');
    await ctx.close();
  }
  await browser.close();
  finish('t148');
})();
