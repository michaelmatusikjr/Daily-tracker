// Guide: the full-screen moment when something is checked off, one per look, before the screen shows what is left.
import { h, isSheetOpen } from '../ui.js';
import { ctx } from '../ctx.js';
import { getExternal, getState } from '../store.js';
import * as F from '../family.js';
import { getOpenProfile } from '../household.js';
import { habitVal, habitTarget, isNoGoal } from '../logic.js';
import { guideLook } from './looks.js';
import { face } from './face.js';
import { arrive, still, EASE, SPRING } from './motion.js';

const IN = 260, OUT = 340, HOLD = 1000; // grows, leaves, and when it starts to leave
const PATH_R = 124.5; // the middle of .gd-path's line
const NS = 'http://www.w3.org/2000/svg';
let now = null, tapped = null, after = [];

const inGuide = () => document.body.classList.contains('guide-on');
// The tile is gone once the change is drawn, so where it was and its color are kept from the tap.
document.addEventListener('click', (e) => {
  if (e.target.closest?.('.toast-action')) { now?.end(); return; }
  const el = inGuide() && e.target.closest?.('.gd-pick, .gd-card');
  if (el) tapped = { at: Date.now(), box: el.getBoundingClientRect(), color: getComputedStyle(el).backgroundColor, ink: getComputedStyle(el).color };
}, true);

