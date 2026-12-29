// v1.22.0 Release 3 "Look and feel": #49 dropdowns, #50 calendar animation, #56 custom accent, #57 swipe settings mockup + defaults,
// #60/#70 icon editor (emoji/Genmoji/photo: scale, free rotate, pinch). Phone size. SHOTS=<dir> saves screenshots.
const { chromium, assert, task, habit, base, open, stored, go, swipe, finish } = require('./h118.js');
const SHOTS = process.env.SHOTS || '';
const shot = (p, name) => (SHOTS ? p.screenshot({ path: `${SHOTS}/${name}.png` }) : null);
const lum = (hex) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const rgbHex = (s) => '#' + (s.match(/\d+/g) || []).slice(0, 3).map((n) => (+n).toString(16).padStart(2, '0')).join('');
const seed = () => base({ tasks: [task('t1', 'Write report'), task('t2', 'Call mum')], habits: [habit('h1', 'Floss', { emoji: '🦷' })] });

/** Two-finger gesture on the crop stage with synthetic pointer events: fingers start 100px apart (horizontal), end `d2` apart at `deg` degrees. */
async function twoFinger(p, d2, deg) {
  await p.evaluate(([d2, deg]) => {
    const st = document.querySelector('.cropper-stage'); const r = st.getBoundingClientRect();
    const mx = r.left + r.width / 2, my = r.top + r.height / 2;
    const ev = (type, id, x, y) => st.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, pointerType: 'touch', isPrimary: id === 11, clientX: x, clientY: y }));
    ev('pointerdown', 11, mx - 50, my); ev('pointerdown', 12, mx + 50, my);
    for (let i = 1; i <= 6; i++) {
      const f = i / 6, d = 100 + (d2 - 100) * f, a = (deg * f * Math.PI) / 180;
      ev('pointermove', 11, mx - (d / 2) * Math.cos(a), my - (d / 2) * Math.sin(a));
      ev('pointermove', 12, mx + (d / 2) * Math.cos(a), my + (d / 2) * Math.sin(a));
    }
    ev('pointerup', 11, mx, my); ev('pointerup', 12, mx, my);
  }, [d2, deg]);
  await p.waitForTimeout(150);
}
const makeImage = (p, kind) => p.evaluate(async (kind) => {
  const c = document.createElement('canvas'); c.width = 300; c.height = 300; const x = c.getContext('2d');
  if (kind === 'photo') { x.fillStyle = '#c33'; x.fillRect(0, 0, 150, 300); x.fillStyle = '#33c'; x.fillRect(150, 0, 150, 300); }
  else { x.fillStyle = '#e8a'; x.beginPath(); x.arc(150, 150, 110, 0, 7); x.fill(); }
  const b = await new Promise((r) => c.toBlob(r, kind === 'photo' ? 'image/jpeg' : 'image/png'));
  return Array.from(new Uint8Array(await b.arrayBuffer()));
}, kind).then((a) => Buffer.from(a));

