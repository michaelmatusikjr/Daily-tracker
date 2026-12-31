// Guide motion in each look: the entrance once per launch, the drift behind the cards, the balls on their dashed lines. Needs a browser: animations and layout.
const { chromium } = require('playwright');
const APP = 'http://localhost:8080/';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const LOOKS = ['fields', 'bento', 'editorial', 'talk', 'orbit'];
const pad = (n) => String(n).padStart(2, '0'), d = new Date(), today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const data = { version: 6, settings: { onboarded: true, theme: 'light', notifications: false, timeFormat: '12' }, logs: { h: { [today]: 1 } }, journal: {}, exercises: [], workouts: [],
  tasks: ['One', 'Two', 'Three'].map((title, i) => ({ id: `t${i}`, title, notes: '', date: today, time: null, duration: null, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: i, createdAt: 1 })),
  habits: [{ id: 'h', name: 'Prayer', emoji: '📖', color: '#16a34a', schedule: { type: 'daily' }, goal: { type: 'check' }, target: null, reminder: null, order: 1, createdAt: today, archived: false }] };

async function openApp(browser, look, o = {}) {
  const c = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', ...o });
  await c.route('**/*.workers.dev/**', (r) => r.abort());
  await c.addInitScript(([x, l]) => {
    if (localStorage.getItem('dailyTracker:profiles')) return;
    localStorage.setItem('dailyTracker:guide', '1'); localStorage.setItem('dailyTracker:guideLook', l);
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p1', profiles: [{ id: 'p1', name: 'Sam', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:p1', JSON.stringify(x));
  }, [data, look]);
  // Every entrance cover that was ever shown.
  await c.addInitScript(() => { window.__covers = 0; new MutationObserver((l) => l.forEach((m) => m.addedNodes.forEach((n) => { if (n.querySelector?.('.gd-enter') || n.matches?.('.gd-enter')) window.__covers += 1; }))).observe(document, { childList: true, subtree: true }); });
  const p = await c.newPage(); p.errs = []; p.on('pageerror', (e) => p.errs.push(e.message));
  await p.goto(APP + '#guide'); await p.waitForSelector('.gd');
  return p;
}
const rerender = (p) => p.evaluate(async () => { (await import('./js/ctx.js')).ctx.rerender(); });
const gone = (p) => p.waitForFunction(() => !document.querySelector('.gd-enter, .bg-in'));
/** How far each ball's center is from its line, at several moments. `line` is a circle's element, or null for a line of radius r around the parent. */
const offLine = (p, ball, line) => p.evaluate(([b, l]) => {
  let worst = 0, moved = 0;
  const mid = (el) => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
  document.querySelectorAll(b).forEach((el) => {
    const a = el.getAnimations().find((x) => x.animationName === 'gd-spin'), ring = [...document.querySelectorAll(l)].map((x) => [mid(x), (x.offsetWidth - 1) / 2]);
    a.pause(); const seen = [];
    for (const t of [0.05, 0.3, 0.55, 0.8]) { a.currentTime = a.effect.getTiming().duration * (t + 5); const [x, y] = mid(el); seen.push([x, y]); worst = Math.max(worst, Math.min(...ring.map(([c, r]) => Math.abs(Math.hypot(x - c[0], y - c[1]) - r)))); }
    moved = Math.max(moved, Math.hypot(seen[0][0] - seen[2][0], seen[0][1] - seen[2][1])); a.play();
  });
  return { worst, moved, balls: document.querySelectorAll(b).length };
}, [ball, line]);

