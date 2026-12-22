const __ROOT = require('path').resolve(__dirname, '..');
// The opening check asks the server everything together (js/household/ahead.js, docs/sync/asking-together.md). Real Worker in
// Miniflare (port 8860) with two owners and two members: needs real pages, held-back answers, the gate and IndexedDB.
const { chromium } = require('playwright');
const fs = require('fs');
const SERVER_DIR = __ROOT + '/server';
const APP = 'http://localhost:8080/';
const API = 'http://127.0.0.1:8860';
const RKEY = 'reg-key-for-sync-tests-1';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
const TODAY = ((d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`)(new Date());
const task = (id, title) => ({ id, title, notes: '', date: TODAY, time: null, duration: null, priority: 0, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, createdAt: 1 });
const data = (o = {}) => ({ version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1, notifications: false, timeFormat: '24' }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });

async function openApp(browser, [pid, name, d]) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block', colorScheme: 'light', deviceScaleFactor: 1 });
  await ctx.route('**/daily-tracker-push.michael-matusik-jr.workers.dev/**', (r) => r.abort());
  await ctx.addInitScript(([pid, name, d, api, rkey]) => {
    if (localStorage.getItem('dailyTracker:pushConfig')) return;
    localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: pid, profiles: [{ id: pid, name, avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }));
    localStorage.setItem('dailyTracker:data:' + pid, JSON.stringify(d));
    localStorage.setItem('dailyTracker:tips', '{"itemMenu":true}');
    localStorage.setItem('dailyTracker:pushConfig', JSON.stringify({ serverUrl: api, registerKey: rkey }));
  }, [pid, name, d, API, RKEY]);
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errs.push(m.text()); });
  await p.goto(APP); await sleep(500);
  return { ctx, p, pid };
}
const syncNow = (p) => p.evaluate(async () => (await import('./js/sync.js')).syncNow());
const waitFor = async (fn, ms = 10000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { v = await fn().catch(() => false); if (v) return v; await sleep(50); } return v; };
const H = (p, src, arg) => p.evaluate(async ([s, a]) => {
  const S = await import('./js/sync.js'); const HH = await import('./js/household.js'); const F = await import('./js/family.js'); const T = await import('./js/store.js');
  try { return await new Function('S', 'H', 'F', 'T', 'a', 'return (async () => {' + s + '})()')(S, HH, F, T, a); } catch (e) { return { err: e.message, code: e.code || null }; }
}, [src, arg]);

/** Watches a page's server calls; `rule(call)` gives { wait, abort, status, hold } for each. Calls: { at, end, name }. */
async function watch(X, name) {
  const w = { calls: [], rule: () => ({}) };
  w.handler = async (r) => {
    const q = r.request(), u = new URL(q.url());
    const c = { at: Date.now(), end: null, m: q.method(), path: u.pathname, space: u.searchParams.get('space'), since: Number(u.searchParams.get('since')) };
    c.name = u.pathname === '/api/sync/pull' || u.pathname === '/api/sync/push' ? `${c.m === 'GET' ? 'pull' : 'push'}:${c.space ? name(c.space) : 'own'}` : `${c.m}:${u.pathname}`;
    w.calls.push(c);
    const d = w.rule(c) || {};
    if (d.before) await sleep(d.before);
    let res = null;
    if (!d.abort && !d.status) res = await r.fetch().catch(() => null);
    if (d.wait) await sleep(d.wait);
    if (d.hold) await d.hold;
    c.end = Date.now();
    if (d.status) return r.fulfill({ status: d.status, headers: { 'access-control-allow-origin': 'http://localhost:8080' }, contentType: 'application/json', body: JSON.stringify({ error: 'x', ...(d.code ? { code: d.code } : {}) }) }).catch(() => {});
    return (res ? r.fulfill({ response: res }) : r.abort()).catch(() => {});
  };
  await X.ctx.route(API + '/**', w.handler);
  w.take = () => w.calls.splice(0);
  w.off = () => X.ctx.unroute(API + '/**', w.handler);
  return w;
}
const stale = (p) => p.evaluate(() => { const s = JSON.parse(localStorage.getItem('dailyTracker:sync')); s.lastOk = Date.now() - 3600e3; localStorage.setItem('dailyTracker:sync', JSON.stringify(s)); localStorage.removeItem('dailyTracker:gateTimes'); });
const updating = (p) => p.evaluate(() => document.documentElement.dataset.updating === '1');
const lastGate = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:gateTimes') || '[]')[0] || null);
/** Opens the app afresh (reload) or comes back to it, with a copy older than 30 s, and waits for the check to end. */
async function reopen(X, how = 'open') {
  await stale(X.p);
  if (how === 'open') await X.p.reload(); else await X.p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await waitFor(async () => !!(await lastGate(X.p)), 12000);
  return lastGate(X.p);
}
const relevant = (calls) => calls.filter((c) => /^(pull|push):|\/api\/(health|household)$/.test(c.name) && c.m !== 'OPTIONS');

(async () => {
  const { Miniflare } = await import(SERVER_DIR + '/node_modules/miniflare/dist/src/index.js');
  const mf = new Miniflare({
    modules: true, modulesRules: [{ type: 'ESModule', include: ['**/*.js'] }],
    modulesRoot: SERVER_DIR + '/..', scriptPath: SERVER_DIR + '/src/index.js', compatibilityDate: '2026-07-01', port: 8860, host: '127.0.0.1',
    d1Databases: ['DB'],
    bindings: { VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: 'mailto:test@example.com', ALLOWED_ORIGINS: 'http://localhost:8080', REGISTER_KEY: RKEY, MAX_ACCOUNTS: '20' },
  });
  await mf.ready;
  const db = await mf.getD1Database('DB');
  for (const s of fs.readFileSync(SERVER_DIR + '/schema.sql', 'utf8').replace(/--.*$/gm, '').split(';').map((x) => x.trim()).filter(Boolean)) await db.prepare(s).run();
  const browser = await chromium.launch();
  const syncAll = async (...pages) => { for (let i = 0; i < 3; i++) for (const p of pages) await syncNow(p); };

  // ===== Setup: owners O and A, members M and P =====
  const X = {
    O: await openApp(browser, ['po', 'Olive', data({ tasks: [task('o1', 'Water plants'), task('o2', 'Call the bank')] })]),
    A: await openApp(browser, ['pa', 'Alex', data({ tasks: [task('a1', 'Grade papers')] })]),
    M: await openApp(browser, ['pm', 'Max', data({ tasks: [task('m1', 'Math homework')] })]),
    P: await openApp(browser, ['pp', 'Pat', data({ tasks: [task('p1', 'Pack bag')] })]),
  };
  const id = {};
  for (const [n, u] of [['O', 'olive1'], ['A', 'alex11'], ['M', 'maxmem'], ['P', 'patmem']]) {
    id[n] = await H(X[n].p, `await S.createAccount({ username: '${u}', password: 'correct horse battery', registerKey: '${RKEY}' }); await S.syncProfiles(['${X[n].pid}']); await S.syncNow(); await S.syncNow(); return S.syncState().accountId;`);
  }
  await H(X.O.p, `return H.createHousehold({ name: 'Smiths' });`);
  await syncAll(X.O.p);
  const join = async (n, role) => {
    const inv = await H(X.O.p, `return H.makeInvite({ name: '${n}', role: '${role}' });`);
    await H(X[n].p, `return H.acceptInvite(a);`, inv.link);
    await syncAll(X.O.p);
    await H(X.O.p, `await H.refresh(); return H.confirmJoin(a);`, inv.id);
    await syncAll(X[n].p, X.O.p, X[n].p);
  };
  await join('A', 'owner'); await join('M', 'member'); await join('P', 'member');
  const pages = Object.values(X).map((x) => x.p);
  await syncAll(...pages);
  const hh = await db.prepare('SELECT * FROM households').first();
  const names = { [hh.items_space]: 'items', [hh.done_space]: 'done', ...Object.fromEntries(Object.entries(id).map(([n, a]) => [a, n])) };
  const nameOf = (s) => names[s] || s;
  const { p } = X.O;
  const save = (arg) => H(p, `return F.saveItem(a);`, { kind: 'task', ...arg });
  const daily = { recur: { type: 'daily', days: [], interval: 2 }, date: TODAY };
  await save({ data: { title: 'Feed the dog', ...daily }, who: [id.O, id.M], mode: 'anyone', hh: true });
  await save({ data: { title: 'Tidy room', ...daily }, who: [id.M, id.P], mode: 'everyone' });
  await save({ data: { title: 'Dishes', ...daily }, who: [id.M], mode: 'only' });
  await syncAll(...pages); await syncAll(...pages);
  const model = (pg) => H(pg, `const m = F.model(); if (!m) return null; const out = []; for (const e of m.items.values()) out.push(e.fields.title + '|' + e.mode + '|' + e.who.length); const done = []; for (const [i, d] of m.done) for (const [day, e] of d) done.push([m.items.get(i)?.fields.title, day, e.any?.n || 0, Object.keys(e.per).length, e.only?.n || 0].join('|')); return JSON.stringify([out.sort(), done.sort()]);`);
  const others = (pg) => H(pg, `return (await H.tabProfiles()).flatMap((x) => x.data.tasks.map((t) => x.name + ':' + t.title + (t.done ? ' ✓' : ''))).sort();`);
  const own = (pg) => H(pg, `return T.getState().tasks.map((t) => t.title + (t.done ? ' ✓' : '')).sort();`);
  assert(JSON.parse(await model(p))[0].length === 3 && (await others(p)).length === 3, 'S1 the owner sees 3 household items and 3 other people’s tasks');
  const w = await watch(X.O, nameOf);

  // ===== Measured with a set delay on every answer (MEASURE=1; compare a run on main with a run on a change) =====
  if (process.env.MEASURE) for (const how of ['open', 'return']) {
    for (const ms of [50, 150, 300]) {
      w.rule = () => ({ wait: ms });
      const t = [];
      let n = 0;
      for (let i = 0; i < 3; i++) { await waitFor(async () => !(await updating(p))); await sleep(1500); w.take(); t.push((await reopen(X.O, how)).ms); n = relevant(w.calls).length; }
      console.log(`MEASURE ${how} +${ms} ms per answer: ${t.sort((a, b) => a - b).join(' / ')} ms, ${n} calls`);
    }
  }

  // ===== Asked together, own data once =====
  w.rule = () => ({ wait: 400 });
  for (const how of ['open', 'return']) {
    await sleep(1500); w.take();
    const g = await reopen(X.O, how);
    const c = relevant(w.take());
    const first = Math.min(...c.map((x) => x.end));
    assert(g.why === 'ok' && c.every((x) => x.at < first), `T1 ${how}: everything is asked before the first answer: ${c.map((x) => x.name + '@' + (x.at - c[0].at)).join(' ')}`);
    const want = ['GET:/api/household', ...(how === 'open' ? ['GET:/api/health'] : []), 'pull:own', 'pull:items', 'pull:done', 'pull:A', 'pull:M', 'pull:P'].sort();
    assert(JSON.stringify(c.map((x) => x.name).sort()) === JSON.stringify(want), `T2 ${how}: each asked once, own data once: ${c.map((x) => x.name).join(' ')}`);
  }

  // ===== Any order of answers gives the same result, and taps are refused until the last one =====
  const change = async (i) => { // one new thing in every space
    await H(X.M.p, `T.update((s) => { s.tasks.push(a); }); await S.syncNow();`, task('mx' + i, 'Max new ' + i));
    await H(X.P.p, `T.update((s) => { s.tasks.push(a); }); await S.syncNow();`, task('px' + i, 'Pat new ' + i));
    await syncNow(X.A.p);
    await H(X.A.p, `await F.saveItem(a); await S.syncNow();`, { kind: 'task', data: { title: 'House new ' + i, ...daily }, who: [id.O, id.M], mode: 'anyone', hh: true });
    await H(X.A.p, `await F.saveItem(a); await S.syncNow();`, { kind: 'task', data: { title: 'For Olive ' + i, ...daily }, who: [id.O], mode: 'only' });
  };
  const tick = (pg) => H(pg, `const A = await import('./js/actions.js'); const { isUpdating } = await import('./js/freshGate.js'); const e = [...F.model().items.values()].find((x) => x.fields.title === 'Feed the dog'); const en = F.entryById(e.id, a); const r = await F.setCount(en, en.n ? 0 : 1); return { u: isUpdating(), r: r === undefined ? 'refused' : r };`, TODAY);
  const orders = [
    ['household last', (c) => (c.path === '/api/household' ? 900 : 20)],
    ['own last', (c) => (c.name === 'pull:own' ? 900 : 20)],
    ['items last', (c) => (c.name === 'pull:items' ? 900 : 20)],
    ['done last', (c) => (c.name === 'pull:done' ? 900 : 20)],
    ['a person last', (c) => (c.name === 'pull:M' ? 900 : 20)],
    ['shuffled', () => 20 + Math.floor(Math.random() * 700)],
  ];
  for (const [i, [label, ms]] of orders.entries()) {
    await waitFor(async () => !(await updating(p))); w.rule = () => ({});
    await change(i);
    w.rule = (c) => ({ wait: ms(c) });
    await stale(p);
    await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await sleep(350);
    const t = label === 'shuffled' ? null : await tick(p);
    if (t) assert(t.u && t.r === 'refused', `R1 ${label}: a tap is refused while one answer is out: ` + JSON.stringify(t));
    await waitFor(async () => !(await updating(p)), 9000);
    const m = await model(p), o = await others(p);
    const titles = JSON.parse(m)[0].join();
    assert((await lastGate(p)).why === 'ok' && titles.includes('House new ' + i) && titles.includes('For Olive ' + i) && o.includes('Max:Max new ' + i) && o.includes('Pat:Pat new ' + i), `R2 ${label}: every space’s news is in when the check ends`);
  }
  w.rule = () => ({});
  await syncAll(p, X.A.p);
  assert(await model(p) === await model(X.A.p), 'R3 both owners hold the same household');

  // ===== One answer fails or is slow =====
  await H(X.M.p, `T.update((s) => { s.tasks.push(a); }); await S.syncNow();`, task('mf', 'Max late'));
  await H(X.P.p, `T.update((s) => { s.tasks.push(a); }); await S.syncNow();`, task('pf', 'Pat fine'));
  for (const [label, bad] of [['cut off', { abort: true }], ['server error', { status: 500 }], ['too many requests', { status: 429 }]]) {
    w.rule = (c) => (c.name === 'pull:M' ? bad : {});
    const g = await reopen(X.O, 'return');
    const o = await others(p);
    assert(g.why === 'ok' && !o.includes('Max:Max late') && o.includes('Max:Math homework') && o.includes('Pat:Pat fine'), `F1 one person’s data ${label}: the rest arrives, their copy here stays`);
  }
  w.rule = (c) => (c.name === 'pull:M' ? { status: 403, code: 'NOT_IN_HOUSEHOLD' } : {}); // asked again before believed
  let asked = 0; { const r0 = w.rule; w.rule = (c) => (c.name === 'pull:M' && ++asked > 1 ? {} : r0(c)); }
  await reopen(X.O, 'return');
  assert(asked === 2 && (await others(p)).includes('Max:Max late'), 'F2 a refusal from before a change is asked again, not acted on: ' + asked);
  w.rule = (c) => (c.path === '/api/household' ? { abort: true } : {});
  const before = await model(p);
  await reopen(X.O, 'return');
  assert(await model(p) === before && (await H(p, 'return H.status().household?.role;')) === 'owner', 'F3 no household answer: everything here stays as it was');
  w.rule = (c) => (c.name === 'pull:own' ? { status: 500 } : {});
  assert((await reopen(X.O, 'return')).why === 'failed' && await model(p) === before, 'F4 own data fails: the check fails, nothing is lost');
  w.rule = (c) => (c.name === 'pull:P' ? { wait: 20000 } : {});
  await stale(p); await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await sleep(6500);
  assert(await updating(p), 'F5 one very slow answer keeps the check on');
  assert(await waitFor(async () => (await lastGate(p))?.why === 'timeout', 4000), 'F6 and it gives up at 8 seconds, as before');
  w.rule = () => ({});
  await p.reload(); await waitFor(async () => !(await updating(p)));

  // ===== Offline, then back: an edit made offline goes up with its place kept =====
  w.rule = () => ({ abort: true });
  assert((await reopen(X.O, 'return')).why === 'failed', 'O1 offline: the check ends');
  await H(p, `T.update((s) => { s.tasks.find((t) => t.id === 'o1').title = 'Water plants (offline)'; });`);
  const t2 = await tick(p);
  assert(t2.r !== 'refused', 'O2 offline: edits work on this copy');
  await sleep(200); w.rule = () => ({});
  await syncNow(p); await syncNow(p);
  await syncAll(X.M.p, X.A.p);
  assert(/Feed the dog\|[\d-]+\|1/.test(await model(X.M.p)) && (await others(X.A.p)).includes('Olive:Water plants (offline)'), 'O3 back online both reach the others');

  // ===== Two devices change the same item: the latest edit wins =====
  const editOf = (X1, pid, tid, title) => H(X1.p, `return H.editProfileData(a[0], a[1], (d) => { d.tasks.find((t) => t.id === a[2]).title = a[3]; });`, [id.M, pid, tid, title]);
  await syncAll(...pages);
  w.rule = () => ({ abort: true });
  await editOf(X.O, 'pm', 'm1', 'From Olive'); await sleep(2000);
  await H(X.M.p, `T.update((s) => { s.tasks.find((t) => t.id === 'm1').title = 'From Max, later'; }); await S.syncNow();`);
  w.rule = (c) => ({ wait: c.name === 'pull:M' ? 300 : 20 });
  await syncNow(p); await syncAll(...pages);
  assert((await own(X.M.p)).includes('From Max, later') && (await others(p)).includes('Max:From Max, later'), 'C1 the member’s later edit wins over the owner’s waiting one');
  w.rule = () => ({ abort: true });
  await H(X.M.p, `T.update((s) => { s.tasks.find((t) => t.id === 'm1').title = 'From Max'; }); await S.syncNow();`); await sleep(400);
  await editOf(X.O, 'pm', 'm1', 'From Olive, later');
  w.rule = (c) => ({ wait: c.name === 'pull:M' ? 300 : 20 });
  await syncNow(p); await syncNow(p); await syncAll(...pages);
  assert((await own(X.M.p)).includes('From Olive, later') && (await others(p)).includes('Max:From Olive, later'), 'C2 and the owner’s when it is the later one');
  // The server clock is learned in the order answers are used: a slow one doesn't count last and push edit times back.
  w.rule = () => ({}); await syncNow(p); await syncNow(p);
  w.rule = (c) => ({ wait: c.name === 'pull:items' ? 900 : 0 });
  await syncNow(p);
  const off = await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:sync')).offset);
  assert(off > -150, 'C2b one slow answer barely moves the server clock: ' + off);
  // An own edit made while the answers are out is kept and goes up.
  w.rule = () => ({ wait: 500 });
  const flying = syncNow(p); await sleep(250);
  await H(p, `T.update((s) => { s.tasks.find((t) => t.id === 'o2').title = 'Edited meanwhile'; });`);
  await flying; w.rule = () => ({});
  await syncNow(p); await syncNow(X.A.p);
  assert((await own(p)).includes('Edited meanwhile') && (await others(X.A.p)).includes('Olive:Edited meanwhile'), 'C3 an edit made while the answers are out is kept and sent');
  // A cycle asked for while one runs still runs afterwards; two asked for at the same moment are one.
  await sleep(1800); w.take(); w.rule = () => ({ wait: 60 });
  await H(p, `const a1 = S.syncNow(), a2 = S.syncNow(); await a1; await a2;`);
  const one = w.take().filter((c) => c.name === 'pull:own').length;
  await H(p, `const a1 = S.syncNow(); await new Promise((r) => setTimeout(r, 40)); const a2 = S.syncNow(); await a1; await a2;`);
  const two = w.take().filter((c) => c.name === 'pull:own').length;
  assert(one === 1 && two === 2, `C4 asked at the same moment: one round; while one runs: another follows: ${one} ${two}`);

  // ===== The household changes while the answers are out =====
  w.rule = (c) => ({ wait: 20, before: c.path === '/api/household' ? 1200 : 0 });
  const removing = syncNow(p); await sleep(400);
  await syncNow(X.A.p); await H(X.A.p, `return H.removeMember(a);`, id.P);
  await removing;
  assert(!(await others(p)).some((x) => x.startsWith('Pat:')) && (await others(p)).some((x) => x.startsWith('Max:')), 'H1 someone removed meanwhile: their copy goes, though it had just been fetched');
  await syncAll(X.P.p);
  assert((await H(X.P.p, `return H.status().household;`)) === null && (await own(X.P.p)).length > 0, 'H2 and the removed person keeps their own tasks');
  w.rule = () => ({});
  await syncAll(p); await join('P', 'member');
  assert((await others(p)).some((x) => x === 'Pat:Pack bag'), 'H3 added again: their tasks are back');
  // Signed out while the answers are out: nothing of them is stored.
  let let_go; const held = new Promise((r) => { let_go = r; });
  w.rule = (c) => (c.path === '/api/household' ? { hold: held } : {});
  const last = syncNow(p); await sleep(900);
  const left = await p.evaluate(async () => { const st = await import('./js/sync/accountMgmt.js'); st.sessionEnded(); localStorage.setItem('t146', '1'); const s = JSON.parse(localStorage.getItem('dailyTracker:sync')); s.hhView = null; localStorage.setItem('dailyTracker:sync', JSON.stringify(s)); return true; });
  let_go(); await last; await sleep(300);
  assert(left && (await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:sync')).hhView)) === null, 'H4 signed out meanwhile: the household answer is not stored');

  assert(errs.length === 0, 'no page errors: ' + errs.join(' | '));
  await browser.close(); await mf.dispose();
})().catch((e) => { console.log('FAIL: ' + (e.stack || e.message)); process.exit(1); });
