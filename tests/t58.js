// What's new: updates apply quietly with no banner (user, 2026-12-16); Settings lists the releases as text.
const { chromium, assert, base, habit, open, finish } = require('./h118.js');
// Versions come from the code, so a release needs no edit here: V = the current release, V1 the one before it.
const fs = require('fs');
const SRC = fs.readFileSync(__dirname + '/../js/whatsNew.js', 'utf8');
const RELS = [...SRC.slice(SRC.indexOf('export const RELEASES')).matchAll(/^  \{ version: '([^']+)'(.*)$/gm)].map((m) => ({ v: m[1], label: (/label: '([^']+)'/.exec(m[2]) || [])[1] }));
const VERS = RELS.map((r) => r.v);
const V = /APP_VERSION = '([^']+)'/.exec(fs.readFileSync(__dirname + '/../js/store.js', 'utf8'))[1];
const V1 = VERS[1];
const TITLES = [...SRC.slice(SRC.indexOf('export const RELEASES'), SRC.indexOf('\n];')).matchAll(/title: '([^']+)'/g)].map((m) => m[1]);
const [FIRST_TITLE, LAST_TITLE] = [TITLES[0], TITLES[TITLES.length - 1]];
if (VERS[0] !== V) throw new Error(`the newest release in whatsNew.js (${VERS[0]}) is not APP_VERSION (${V})`);
const seed = () => base({ habits: [habit('h1', 'Floss')] });
(async () => {
  const browser = await chromium.launch();
  {
    const { ctx, p } = await open(browser, { data: seed(), clock: false });
    // Old flags that once made the banner show in tests and after an update.
    await p.evaluate((v) => { localStorage.setItem('dailyTracker:whatsNewTest', '1'); localStorage.setItem('dailyTracker:whatsNewSeen', v); }, V1);
    await p.reload(); await p.waitForTimeout(2200);
    assert(await p.locator('.wn-toast, .wn-update, .wn-sheet').count() === 0, 'A1 no banner or notes after an update');
    await p.evaluate(() => { location.hash = '#settings/all'; }); await p.waitForTimeout(700);
    await p.click('#whatsnew-open'); await p.waitForTimeout(500);
    const titles = await p.locator('.wn-rel-title').allTextContents();
    const expectTitles = RELS.map((r) => r.label || 'Version ' + r.v);
    assert(titles.length === VERS.length && VERS.length <= 10 && expectTitles.every((v, i) => titles[i].startsWith(v)), 'D2 notes newest first, at most 10 (' + titles.join('|') + ')');
    const notes = await p.textContent('.wn-notes');
    assert(notes.includes(FIRST_TITLE) && notes.includes(LAST_TITLE) && /(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[\s\u00a0]\d{1,2}/.test(notes) && !/December/.test(notes), 'D3 notes text and short date');
    assert(await p.locator('button:has-text("Replay tour")').count() === 0, 'D4 no Replay tour');
    assert(await p.evaluate(() => JSON.stringify(Object.keys(JSON.parse(localStorage.getItem('dailyTracker:data:p'))).includes('whatsNewSeen'))) === 'false', 'D5 not in profile data');
    await ctx.close();
  }
  await browser.close();
  finish('t58');
})();
