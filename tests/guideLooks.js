// Shared by t148 and t151: puts the Guide screen that is open, with any form over it, through all five looks and returns what is wrong with it.
// Needs a browser: it measures text, overlaps and contrast. SHOTS=dir saves a picture of each look.
const LOOKS = ['bento', 'editorial', 'talk', 'orbit', 'fields']; // the default last, so the suite goes on in it

const problems = () => {
  const out = [], q = (s) => [...document.querySelectorAll(s)], gd = document.querySelector('.gd');
  const rgba = (s) => { const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true }); c.fillStyle = s; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data]; };
  const lum = (c) => { const [r, g, b] = c.slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const under = (el) => { for (let e = el; e; e = e.parentElement) { const c = rgba(getComputedStyle(e).backgroundColor); if (c[3] > 250) return c; } return [255, 255, 255, 255]; };
  const boxes = (el) => { const r = document.createRange(); r.selectNodeContents(el); return [...r.getClientRects()].filter((x) => x.width > 1); };
  const name = (el) => `${el.className || el.tagName} "${el.textContent.trim().slice(0, 30)}"`;
  for (const s of q('.gd-scene, .gd-rest, .gd-lead')) if (s.scrollWidth > s.clientWidth + 1 && getComputedStyle(s).overflowX !== 'clip') out.push(`${s.className} runs off the side`);
  if (!q('.gd-card').length) for (const t of q('.gd-lead h1, .gd-lead p')) for (const r of boxes(t)) { const l = t.closest('.gd-lead').getBoundingClientRect(); if (r.left < l.left - 1 || r.right > l.right + 1) out.push(`${name(t)} leaves the title`); }
  for (const l of q('.split > .gd-lead')) if (l.scrollHeight > l.clientHeight + 1 && l.clientHeight < l.parentElement.clientHeight / 2) out.push('the title is cut off');
  const picks = q('.gd-pick');
  picks.forEach((p, i) => {
    const b = p.getBoundingClientRect(), round = getComputedStyle(p).position === 'absolute', next = picks[i + 1]?.getBoundingClientRect();
    if (b.height < 44) out.push(`${name(p)} is too small to tap`);
    const parts = [...p.querySelectorAll('b, span, small')].filter((x) => !x.closest('.gd-face')), rects = parts.map((x) => boxes(x));
    rects.flat().forEach((r) => {
      if (r.left < b.left - 1 || r.right > b.right + 1 || r.top < b.top - 1 || r.bottom > b.bottom + 1) out.push(`${name(p)} text leaves its card`);
      if (next && !round && next.top < b.bottom - 1 && next.top > b.top + 8 && next.left < r.right && next.right > r.left && r.bottom > next.top + 1) out.push(`${name(p)} is covered by the next card`);
      if (round) for (const x of [r.left, r.right]) for (const y of [r.top + 3, r.bottom - 3]) if (Math.hypot(x - b.left - b.width / 2, y - b.top - b.height / 2) > b.width / 2 + 1) out.push(`${name(p)} text leaves its circle`);
    });
    rects.forEach((a, m) => rects.slice(m + 1).flat().forEach((r) => a.forEach((o) => { if (o.left < r.right - 1 && o.right > r.left + 1 && o.top < r.bottom - 4 && o.bottom > r.top + 4) out.push(`${name(p)} texts overlap`); })));
    if (round) picks.slice(i + 1).forEach((o) => { const c = o.getBoundingClientRect(); if (Math.hypot(c.left + c.width / 2 - b.left - b.width / 2, c.top + c.height / 2 - b.top - b.height / 2) < (b.width + c.width) / 2) out.push(`${name(p)} touches ${name(o)}`); });
  });
  for (const f of q('.gd-pick > .gd-face, .gd-lead > .gd-face, .gd-row > .gd-face')) {
    const card = f.parentElement, a = f.getBoundingClientRect(), b = card.getBoundingClientRect();
    if (Math.abs(a.width - a.height) > 1 || a.width < 30) out.push(`${name(card)} picture is ${a.width} by ${a.height}`);
    if (a.left < b.left - 1 || a.right > b.right + 1 || a.top < b.top - 1 || a.bottom > b.bottom + 1) out.push(`${name(card)} picture leaves its card`);
    if ([...card.children].filter((x) => x !== f).flatMap(boxes).some((r) => a.left < r.right - 1 && a.right > r.left + 1 && a.top < r.bottom - 3 && a.bottom > r.top + 3)) out.push(`${name(card)} picture covers text`);
    const lead = f.closest('.gd-lead'), ring = lead ? parseFloat(getComputedStyle(f, '::before').width) / 2 || 0 : 0;
    if (ring) {
      const pane = f.closest('.one') || lead, c = pane.getBoundingClientRect(), x = a.left + a.width / 2, y = a.top + a.height / 2 + pane.scrollTop, top = c.top + pane.clientTop, left = c.left + pane.clientLeft;
      if (y - ring < top || x - ring < left || x + ring > left + pane.clientWidth) out.push(`${name(card)} circle around the picture is cut off`);
    }
    const next = f.closest('.gd-pick') && picks[picks.indexOf(card) + 1]?.getBoundingClientRect();
    if (next && next.left < a.right && next.right > a.left && next.top > b.top + 8 && a.bottom > next.top + 1) out.push(`${name(card)} picture is covered by the next card`);
  }
  for (const m of q('.gd-pick > .icon, .gd-pick > .gd-mark')) {
    const card = m.parentElement, a = m.getBoundingClientRect(), b = card.getBoundingClientRect();
    if (a.left < b.left - 1 || a.right > b.right + 1 || a.top < b.top - 1 || a.bottom > b.bottom + 1) out.push(`${name(card)} icon leaves its card`);
    if ([...card.children].filter((x) => x !== m).flatMap(boxes).some((r) => a.left < r.right - 1 && a.right > r.left + 1 && a.top < r.bottom - 3 && a.bottom > r.top + 3)) out.push(`${name(card)} icon covers text`);
  }
  for (const t of q('.gd-tool')) {
    const b = t.getBoundingClientRect(), i = t.querySelector('.icon'), css = getComputedStyle(i), a = lum(rgba(css.color)), g = lum(under(i)), c = (Math.max(a, g) + 0.05) / (Math.min(a, g) + 0.05);
    if (b.height < 44) out.push(`${name(t)} is too small to tap`);
    if (c < 3) out.push(`${name(t)} icon contrast ${c.toFixed(1)}`);
    if (boxes(t.querySelector('span')).some((r) => r.left < b.left + 2 || r.right > b.right - 2 || r.top < b.top + 2 || r.bottom > b.bottom - 2)) out.push(`${name(t)} text leaves its tile`);
  }
  const over = q('.sheet-root.open, .toast');
  for (const el of [gd, ...over].flatMap((x) => [...x.querySelectorAll('*')])) {
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) || el.closest('svg, .emoji-bubble, .avatar, [aria-hidden], :disabled') || !el.offsetWidth) continue;
    const css = getComputedStyle(el), a = lum(rgba(css.color)), b = lum(under(el.closest('.gd-bars i')?.parentElement || el)), c = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    if (c < (parseFloat(css.fontSize) >= 24 ? 3 : 4.5)) out.push(`${name(el)} contrast ${c.toFixed(1)}`);
  }
  for (const el of over.flatMap((x) => [...x.querySelectorAll('.input, textarea, select')])) if (el.offsetWidth) {
    const css = getComputedStyle(el), a = lum(rgba(css.color)), b = lum(under(el)), c = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    if (c < 4.5) out.push(`a field's text, contrast ${c.toFixed(1)}`);
  }
  return [...new Set(out)];
};

