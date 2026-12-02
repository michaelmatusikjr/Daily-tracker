// Merged suite (BACKLOG #110): t47 + t72. Each part below is the original file, run one after the other in this process.
(async () => {
// ================= from t47.js =================
try {
// v1.15.1: a corrupt profile index must never orphan the profiles' data: it is rebuilt from the stored
// data keys (old text kept as a backup), no first screen, and the photo GC keeps photos of stored profiles.
const { chromium } = require('playwright');
const APP = process.env.APP_URL || 'http://127.0.0.1:8080/';
const assert = (c, m) => { if (!c) { console.log('FAIL: ' + m); process.exitCode = 1; } else console.log('ok: ' + m); };
const errs = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const data = (o = {}) => ({ version: 6, settings: { onboarded: true, theme: 'light', weekStart: 1, accent: 'indigo' }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [], ...o });
const task = (id, title, o = {}) => ({ id, title, notes: '', date: '2026-01-01', time: null, duration: null, priority: 0, category: null, reminder: null, recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: 1, createdAt: 1, ...o });
const putPhoto = (p, id, profileId) => p.evaluate(async ([id, profileId]) => {
  const a = await import('./js/attachments.js');
  await a.putFile({ id, profileId, taskId: 'x', blob: new Blob(['x'], { type: 'image/jpeg' }), type: 'image/jpeg', createdAt: 1 });
}, [id, profileId]);
const hasPhoto = (p, id) => p.evaluate(async (id) => !!(await (await import('./js/attachments.js')).getFile(id)), id);

await (async () => {
  const browser = await chromium.launch();
  const open = async (seed) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    await ctx.addInitScript((seed) => {
      if (localStorage.getItem('dailyTracker:seeded')) return;
      localStorage.setItem('dailyTracker:seeded', '1');
      for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v);
    }, seed);
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    await p.goto(APP); await p.waitForTimeout(700);
    return { ctx, p };
  };
  const ls = (p, k) => p.evaluate((k) => localStorage.getItem(k), k);

  // ===== A: unreadable index, two profiles' data on disk =====
  {
    const d1 = JSON.stringify(data({ tasks: [task('t1', 'Keep me', { attachments: [{ id: 'f1', w: 1, h: 1, type: 'image/jpeg' }] })] }));
    const d2 = JSON.stringify(data({ tasks: [task('t2', 'Second profile')] }));
    const { ctx, p } = await open({
      'dailyTracker:profiles': '{"version":1,"profiles":[{"id":"p1","na',
      'dailyTracker:data:p1': d1, 'dailyTracker:data:p2': d2, 'dailyTracker:data:p1:backup-5': '{old backup}',
    });
    const ix = JSON.parse(await ls(p, 'dailyTracker:profiles'));
    assert(ix.profiles.length === 2 && ix.profiles.map((x) => x.id).join() === 'p1,p2', 'A1 the index is rebuilt from the data keys (backups not counted)');
    assert(ix.profiles.every((x) => !x.placeholder) && ix.profiles[0].name === 'Recovered profile 1' && ix.profiles[1].name === 'Recovered profile 2', 'A2 recovered profiles are named and never placeholders');
    assert(JSON.parse(await ls(p, 'dailyTracker:data:p1')).tasks[0].title === 'Keep me' && JSON.parse(await ls(p, 'dailyTracker:data:p2')).tasks[0].title === 'Second profile', 'A3 the data keys still hold their data');
    const keys = await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('dailyTracker:profiles:backup-')).map((k) => localStorage.getItem(k)));
    assert(keys.length === 1 && keys[0].startsWith('{"version":1,"profiles":[{"id":"p1","na'), 'A4 the unreadable index text is kept as a backup');
    assert(await p.locator('.onboarding').count() === 0, 'A5 no first screen / tour');
    await putPhoto(p, 'f1', 'p1');
    await p.reload(); await p.waitForTimeout(4500);
    assert(await hasPhoto(p, 'f1'), 'A6 after the rebuild the GC keeps the recovered profile’s photo (it is referenced again)');
    await ctx.close();
  }
  // ===== B: valid index, but a profile's data exists that the index doesn't list =====
  {
    const { ctx, p } = await open({
      'dailyTracker:profiles': JSON.stringify({ version: 1, activeId: 'p1', profiles: [{ id: 'p1', name: 'Me', avatar: { type: 'emoji', emoji: '', color: '#6366f1' } }] }),
      'dailyTracker:data:p1': JSON.stringify(data()),
      'dailyTracker:data:p3': JSON.stringify(data({ tasks: [task('t3', 'Orphan', { attachments: [{ id: 'f3', w: 1, h: 1, type: 'image/jpeg' }] })] })),
    });
    await putPhoto(p, 'f3', 'p3'); await putPhoto(p, 'f9', 'p1');
    await p.reload(); await p.waitForTimeout(4500);
    assert(await hasPhoto(p, 'f3'), 'B1 a photo of a profile whose data key exists (but is missing from the index) is kept');
    assert(!(await hasPhoto(p, 'f9')), 'B2 the GC still removes unreferenced photos of listed profiles');
    await ctx.close();
  }
  // ===== C: no index and no data: a brand-new install is unchanged =====
  {
    const { ctx, p } = await open({});
    const ix = JSON.parse(await ls(p, 'dailyTracker:profiles'));
    assert(ix.profiles.length === 1 && ix.profiles[0].placeholder === true && !(await p.evaluate(() => Object.keys(localStorage).some((k) => k.includes(':backup-')))), 'C1 fresh install: one placeholder, no backups');
    await ctx.close();
  }
  // ===== D: recovered entries carry recovered:true / updatedAt -1; names come from the backed-up text =====
  {
    const good = '{"version":1,"activeId":"p2","profiles":[{"id":"p1","name":"Ava","avatar":{"type":"emoji","emoji":"x","color":"#6366f1"},"updatedAt":5},{"id":"p2","name":"B\\u00e9n","avatar":{"type":"emoji","emoji":"y","color":"#6366f1"},"updatedAt":6},{"id":"p3","name":"Cy","avat';
    const { ctx, p } = await open({ 'dailyTracker:profiles': good, 'dailyTracker:data:p1': JSON.stringify(data()), 'dailyTracker:data:p2': JSON.stringify(data()), 'dailyTracker:data:p3': JSON.stringify(data()) });
    const ix = JSON.parse(await ls(p, 'dailyTracker:profiles'));
    assert(ix.profiles.every((x) => x.recovered === true && x.updatedAt === -1), 'D1 recovered entries are marked recovered with updatedAt -1');
    assert(ix.activeId === 'p2', 'D2 the active profile is read from the backed-up text (' + ix.activeId + ')');
    assert(ix.profiles.map((x) => x.name).join() === 'Ava,Bén,Cy', 'D3 names are parsed from the backed-up text (' + ix.profiles.map((x) => x.name) + ')');
    await p.evaluate(async () => (await import('./js/store.js')).updateProfile('p1', { name: 'Ava2' }));
    const ix2 = JSON.parse(await ls(p, 'dailyTracker:profiles')).profiles;
    assert(!ix2[0].recovered && ix2[0].updatedAt > 0 && ix2[1].recovered === true, 'D4 an edit clears recovered (only that profile)');
    await ctx.close();
  }
  // ===== E: a second tab never overwrites good names / the active profile with recovered ones =====
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    await ctx.addInitScript(() => {
      if (localStorage.getItem('dailyTracker:seeded')) return;
      localStorage.setItem('dailyTracker:seeded', '1');
      localStorage.setItem('dailyTracker:profiles', JSON.stringify({ version: 1, activeId: 'p2', profiles: [{ id: 'p1', name: 'Ava', avatar: { type: 'emoji', emoji: 'x', color: '#6366f1' } }, { id: 'p2', name: 'Ben', avatar: { type: 'emoji', emoji: 'y', color: '#6366f1' } }] }));
      localStorage.setItem('dailyTracker:data:p1', JSON.stringify({ version: 6, settings: { onboarded: true }, tasks: [], habits: [], logs: {}, journal: {}, exercises: [], workouts: [] }));
      localStorage.setItem('dailyTracker:data:p2', localStorage.getItem('dailyTracker:data:p1'));
    });
    const a = await ctx.newPage(); a.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    await a.goto(APP); await a.waitForTimeout(700);
    await a.evaluate(() => localStorage.setItem('dailyTracker:profiles', '{"broken'));
    const b = await ctx.newPage(); b.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    await b.goto(APP); await b.waitForTimeout(700);
    const names = (pg) => pg.evaluate(async () => (await import('./js/store.js')).getProfiles().map((x) => x.id + ':' + x.name).join());
    // A saves the index (a rename): its real names win over B's recovered ones, and so on in B.
    await a.evaluate(async () => (await import('./js/store.js')).updateProfile('p1', { name: 'Avvy' }));
    await b.waitForTimeout(400);
    assert(await names(a) === 'p1:Avvy,p2:Ben', 'E1 tab A keeps its good names (' + await names(a) + ')');
    const stored = JSON.parse(await a.evaluate(() => localStorage.getItem('dailyTracker:profiles')));
    assert(stored.profiles.map((x) => x.name).join() === 'Avvy,Ben', 'E2 the stored index has the good names (' + stored.profiles.map((x) => x.name) + ')');
    assert(await names(b) === 'p1:Avvy,p2:Ben', 'E3 tab B takes the real names from the storage event (' + await names(b) + ')');
    await ctx.close();
  }
  // ===== F: every recovered id tombstoned: the normal fresh path runs (never zero profiles) =====
  {
    const { ctx, p } = await open({ 'dailyTracker:profiles': '{"version":1,"profiles":[],"deleted":["p1"]}', 'dailyTracker:data:p1': JSON.stringify(data()) });
    const ix = JSON.parse(await ls(p, 'dailyTracker:profiles'));
    assert(ix.profiles.length === 1 && !!ix.activeId, 'F1 not zero profiles: a fresh profile is created (' + ix.profiles.length + ')');
    await ctx.close();
  }
  assert(!errs.length, 'no page errors ' + errs.join(' | '));
  await browser.close();
})().catch((e) => { console.log('FAIL: ' + e.stack); process.exitCode = 1; });

} catch (e) { console.log('FAIL: t47: ' + e.stack); process.exitCode = 1; }
// ================= from t72.js =================
try {
// v1.25.2: tapping a device-only profile in the profile menu (also on its "On this device only" line) switches to it
// instead of opening Account; Settings › Account profile rows keep Edit/Delete beside the name, the device-only tag on its own line.
const { chromium, assert, base, open, go, finish } = require('./h118.js');

await (async () => {
  const browser = await chromium.launch();
  const { ctx, p } = await open(browser, { clock: false, touch: false });
  await ctx.route(/workers\.dev|weather\.gov|open-meteo|nominatim|bigdatacloud/, (r) => r.abort());
  await p.evaluate((d) => {
    const idx = JSON.parse(localStorage.getItem('dailyTracker:profiles'));
    idx.profiles.push({ id: 'q', name: 'Test', avatar: { type: 'emoji', emoji: '😎', color: '#f97316' } });
    localStorage.setItem('dailyTracker:profiles', JSON.stringify(idx));
    localStorage.setItem('dailyTracker:data:q', d);
    localStorage.setItem('dailyTracker:sync', JSON.stringify({ dev: 'd', accountId: 'acc', username: 'family', expired: true, synced: ['p'], pulled: true }));
  }, JSON.stringify(base()));
  await p.reload(); await p.waitForTimeout(900);

  // ===== A. Profile menu =====
  await p.click('.avatar-btn'); await p.waitForTimeout(400);
  assert(await p.locator('.profile-list li.device-only').count() === 1 && await p.locator('.profile-item .device-only-label').count() === 1, 'A1 the device-only line sits inside the Test row button');
  await p.click('.profile-list li.device-only .device-only-label'); await p.waitForTimeout(700);
  const active = await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:profiles')).activeId);
  assert(active === 'q', 'A2 tapping the "On this device only" line switches to that profile: ' + active);
  assert(await p.locator('.sheet-root.open .acct-panel').count() === 0, 'A3 the Account sheet did not open');

  // ===== B. Settings › Account rows =====
  await go(p, '#settings/all');
  const rows = await p.evaluate(() => [...document.querySelectorAll('.acct-prof')].map((li) => {
    const n = li.querySelector('.acct-prof-name').getBoundingClientRect(), e = li.querySelector('.acct-prof-edit').getBoundingClientRect();
    const d = li.querySelector('.acct-prof-del')?.getBoundingClientRect(), tag = li.querySelector('.acct-prof-local .device-only-tag')?.getBoundingClientRect();
    const mid = (r) => r.top + r.height / 2, av = li.querySelector('.avatar').getBoundingClientRect();
    return { name: li.querySelector('.acct-prof-name').textContent, sameLine: !!d && Math.abs(mid(e) - mid(d)) < 4 && Math.abs(mid(e) - mid(av)) < 14, tagBelow: tag ? tag.top >= av.bottom - 1 && tag.top >= n.bottom - 1 : null, tagH: tag ? tag.height : null };
  }));
  const test = rows.find((r) => r.name.startsWith('Test')), mick = rows.find((r) => r.name.startsWith('Mick'));
  assert(rows.length === 2 && rows.every((r) => r.sameLine), 'B1 Edit and Delete stay on the avatar/name line: ' + JSON.stringify(rows));
  assert(test && test.tagBelow === true && test.tagH < 24, 'B2 "On this device only" on its own small line below the profile');
  assert(mick && mick.tagBelow === null, 'B3 synced profile: no device-only line');
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'B4 no horizontal scroll');
  await ctx.close();
  await browser.close();
  finish('t72');
})();

} catch (e) { console.log('FAIL: t72: ' + e.stack); process.exitCode = 1; }
})();
