const __ROOT = require('path').resolve(__dirname, '..');
// 4.32 in a household: pausing habits while away, for oneself and by an owner; last done, Find and a yearly task for two people.
// Two signed-in phones, real Worker in Miniflare (port 8862).
const { chromium } = require('playwright');
const fs = require('fs');
const { setRepeat } = require('./repeat.js');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/', API = 'http://127.0.0.1:8862';
const RKEY = 'reg-key-for-sync-tests-1', PW = 'correct horse battery';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
const plus = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const TODAY = plus(0);
const task = (id, title, o = {}) => ({ id, title, notes: '', date: TODAY, time: null, duration: null, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, createdAt: 1, ...o });
const habit = (id, name, goal) => ({ id, name, emoji: '📖', color: '#16a34a', schedule: { type: 'daily' }, goal, target: null, reminder: null, order: 1, createdAt: plus(-5), archived: false });
const data = (o = {}) => ({ version: 6, settings: { onboarded: true, theme: 'light', notifications: false, timeFormat: '12' }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });
const waitFor = async (fn, ms = 10000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn().catch(() => false); if (v) return v; await sleep(120); } return v; };

async function openApp(browser, pid, name, d, { api = false, dark = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', hasTouch: true, colorScheme: dark ? 'dark' : 'light', deviceScaleFactor: process.env.SHOTS ? 2 : 1 });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
  if (dark) d.settings.theme = 'dark';
  await ctx.addInitScript(([pid, name, d, cfg]) => {
    if (localStorage.getItem('dailyTracker:profiles')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: pid, profiles: [{ id: pid, name, avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:' + pid, JSON.stringify(d));
    if (cfg) localStorage.setItem('dailyTracker:pushConfig', JSON.stringify(cfg));
  }, [pid, name, d, api ? { serverUrl: API, registerKey: RKEY } : null]);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(APP); await p.waitForSelector('.view-today');
  return p;
}
const shot = (p, n) => process.env.SHOTS && p.screenshot({ path: `${process.env.SHOTS}/${n}.png` });
const h1 = (p) => p.evaluate(() => document.querySelector('.gd h1')?.textContent ?? null);
const toast = (p) => p.evaluate(() => document.querySelector('#toasts')?.textContent ?? '');
const st = (p, src, arg) => p.evaluate(async ([s, a]) => { const T = await import('./js/store.js'), F = await import('./js/family.js'), S = await import('./js/sync.js'), H = await import('./js/household.js'), X = await import('./js/asks.js'); return new Function('T', 'F', 'S', 'H', 'X', 'a', `return (async () => {${s}})()`)(T, F, S, H, X, a); }, [src, arg]);
const turnOn = async (p) => { await link(p, '#settings/general'); await p.locator('.switch[aria-label="Guide tab"]').click(); await p.waitForSelector('.gd'); };

(async () => {
  const browser = await chromium.launch();
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({ modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }], modulesRoot: SERVER_DIR + '/..', scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8862, host: '127.0.0.1', d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' } });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const read = (o = {}) => ({ ...habit('read', 'Read', { type: 'check' }), createdAt: plus(-20), ...o }), logs = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [plus(-1 - i), 1]));
  const O = await openApp(browser, 'po', 'Olive', data({ tasks: [task('own1', 'Pay the bill'), task('trash', 'Trash', { date: plus(-3), recur: { type: 'daily', days: [], interval: 2 } })], habits: [read(), { ...habit('gym', 'Workout', { type: 'check' }), createdAt: plus(-20), order: 2 }], logs: { read: logs, gym: logs } }), { api: true });
  const M = await openApp(browser, 'pm', 'Max', data({ tasks: [task('secret', 'Secret dish for Olive')], habits: [read({ id: 'mread' })], logs: { mread: logs } }), { api: true });
  const syncAll = async () => { for (let i = 0; i < 4; i++) for (const q of [O, M]) await st(q, 'await S.syncNow();'); };
  for (const [q, u, pid] of [[O, 'hbowner', 'po'], [M, 'hbmax', 'pm']]) await st(q, `await S.createAccount({ username: a[0], password: a[1], registerKey: a[2] }); await S.syncProfiles([a[3]]); await S.syncNow();`, [u, PW, RKEY, pid]);
  await st(O, `await H.createHousehold({ name: 'Smiths' }); await S.syncNow();`);
  const inv = await st(O, `return H.makeInvite({ name: 'Max', role: 'member' });`);
  await st(M, `await H.acceptInvite(a);`, inv.link); await syncAll();
  await st(O, `await H.refresh(); await H.confirmJoin(a);`, inv.id); await syncAll();
  const mid = await st(M, 'return F.model().me;');
  await st(O, `await F.saveItem({ kind: 'task', data: a[0], who: [a[1]], mode: 'anyone', hh: true, also: null }); await F.saveItem({ kind: 'habit', data: a[2], who: [a[1], F.model().me], mode: 'everyone', hh: true, also: null });`, [task('x', 'Dishes', { date: plus(-2), recur: { type: 'daily', days: [], interval: 2 } }), mid, { ...habit('hh', 'Dish towel wash', { type: 'check' }) }]);
  await syncAll();
  const txt = (p, s) => p.evaluate((q) => { const l = [...document.querySelectorAll(q)]; return l.length ? l.at(-1).innerText.replace(/\s+/g, ' ').trim() : ''; }, s);
  const habits = (p) => st(p, `return T.getState().habits.map((x) => [x.id, x.paused || null]);`);
  const streak = (p, id) => p.evaluate(async (i) => { const L = await import('./js/logic.js'), s = (await import('./js/store.js')).getState(); return L.streaks(s, s.habits.find((x) => x.id === i)).current; }, id);
  const settle = (p) => p.waitForTimeout(500);
  const openHash = async (p, x) => { await p.evaluate((y) => { location.hash = y; }, x); await p.waitForTimeout(700); };
  const fill = async (p, s, v) => { await p.locator(`.sheet-root.open ${s}`).last().fill(v); await p.locator(`.sheet-root.open ${s}`).last().dispatchEvent('change'); await settle(p); };

  // ===== A: the full app's sheet =====
  await openHash(O, '#settings/household'); await O.locator('#hh-away').click(); await waitFor(async () => /I’m away/.test(await txt(O, '.sheet-root.open .sheet-title'))); await fill(O, '#away-to', plus(5));
  let s = await txt(O, '.sheet-root.open .away-habits'); assert(/Pause these habits/.test(s) && /Read/.test(s) && /Workout/.test(s) && !/towel/.test(s), `A1 his own habits, all set to pause; household ones aren’t there: ${s}`);
  assert(await O.locator('.sheet-root.open .away-habits .switch[aria-checked="true"]').count() === 2, 'A2 both on'); await O.locator('.sheet-root.open .away-habits').scrollIntoViewIfNeeded(); await shot(O, 'a1');
  await O.locator('.sheet-root.open [aria-label="Pause Read"]').click(); await fill(O, '#away-to', plus(6)); assert(await O.locator('.sheet-root.open [aria-label="Pause Read"]').getAttribute('aria-checked') === 'false', 'A3 what he chose stays when the days change');
  await O.locator('#away-save').click(); await waitFor(async () => /You’re away/.test(await toast(O)));
  let h = await habits(O); assert(JSON.stringify(h) === JSON.stringify([['read', null], ['gym', [{ from: TODAY, to: plus(7) }]]]), `A4 only the one he left on is paused: ${JSON.stringify(h)}`);
  await openHash(O, '#today'); s = await txt(O, 'main'); assert(/Paused habits \(1\)/.test(s) && /Read/.test(s), 'A5 Today folds it away');
  await syncAll(); assert((await waitFor(async () => { const x = await st(M, `return F.model().away?.get(a) || null;`, await st(O, 'return F.model().me;')); return x; })) !== false, 'A6 the household knows');
  // changing it while away: as it is now
  await openHash(O, '#settings/household'); await O.locator('#hh-away').click(); await waitFor(async () => (await O.locator('.sheet-root.open .away-habits .switch').count()) === 2);
  assert(await O.locator('.sheet-root.open [aria-label="Pause Read"]').getAttribute('aria-checked') === 'false' && await O.locator('.sheet-root.open [aria-label="Pause Workout"]').getAttribute('aria-checked') === 'true', 'A7 opened again it shows what is paused now');
  await O.locator('#away-back').click(); await waitFor(async () => /Welcome back/.test(await toast(O))); assert(/1 paused habit is on again/.test(await toast(O)), `A8 back early: ${await toast(O)}`);
  h = await habits(O); assert(JSON.stringify(h[1][1]) === '[]' && await streak(O, 'gym') === 20, `A9 nothing is paused, and the streak is as it was: ${JSON.stringify(h)}`);

  // ===== B: the Guide =====
  const guide = async (p) => { await p.evaluate(() => { localStorage.setItem('dailyTracker:guide', '1'); location.hash = '#guide'; }); await p.reload(); await p.waitForSelector('.gd'); await p.waitForTimeout(1200); };
  const tap = async (p, t) => { await p.locator('.gd-pick, .gd-tool, .gd-next, .gd-row', { hasText: t }).first().click(); await p.waitForTimeout(1200); };
  await guide(O); await tap(O, 'I need help'); await tap(O, 'I’ll be away'); await tap(O, 'Other days'); await fill(O, 'input[type="date"] >> nth=-1', plus(3)); await O.locator('.sheet-root.open .btn.primary').last().click(); await O.waitForTimeout(1500);
  assert(/still/i.test(await h1(O) || ''), `B1 the tasks come first: ${await h1(O)}`); await O.locator('.gd-next').click(); await O.waitForTimeout(1200);
  assert(await h1(O) === 'Which habits will you keep up?', `B2 then the habits: ${await h1(O)}`); await tap(O, 'Read'); assert(/Read Keeping it up/.test(await txt(O, '.gd')) && /Workout Paused/.test(await txt(O, '.gd')), `B3 one tap keeps one: ${await txt(O, '.gd')}`); await shot(O, 'b3');
  await O.locator('.gd-next').click(); await O.waitForTimeout(1200); if (!/away/.test(await toast(O))) { console.log('   ' + await txt(O, '.gd')); await tap(O, 'Skip'); }
  assert(await waitFor(async () => /You’re away/.test(await toast(O))), `B4 saved: ${await toast(O)}`); h = await habits(O); assert(h[0][1] === null && h[1][1]?.at(-1)?.to === plus(4), `B5 paused to the last day: ${JSON.stringify(h)}`);

  // ===== C: an owner sets someone else as away =====
  await openHash(O, '#settings/household/' + mid); await O.locator('#hh-set-away').click(); await waitFor(async () => /Max is away/.test(await txt(O, '.sheet-root.open .sheet-title'))); await fill(O, '#away-to', plus(2));
  s = await txt(O, '.sheet-root.open .away-habits'); assert(/the streaks wait/.test(s) && /Read/.test(s) && !/Workout/.test(s), `C1 Max’s own habits: ${s}`); await O.locator('#away-save').click(); await waitFor(async () => /Max is away/.test(await toast(O)));
  await syncAll(); assert(await waitFor(async () => { await syncAll(); return (await habits(M))[0][1]?.[0]?.to === plus(3); }, 20000), `C2 paused on Max’s phone: ${JSON.stringify(await habits(M))}`);
  await st(O, `await (await import('./js/away.js')).endAway(a);`, mid); assert(await waitFor(async () => { await syncAll(); return (await habits(M))[0][1]?.length === 0; }, 20000), `C3 and on again when Max is back: ${JSON.stringify(await habits(M))}`); assert(await streak(M, 'mread') === 20, 'C4 with the streak kept');

  // ===== D: last done and Find, for two =====
  await st(M, `const e = F.dayEntries(a).mine.find((x) => x.item.title === 'Dishes'); await F.setCount(e, 1);`, TODAY); await syncAll();
  await openHash(M, '#today'); await M.locator('.today-head [aria-label="Find"]').click(); await settle(M); await M.keyboard.type('dish'); await settle(M); s = await txt(M, '.sheet-root.open .find-out'); console.log('   ' + s); await shot(M, 'd1');
  assert(/Dishes Next .* · last done .* · You/.test(s) && /Secret dish/.test(s) && /Dish towel wash Every day/.test(s), `D1 Max finds the household’s and his own: ${s}`);
  await M.locator('.find-row', { hasText: 'Dishes' }).click(); await settle(M); assert(/Last done .*, today, by you/i.test(await txt(M, '.sheet-root.open')), `D2 the card says when and who: ${await txt(M, '.sheet-root.open')}`);
  await openHash(O, '#guide'); await O.locator('.gd-home').click(); await O.waitForTimeout(1000); await O.locator('.gd-glass').click(); await O.waitForTimeout(900); await O.keyboard.type('dish'); await settle(O); s = await txt(O, '.gd-find'); await shot(O, 'd3');
  assert(/Dishes/.test(s) && !/Secret/.test(s), `D3 Olive finds the household’s, never Max’s own: ${s}`); await tap(O, 'Dishes'); assert(/Last done .*, today, by Max/i.test(await txt(O, '.sheet-root.open')), `D4 done by Max: ${await txt(O, '.sheet-root.open')}`);
  await O.locator('.sheet-root.open [aria-label="Close"]').last().click(); await settle(O);

  // ===== E: a yearly household task gets to the other phone =====
  await st(O, `const X = await import('./js/forms.js'); X.openTaskForm(null, { title: 'Gutters', date: a }, { assign: { who: [F.model().me], mode: 'anyone', also: null, hh: true, personal: false } });`, plus(1)); await settle(O); await setRepeat(O, 'yearly'); await O.locator('.sheet-root.open button', { hasText: 'Add task' }).last().click(); await O.waitForTimeout(1500); await syncAll();
  const got = await waitFor(() => st(M, `return [...F.model().items.values()].find((x) => x.fields.title === 'Gutters')?.fields.recur.type || null;`)); assert(got === 'yearly', `E1 Max’s phone has it, yearly: ${got}`);
  if (errs.length) { console.log('FAIL: page errors: ' + errs.slice(0, 4).join(' | ')); process.exitCode = 1; } else console.log('ok: no page errors');
  await browser.close(); await mf.dispose(); console.log('t180 done');
})().catch((e) => { console.log('FAIL: ' + e.stack); process.exit(1); });