function tick() {
  const svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path');
  svg.setAttribute('viewBox', '0 0 72 72'); svg.setAttribute('class', 'gd-tick');
  path.setAttribute('d', 'M12 38 29 55 60 19'); path.setAttribute('pathLength', '1');
  svg.append(path);
  return svg;
}
const run = (el, frames, o) => el.animate(frames, { easing: EASE, fill: 'both', ...o });
const drawTick = (svg, delay) => run(svg.firstChild, [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { delay, duration: 300 });
const inset = (b) => `inset(${b.top}px ${innerWidth - b.right}px ${innerHeight - b.bottom}px ${b.left}px round 24px)`;
const FULL = 'inset(0px 0px 0px 0px round 0px)';
/** From the tapped tile's place to where `el` is laid out. */
const flight = (el, b) => { const r = el.getBoundingClientRect(); return `translate(${b.left + b.width / 2 - r.left - r.width / 2}px, ${b.top + b.height / 2 - r.top - r.height / 2}px)`; };

// Each look: what is on the screen, how it comes in (`play`) and how it leaves (`leave`).
const SCENES = {
  fields(el, t) {
    const mark = tick(), words = h('div.gd-words', h('b', t.title), h('span', t.note));
    el.append(mark, words); el.style.background = t.color; el.style.color = t.ink;
    return {
      play() { run(el, [{ clipPath: inset(t.box) }, { clipPath: FULL }], { duration: IN, easing: 'cubic-bezier(.5,0,.2,1)' }); drawTick(mark, 180); run(words, [{ transform: 'translateY(60px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { delay: 260, duration: 320 }); },
      leave: () => run(el, [{ clipPath: FULL }, { clipPath: 'inset(0px 0px 100% 0px round 0px 0px 60px 60px)' }], { duration: OUT, easing: 'cubic-bezier(.6,0,.3,1)' }),
    };
  },
  bento(el, t) {
    const mark = tick(), hero = h('div.gd-hero', h('i', mark), h('b', t.title), h('span', t.note)), tiles = Array.from({ length: 6 }, () => h('i.gd-bit'));
    el.append(...tiles.slice(0, 3), hero, ...tiles.slice(3));
    const each = (f) => tiles.forEach((x, i) => f(x, i));
    return {
      play() {
        run(el, [{ backgroundColor: 'transparent' }, { backgroundColor: getComputedStyle(el).backgroundColor }], { duration: IN });
        run(hero, [{ transform: `${flight(hero, t.box)} scale(.3)` }, { transform: 'none' }], { duration: 480, easing: SPRING });
        each((x, i) => run(x, [{ transform: 'scale(0)' }, { transform: 'none' }], { delay: 140 + i * 45, duration: 420, easing: SPRING })); drawTick(mark, 320);
      },
      leave() {
        each((x, i) => run(x, [{ transform: 'none' }, { transform: 'scale(0)' }], { delay: i * 20, duration: 200, easing: 'ease-in' }));
        run(hero, [{ transform: 'none', opacity: 1 }, { transform: 'scale(.6)', opacity: 0 }], { delay: 60, duration: 240, easing: 'ease-in' });
        return run(el, [{ backgroundColor: getComputedStyle(el).backgroundColor }, { backgroundColor: 'transparent' }], { delay: 100, duration: OUT - 100 });
      },
    };
  },
  editorial(el, t) {
    const line = h('span', t.title), stamp = h('div.gd-stamp', t.note), page = h('div.gd-page', h('b', line), stamp);
    el.append(page);
    return {
      play() { run(page, [{ transform: 'translateY(100%)' }, { transform: 'none' }], { duration: IN }); run(line, [{ backgroundSize: '0% 5px' }, { backgroundSize: '100% 5px' }], { delay: 280, duration: 300, easing: 'ease-in-out' }); run(stamp, [{ transform: 'rotate(4deg) scale(3)', opacity: 0 }, { transform: 'rotate(-7deg) scale(1)', opacity: 1 }], { delay: 560, duration: 180, easing: 'cubic-bezier(.5,0,1,.6)' }); },
      leave: () => run(page, [{ transform: 'perspective(1400px) rotateY(0deg)' }, { transform: 'perspective(1400px) rotateY(-95deg)' }], { duration: OUT, easing: 'cubic-bezier(.5,0,.8,.5)' }),
    };
  },
  talk(el, t) {
    const mark = tick(), mine = h('div.gd-said', t.title), reply = h('div.gd-heard', h('i', mark), h('span', t.note));
    el.append(mine, reply);
    return {
      play() {
        run(el, [{ backgroundColor: 'transparent' }, { backgroundColor: getComputedStyle(el).backgroundColor }], { duration: IN });
        run(mine, [{ transform: `${flight(mine, t.box)} scale(.6)` }, { transform: 'none' }], { duration: 400, easing: SPRING });
        run(reply, [{ transform: 'scale(0)' }, { transform: 'none' }], { delay: 300, duration: 380, easing: SPRING }); drawTick(mark, 480);
      },
      leave() {
        [mine, reply].forEach((x, i) => run(x, [{ transform: 'none', opacity: 1 }, { transform: 'translateY(-60vh)', opacity: 0 }], { delay: i * 40, duration: OUT - 40, easing: 'cubic-bezier(.5,0,.9,.5)' }));
        return run(el, [{ backgroundColor: getComputedStyle(el).backgroundColor }, { backgroundColor: 'transparent' }], { delay: 80, duration: OUT - 80 });
      },
    };
  },
  orbit(el, t) {
    const mark = tick(), sun = h('div.gd-sun', mark), rings = [0, 1, 2].map(() => h('i.gd-wave')), path = h('i.gd-path'), moons = Array.from({ length: 10 }, () => h('i.gd-moon')), words = h('div.gd-words', h('b', t.title), h('span', t.note));
    el.append(h('div.gd-sky', ...rings, path, ...moons, sun), words);
    return {
      play() {
        run(el, [{ opacity: 0 }, { opacity: 1 }], { duration: IN });
        run(sun, [{ transform: `${flight(sun, t.box)} scale(.3)` }, { transform: 'none' }], { duration: 460, easing: SPRING }); drawTick(mark, 300);
        rings.forEach((r, i) => run(r, [{ transform: 'scale(.4)', opacity: 1 }, { transform: 'scale(4)', opacity: 0 }], { delay: 260 + i * 130, duration: 900, easing: 'ease-out' }));
        run(path, [{ transform: 'scale(.6)', opacity: 0 }, { transform: 'none', opacity: 1 }], { delay: 300, duration: 500 });
        // Out to the dashed circle, then around it: the center of each moon stays on the line.
        const at = (deg, r, size) => `rotate(${deg}deg) translateX(${r}px) scale(${size})`;
        moons.forEach((m, i) => { const deg = i * 360 / moons.length; run(m, [{ transform: at(deg - 150, 0, 0) }, { transform: at(deg, PATH_R, 1), offset: 0.4, easing: 'linear' }, { transform: at(deg + 75, PATH_R, 1) }], { delay: 260, duration: 1500 }); });
        run(words, [{ transform: 'translateY(30px)', opacity: 0 }, { transform: 'none', opacity: 1 }], { delay: 340, duration: 320 });
      },
      leave() { run(sun, [{ transform: 'none' }, { transform: 'scale(9)' }], { duration: OUT, easing: 'ease-in' }); return run(el, [{ opacity: 1 }, { opacity: 0 }], { delay: 120, duration: OUT - 120 }); },
    };
  },
};

function show(title, note) {
  if (now?.title === title) return; // told twice about the same check-off
  now?.end(true);
  const gd = document.querySelector('.gd');
  if (!gd || !inGuide() || still()) return;
  const look = guideLook().id, fresh = tapped && Date.now() - tapped.at < 5000 ? tapped : null;
  const mid = { left: innerWidth / 2 - 60, top: innerHeight / 2 - 40, right: innerWidth / 2 + 60, bottom: innerHeight / 2 + 40, width: 120, height: 80 };
  const el = h(`div.gd-cheer.gd-cheer-${look}`, { 'aria-hidden': 'true' }); // the toast is what a screen reader hears
  const scene = SCENES[look](el, { title, note, box: fresh?.box || mid, color: fresh?.color || getComputedStyle(gd).getPropertyValue('--first'), ink: fresh?.ink || '#17120e' });
  document.body.append(el);
  let leaving = false;
  const gone = () => { el.remove(); if (now === me) { now = null; const l = after; after = []; l.forEach((fn) => fn()); } };
  const me = { title, end(quick = false) {
    if (quick) { clearTimeout(timer); gone(); return; }
    if (leaving) return;
    leaving = true; clearTimeout(timer);
    el.style.pointerEvents = 'none';
    scene.leave();
    const root = document.querySelector('.gd'), at = root?.querySelector('.gd-scene');
    if (at && !isSheetOpen()) arrive(root, at, look, 'back');
    setTimeout(gone, OUT);
  } };
  now = me;
  const timer = setTimeout(() => me.end(), HOLD);
  el.addEventListener('click', () => me.end());
  scene.play();
}

const daysDone = (id) => { const st = getState(), hb = st.habits.find((x) => x.id === id); return hb ? Object.keys(st.logs[id] || {}).filter((k) => habitVal(st, hb, k) >= habitTarget(hb)).length : 0; };
const timesDone = (id) => getState().tasks.filter((t) => t.id === id || t.lateOf?.id === id).reduce((n, t) => n + (t.done ? 1 : 0) + Object.keys(t.doneDates || {}).length, 0);
/** A form that is open (a reading plan) is finished first. */
function whenClosed(fn, ok) { if (!isSheetOpen()) { if (ok()) fn(); } else setTimeout(() => whenClosed(fn, ok), 150); }

const whoDid = (aid) => { const p = aid && F.personOf(aid); return p && !p.me ? [face(aid), `${p.name} did it`] : 'Done'; };
/** Something is checked off. `aid`: by someone else than this person. */
export function cheer(title, aid = getExternal()?.aid) { if (inGuide()) show(title, whoDid(aid)); }

/** One more of a count that isn't there yet: its tile jumps. */
export function nudgeTile(title) {
  if (still()) return;
  requestAnimationFrame(() => {
    const el = [...document.querySelectorAll('.gd-pick')].find((b) => b.querySelector('span')?.textContent === title);
    el?.querySelector('small')?.animate([{ transform: 'none' }, { transform: 'scale(1.35)' }, { transform: 'none' }], { duration: 320, easing: EASE });
  });
}

// Every way to finish your own item (a tile, a menu, a form) already says so here for Today's check mark.
const add = ctx.anim.add.bind(ctx.anim);
ctx.anim.add = (key) => {
  const [, kind, id] = /^([th])-(.+)$/.exec(key) || [];
  if (kind && inGuide()) {
    queueMicrotask(() => { // once the change is saved, and before it is drawn
      const st = getState(), item = st[kind === 't' ? 'tasks' : 'habits'].find((x) => x.id === id);
      if (!item || (kind === 'h' && isNoGoal(item))) return;
      const count = kind === 'h' ? daysDone : timesDone, n = count(id);
      const ok = () => n > 0 && count(id) >= n;
      whenClosed(() => cheer(item.title || item.name), ok);
    });
  }
  return add(key);
};
F.onFamilyDone((e, forAid, { asThem = false } = {}) => whenClosed(() => cheer(e.item.title || e.item.name, asThem ? forAid : null), () => true));
ctx.afterCheer = (fn) => setTimeout(() => (now ? after.push(fn) : fn()), 50);
