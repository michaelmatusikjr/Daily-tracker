// v1.25.2: tapping a device-only profile in the profile menu (also on its "On this device only" line) switches to it
// instead of opening Account; Settings › Account profile rows keep Edit/Delete beside the name, the device-only tag on its own line.
const { chromium, assert, base, open, go, finish } = require('./h118.js');

(async () => {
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
