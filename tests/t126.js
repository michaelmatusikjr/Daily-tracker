// 3.7.0 review release 1 (issues 2-5, 9-12, 20): + arc positions and press-and-hold need real pointer layout, so a browser.
const { chromium, devices } = require('playwright');
const APP = 'http://127.0.0.1:8080/';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const pad = (n) => String(n).padStart(2, '0');
const key = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const TODAY = key(new Date());
const task = (id, title, o = {}) => ({ id, title, notes: '', date: TODAY, time: null, duration: null, priority: 0, category: null, reminder: null, reminderAt: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], createdAt: 1, order: 1, ...o });
const base = (o = {}, s = {}) => ({ version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1, timeFormat: '12', ...s }, categories: [], tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });

async function open(browser, data, { tips = '{"settingsMoved":true,"itemMenu":true,"addArc":true,"addHold":true,"monthPull":true}', tipsTest = false, viewport = null } = {}) {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], ...(viewport ? { viewport } : {}), serviceWorkers: 'block' });
  await ctx.addInitScript(([d, tips, tt]) => {
    if (localStorage.getItem('dailyTracker:profiles')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p', profiles: [{ id: 'p', name: 'Me', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:p', d);
    localStorage.setItem('dailyTracker:tips', tips);
    if (tt) localStorage.setItem('dailyTracker:tipsTest', '1');
  }, [JSON.stringify(data), tips, tipsTest]);
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(APP); await p.waitForTimeout(700);
  p.errs = errs;
  return { ctx, p };
}
const center = async (loc) => { const b = await loc.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
// The arc's buttons and the + are large, apart and fully on screen.
async function arcRoomy(p, name) {
  await p.click('.fab'); await p.waitForTimeout(350);
  const vw = p.viewportSize().width;
  const boxes = await p.$$eval('.arc-btn, .fab', (els) => els.map((e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom }; }));
  const dots = await p.$$eval('.arc-dot', (els) => els.map((e) => e.getBoundingClientRect().width));
  let clash = false;
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    if (a.l < b.r + 8 && b.l < a.r + 8 && a.t < b.b + 8 && b.t < a.b + 8) clash = true;
  }
  assert(!clash, `${name}: no two + menu items (or the +) come within 8 px of each other`);
  assert(dots.length === 3 && dots.every((w) => w >= 64), `${name}: each + menu circle is at least 64 px wide`);
  assert(boxes.every((b) => b.l >= 0 && b.r <= vw && b.t >= 0), `${name}: the whole + menu fits on screen`);
  await p.keyboard.press('Escape'); await p.waitForTimeout(250);
}

