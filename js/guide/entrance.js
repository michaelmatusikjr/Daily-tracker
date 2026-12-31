// Guide: the opening animation of the start screen in Color fields, Bento and Orbit: what fills the screen turns into the cards themselves.
import { EASE, SPRING } from './motion.js';

/** How long each look's cover lies over the screen. */
export const COVER_MS = { fields: 1000, bento: 1120, editorial: 1200, talk: 1200, orbit: 1560 };

const MORPH = 'cubic-bezier(.6,0,.2,1)';
const span = (n, f) => Array.from({ length: n }, (_, i) => f(i / (n - 1)));
const radii = (el) => { const c = getComputedStyle(el); return ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'].map((k) => c[`border${k}Radius`].split(' ')[0]).join(' '); };

/** Plays it from `gone` ms on, so a repaint goes on where the last page was. False: the look has no cards to turn into here. */
export function enter(root, scene, look, cover, gone) {
  const b = root.getBoundingClientRect(), rest = scene.querySelector('.gd-rest')?.getBoundingClientRect(), picks = [...scene.querySelectorAll('.gd-pick')], lead = scene.querySelector('.gd-lead');
  if (!picks.length || !rest) return false;
  const run = (el, frames, o) => { const a = el.animate(frames, { easing: EASE, fill: 'backwards', ...o }); a.currentTime = gone; };
  const from = (el, transform, delay, duration = 320) => run(el, [{ opacity: 0, transform }, { opacity: 1, transform: 'none' }], { delay, duration });
  const hide = (el, until) => run(el, [{ opacity: 0 }, { opacity: 0 }], { duration: until });
  const each = (sel, transform, delay) => scene.querySelectorAll(sel).forEach((el, i) => from(el, transform, delay + i * 45));
  /** A pane is as large as the screen and shows only this part of it, so its corners stay round at any size. */
  const part = (r, round = '0px 0px 0px 0px') => `inset(${r.top - b.top}px ${b.right - r.right}px ${b.bottom - r.bottom}px ${r.left - b.left}px round ${round})`;
  const color = (pane, el) => { pane.style.background = getComputedStyle(el).backgroundColor; };
  /** Only what shows: the cards scroll, and may reach past their room. */
  const place = (el) => { const r = el.getBoundingClientRect(); return scene.querySelector('.gd-rest').contains(el) ? { left: r.left, right: r.right, top: Math.min(r.top, rest.bottom), bottom: Math.min(r.bottom, rest.bottom) } : r; };
  const clear = (delay, duration) => run(cover, [{ backgroundColor: getComputedStyle(cover).backgroundColor }, { backgroundColor: 'transparent' }], { delay, duration, fill: 'both' });
  const panes = (n) => { cover.replaceChildren(...Array.from({ length: n }, () => document.createElement('i'))); return [...cover.children]; };

  if (look === 'fields') {
    const n = picks.length;
    panes(n).forEach((pane, i) => {
      const card = picks[i], top = b.top + (b.height * i) / n, full = part({ left: b.left, right: b.right, top, bottom: Math.min(b.bottom, top + b.height / n + 24) });
      color(pane, card); pane.style.clipPath = full;
      run(pane, [{ transform: `translateX(${i % 2 ? 100 : -100}%)` }, { transform: 'none' }], { delay: i * 45, duration: 340 });
      run(pane, [{ clipPath: full }, { clipPath: part(place(card), radii(card)) }], { delay: 560, duration: 400, easing: MORPH, fill: 'forwards' });
      hide(card, 960);
      [...card.children].forEach((x) => from(x, 'translateX(-18px)', 940 + i * 40, 260));
    });
    clear(540, 1);
    each('.gd-tool', 'translateY(40px)', 760);
    return true;
  }

  if (look === 'bento') {
    const cards = [lead, ...picks].slice(0, 6), w = (b.width - 36) / 2, t = (b.height - 48) / 3;
    panes(6).forEach((pane, i) => {
      const left = b.left + 12 + (i % 2) * (w + 12), top = b.top + 12 + Math.floor(i / 2) * (t + 12), cell = { left, top, right: left + w, bottom: top + t }, x = left + w / 2, y = top + t / 2, dot = { left: x, right: x, top: y, bottom: y };
      const round = '36px 36px 36px 36px', full = part(cell, round), card = cards[i];
      pane.style.clipPath = full;
      run(pane, [{ clipPath: part(dot, round) }, { clipPath: full }], { delay: i * 45, duration: 400, easing: SPRING });
      if (!card) { run(pane, [{ clipPath: full }, { clipPath: part(dot, round) }], { delay: 640, duration: 280, easing: 'ease-in', fill: 'forwards' }); return; }
      color(pane, card);
      run(pane, [{ clipPath: full }, { clipPath: part(place(card), radii(card)) }], { delay: 640 + i * 15, duration: 380, easing: MORPH, fill: 'forwards' });
      hide(card, 1100);
      [...card.children].forEach((c) => from(c, 'scale(.7)', 1060 + i * 25, 260));
    });
    picks.slice(5).forEach((c) => from(c, 'scale(.5)', 900));
    clear(660, 200);
    each('.gd-tool', 'scale(.5)', 860);
    return true;
  }

  const ring = scene.querySelector('.gd-ring'), mid = ring?.querySelector('.gd-mid');
  if (look !== 'orbit' || !mid || getComputedStyle(mid).position !== 'absolute') return false;
  // The orb that fills the screen shrinks into the one in the middle, turning all the time. Its bright side then turns away to the west,
  // and what the middle one says comes round from the east.
  const m = mid.getBoundingClientRect(), [orb] = panes(1), LAND = 640, TURN = 900;
  const turn = { delay: LAND, duration: TURN, easing: 'cubic-bezier(.45,0,.35,1)' };
  Object.assign(orb.style, { left: `${m.left - b.left}px`, top: `${m.top - b.top}px`, width: `${m.width}px`, height: `${m.height}px`, margin: 0 });
  orb.className = 'gd-globe';
  run(orb, [{ transform: `translate(${b.left + b.width / 2 - m.left - m.width / 2}px, ${b.top + b.height / 2 - m.top - m.height / 2}px) scale(${(2.4 * Math.hypot(b.width, b.height)) / m.width})` }, { transform: 'none' }], { duration: LAND, easing: 'cubic-bezier(.3,.5,.2,1)' });
  run(orb, [{ clipPath: 'circle(100% at 0% 50%)' }, { clipPath: 'circle(100% at -100% 50%)' }], { ...turn, fill: 'both' });
  // Land on the globe: [degrees east when it starts, degrees north, width, height], sizes in hundredths of the globe.
  for (const [east, north, wide, tall] of [[20, 30, 46, 24], [75, -14, 34, 40], [130, 24, 50, 30], [165, -30, 30, 22], [215, 4, 40, 34], [262, 34, 36, 20]]) {
    const land = document.createElement('b'), up = Math.cos((north * Math.PI) / 180);
    Object.assign(land.style, { width: `${wide}%`, height: `${tall}%`, left: `${50 - wide / 2}%`, top: `${50 - 50 * Math.sin((north * Math.PI) / 180) - tall / 2}%` });
    orb.append(land);
    run(land, span(25, (p) => { const a = ((east - 250 * p) * Math.PI) / 180, front = Math.cos(a); return { opacity: front > 0 ? 1 : 0, transform: `translateX(${(m.width / 2) * up * Math.sin(a)}px) scaleX(${Math.max(front, 0.01)})` }; }), { duration: LAND + TURN, easing: 'linear', fill: 'both' });
  }
  hide(mid, LAND);
  [...mid.children].forEach((x) => run(x, span(13, (p) => { const a = ((1 - p) * Math.PI) / 2; return { opacity: Math.min(1, Math.cos(a) * 1.6), transform: `translateX(${m.width * 0.42 * Math.sin(a)}px) scaleX(${Math.max(Math.cos(a), 0.01)})` }; }), turn));
  run(ring, [{ opacity: 0 }, { opacity: 1 }], { delay: LAND - 220, duration: 200 });
  picks.filter((x) => x !== mid).forEach((x, i) => { const r = x.getBoundingClientRect(); run(x, [{ opacity: 0, transform: `translate(${m.left + m.width / 2 - r.left - r.width / 2}px, ${m.top + m.height / 2 - r.top - r.height / 2}px) scale(.2) rotate(-90deg)` }, { opacity: 1, transform: 'none' }], { delay: 820 + i * 60, duration: 600 }); });
  from(lead, 'scale(.94)', LAND - 100, 420);
  each('.gd-tool', 'translateY(30px) scale(.8)', 900);
  return true;
}
