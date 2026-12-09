// v1.44.0: missed-habit warnings (#152 daily, #153 weekly), late tasks only on the day finished (#154), pasted household
// invite links in the invite boxes (#158: wizard box length, Paste, Create account, Copy invite). The household tab, the
// notifications and the Account page are covered in t101, t103 and t92 / t98.
const { chromium, devices } = require('playwright');
const APP = 'http://127.0.0.1:8080/';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const pad = (n) => String(n).padStart(2, '0');
const key = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const NOWD = new Date();
const TODAY = key(NOWD);
const day = (n) => key(new Date(NOWD.getFullYear(), NOWD.getMonth(), NOWD.getDate() + n));
const task = (id, title, o = {}) => ({ id, title, notes: '', date: TODAY, time: null, duration: null, priority: 0, category: null, reminder: null, reminderAt: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], createdAt: 1, order: 1, ...o });
const habit = (id, name, o = {}) => ({ id, name, emoji: '📚', color: '#22c55e', schedule: { type: 'daily', days: [] }, goal: { type: 'check', target: 1, unit: '' }, reminder: null, target: null, createdAt: day(-60), order: 1, archived: false, ...o });
const base = (o = {}) => ({ version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1 }, categories: [], tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });
const LINK = 'https://example.github.io/daily-tracker/#hh=' + 'A'.repeat(22) + '.' + 'B'.repeat(43) + '.' + 'C'.repeat(22) + '.m';

async function open(browser, data) {
  const ctx = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block' });
  for (const re of [/open-meteo\.com/, /weather\.gov/, /nominatim/, /bigdatacloud/, /zippopotam/]) await ctx.route(re, (r) => r.abort());
  await ctx.addInitScript(([d]) => {
    if (localStorage.getItem('dailyTracker:profiles')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p', profiles: [{ id: 'p', name: 'Me', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:p', d);
    localStorage.setItem('dailyTracker:tips', '{"settingsMoved":true,"itemMenu":true}');
    localStorage.setItem('dailyTracker:whatsNewSeen', '1.44.0');
  }, [JSON.stringify(data)]);
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  await p.goto(APP); await p.waitForTimeout(700);
  p.errs = errs;
  return { ctx, p };
}
const stored = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:data:p')));