exports.everyLook = async (p, name) => {
  if (!(await p.locator('.gd').count())) return [];
  const bad = [], calm = await p.addStyleTag({ content: '* { transition: none !important; }' }); // colors are measured at once
  for (const look of LOOKS) {
    await p.evaluate(async (id) => { const L = await import('./js/guide/looks.js'), { ctx } = await import('./js/ctx.js'); L.setGuideLook(id); ctx.rerender(); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); document.querySelector('.gd-enter')?.click(); }, look); // a tap ends the look's opening
    bad.push(...(await p.evaluate(problems)).map((x) => `${name}, ${look}: ${x}`));
    if (look === 'fields') { // on every color the page can have
      for (let tone = 0; tone < 7; tone++) {
        await p.evaluate(async (t) => {
          const { TONES, PLAIN, cardTone } = await import('./js/guide/looks.js'), gd = document.querySelector('.gd');
          gd.classList.toggle('toned', t !== PLAIN); gd.style.setProperty('--bg', TONES[t]); gd.style.setProperty('--first', TONES[cardTone(t, 0)]);
          document.querySelectorAll('.gd-picks').forEach((g) => [...g.children].forEach((b, i) => b.style.setProperty('--pick', TONES[cardTone(t, i)])));
          document.querySelectorAll('.gd-tool').forEach((b, i) => b.style.setProperty('--tool', TONES[cardTone(t, document.querySelectorAll('.gd-scene .gd-pick').length + i)]));
        }, tone);
        bad.push(...(await p.evaluate(problems)).map((x) => `${name}, fields on color ${tone}: ${x}`));
        if (process.env.SHOTS && tone === 0) await p.screenshot({ path: `${process.env.SHOTS}/${name.replace(/ /g, '-')}.orange.png` });
      }
      await p.evaluate(async () => { (await import('./js/ctx.js')).ctx.rerender(); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); });
    }
    if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/${name.replace(/ /g, '-')}.${look}.png` });
  }
  await calm.evaluate((el) => el.remove());
  return bad;
};