const oneLook = async (browser, l) => {
  const p = await openApp(browser, l);
  assert(await p.evaluate(() => window.__covers) >= 1, `A1 ${l}: a big entrance when the app opens`);
  await gone(p);
  assert(await p.evaluate(() => document.querySelector('.gd-bg').getAnimations({ subtree: true }).some((a) => a.effect.getTiming().iterations === Infinity)), `A2 ${l}: then the background keeps moving slowly`);
  const covers = await p.evaluate(() => window.__covers);
  if (['fields', 'bento', 'orbit'].includes(l)) {
    // Opened again and stopped at its last moment: what covers the screen has to be the cards, in place and color.
    const fit = await p.evaluate(async (look) => {
      const real = window.setTimeout; window.setTimeout = (fn, ms, ...x) => (ms > 900 && ms < 1700 ? 0 : real(fn, ms, ...x)); // the cover stays
      (await import('./js/guide/backdrop.js')).replay(look); (await import('./js/ctx.js')).ctx.rerender(); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const cover = document.querySelector('.gd-enter'), gd = document.querySelector('.gd').getBoundingClientRect(), box = document.querySelector('.gd-rest').getBoundingClientRect(), out = { n: 0, bad: [] };
      const at = (ms) => { for (const a of cover.getAnimations({ subtree: true })) { a.pause(); a.currentTime = ms; } };
      at(look === 'orbit' ? 640 : 1119);
      const cards = look === 'orbit' ? [document.querySelector('.gd-mid')] : [...document.querySelectorAll(look === 'bento' ? '.gd-lead, .gd-pick' : '.gd-pick')];
      cards.forEach((c, i) => {
        const pane = cover.children[i], r = c.getBoundingClientRect(), q = pane.getBoundingClientRect(), k = /inset\(([\d.]+)px ([\d.]+)px ([\d.]+)px ([\d.]+)px/.exec(getComputedStyle(pane).clipPath)?.slice(1).map(Number) || (/inset\(([^)]*?)( round|\))/.exec(getComputedStyle(pane).clipPath)?.[1].split(' ').map(parseFloat) || [0, 0, 0, 0]);
        const [t, rt = t, bt = t, lf = rt] = k, got = look === 'orbit' ? [q.left, q.top, q.right, q.bottom] : [gd.left + lf, gd.top + t, gd.right - rt, gd.bottom - bt], want = [r.left, r.top, r.right, c.closest('.gd-rest') ? Math.min(r.bottom, box.bottom) : r.bottom];
        out.n += 1; if (want.some((x, j) => Math.abs(x - got[j]) > 1) || (look !== 'orbit' && getComputedStyle(pane).backgroundColor !== getComputedStyle(c).backgroundColor)) out.bad.push([got, want]);
      });
      window.setTimeout = real; cover.click(); return out;
    }, l);
    assert(fit.n >= (l === 'orbit' ? 1 : 3) && !fit.bad.length, `A6 ${l}: what opens the screen becomes the cards: ${JSON.stringify(fit)}`);
    await p.evaluate((x) => { window.__covers = x; }, covers);
  }
  const where = () => p.evaluate(() => document.querySelector('.gd-bg').getAnimations({ subtree: true }).slice(0, 3).map((a) => (a.effect.getComputedTiming().progress * a.effect.getTiming().duration) / 1000));
  const a = await where(); await rerender(p); const b = await where();
  assert(a.every((x, i) => Math.abs(x - b[i]) < 1.5 || Math.abs(x - b[i]) > 5), `A3 ${l}: a repaint does not restart it: ${a} / ${b}`);
  if (l === 'orbit') {
    const turning = await p.evaluate(() => {
      const face = Object.assign(document.createElement('i'), { className: 'gd-face' }); document.querySelector('.gd-lead').append(face); // the ring around a person's picture
      const dashed = (c) => c.borderTopStyle === 'dashed' || /dasharray/.test(c.backgroundImage), all = [...document.querySelectorAll('.gd, .gd *')].flatMap((e) => [null, '::before', '::after'].map((x) => getComputedStyle(e, x)));
      const out = { spin: all.filter((c) => /gd-spin/.test(c.animationName)).length, still: all.filter(dashed).length, wrong: all.filter((c) => dashed(c) && c.animationName !== 'none').length };
      face.remove(); return out;
    });
    assert(turning.spin > 10 && turning.still > 5 && turning.wrong === 0, `B0 only the balls turn, never a dashed circle: ${JSON.stringify(turning)}`);
  }
  await p.locator('.gd-pick', { hasText: /^Today/ }).click(); await p.waitForFunction(() => /Which one/.test(document.querySelector('.gd h1')?.textContent));
  await p.waitForFunction(() => !document.querySelector('.gd-flood, .gd-dots, .gd-rule'));
  assert(await p.evaluate(() => window.__covers) === covers, `A4 ${l}: the entrance is once per launch`);
  await p.waitForTimeout(900);
  assert(await p.evaluate(() => [...document.querySelectorAll('.gd-pick')].every((x) => getComputedStyle(x).opacity === '1' && getComputedStyle(x).transform === 'none')), `A5 ${l}: the cards end in their places`);
  if (l === 'orbit') {
    const far = await offLine(p, '.gd-bg i:nth-child(n+4)', '.gd-bg i:nth-child(-n+3)');
    assert(far.balls === 9 && far.worst < 0.6 && far.moved > 100, `B1 the planets' centers stay on their dashed circles: ${JSON.stringify(far)}`);
    const discs = await p.evaluate(() => [...document.querySelectorAll('.gd-disc')].map((x) => { const r = getComputedStyle(x, '::before'), m = getComputedStyle(x, '::after'); return [(parseFloat(r.width) - 1) / 2, parseFloat(m.transformOrigin.split(' ')[1]) - parseFloat(m.height) / 2, parseFloat(m.top) + parseFloat(m.height) / 2, x.offsetHeight / 2]; }));
    // [radius of the line, radius of the turn, where the moon starts, the disc's center]
    assert(discs.length && discs.every(([line, turn, top, mid]) => Math.abs(mid - top - 20) < 0.1 && Math.abs(turn - 20) < 0.1 && Math.abs(line - 20) < 0.6), `B2 so do the shortcuts' moons: ${JSON.stringify(discs)}`);
    await p.locator('.gd-pick', { hasText: 'One' }).click(); await p.waitForSelector('.gd-cheer');
    const moons = await p.evaluate(() => { const mid = (e) => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, path = document.querySelector('.gd-path'); path.getAnimations().forEach((x) => { x.pause(); x.currentTime = 5000; }); const c = mid(path);
      return [...document.querySelectorAll('.gd-moon')].flatMap((m) => { const x = m.getAnimations()[0]; x.pause(); return [900, 1200, 1700].map((t) => { x.currentTime = t; const q = mid(m); return Math.abs(Math.hypot(q[0] - c[0], q[1] - c[1]) - 124.5); }); }); });
    assert(moons.length === 30 && Math.max(...moons) < 0.6, `B3 and the ones when something is checked off: ${Math.max(...moons)}`);
  }
  assert(!p.errs.length, `${l}: no page errors ${p.errs.join(' | ')}`);
  await p.context().close();
};