(async () => {
  const browser = await chromium.launch();

  // ===== 49: dropdowns =====
  {
    const { ctx, p } = await open(browser, { data: seed() });
    await go(p, '#settings/all');
    const st = await p.evaluate(() => { const s = document.querySelector('#set-habit-warn'); const c = getComputedStyle(s); return { img: c.backgroundImage, appearance: c.appearance, radius: c.borderRadius, h: s.offsetHeight }; });
    assert(/linear-gradient/.test(st.img) && st.appearance === 'none' && parseFloat(st.radius) >= 10 && st.h >= 44, 'A1 select looks like the app: custom caret, own radius, 44px+ tall');
    // a tap on a select (touch) opens the in-app list instead of the system picker
    await p.evaluate(() => {
      const el = document.querySelector('#set-habit-warn'); const r = el.getBoundingClientRect(); const x = r.left + 20, y = r.top + 10;
      const mk = () => new Touch({ identifier: 3, target: el, clientX: x, clientY: y });
      el.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [mk()], targetTouches: [mk()], changedTouches: [mk()] }));
      el.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true, touches: [], targetTouches: [], changedTouches: [mk()] }));
    });
    await p.waitForTimeout(500);
    const n = await p.locator('.pick-sheet .pick-item').count();
    const optN = await p.locator('#set-habit-warn option').count();
    assert(n === optN && n > 2 && await p.locator('.pick-sheet .pick-item[aria-checked="true"]').count() === 1, `A2 tap opens the app list with every option and the current one ticked (${n}/${optN})`);
    await shot(p, 'r3-select-picker-light');
    const before = (await stored(p)).settings.habitWarnDefault;
    await p.click('.pick-sheet .pick-item[aria-checked="false"] >> nth=0'); await p.waitForTimeout(500);
    const after = (await stored(p)).settings.habitWarnDefault;
    assert(await p.locator('.pick-sheet').count() === 0 && after !== before && Number(await p.inputValue('#set-habit-warn')) === after, 'A3 choosing closes the list, sets the select and saves (#48 still holds)');
    // native keyboard use still works
    await p.selectOption('#set-habit-warn', '0'); await p.waitForTimeout(300);
    assert((await stored(p)).settings.habitWarnDefault === 0 && await p.evaluate(() => document.activeElement.tagName !== 'SELECT'), 'A4 native select still changes the setting and blurs');
    // dark mode look
    await p.emulateMedia({ colorScheme: 'dark' }); await p.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await p.waitForTimeout(200);
    const dk = await p.evaluate(() => { const c = getComputedStyle(document.querySelector('#set-habit-warn')); return { bg: c.backgroundColor, color: c.color }; });
    assert(dk.bg !== 'rgb(255, 255, 255)' && contrast(rgbHex(dk.bg), rgbHex(dk.color)) > 4.5, 'A5 dark mode: select readable (' + JSON.stringify(dk) + ')');
    await shot(p, 'r3-select-dark');
    await ctx.close();
  }

  // ===== 50: calendar animation =====
  {
    const { ctx, p } = await open(browser, { data: seed() });
    const anims = () => p.evaluate(() => document.querySelector('.app-head').getAnimations().filter((a) => a.effect?.getKeyframes?.().some((k) => k.height)).length);
    const h0 = await p.evaluate(() => document.querySelector('.app-head').offsetHeight);
    await p.evaluate(() => document.querySelector('.cal-grab').click());
    await p.waitForTimeout(60);
    const mid = await p.evaluate(() => document.querySelector('.app-head').offsetHeight);
    const a1 = await anims();
    await p.waitForTimeout(450);
    const h1 = await p.evaluate(() => document.querySelector('.app-head').offsetHeight);
    assert(a1 === 1 && h1 > h0 + 100 && mid < h1 && mid >= h0, `B1 opening animates the header height (${h0} -> ${mid} -> ${h1})`);
    assert(await anims() === 0 && await p.evaluate(() => document.querySelector('.app-head').style.overflow === ''), 'B2 animation ends and leaves no inline overflow');
    await p.evaluate(() => document.querySelector('.cal-grab').click());
    await p.waitForTimeout(60);
    assert(await anims() === 1, 'B3 closing animates too');
    await p.waitForTimeout(450);
    assert(await p.getAttribute('.cal-grab', 'aria-expanded') === 'false' && await p.evaluate(() => document.querySelector('.app-head').offsetHeight) === h0, 'B4 closed again at the original height');
    // picking a day (re-render) animates the new header from the open height
    await p.evaluate(() => document.querySelector('.cal-grab').click()); await p.waitForTimeout(500);
    await p.evaluate(() => document.querySelector('.cal-panel .cal-day:not(.outside)').click());
    await p.waitForTimeout(60);
    assert(await anims() === 1, 'B5 picking a day closes with an animation');
    await p.waitForTimeout(450);
    assert(await p.getAttribute('.cal-grab', 'aria-expanded') === 'false', 'B6 collapsed after picking a day');
    // Today chip still collapses (t57 H)
    await p.evaluate(() => document.querySelector('.cal-grab').click()); await p.waitForTimeout(500);
    await p.evaluate(() => document.querySelector('.app-head .chip-btn').click()); await p.waitForTimeout(500);
    assert(await p.getAttribute('.cal-grab', 'aria-expanded') === 'false', 'B7 header Today chip collapses the calendar');
    await ctx.close();
    // reduced motion: no animation
    const r = await open(browser, { data: seed() });
    await r.p.emulateMedia({ reducedMotion: 'reduce' });
    await r.p.evaluate(() => document.querySelector('.cal-grab').click()); await r.p.waitForTimeout(40);
    assert((await r.p.evaluate(() => document.querySelector('.app-head').getAnimations().filter((a) => a.effect?.getKeyframes?.().some((k) => k.height)).length)) === 0 && await r.p.getAttribute('.cal-grab', 'aria-expanded') === 'true', 'B8 reduced motion: opens instantly');
    await r.ctx.close();
  }

  // ===== 56: custom accent =====
  {
    const { ctx, p } = await open(browser, { data: seed() });
    await go(p, '#settings/all');
    const ids = await p.evaluate(async () => (await import('./js/theme.js')).ACCENTS.map((a) => a.id));
    assert(ids.length >= 9 && await p.locator('.swatches .swatch[role=radio]:not(.swatch-custom)').count() === ids.length && await p.locator('button.swatch-custom').count() === 1, `C1 ${ids.length} ready-made swatches plus a custom colour picker`);
    // every ready-made accent is readable in light and dark
    const res = await p.evaluate(async (ids) => {
      const out = [];
      for (const id of ids) {
        document.documentElement.dataset.accent = id;
        const cs = getComputedStyle(document.documentElement);
        out.push([id, cs.getPropertyValue('--accent-l').trim(), cs.getPropertyValue('--accent-d').trim()]);
      }
      document.documentElement.dataset.accent = 'indigo';
      return out;
    }, ids);
    const bad = res.filter(([, l, d]) => contrast(l, '#ffffff') < 4.5 || contrast(d, '#1c2028') < 6);
    assert(bad.length === 0, 'C2 ready-made accents readable (white on light accent >= 4.5, accent on the slate dark background >= 6): ' + JSON.stringify(bad));
    // pick a custom colour
    await p.click('.swatch-custom'); await p.waitForTimeout(500); await p.fill('.sheet-root.open input[type=color]', '#e11d9a'); await p.click('#color-done'); await p.waitForTimeout(500); // v1.23.0: the picker sheet saves on Done (#81)
    let sv = await stored(p);
    const vars = await p.evaluate(() => { const r = document.documentElement; return { acc: r.dataset.accent, l: r.style.getPropertyValue('--accent-l'), d: r.style.getPropertyValue('--accent-d') }; });
    assert(sv.settings.accent === 'custom' && sv.settings.accentCustom === '#e11d9a' && vars.acc === 'custom', 'C3 custom colour saved and applied: ' + JSON.stringify(sv.settings.accentCustom));
    assert(contrast(vars.l, '#ffffff') >= 4.5 && contrast(vars.d, '#1c2028') >= 7, `C4 derived shades keep contrast (${vars.l} / ${vars.d})`);
    // extreme colours still get readable shades
    const ext = await p.evaluate(async () => { const m = await import('./js/theme.js'); return ['#ffff00', '#ffffff', '#000000', '#00ff00', '#101010'].map((c) => [c, m.deriveAccent(c)]); });
    assert(ext.every(([, a]) => contrast(a.l, '#ffffff') >= 4.5 && contrast(a.d, '#1c2028') >= 7), 'C5 yellow/white/black/green/near-black all get readable light + dark shades');
    await shot(p, 'r3-accent-custom-light');
    await p.reload(); await p.waitForTimeout(800);
    assert(await p.evaluate(() => document.documentElement.dataset.accent === 'custom' && !!document.documentElement.style.getPropertyValue('--accent-l')), 'C6 custom accent survives a reload');
    // a ready-made swatch takes the custom shades away again
    await go(p, '#settings/all'); await p.click('.swatch[aria-label="Teal"]'); await p.waitForTimeout(300);
    assert(await p.evaluate(() => !document.documentElement.style.getPropertyValue('--accent-l')) && (await stored(p)).settings.accent === 'teal', 'C7 choosing a ready-made colour clears the custom shades');
    // validation / migration
    const val = await p.evaluate(async () => {
      const S = await import('./js/store.js');
      const mk = (settings) => S.normalize({ version: 10, settings: { onboarded: true, ...settings }, tasks: [], habits: [] }).settings;
      return { good: mk({ accent: 'custom', accentCustom: '#ABCDEF' }), badHex: mk({ accent: 'custom', accentCustom: 'red; x' }), badId: mk({ accent: 'neon' }), none: mk({ accent: 'custom' }), other: mk({ accent: 'teal', accentCustom: 12 }), sv: S.SCHEMA_VERSION, ids: S.ACCENT_IDS };
    });
    assert(val.good.accent === 'custom' && val.good.accentCustom === '#abcdef', 'C8 valid custom hex kept (lower-cased)');
    assert(val.badHex.accent === 'indigo' && /^#[0-9a-f]{6}$/.test(val.badHex.accentCustom) && val.none.accent === 'custom' && val.none.accentCustom === '#7c3aed', 'C9 bad hex: custom falls back to Indigo with a valid stored colour; a missing one gets the default colour');
    assert(val.badId.accent === 'indigo' && val.other.accent === 'teal' && /^#[0-9a-f]{6}$/.test(val.other.accentCustom), 'C10 unknown accent id and non-string hex fall back safely');
    const imp = await p.evaluate(async () => { const S = await import('./js/store.js'); try { const r = S.validateImport({ version: 9, settings: { accent: 'custom', accentCustom: '<img src=x onerror=1>' }, tasks: [], habits: [], categories: [], logs: {}, journal: {}, exercises: [], workouts: [] }); return { acc: r.data?.settings?.accent, hex: r.data?.settings?.accentCustom, v: r.data?.version }; } catch (e) { return { err: e.message }; } });
    assert(!imp.err && imp.acc === 'indigo' && /^#[0-9a-f]{6}$/.test(imp.hex) && imp.v === 30, 'C11 import with a malicious accent value is sanitised and migrated to v14: ' + JSON.stringify(imp));
    await p.emulateMedia({ colorScheme: 'dark' }); await p.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await p.click('.swatch-custom').catch(() => {});
    await shot(p, 'r3-accent-dark');
    await ctx.close();
  }

  // ===== 57: swipe settings mockup + defaults =====
  {
    const { ctx, p } = await open(browser, { data: seed() });
    await go(p, '#settings/all');
    const lab = await p.evaluate(() => ['right outer', 'right inner', 'left inner', 'left outer'].map((k) => { const [s, pos] = k.split(' '); return document.querySelector(`.swm-btn select[data-side="${s}"][data-pos="${pos}"]`).value; }));
    assert(lab.join() === 'missed,edit,details,complete', 'D1 new defaults: right = Missed (outer) + Edit, left = Complete (outer) + Details: ' + lab.join());
    const order = await p.evaluate(() => [...document.querySelectorAll('.swm-line .swm-btn')].map((b) => b.querySelector('.swm-label').textContent));
    assert(order.join() === 'Missed,Edit,Details,Complete' && await p.locator('.swm-row').count() === 1, 'D2 mockup shows the four buttons around a sample row: ' + order.join());
    if (SHOTS) {
      await p.evaluate(() => document.querySelector('.swipe-mock').scrollIntoView({ block: 'center' })); await p.waitForTimeout(200);
      await shot(p, 'r3-swipe-mockup-light');
    }
    await p.selectOption('.swm-btn select[data-side="right"][data-pos="inner"]', 'delete'); await p.waitForTimeout(400);
    assert((await stored(p)).settings.swipe.right.inner === 'delete' && (await p.textContent('.swm-line .swm-btn:nth-child(2) .swm-label')) === 'Delete' || (await p.textContent('.swm-side.right .swm-btn:nth-child(2) .swm-label')) === 'Delete', 'D3 choosing an action saves it and updates the mockup');
    await p.selectOption('.swm-btn select[data-side="right"][data-pos="inner"]', 'edit'); await p.waitForTimeout(300);
    // touch tap on a mock button opens the in-app action list
    await p.evaluate(() => {
      const el = document.querySelector('.swm-btn select[data-side="left"][data-pos="outer"]'); const r = el.getBoundingClientRect(); const x = r.left + 10, y = r.top + 10;
      const mk = () => new Touch({ identifier: 4, target: el, clientX: x, clientY: y });
      el.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [mk()], targetTouches: [mk()], changedTouches: [mk()] }));
      el.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true, touches: [], targetTouches: [], changedTouches: [mk()] }));
    });
    await p.waitForTimeout(500);
    assert(await p.locator('.pick-sheet .pick-item').count() === 6, 'D4 tapping a mock button opens the action list');
    await p.click('.pick-sheet .pick-item[data-value="off"]'); await p.waitForTimeout(400);
    assert((await stored(p)).settings.swipe.left.outer === 'off', 'D5 picked action saved from the list');
    await p.selectOption('.swm-btn select[data-side="left"][data-pos="outer"]', 'complete'); await p.waitForTimeout(300);
    // Today: full swipe right = Missed
    await go(p, '#today');
    await swipe(p, '.task[data-id="t1"]', 320);
    const s1 = await stored(p);
    assert(!!(s1.logs && JSON.stringify(s1).includes('t1')) && (s1.tasks.find((t) => t.id === 't1').done === false), 'D6 full swipe right on a task marks it missed (not done)');
    // Today: full swipe left = Complete
    await swipe(p, '.task[data-id="t2"]', -320);
    assert((await stored(p)).tasks.find((t) => t.id === 't2').done === true, 'D7 full swipe left completes the task');
    // Habits tab: no swipe actions
    await go(p, '#habits');
    assert(await p.locator('.habit-card').count() >= 1 && await p.locator('.habit-card.swipe-row, .habits-list .swipe-row').count() === 0, 'D8 Habits tab rows are not swipeable any more');
    await swipe(p, '.habit-card[data-id="h1"] .habit-open', 100);
    assert(await p.locator('.swipe-under').count() === 0, 'D9 swiping a Habits card reveals nothing');
    await ctx.close();
    // migration of saved swipe settings
    const m = await open(browser, { data: seed() });
    const mig = await m.p.evaluate(async () => {
      const S = await import('./js/store.js');
      const mk = (swipe) => ({ version: 9, settings: { onboarded: true, swipe }, tasks: [], habits: [], categories: [], logs: {}, journal: {}, exercises: [], workouts: [] });
      const oldDef = { right: { inner: 'complete', outer: 'details' }, left: { inner: 'edit', outer: 'missed' } };
      const changed = { right: { inner: 'complete', outer: 'delete' }, left: { inner: 'edit', outer: 'missed' } };
      const run = (sw) => S.validateImport(mk(sw)).data.settings.swipe;
      return { fresh: run(oldDef), changed: run(changed), none: S.validateImport({ version: 9, settings: { onboarded: true }, tasks: [], habits: [], categories: [], logs: {}, journal: {}, exercises: [], workouts: [] }).data.settings.swipe };
    });
    assert(mig.fresh.right.outer === 'missed' && mig.fresh.left.outer === 'complete' && mig.fresh.right.inner === 'edit' && mig.fresh.left.inner === 'details', 'D10 untouched old defaults move to the new defaults');
    assert(mig.changed.right.outer === 'delete' && mig.changed.right.inner === 'complete' && mig.changed.left.outer === 'missed', 'D11 swipe settings the user changed are kept');
    assert(mig.none.right.outer === 'missed', 'D12 no saved swipe settings: new defaults');
    await m.ctx.close();
  }

  // ===== 60 / 70: icon editor =====
  {
    const { ctx, p } = await open(browser, { data: seed() });
    // --- avatar: emoji, Genmoji/paste panel, adjust ---
    await p.evaluate(async () => (await import('./js/profiles.js')).openProfileEditor()); await p.waitForTimeout(400);
    assert(await p.locator('.avatar-adjust').isHidden(), 'E1 initials avatar: nothing to adjust yet');
    await p.click('.avatar-emojis .emoji-btn:has-text("🦊")'); await p.waitForTimeout(150);
    assert(await p.locator('.avatar-adjust').isVisible(), 'E2 emoji avatar can be adjusted');
    assert(await p.locator('.sheet button:has-text("Use image / Genmoji")').count() === 1, 'E3 avatar has the habit-icon image / Genmoji option');
    await p.click('.sheet button:has-text("Use image / Genmoji")');
    // pasting an emoji into the Genmoji box sets it as the avatar
    await p.evaluate(() => { const b = document.querySelector('.avatar-image-panel .genmoji-box'); const dt = new DataTransfer(); dt.setData('text/plain', '🐙'); b.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); });
    await p.waitForTimeout(200);
    assert((await p.textContent('.avatar-image-panel .icon-status')).includes('🐙') && (await p.textContent('.avatar-preview .avatar-emoji')) === '🐙', 'E4 pasted emoji becomes the avatar');
    // pasted sticker image → editor (round), result on the avatar colour
    const disc = await makeImage(p, 'sticker');
    await p.setInputFiles('.sheet input[type=file]', { name: 's.png', mimeType: 'image/png', buffer: disc });
    await p.waitForSelector('.cropper-sheet .cropper-stage'); await p.waitForTimeout(300);
    assert(await p.locator('.cropper-mask.round').count() === 1 && await p.locator('.cropper-angle-input').count() === 1, 'E5 image avatar opens the editor with a free-rotation slider');
    assert(await p.locator('.cropper-sheet input.cropper-zoom').getAttribute('min') === '0.4', 'E6 a sticker can be scaled down below the frame (min 0.4×)');
    await p.click('.cropper-cancel'); await p.waitForTimeout(400);
    // adjust the emoji with a two-finger pinch + twist
    await p.click('.avatar-emojis .emoji-btn:has-text("🦊")'); await p.waitForTimeout(150);
    await p.click('.avatar-adjust'); await p.waitForSelector('.cropper-stage'); await p.waitForTimeout(400);
    const z0 = Number(await p.inputValue('input.cropper-zoom'));
    await twoFinger(p, 150, 40);
    const z1 = Number(await p.inputValue('input.cropper-zoom')), a1 = Number(await p.inputValue('.cropper-angle-input'));
    assert(z1 > z0 * 1.4 && z1 < z0 * 1.6, `E7 pinch out 100 -> 150 scales ~1.5x (${z0} -> ${z1})`);
    assert(Math.abs(a1 - 40) < 3 && (await p.textContent('.cropper-angle-val')).includes('4'), `E8 two-finger twist rotates freely by ~40° (${a1}°)`);
    await shot(p, 'r3-icon-editor-avatar-light');
    await p.fill('.cropper-angle-input', '75'); // slider fallback
    assert(Number(await p.inputValue('.cropper-angle-input')) === 75, 'E9 angle slider sets any angle');
    await p.click('.cropper-save'); await p.waitForTimeout(500);
    assert(await p.evaluate(() => document.querySelector('.avatar-preview img')?.src.startsWith('data:image/jpeg')), 'E10 adjusted emoji avatar is a photo avatar (JPEG on the avatar colour)');
    await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(400);
    const prof = await p.evaluate(() => JSON.parse(localStorage.getItem('dailyTracker:profiles')).profiles[0].avatar);
    assert(prof.type === 'photo' && prof.data.length < 140000, 'E11 saved to the profile');
    // re-edit the existing avatar image
    await p.evaluate(async () => (await import('./js/profiles.js')).openProfileEditor()); await p.waitForTimeout(400);
    await p.click('.avatar-adjust'); await p.waitForSelector('.cropper-stage'); await p.waitForTimeout(400);
    await twoFinger(p, 60, -25);
    const a2 = Number(await p.inputValue('.cropper-angle-input')), z2 = Number(await p.inputValue('input.cropper-zoom'));
    assert(Math.abs(a2 + 25) < 3 && z2 < 1, `E12 re-editing an existing avatar image: pinch in + twist works (${z2}, ${a2}°)`);
    await p.click('.cropper-cancel'); await p.waitForTimeout(300); await p.click('.sheet .icon-btn[aria-label="Close"]'); await p.waitForTimeout(300);

    // --- habit icon ---
    await p.evaluate(async () => { const S = await import('./js/store.js'); (await import('./js/forms.js')).openHabitForm(S.getState().habits[0]); document.getElementById('habit-looks').click(); });
    await p.waitForTimeout(400);
    assert(await p.locator('.icon-adjust').count() === 1, 'E13 habit form has Scale / rotate');
    await p.click('.icon-adjust'); await p.waitForSelector('.cropper-stage'); await p.waitForTimeout(400);
    assert(await p.locator('.cropper-stage.transparent').count() === 1 && await p.locator('.cropper-mask.square').count() === 1, 'E14 emoji opens the editor (transparent, square)');
    await twoFinger(p, 160, 30);
    await shot(p, 'r3-icon-editor-habit-light');
    await p.click('.cropper-save'); await p.waitForTimeout(500);
    assert((await p.textContent('.icon-status')).includes('adjusted') && await p.locator('.icon-image-row:not([hidden])').count() === 1, 'E15 adjusted emoji becomes an image icon');
    await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(500);
    const ic = (await stored(p)).habits[0];
    assert(ic.icon?.data.startsWith('data:image/png') && ic.emoji === '🦷' && ic.icon.data.length < 60 * 1024 * 1.4, 'E16 stored as a small PNG icon, emoji kept as fallback');
    const hasAlpha = await p.evaluate(async (d) => { const i = new Image(); i.src = d; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const x = c.getContext('2d'); x.drawImage(i, 0, 0); return x.getImageData(0, 0, 2, 2).data[3] === 0; }, ic.icon.data);
    assert(hasAlpha, 'E17 the adjusted emoji icon keeps its transparency');
    // re-edit an existing image icon
    const before = ic.icon.data;
    await p.evaluate(async () => { const S = await import('./js/store.js'); (await import('./js/forms.js')).openHabitForm(S.getState().habits[0]); document.getElementById('habit-looks').click(); });
    await p.waitForTimeout(400);
    await p.click('.icon-adjust'); await p.waitForSelector('.cropper-stage'); await p.waitForTimeout(500);
    await p.fill('.cropper-angle-input', '90'); await p.click('.cropper-save'); await p.waitForTimeout(500);
    await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(500);
    assert((await stored(p)).habits[0].icon.data !== before, 'E18 re-editing an existing image icon changes it');
    // photo icon re-edit stays an opaque JPEG with free rotation
    const photo = await makeImage(p, 'photo');
    await p.evaluate(async () => { const S = await import('./js/store.js'); (await import('./js/forms.js')).openHabitForm(S.getState().habits[0]); document.getElementById('habit-looks').click(); });
    await p.waitForTimeout(400);
    await p.click('button:has-text("Use image / Genmoji")');
    await p.setInputFiles('.icon-image-panel input[type=file]', { name: 'p.jpg', mimeType: 'image/jpeg', buffer: photo });
    await p.waitForSelector('.cropper-stage'); await p.waitForTimeout(400);
    assert(await p.locator('.cropper-stage.transparent').count() === 0, 'E19 a photo uses the opaque editor');
    await twoFinger(p, 130, 20);
    assert(Math.abs(Number(await p.inputValue('.cropper-angle-input')) - 20) < 3, 'E20 photo: pinch + free rotate');
    await p.click('.cropper-save'); await p.waitForTimeout(500);
    await p.click('.sheet-foot .btn.primary'); await p.waitForTimeout(500);
    assert((await stored(p)).habits[0].icon.data.startsWith('data:image/jpeg'), 'E21 photo icon stored as JPEG');
    await p.evaluate(async () => { const S = await import('./js/store.js'); (await import('./js/forms.js')).openHabitForm(S.getState().habits[0]); document.getElementById('habit-looks').click(); });
    await p.waitForTimeout(400);
    await p.click('.icon-adjust'); await p.waitForSelector('.cropper-stage'); await p.waitForTimeout(400);
    assert(await p.locator('.cropper-stage.transparent').count() === 0 && await p.locator('.cropper-sheet input.cropper-zoom').getAttribute('min') === '1', 'E22 re-editing a photo icon keeps the photo (opaque) editor');
    await p.click('.cropper-cancel'); await p.waitForTimeout(300);
    // mouse fallback: wheel zoom, shift+wheel rotate, drag
    await p.click('.icon-adjust'); await p.waitForSelector('.cropper-stage'); await p.waitForTimeout(400);
    const bx = await p.locator('.cropper-stage').boundingBox();
    await p.mouse.move(bx.x + bx.width / 2, bx.y + bx.height / 2);
    await p.mouse.wheel(0, -300); await p.waitForTimeout(100);
    assert(Number(await p.inputValue('input.cropper-zoom')) > 1.3, 'E23 mouse wheel zooms');
    await p.keyboard.down('Shift'); await p.mouse.wheel(0, -200); await p.keyboard.up('Shift'); await p.waitForTimeout(100);
    assert(Number(await p.inputValue('.cropper-angle-input')) !== 0, 'E24 shift + wheel rotates');
    await p.click('.cropper-rotate'); await p.waitForTimeout(100);
    assert(await p.locator('.cropper-rotate').count() === 1, 'E25 90° button kept');
    await p.click('.cropper-cancel'); await p.waitForTimeout(300);
    await ctx.close();
  }

  // ===== 66: lift-out swipe =====
  {
    const { ctx, p } = await open(browser, { data: seed() });
    const t1 = '.task[data-id="t1"]';
    const probe = () => p.evaluate((sel) => {
      const li = document.querySelector(sel); const u = li.querySelector('.swipe-under');
      const m = new DOMMatrix(getComputedStyle(li).transform);
      const wells = u ? [...u.querySelectorAll('.sw-shaft')].map((w) => ({ name: (w.firstElementChild.className.match(/sw-(details|missed|complete|edit|delete)/) || [])[1], op: Number(getComputedStyle(w).opacity), sc: new DOMMatrix(getComputedStyle(w.firstElementChild).transform).a })) : [];
      return { scale: m.a, tx: m.e, slot: u ? Number(getComputedStyle(u.querySelector('.sw-slot')).opacity) : 0, lift: u ? Number(getComputedStyle(u.querySelector('.sw-lift')).opacity) : 0, wells, cls: li.className };
    }, t1);
    const x0 = await p.evaluate((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return r.left + r.width / 2; }, t1 + ' .task-main');
    await swipe(p, t1 + ' .task-main', -50, { end: false });
    let m = await probe();
    assert(Math.abs(m.scale - 1.07) < 0.005 && m.tx < -45 && /swiping/.test(m.cls), `F1 mid-swipe the row is lifted (scale ${m.scale.toFixed(3)}) and slid level (tx ${m.tx.toFixed(0)})`);
    assert(m.slot > 0.95 && m.lift > 0.95, 'F2 the recessed slot and the lift shadow are showing');
    const outer = m.wells.find((w) => w.name === 'complete'), inner = m.wells.find((w) => w.name === 'details');
    assert(outer.op > 0.9 && inner.op === 0, `F3 outer well (Complete) has risen before the inner one (${outer.op} vs ${inner.op})`);
    assert(outer.sc > 0.7 && outer.sc <= 1.1, 'F4 the outer well is scaling up from 0.5 (elevator): ' + outer.sc.toFixed(2));
    await p.evaluate(([sel, x0]) => { const el = document.querySelector(sel); const mk = (x) => new Touch({ identifier: 7, target: el, clientX: x, clientY: 300 }); el.dispatchEvent(new TouchEvent('touchmove', { bubbles: true, cancelable: true, touches: [mk(x0 - 140)], changedTouches: [mk(x0 - 140)] })); }, [t1 + ' .task-main', x0]);
    m = await probe();
    const inner2 = m.wells.find((w) => w.name === 'details');
    assert(inner2.op > 0.5 && inner2.sc > 0.5, 'F5 further along, the inner well (Details) rises too (' + inner2.op.toFixed(2) + ')');
    await p.evaluate(([sel, x0]) => { const el = document.querySelector(sel); el.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true, touches: [], changedTouches: [new Touch({ identifier: 7, target: el, clientX: x0 - 140, clientY: 300 })] })); }, [t1 + ' .task-main', x0]);
    await p.waitForTimeout(500);
    m = await probe();
    assert(m.wells.length === 2 && m.wells.every((w) => w.op === 1 && Math.abs(w.sc - 1) < 0.02), 'F6 let go: both actions held open at full size and tappable ' + JSON.stringify(m.wells));
    await shot(p, 'r3-liftout-open');
    await p.mouse.click(5, 5).catch(() => {});
    await p.evaluate(() => document.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [new Touch({ identifier: 2, target: document.body, clientX: 5, clientY: 5 })] })));
    await p.waitForTimeout(500);
    assert(!(await p.locator(t1).evaluate((e) => e.style.transform)) && await p.locator('.swipe-under').count() === 0, 'F7 closes cleanly (no leftover transform or layer)');
    await ctx.close();
    // reduced motion: a plain slide, no pop
    const r = await open(browser, { data: seed() });
    await r.p.emulateMedia({ reducedMotion: 'reduce' });
    await swipe(r.p, t1 + ' .task-main', -50, { end: false });
    const rm = await r.p.evaluate((sel) => { const li = document.querySelector(sel); const m = new DOMMatrix(getComputedStyle(li).transform); return { a: m.a, tx: m.e, wells: [...li.querySelectorAll('.sw-shaft')].map((w) => Number(getComputedStyle(w).opacity)) }; }, t1);
    assert(rm.a === 1 && rm.tx < -45 && rm.wells.every((o) => o === 1), 'F8 reduced motion: plain slide, no scaling, wells in place: ' + JSON.stringify(rm));
    await r.ctx.close();
  }

  finish('t61');
  await browser.close();
})();