(async () => {
  const browser = await chromium.launch();

  // ===== A: the + arc (issue 12) =====
  {
    const { ctx, p } = await open(browser, base());
    await p.click('.fab'); await p.waitForTimeout(350);
    const labels = await p.locator('.arc-btn .arc-label').allTextContents();
    assert(JSON.stringify(labels) === '["Task","Habit","Workout"]', 'A1 tap + opens Task, Habit, Workout');
    assert(await p.getAttribute('.fab', 'aria-expanded') === 'true', 'A2 + reports the arc as open');
    const f = await center(p.locator('.fab'));
    const t = await center(p.locator('.arc-btn[data-add="task"]'));
    const hb = await center(p.locator('.arc-btn[data-add="habit"]'));
    const w = await center(p.locator('.arc-btn[data-add="workout"]'));
    assert(Math.abs(t.x - f.x) < 6 && t.y < f.y - 60, 'A3 Task sits straight above +');
    assert(hb.x < f.x - 40 && hb.y < f.y - 40 && Math.abs((f.x - hb.x) - (f.y - hb.y)) < 8, 'A4 Habit sits up and to the left at 45 degrees');
    assert(Math.abs(w.y - f.y) < 6 && w.x < f.x - 60, 'A5 Workout sits straight left of +');
    await p.keyboard.press('Escape'); await p.waitForTimeout(250);
    assert(await p.locator('.arc-root').count() === 0, 'A6 Escape closes the arc');
    await arcRoomy(p, 'A12 iPhone 13');
    await p.click('.fab'); await p.waitForTimeout(300);
    await p.click('.arc-btn[data-add="task"]'); await p.waitForTimeout(450);
    assert(await p.locator('.sheet input[placeholder="What do you need to do?"]').count() === 1 && await p.locator('.arc-root').count() === 0, 'A7 Task opens the full task form');
    await p.keyboard.press('Escape'); await p.waitForTimeout(400);
    // press and hold +, slide to Habit, let go
    await p.mouse.move(f.x, f.y); await p.mouse.down(); await p.waitForTimeout(450);
    assert(await p.locator('.arc-btn').count() === 3, 'A8 holding + opens the arc');
    await p.mouse.move(hb.x, hb.y, { steps: 8 }); await p.waitForTimeout(80);
    assert(await p.locator('.arc-btn[data-add="habit"].hot').count() === 1, 'A9 sliding onto Habit lights it');
    await p.mouse.up(); await p.waitForTimeout(500);
    assert(await p.locator('.arc-root').count() === 0 && await p.locator('.sheet').count() === 1 && (await p.textContent('.sheet')).includes('habit'), 'A10 letting go on Habit opens the habit form');
    await p.keyboard.press('Escape'); await p.waitForTimeout(400);
    assert(!p.errs.length, 'A11 no page errors: ' + p.errs.join(' | '));
    await ctx.close();
  }

  // ===== A2: the + menu on the narrowest iPhone (320 px) =====
  {
    const { ctx, p } = await open(browser, base(), { viewport: { width: 320, height: 568 } });
    await arcRoomy(p, 'A13 320 px wide');
    await ctx.close();
  }

  // ===== B: one Today list with Missed on top and Done at the bottom (issues 4, 10, 11) =====
  {
    const data = base({ tasks: [
      task('late', 'Early call', { time: '00:00', duration: 1 }),
      task('miss', 'Skipped thing', { missedDates: { [TODAY]: true } }),
      task('done', 'Finished thing', { done: true, doneOn: TODAY }),
      task('open', 'Open thing'),
    ] });
    const { ctx, p } = await open(browser, data);
    assert(await p.locator('.type-bar').evaluateAll((els) => els.every((e) => e.getBoundingClientRect().height <= 1)), 'B1 no Habit/Task labels on rows');
    assert(await p.locator('li.task[data-id="open"] .task-icon .task-pic').count() === 1, 'B2 tasks get a picture');
    const late = p.locator('li.task.late[data-id="late"] .late-label');
    assert(await late.count() === 1 && /^Missed · 12(:00)?\s?AM$/.test((await late.textContent()).trim()), 'B3 a late task reads "Missed · 12 AM"');
    const before = await p.evaluate(() => { const m = document.querySelector('.missed-section'), d = document.querySelector('.done-section'); return !!(m && d && (m.compareDocumentPosition(d) & Node.DOCUMENT_POSITION_FOLLOWING)); });
    assert(before, 'B4 Missed group comes before the Done group');
    assert((await p.textContent('.missed-section')).includes('Skipped thing'), 'B5 a missed task sits in Missed');
    assert(await p.locator('.done-section #done-toggle').count() === 1, 'B6 Done group has its fold button');
    await p.click('#done-toggle'); await p.waitForTimeout(300);
    assert((await p.textContent('#done-list')).includes('Finished thing'), 'B7 a done task sits in Done');
    const times = await p.locator('.meta.when').evaluateAll((els) => els.every((e) => e.getClientRects().length <= 1 || e.scrollHeight <= e.clientHeight + 2));
    assert(times, 'B8 times fit on one line');
    await p.click('li.task[data-id="open"] .check'); await p.waitForTimeout(120);
    assert(await p.locator('.cheer').count() >= 1 && (await p.textContent('.cheer')).includes('Nice!'), 'B9 checking off shows "Nice!"');
    assert(!p.errs.length, 'B10 no page errors: ' + p.errs.join(' | '));
    await ctx.close();
  }

  // ===== C: small hints and the reminders notice on Today (issues 2, 3, 9) =====
  {
    const { ctx, p } = await open(browser, base(), { tips: '{"settingsMoved":true}', tipsTest: true });
    const hint = async () => (await p.locator('.today-notice.hint').count()) ? p.getAttribute('.today-notice.hint', 'data-hint') : null;
    assert(await hint() === 'addArc', 'C1 the first hint explains +');
    await p.click('.today-notice.hint .link-btn'); await p.waitForTimeout(250);
    assert(await hint() === 'addHold', 'C2 then the press-and-hold hint');
    await p.click('.today-notice.hint .link-btn'); await p.waitForTimeout(250);
    assert(await hint() === 'monthPull' && (await p.textContent('.today-notice.hint')).includes('Pull down on the week for the month'), 'C3 then the month hint');
    await p.click('.today-notice.hint .link-btn'); await p.waitForTimeout(250);
    await p.click('.today-notice.hint .link-btn'); await p.waitForTimeout(250);
    assert(await hint() === null, 'C4 each hint shows once');
    await ctx.close();
  }
  {
    const data = base({ tasks: [task('r', 'Pills', { time: '23:59', reminder: 0 })] }, { notifications: true });
    const { ctx, p } = await open(browser, data, { tips: '{"settingsMoved":true}', tipsTest: true });
    const n = p.locator('.today-notice.rem-notice');
    assert(await n.count() === 1 && (await n.textContent()).includes('won’t appear'), 'C5 reminders that can’t show get one notice at the top');
    assert(await p.locator('li.task .warn-badge, li.task .bell-off').count() === 0, 'C6 no bells on the rows');
    await p.click('.rem-notice .link-btn'); await p.waitForTimeout(250);
    assert(await n.count() === 0, 'C7 Not now hides it');
    await ctx.close();
  }
  {
    const { ctx, p } = await open(browser, base());
    assert(await p.locator('.today-notice').count() === 0, 'C8 automation without the test flag shows no notice');
    await ctx.close();
  }

  // ===== D: brighter circles in dark mode (issue 20) =====
  {
    const data = base({ tasks: [task('o', 'Open')] });
    const lum = async (p) => p.$eval('li.task .habit-check', (e) => { const c = getComputedStyle(e).borderTopColor; const m = c.match(/[\d.]+/g).map(Number); const k = c.startsWith('color(') ? 255 : 1; return (m[0] + m[1] + m[2]) * k; });
    const L = await open(browser, data);
    const D = await open(browser, base({ tasks: data.tasks }, { theme: 'dark' }));
    assert(await lum(D.p) > 300, 'D1 dark mode check circles are bright enough to see');
    await L.ctx.close(); await D.ctx.close();
  }

  // ===== E (3.10.0): a picture for each task, the time under the title, room between Anytime lists =====
  {
    const data = base({ tasks: [task('d', 'Call the dentist'), task('g', 'Practice', { emoji: '🎸' }), task('z', 'Zzqx'), task('t', 'Standup', { time: '09:30' })] });
    const { ctx, p } = await open(browser, data);
    const pic = (id) => p.locator(`li.task[data-id="${id}"] .task-icon .task-pic`).innerText();
    assert((await pic('d')).includes('🦷'), 'E1 a picture is picked from the title');
    assert((await pic('g')).includes('🎸'), 'E2 a chosen picture wins');
    assert(await p.locator('li.task[data-id="z"] .task-pic.tile svg').count() === 1, 'E3 no match falls back to the checklist tile');
    assert(/9:30/.test(await p.locator('li.task[data-id="t"] .task-main :is(.meta.when, .late-label)').innerText()), 'E4 the time sits under the title');
    await p.evaluate(async () => { (await import('./js/forms.js')).openTaskForm(null); });
    await p.waitForSelector('.sheet-root.open .pic-field');
    await p.locator('.sheet-root.open input[placeholder^="What do you need"]').fill('Take out the trash');
    assert((await p.locator('.sheet-root.open .pic-preview').innerText()).includes('🗑'), 'E5 the form previews the picture from the title');
    await p.click('.sheet-root.open .pic-toggle');
    await p.fill('.sheet-root.open .pic-more input[aria-label="Your own emoji"]', '🧹');
    assert(/Your pick/.test(await p.locator('.sheet-root.open .pic-status').innerText()), 'E6 typing one marks it as your pick');
    assert(await p.locator('.sheet-root.open .pic-more .emoji-btn').count() === 0 && await p.locator('.sheet-root.open .pic-more .pic-auto').isVisible(), 'E6b no list of suggested emojis; a way back to the automatic one');
    await p.click('.sheet-root.open button:text-is("Add task")'); await p.waitForTimeout(400);
    const saved = await p.evaluate(async () => (await import('./js/store.js')).getState().tasks.find((t) => t.title === 'Take out the trash')?.emoji);
    assert(saved === '🧹', 'E7 the chosen picture is saved with the task: ' + saved);
    assert(!p.errs.length, 'E8 no page errors: ' + p.errs.join(' | '));
    await ctx.close();
  }

  // ===== F (3.17.0): editing a task changes its picture and background color =====
  {
    const data = base({ tasks: [task('r', 'Practice', { emoji: '🎸', recur: { type: 'daily', days: [], interval: 2 } }), task('n', 'Zzqx')] });
    const { ctx, p } = await open(browser, data);
    const edit = (id) => p.evaluate(async (id) => { const T = await import('./js/store.js'); (await import('./js/forms.js')).openTaskForm(T.getState().tasks.find((t) => t.id === id)); }, id);
    await edit('r');
    await p.waitForSelector('.sheet-root.open .pic-field');
    assert(await p.locator('.sheet-root.open .pic-field').isVisible(), 'F1 editing a repeating task shows its Picture field');
    await p.click('.sheet-root.open .pic-toggle');
    await p.fill('.sheet-root.open .pic-more input[aria-label="Your own emoji"]', '🎯');
    await p.click('.sheet-root.open .pic-colors .swatch[aria-label="#ef4444"]');
    assert(await p.locator('.sheet-root.open .pic-preview').evaluate((b) => b.style.getPropertyValue('--c')) === '#ef4444', 'F2 the preview shows the new color');
    await p.click('.sheet-root.open button:text-is("Save")'); await p.waitForTimeout(400);
    const r = await p.evaluate(async () => { const t = (await import('./js/store.js')).getState().tasks.find((x) => x.id === 'r'); return { e: t.emoji, c: t.color }; });
    assert(r.e === '🎯' && r.c === '#ef4444', 'F3 the new picture and color are saved: ' + JSON.stringify(r));
    const row = await p.evaluate(() => { const b = document.querySelector('li.task[data-id="r"] .task-pic'); return b && { t: b.textContent, c: b.style.getPropertyValue('--c'), bg: getComputedStyle(b).backgroundColor }; });
    assert(row && row.t.includes('🎯') && row.c === '#ef4444' && row.bg !== 'rgba(0, 0, 0, 0)', 'F4 the row shows them: ' + JSON.stringify(row));
    await edit('n');
    await p.waitForSelector('.sheet-root.open .pic-field');
    await p.click('.sheet-root.open .pic-toggle');
    await p.click('.sheet-root.open .pic-colors .swatch[aria-label="#10b981"]');
    await p.click('.sheet-root.open button:text-is("Save")'); await p.waitForTimeout(400);
    assert(await p.locator('li.task[data-id="n"] .task-pic.tile.colored').count() === 1, 'F5 a task with no emoji keeps its checklist tile, on the new color');
    await edit('r');
    await p.waitForSelector('.sheet-root.open .pic-field');
    await p.click('.sheet-root.open .pic-toggle');
    await p.click('.sheet-root.open .pic-more .pic-auto');
    await p.click('.sheet-root.open .pic-color-default');
    await p.click('.sheet-root.open button:text-is("Save")'); await p.waitForTimeout(400);
    const back = await p.evaluate(async () => { const t = (await import('./js/store.js')).getState().tasks.find((x) => x.id === 'r'); return { e: t.emoji ?? null, c: t.color ?? null }; });
    assert(back.e === null && back.c === null, 'F6 Auto and Default color go back to the picture from the title: ' + JSON.stringify(back));
    assert(!p.errs.length, 'F7 no page errors: ' + p.errs.join(' | '));
    await ctx.close();
  }

  // ===== G (3.18.0): a task's picture can be a photo, set when adding or editing =====
  {
    const data = base({ tasks: [task('g', 'Walk the dog', { emoji: '🐕' })] });
    const { ctx, p } = await open(browser, data);
    const jpeg = Buffer.from(await p.evaluate(() => { const c = document.createElement('canvas'); c.width = c.height = 300; const x = c.getContext('2d'); x.fillStyle = '#2a9d8f'; x.fillRect(0, 0, 300, 300); x.fillStyle = '#e76f51'; x.fillRect(60, 60, 180, 180); return c.toDataURL('image/jpeg', 0.9).split(',')[1]; }), 'base64');
    const edit = (id) => p.evaluate(async (id) => { const T = await import('./js/store.js'); (await import('./js/forms.js')).openTaskForm(T.getState().tasks.find((t) => t.id === id)); }, id);
    const stored = () => p.evaluate(async () => { const t = (await import('./js/store.js')).getState().tasks.find((x) => x.id === 'g'); return { e: t.emoji ?? null, i: t.icon?.data?.slice(0, 23) ?? null, n: t.icon ? Math.floor((t.icon.data.length - t.icon.data.indexOf(',') - 1) * 3 / 4) : 0 }; });
    await edit('g');
    await p.waitForSelector('.sheet-root.open .pic-field');
    await p.click('.sheet-root.open .pic-toggle');
    assert(await p.locator('.sheet-root.open .pic-photo-remove').isHidden(), 'G1 no Remove photo button before a photo is set');
    await p.setInputFiles('.sheet-root.open .pic-more input[type=file]', { name: 'dog.jpg', mimeType: 'image/jpeg', buffer: jpeg });
    await p.waitForSelector('.cropper-sheet .cropper-save');
    await p.click('.cropper-sheet .cropper-save'); await p.waitForTimeout(400);
    assert(await p.locator('.sheet-root.open .pic-preview img.habit-img').count() === 1, 'G2 the preview shows the photo');
    assert((await p.textContent('.sheet-root.open .pic-status')) === 'Your photo', 'G3 the status says it is your photo');
    await p.click('.sheet-root.open button:text-is("Save")'); await p.waitForTimeout(400);
    let st = await stored();
    assert(st.i === 'data:image/jpeg;base64,' && st.n > 0 && st.n <= 40 * 1024, 'G4 the photo is saved as a small JPEG: ' + JSON.stringify(st));
    assert(await p.locator('li.task[data-id="g"] .task-pic img.habit-img.photo').count() === 1, 'G5 the row shows the photo');
    await edit('g');
    await p.waitForSelector('.sheet-root.open .pic-field');
    assert(await p.locator('.sheet-root.open .pic-preview img.habit-img').count() === 1, 'G6 editing again shows the saved photo');
    await p.click('.sheet-root.open .pic-toggle');
    await p.click('.sheet-root.open .pic-photo-remove');
    await p.click('.sheet-root.open button:text-is("Save")'); await p.waitForTimeout(400);
    st = await stored();
    assert(st.i === null && st.e === '🐕', 'G7 Remove photo goes back to the emoji: ' + JSON.stringify(st));
    await p.evaluate(async () => (await import('./js/forms.js')).openTaskForm());
    await p.waitForSelector('.sheet-root.open .pic-field');
    await p.fill('.sheet-root.open input[placeholder="What do you need to do?"]', 'Photo task');
    await p.click('.sheet-root.open .pic-toggle');
    await p.setInputFiles('.sheet-root.open .pic-more input[type=file]', { name: 'x.jpg', mimeType: 'image/jpeg', buffer: jpeg });
    await p.waitForSelector('.cropper-sheet .cropper-save');
    await p.click('.cropper-sheet .cropper-save'); await p.waitForTimeout(400);
    await p.click('.sheet-root.open button:text-is("Add task")'); await p.waitForTimeout(400);
    const added = await p.evaluate(async () => (await import('./js/store.js')).getState().tasks.find((x) => x.title === 'Photo task')?.icon?.type ?? null);
    assert(added === 'image', 'G8 a new task can be added with a photo');
    assert(!p.errs.length, 'G9 no page errors: ' + p.errs.join(' | '));
    await ctx.close();
  }

  await browser.close();
})();
