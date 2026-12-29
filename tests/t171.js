// The habit form with the schedule first, and the Guide's first screen for someone alone (Orbit's ball, Move or skip something):
// real layout, scrolling and taps. SHOTS=dir saves pictures.
const { chromium, assert, task, habit, base, open, stored, finish } = require('./h118.js');
const { everyLook } = require('./guideLooks.js');
const shot = (p, n) => process.env.SHOTS && p.screenshot({ path: `${process.env.SHOTS}/${n}.png` });
const FORM = '.sheet-root.open';
const labels = (p) => p.evaluate(() => [...document.querySelectorAll('.sheet-root.open .field-label, .sheet-root.open #habit-looks b')].filter((x) => x.offsetHeight).map((x) => x.firstChild.textContent.trim()));
const local = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

(async () => {
  const browser = await chromium.launch();
  const cats = [{ id: 'c1', name: 'Health', color: '#16a34a' }];
  for (const guide of [false, true]) {
    const n = guide ? 'Guide' : 'full app', { ctx, p } = await open(browser, { data: base({ categories: cats }), hash: '#today', clock: false });
    if (guide) { await p.evaluate(() => { localStorage.setItem('dailyTracker:guide', '1'); location.hash = '#guide'; }); await p.reload(); await p.waitForSelector('.gd'); }
    await p.evaluate(async () => (await import('./js/forms.js')).openHabitForm(null)); await p.waitForTimeout(600);
    const was = (await labels(p)).slice(0, 5).join();
    assert(was === 'Name,How often,How much,Complete by,Icon, color and category', `A1 ${n}: how often and how much come first, the looks are one row: ${was}`);
    assert(await p.evaluate(() => { const r = document.querySelector('#habit-looks').getBoundingClientRect(), f = document.querySelector('.sheet-root.open .sheet-foot').getBoundingClientRect(); return r.bottom <= f.top; }), `A2 ${n}: all of it shows without scrolling`);
    const icon = () => p.locator('#habit-looks .emoji-preview').innerText();
    await p.fill(`${FORM} .habit-name-row input`, 'Drink water'); assert(await icon() === '💧', `A3 ${n}: an icon is picked from the name: ${await icon()}`);
    await p.locator(`${FORM} [role=radio]`, { hasText: 'Count it' }).click(); await p.fill(`${FORM} input[aria-label="Unit"]`, 'glasses'); await p.waitForTimeout(400); await shot(p, `habit-${guide ? 'guide' : 'app'}`);
    await p.click('#habit-looks'); await p.waitForTimeout(500);
    assert((await labels(p)).join().includes('Icon,Color,Category') && await p.getAttribute('#habit-looks', 'aria-expanded') === 'true', `A4 ${n}: a tap opens the icon, color and category`); await shot(p, `habit-${guide ? 'guide' : 'app'}-open`);
    if (guide) assert((await everyLook(p, 'habit form')).length === 0, 'A4b readable in all five looks: ' + (await everyLook(p, 'habit form')).join(' / '));
    await p.locator('.emoji-grid .emoji-btn').nth(5).click(); const own = await icon();
    await p.locator('.habit-cats .chip', { hasText: 'Health' }).click();
    await p.fill(`${FORM} .habit-name-row input`, 'Read a book'); assert(await icon() === own && own !== '💧', `A5 ${n}: an icon you chose stays`);
    await p.click('#habit-looks'); await p.waitForTimeout(200); assert(await p.locator('.emoji-grid').isHidden(), `A6 ${n}: and it folds again`);
    await p.locator(`${FORM} .sheet-foot .btn.primary`).click(); await p.waitForTimeout(600);
    const h = (await stored(p)).habits.find((x) => x.name === 'Read a book');
    assert(h && h.emoji === own && h.category === 'c1' && h.goal.type === 'count' && h.goal.target === 8 && h.goal.unit === 'glasses' && h.schedule.type === 'daily' && /^#/.test(h.color), `A7 ${n}: all of it is saved: ${JSON.stringify(h)}`);
    await p.evaluate(async () => { const T = await import('./js/store.js'); (await import('./js/forms.js')).openHabitForm(T.getState().habits[0]); }); await p.waitForTimeout(600);
    assert((await labels(p)).slice(0, 5).join() === was && await p.locator('.emoji-grid').isHidden(), `A8 ${n}: editing has the same order`);
    await p.fill(`${FORM} .habit-name-row input`, 'Drink water'); assert(await icon() === own, `A9 ${n}: editing the name leaves the icon alone`);
    await ctx.close();
  }

  for (const missed of [false, true]) {
    const { ctx, p } = await open(browser, { data: base({ tasks: ['Buy milk', 'Call the dentist'].map((t, i) => task('t' + i, t, { date: local(0) })), habits: [habit('h1', 'Stretch', { createdAt: local(missed ? -5 : 0) })] }), hash: '#today', clock: false });
    await p.evaluate(() => { localStorage.setItem('dailyTracker:guide', '1'); location.hash = '#guide'; }); await p.reload(); await p.waitForSelector('.gd'); await p.waitForTimeout(900);
    const picks = () => p.locator('.gd-pick').allInnerTexts().then((l) => l.map((x) => x.replace(/\n+/g, ' | ')));
    if (!missed) {
      assert((await p.locator('.gd-tool').allInnerTexts()).map((x) => x.replace(/\s*\n+\s*/g, ' | ')).join() === 'Add something | A task, habit or workout,Move or skip something | Or mark it as missed', 'B1 alone, the shortcut says what it does: ' + (await p.locator('.gd-tool').allInnerTexts()).join(' / ')); await shot(p, 'start-alone');
      const bad = await everyLook(p, 'start alone'); assert(!bad.length, 'B2 the first screen fits in all five looks: ' + bad.join(' / '));
      assert(/^What’s on the schedule for today\?/.test((await picks())[0]), 'B3 the other looks keep the question');
    }
    await p.evaluate(async () => { (await import('./js/guide/looks.js')).setGuideLook('orbit'); (await import('./js/ctx.js')).ctx.rerender(); }); await p.waitForTimeout(900); await shot(p, missed ? 'orbit-missed' : 'orbit-ball');
    const mid = (await p.locator('.gd-mid').innerText()).replace(/\n+/g, ' | ');
    if (missed) { assert(/^Missed yesterday/.test(mid) && await p.locator('.gd-ball').count() === 0 && (await picks()).some((x) => /^What’s on the schedule/.test(x)), 'C1 with something missed yesterday, that stays in the middle: ' + mid); }
    else {
      assert(mid === 'Today’s schedule | 3 left' && await p.locator('.gd-ball').count() === 1, 'C2 the ball says what it opens and how many are left: ' + mid);
      await p.locator('.gd-ball').click(); await p.waitForTimeout(900);
      assert(await p.locator('.gd h1').innerText() === 'Which one did you do?' && (await stored(p)).tasks.every((t) => !t.done), 'C3 a tap opens today’s schedule and changes nothing');
    }
    await ctx.close();
  }
  await browser.close(); finish('t171');
})();
