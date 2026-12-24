// Moving between sets: a full-screen announcement the first time a set is seen, a flip after that. Needs a real browser: running animations, hit testing, reduced motion.
const { chromium, assert, base, open, go, swipe, finish } = require('./h118.js');
const SHOTS = process.env.SHOTS;
const wo = { id: 'a', date: '2026-11-04', exerciseId: 'sq', lines: [{ weight: 225, sets: 5, reps: 5 }], weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '', createdAt: Date.parse('2026-11-04') };
const set = (p) => p.evaluate(() => document.querySelector('.aw:not(.aw-side) .aw-set')?.textContent.replace(/\s+/g, ' ').trim() ?? null);
const sides = (p) => p.evaluate(() => ({ old: document.querySelectorAll('.aw-side').length, floor: document.querySelectorAll('.aw-floor').length, turning: document.querySelectorAll('.turning').length }));
const settled = (p) => p.waitForFunction(() => !document.querySelector('.aw-side, .aw-floor, .aw-hero, .turning'), null, { timeout: 5000 }).then(() => true, () => false);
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
    const hero = () => p.evaluate(() => document.querySelector('.aw-hero')?.innerText.replace(/\s+/g, ' ').trim() ?? null);
    const shot = async (n) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${n}.png` }); };
    const jump = (ms) => p.evaluate((t) => document.getAnimations().forEach((a) => { a.pause(); a.currentTime = t; }), ms);
    assert(await hero() === 'Warm-up set 1 of 5 5 reps 45 lbs' && (await sides(p)).old === 0, 'A0 starting a workout announces the first set: ' + await hero());
    await jump(1200); await shot('first'); await release(p);
    assert(await settled(p), 'A0b and it clears');
    await hold(p, '#aw-next', 150);
    assert(await hero() === 'Warm-up set 2 of 5 5 reps 45 lbs' && await set(p) === 'Warm-up set 2 of 5', 'A1 the next warm-up is announced: ' + await hero());
    const mid = await p.evaluate(() => { const o = document.querySelector('.aw-side'); return { old: o?.querySelector('.aw-setnum').textContent, inert: o?.inert, ids: o?.querySelectorAll('[id]').length, live: o?.querySelectorAll('[aria-live]').length }; });
    assert(mid.old === '1' && mid.inert && mid.ids === 0 && mid.live === 0, 'A2 the old screen leaves as an inert copy with no ids or live regions: ' + JSON.stringify(mid));
    await shot('a0150');
    for (const t of [400, 600, 1200, 1950, 2150]) { await jump(t); await shot('a' + String(t).padStart(4, '0')); }
    await release(p);
    assert(await settled(p) && await p.evaluate(() => document.activeElement?.id) === 'aw-next', 'A3 it clears and Next set keeps the focus');
    await shot('a9999');
    // a tap moves it on, and never reaches the buttons under it
    await p.evaluate(() => document.querySelector('#aw-next').click());
    await new Promise((r) => setTimeout(r, 500));
    const t0 = Date.now(); await p.mouse.click(250, 720);
    const cleared = await settled(p), took = Date.now() - t0;
    assert(cleared && took < 1100 && await set(p) === 'Warm-up set 3 of 5', `A4 a tap ends it early and skips no set (${took} ms, ${await set(p)})`);
    for (let i = 0; i < 9 && !(await set(p)).startsWith('Work set'); i++) { await p.keyboard.press('ArrowRight'); if (i < 1) await settled(p); }
    assert(await set(p) === 'Work set 1 of 5' && await hero() === 'Work set 1 of 5 5 reps 225 lbs', 'A5 work sets are announced too: ' + await hero());
    await jump(1200); await shot('work'); await release(p); await settled(p);
    await p.keyboard.press('ArrowRight'); await settled(p); await p.keyboard.press('ArrowRight'); await settled(p); await swipe(p, '.aw-panel', 120); await settled(p);
    // going back turns the other way
    const angle = () => p.evaluate(() => { const m = new DOMMatrix(getComputedStyle(document.querySelector('.aw-side')).transform); return Math.sign(m.m13); });
    await hold(p, '#aw-next', 300); const fwd = await angle();
    assert(await hero() === null, 'B0 returning to a set already seen flips, with no announcement'); await release(p); await settled(p);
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
    assert(await set(p) === 'Work set 5 of 5' && q.old === 1 && q.floor === 1, 'C1 two quick presses move two sets with one announcement on screen: ' + JSON.stringify(q));
    await settled(p);
    await p.keyboard.press('ArrowRight');
    assert((await sides(p)).old === 0, 'C2 nothing plays after the last set');
    // leaving in the middle of a flip
    await p.keyboard.press('ArrowLeft');
    await p.evaluate(() => document.querySelector('.aw:not(.aw-side) .aw-leave').click());
    assert(await p.locator('.aw, .aw-floor, .aw-hero').count() === 0, 'C3 leaving midway leaves nothing on screen');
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
  finish('t149');
})();