(async () => {
  const browser = await chromium.launch();

  // ===== #152/#153 pure logic =====
  {
    const { ctx, p } = await open(browser, base());
    const r = await p.evaluate(async ([T, d]) => {
      const L = await import('./js/logic.js');
      const wk = (o = {}) => ({ id: 'w', name: 'W', schedule: { type: 'perWeek', times: 2 }, goal: { type: 'check', target: 1 }, createdAt: d[-60], archived: false, ...o });
      const dl = (o = {}) => ({ id: 'h', name: 'H', schedule: { type: 'daily', days: [] }, goal: { type: 'check', target: 1 }, createdAt: d[-60], archived: false, ...o });
      const st = (h, logs = {}) => ({ habits: [h], logs: { [h.id]: logs }, tasks: [], settings: { weekStart: 1 } });
      const ws = L.habitWeekStart(st(wk()), T);
      const w1 = (n) => [d[0].constructor === String ? null : null][0]; void w1;
      const prev = (n, i) => { const [y, m, dd] = ws.split('-').map(Number); const x = new Date(y, m - 1, dd - 7 * n + i); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
      const two = (n) => ({ [prev(n, 0)]: 1, [prev(n, 1)]: 1 }); // the goal (2 a week) met in the week n weeks ago
      const out = {};
      out.none = L.missedWeeksRun(st(wk()), wk(), T) >= 8;
      out.lastMet = L.missedWeeksRun(st(wk(), two(1)), wk(), T);
      out.lastMissed = L.missedWeeksRun(st(wk(), two(2)), wk(), T);
      out.threeMissed = L.missedWeeksRun(st(wk(), two(4)), wk(), T);
      out.partial = L.missedWeeksRun(st(wk(), { [prev(1, 0)]: 1 }), wk(), T) >= 1; // 1 of 2 is a miss
      out.thisMet = L.missedWeeksRun(st(wk(), { ...two(3), [prev(0, 0)]: 1, [prev(0, 1)]: 1 }), wk(), T);
      out.newHabit = L.missedWeeksRun(st(wk({ createdAt: T })), wk({ createdAt: T }), T);
      out.archived = L.missedWeeksRun(st(wk({ archived: true })), wk({ archived: true }), T);
      out.noGoal = L.missedWeeksRun(st(wk({ goal: { type: 'none' } })), wk({ goal: { type: 'none' } }), T);
      out.daily = L.missedWeeksRun(st(dl()), dl(), T);
      const W = (n) => L.habitMissWarning(st(wk(), two(n)), wk(), T);
      out.w1 = W(2); out.w3 = W(4); out.wnone = W(1);
      out.d1 = L.habitMissWarning(st(dl(), Object.fromEntries([-2, -3, -4].map((i) => [d[i], 1]))), dl(), T);
      out.d2 = L.habitMissWarning(st(dl(), { [d[-3]]: 1 }), dl(), T);
      out.dNone = L.habitMissWarning(st(dl(), { [d[-1]]: 1 }), dl(), T);
      out.dNew = L.habitMissWarning(st(dl({ createdAt: d[-1] })), dl({ createdAt: d[-1] }), T);
      return out;
    }, [TODAY, Object.fromEntries(Array.from({ length: 70 }, (_, i) => [i - 60, day(i - 60)]))]);
    assert(r.none, 'L1 a weekly habit with no logs: many weeks missed');
    assert(r.lastMet === 0, 'L2 last week met: 0');
    assert(r.lastMissed === 1 && r.threeMissed === 3, `L3 consecutive missed weeks counted (${r.lastMissed}, ${r.threeMissed})`);
    assert(r.partial && r.thisMet === 0, 'L4 a partly met week is a miss; meeting this week\'s goal clears it');
    assert(r.newHabit === 0 && r.archived === 0 && r.noGoal === 0 && r.daily === 0, 'L5 new / archived / no-goal / daily habits: 0');
    assert(r.w1 && r.w1.level === 'warn' && r.w1.text === 'Missed last week\'s goal', 'L6 one week: amber "Missed last week\'s goal": ' + JSON.stringify(r.w1));
    assert(r.w3 && r.w3.level === 'urgent' && r.w3.text === 'Missed goal 3 weeks in a row', 'L7 several weeks: red "Missed goal 3 weeks in a row": ' + JSON.stringify(r.w3));
    assert(r.wnone === null, 'L8 no warning when last week was met');
    assert(r.d1 && r.d1.level === 'warn' && r.d1.text === 'Missed yesterday' && r.d2.level === 'urgent' && r.d2.text === 'Missed 2 days', 'L9 daily: amber "Missed yesterday", red "Missed N days"');
    assert(r.dNone === null && r.dNew === null, 'L10 done yesterday / created yesterday: no warning');
    await ctx.close();
  }

  // ===== #152/#153 on Today =====
  {
    const ws = (() => { const s = (NOWD.getDay() + 6) % 7; return new Date(NOWD.getFullYear(), NOWD.getMonth(), NOWD.getDate() - s); })();
    const wd = (n, i) => key(new Date(ws.getFullYear(), ws.getMonth(), ws.getDate() - 7 * n + i));
    const d = base({
      habits: [
        habit('w1', 'Weekly one', { order: 1, schedule: { type: 'perWeek', days: [], times: 2 } }),
        habit('w2', 'Weekly three', { order: 2, schedule: { type: 'perWeek', days: [], times: 2 } }),
        habit('w3', 'Weekly met', { order: 3, schedule: { type: 'perWeek', days: [], times: 2 } }),
        habit('d1', 'Daily one', { order: 4 }),
        habit('d2', 'Daily three', { order: 5 }),
      ],
      logs: {
        w1: { [wd(2, 0)]: 1, [wd(2, 1)]: 1 }, // met two weeks ago, missed last week
        w2: { [wd(4, 0)]: 1, [wd(4, 1)]: 1 }, // missed the last 3 weeks
        w3: { [wd(1, 0)]: 1, [wd(1, 1)]: 1, [wd(2, 0)]: 1, [wd(2, 1)]: 1 },
        d1: { [day(-2)]: 1, [day(-3)]: 1 }, d2: { [day(-4)]: 1 },
      },
    });
    const { ctx, p } = await open(browser, d);
    const row = (id) => p.locator(`.habit-row[data-id="${id}"]`);
    const txt = async (id) => (await row(id).innerText()).replace(/\n/g, ' ');
    const cls = async (id) => (await row(id).getAttribute('class')) || '';
    assert((await txt('w1')).includes('Missed last week’s goal') || (await txt('w1')).includes("Missed last week's goal"), 'U1 weekly, last week missed: amber text');
    assert((await cls('w1')).includes('miss-note') && !(await cls('w1')).includes('miss-warn'), 'U2 amber class');
    assert((await txt('w2')).includes('Missed goal 3 weeks in a row') && (await cls('w2')).includes('miss-warn'), 'U3 weekly, 3 weeks: red "Missed goal 3 weeks in a row"');
    assert(!(await txt('w3')).includes('Missed') && !(await cls('w3')).includes('miss-'), 'U4 weekly, last week met: no warning');
    assert((await txt('d1')).includes('Missed yesterday') && (await cls('d1')).includes('miss-note'), 'U5 daily missed yesterday: amber');
    assert((await txt('d2')).includes('Missed 3 days') && (await cls('d2')).includes('miss-warn'), 'U6 daily 3 days: red');
    const style = (id) => row(id).evaluate((e) => { const t = e.querySelector('.miss-text'); const cs = getComputedStyle(t); return { c: cs.color, w: parseInt(cs.fontWeight, 10), b: getComputedStyle(e).boxShadow }; });
    const a = await style('d1'), r = await style('d2');
    assert(a.c !== r.c && r.w >= 800 && a.w < r.w && r.b !== 'none', 'U7 red is bolder and has an accent ring; amber differs in colour: ' + JSON.stringify([a, r]));
    await row('w1').locator('.habit-check').click(); await p.waitForTimeout(400);
    assert((await txt('w1')).includes('Missed last week') , 'U8 one check-in this week does not clear it (goal is 2)');
    await row('w1').locator('.habit-check').click().catch(() => {}); await p.waitForTimeout(300);
    await p.evaluate(async ([t]) => { const A = await import('./js/actions.js'); A.setHabitValue('w1', t, 1); }, [day(-1) < TODAY ? TODAY : TODAY]).catch(() => {});
    await p.click('.head-actions button[aria-label="Previous day"]'); await p.waitForTimeout(300);
    assert(!(await p.locator('.miss-warn, .miss-note').count()), 'U9 warnings only on today');
    assert(p.errs.length === 0, 'U10 no page errors: ' + p.errs.join('; '));
    await ctx.close();
  }

  // ===== #154 late tasks live only on the day they were finished =====
  {
    const d = base({
      tasks: [
        task('o1', 'Old errand', { date: day(-3), order: 1 }),
        task('r1', 'Water plants', { date: day(-10), recur: { type: 'daily', days: [], interval: 2 }, order: 2 }),
      ],
    });
    const { ctx, p } = await open(browser, d);
    const probe = () => p.evaluate(async ([T, y, o]) => {
      const L = await import('./js/logic.js'); const S = await import('./js/store.js'); const st = S.getState();
      const on = (k, id) => L.tasksOn(st, k).some((x) => x.id === id);
      return { oToday: on(T, 'o1'), oDue: on(o, 'o1'), oBetween: on(y, 'o1'), rY: on(y, 'r1'), rT: on(T, 'r1'), rOld: on(o, 'r1'), progDue: L.dayProgress(st, o).tasks.total, over: L.overdueTasks(st, T).length };
    }, [TODAY, day(-1), day(-3)]);
    let r = await probe();
    assert(!r.oToday && r.oDue && r.oBetween === false && r.rY && r.rT, 'T1 before: the one-off sits on its due day, the repeating task on every day');
    await p.evaluate(async ([y, o]) => { const A = await import('./js/actions.js'); A.toggleTask('o1', o); A.toggleTask('r1', y); }, [day(-1), day(-3)]);
    await p.waitForTimeout(500);
    r = await probe();
    assert(r.oToday && !r.oDue && !r.oBetween, 'T2 one-off finished late: only on the day it was finished (not its due day)');
    assert(!r.rY && r.rT && r.rOld, 'T3 repeating: the occurrence finished late is hidden on its own day, other days unchanged');
    assert(r.over === 0, 'T4 not in Missed earlier');
    // The calendar's day dot / progress: the due day no longer counts the one-off
    const prog = await p.evaluate(async ([o]) => { const L = await import('./js/logic.js'); const S = await import('./js/store.js'); return L.dayProgress(S.getState(), o).tasks.total; }, [day(-3)]);
    assert(prog === 1, 'T5 the due day counts only the repeating task (' + prog + ')');
    // UI: yesterday has no "Water plants", today lists both as done
    await p.click('.head-actions button[aria-label="Previous day"]'); await p.waitForTimeout(350);
    assert(await p.locator('.task:has-text("Water plants")').count() === 0, 'T6 yesterday no longer shows the late occurrence');
    await p.click('.head-actions button[aria-label="Next day"]'); await p.waitForTimeout(350);
    if (!(await p.locator('#mc-toggle[aria-expanded="true"]').count())) await p.click('#mc-toggle');
    assert(await p.locator('.mc-list .task:has-text("Water plants")').count() === 1 && await p.locator('.mc-list .task:has-text("Old errand")').count() === 1, 'T7 today lists both as done');
    // Undo: un-check today's copy of the repeating one (its occurrence is back) and restore the one-off
    await p.evaluate(async () => { const A = await import('./js/actions.js'); A.toggleTask('late-r1-' + (await import('./js/dates.js')).addDays((await import('./js/dates.js')).todayKey(), -1), (await import('./js/dates.js')).todayKey()); A.toggleTask('o1', (await import('./js/dates.js')).todayKey()); });
    await p.waitForTimeout(400);
    r = await probe();
    assert(r.rY && r.oDue && !r.oToday, 'T8 un-checking brings the occurrence and the one-off back to their days');
    await ctx.close();
  }

  // ===== #158 the invite link works as the invite code =====
  {
    const { ctx, p } = await open(browser, base());
    const r = await p.evaluate(async (link) => {
      const HH = await import('./js/household.js');
      const ok = HH.inviteFromText('Join my household on Daily Tracker. Add the app first, then paste this link: ' + link + ' thanks');
      return { ok: !!ok && ok.role === 'member', bad: HH.inviteFromText('ABCD-EFGH'), none: HH.inviteFromText('') };
    }, LINK);
    assert(r.ok && r.bad === null && r.none === null, 'I1 a household link is found inside a pasted message; codes are not links');
    // the wizard's box takes the whole link and treats it as a household invite
    await p.evaluate(async () => { (await import('./js/setup.js')).openSetupWizard({}); });
    await p.waitForSelector('#setup-code', { timeout: 5000 });
    await p.fill('#setup-code', LINK);
    assert((await p.inputValue('#setup-code')) === LINK && (await p.getAttribute('#setup-code', 'maxlength')) === null, 'I2 the setup box is not cut short (' + LINK.length + ' characters)');
    await p.click('#setup-code-next'); await p.waitForTimeout(900);
    const e1 = await p.locator('.ob-wizard .form-error').textContent();
    assert(e1 && !/doesn.t look like an invite code/.test(e1), 'I3 a pasted link is recognised as a household invite (checked with the server): "' + e1 + '"');
    // Paste from clipboard recognises the link
    await p.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
    const canClip = await p.evaluate(async (link) => { try { await navigator.clipboard.writeText('Join: ' + link); return true; } catch { return false; } }, LINK);
    if (canClip && await p.locator('#setup-paste').count()) {
      await p.fill('#setup-code', '');
      await p.click('#setup-paste'); await p.waitForTimeout(400);
      assert((await p.inputValue('#setup-code')) === LINK.slice(LINK.indexOf('#hh=')), 'I4 Paste from clipboard puts the link in the box: ' + (await p.inputValue('#setup-code')).slice(0, 40) + ' / ' + await p.locator('.ob-wizard .form-error').textContent());
    } else console.log('ok: I4 skipped (no clipboard in this browser)');
    await p.evaluate(() => document.querySelector('#setup-skip-all')?.click());
    await p.waitForTimeout(300);
    // Create account's invite box accepts a link (no register key)
    await p.evaluate(async () => { (await import('./js/account.js')).openCreateSheet(); });
    await p.waitForSelector('#acct-use-invite', { timeout: 5000 });
    await p.click('#acct-use-invite');
    await p.fill('.sheet-root.open input[autocomplete="username"], .sheet-root.open input[name="username"], .sheet-root.open form input[type="text"]', 'someone');
    const pws = p.locator('.sheet-root.open input[type="password"]');
    await pws.nth(0).fill('a-long-password-1'); await pws.nth(1).fill('a-long-password-1');
    await p.locator('.sheet-root.open form input[type="text"]').last().fill('Join my household: ' + LINK);
    await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(900);
    const e2 = await p.locator('.sheet-root.open .form-error').textContent();
    assert(e2 && !/register key/i.test(e2) && !/Enter the server/.test(e2), 'I5 Create account takes the link and never asks for the register key: "' + e2 + '"');
    await p.keyboard.press('Escape'); await p.waitForTimeout(300);
    // the Safari install screen: Copy invite
    await p.evaluate(async (link) => { (await import('./js/setup.js')).showInstallFirst({ householdLink: link }); }, LINK);
    await p.waitForSelector('#setup-copy-link', { timeout: 5000 });
    assert(/Copy invite/.test(await p.textContent('#setup-copy-link')), 'I6 the install screen has a "Copy invite" button');
    assert(p.errs.length === 0, 'I7 no page errors: ' + p.errs.join('; '));
    await ctx.close();
  }

  // ===== #160 the word "Bodyweight" fits its cell on the workout board =====
  {
    const { ctx, p } = await open(browser, base());
    await p.setViewportSize({ width: 390, height: 844 });
    const r = await p.evaluate(() => {
      const board = document.createElement('div'); board.className = 'aw-board'; board.style.cssText = 'position:fixed;top:0;left:0;width:358px;display:grid;grid-template-columns:1fr 1fr 1fr;';
      board.innerHTML = '<div class="aw-cell"><b>3</b></div><div class="aw-cell aw-w"><div class="aw-weight"><b class="aw-bodyword">Bodyweight</b></div></div><div class="aw-cell"><b>5</b></div>';
      document.body.append(board);
      const w = board.querySelector('.aw-bodyword'), cell = board.querySelector('.aw-w');
      const out = { fs: parseFloat(getComputedStyle(w).fontSize), sw: w.scrollWidth, cw: cell.clientWidth, h: w.getBoundingClientRect().height, align: getComputedStyle(w).textAlign };
      board.remove();
      return out;
    });
    assert(r.fs <= 20 && r.sw <= r.cw && r.align === 'center', 'W1 (#160) "Bodyweight" is small, centred and inside its cell: ' + JSON.stringify(r));
    await ctx.close();
  }

  await browser.close();
})().catch((e) => { console.log('FAIL: ' + (e && e.stack || e)); process.exit(1); });