(async () => {
  const browser = await chromium.launch();
  await Promise.all(LOOKS.map((l) => oneLook(browser, l)));

  const s = await openApp(browser, 'editorial'); // a tap on the entrance only ends it
  await s.evaluate(() => { const c = document.querySelector('.gd-enter'); window.__top = c && document.elementFromPoint(195, 400)?.closest('.gd-enter') === c; c?.click(); });
  assert(await s.evaluate(() => window.__top && !document.querySelector('.gd-enter') && /What do you need/.test(document.querySelector('.gd h1').textContent)), 'C1 a tap skips the entrance and presses nothing under it');
  await rerender(s); assert(await s.locator('.gd-enter').count() === 0, 'C2 and it stays away');

  // Picking a look goes to the start screen and opens it there; nowhere else does it play.
  await s.locator('.gd-pill', { hasText: 'Settings' }).click(); await s.waitForFunction(() => !document.querySelector('.gd-rule'));
  const pick = async (t) => { await s.locator('.gd-pick', { hasText: t }).first().click(); };
  await pick(/^Look/); await pick(/^Guide look/);
  await s.waitForFunction(() => /Which look/.test(document.querySelector('.gd h1')?.textContent)); const before = await s.evaluate(() => window.__covers);
  await s.evaluate(async () => { (await import('./js/guide/looks.js')).setGuideLook('talk'); (await import('./js/ctx.js')).ctx.rerender(); });
  assert(await s.evaluate(() => window.__covers) === before, 'C3 no opening on another screen'); await s.waitForFunction(() => !document.querySelector('.gd-dots'));
  for (const [name, id] of [['Bento', 'bento'], ['Conversation', 'talk']]) {
    const n = await s.evaluate(() => window.__covers); await pick(new RegExp(`^${name}`));
    await s.waitForFunction((x) => window.__covers > x && document.querySelector('.gd-first'), n);
    assert(await s.locator(`.gd-${id}`).count() === 1 && /What do you need/.test(await s.locator('.gd h1').innerText()), `C4 ${name}: picking it goes to the start screen and plays its opening`);
    await gone(s);
    if (id === 'bento') { await s.locator('.gd-pill', { hasText: 'Settings' }).click(); await pick(/^Look/); await pick(/^Guide look/); await s.waitForFunction(() => /Which look/.test(document.querySelector('.gd h1')?.textContent)); await s.waitForTimeout(700); }
  }

  const r = await openApp(browser, 'orbit', { reducedMotion: 'reduce' });
  for (const l of LOOKS) {
    await r.evaluate(async (id) => { (await import('./js/guide/looks.js')).setGuideLook(id); (await import('./js/ctx.js')).ctx.rerender(); }, l);
    assert(await r.evaluate(() => !window.__covers && document.querySelector('.gd').getAnimations({ subtree: true }).length === 0), `D1 ${l}: nothing moves with Reduce Motion`);
  }
  await browser.close();
})().catch((e) => { console.log('FAIL: crashed: ' + e.stack); process.exit(1); });
