// Guide motion and tab fit. Cards are in place before anything moves, so a skipped animation loses nothing.
export const EASE = 'cubic-bezier(.2,.8,.2,1)', SPRING = 'cubic-bezier(.3,1.5,.5,1)';
const FLOOD_MS = 220;
export const still = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return true; } };
const play = (el, frames, o) => { if (el?.animate && !still()) el.animate(frames, { easing: EASE, fill: 'backwards', ...o }); };
const from = (el, transform, o) => play(el, [{ opacity: 0, transform }, { opacity: 1, transform: 'none' }], o);
const flood = (color, cls = '') => {
  const el = Object.assign(document.createElement('div'), { className: `gd-flood ${cls}` });
  el.setAttribute('aria-hidden', 'true');
  el.style.background = color;
  return el;
};

const LEAVE_MS = 200;
/** Before the next card opens, the tapped one answers in its look's way. Color fields: its band floods the screen; resolves with its color. */
export function leave(root, look, button) {
  if (still() || !button.isConnected || !button.matches('.gd-pick, .gd-tool')) return Promise.resolve();
  const b = root.getBoundingClientRect(), r = button.getBoundingClientRect(), scene = button.closest('.gd-scene');
  if (look === 'fields') {
    const color = getComputedStyle(button).backgroundColor, el = flood(color);
    root.append(el);
    el.animate([{ clipPath: `inset(${r.top - b.top}px ${b.right - r.right}px ${b.bottom - r.bottom}px ${r.left - b.left}px round 24px)` }, { clipPath: 'inset(0px 0px 0px 0px round 0px)' }], { duration: FLOOD_MS, easing: 'cubic-bezier(.5,0,.2,1)', fill: 'both' });
    return new Promise((done) => setTimeout(() => done(color), FLOOD_MS));
  }
  const others = [...scene.querySelectorAll('.gd-pick, .gd-tool, .gd-next, .gd-group')].filter((x) => x !== button);
  const go = (el, frames, easing = 'ease-in') => el.animate(frames, { duration: LEAVE_MS, easing, fill: 'forwards' });
  const drop = (transform) => others.forEach((el) => go(el, [{ opacity: 1 }, { opacity: 0, transform }]));
  if (look === 'bento') { drop('scale(.7)'); go(button, [{ transform: 'none' }, { transform: 'scale(1.07)' }], SPRING); }
  else if (look === 'talk') { drop('translateY(26px)'); go(button, [{ transform: 'none', opacity: 1 }, { transform: 'translateY(-90px)', opacity: 0 }]); }
  else if (look === 'editorial') {
    drop('none');
    const rule = Object.assign(document.createElement('div'), { className: 'gd-rule' });
    rule.setAttribute('aria-hidden', 'true');
    Object.assign(rule.style, { left: `${r.left - b.left}px`, top: `${r.bottom - b.top - 5}px`, width: `${r.width}px` });
    root.append(rule);
    go(rule, [{ transform: 'scaleX(0)' }, { transform: 'none' }], 'ease-out');
  } else {
    const mid = { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    others.forEach((el) => go(el, arc(el, mid, 0, 40, 1, 1.25)));
    go(button, arc(button, mid, 0, 70, 1, 0));
  }
  return new Promise((done) => setTimeout(done, LEAVE_MS));
}

/** Frames that carry `el` around `mid`, from one angle (degrees off its own place) and distance (1 is its own) to another. */
function arc(el, mid, a0, a1, d0, d1) {
  const r = el.getBoundingClientRect(), x = r.left + r.width / 2 - mid.x, y = r.top + r.height / 2 - mid.y;
  return Array.from({ length: 7 }, (_, i) => {
    const t = i / 6, a = ((a0 + (a1 - a0) * t) * Math.PI) / 180, d = d0 + (d1 - d0) * t, near = Math.max(0, 1 - Math.abs(d - 1) - Math.abs(a) / 3);
    return { opacity: near, transform: i === 0 && !a0 ? 'none' : i === 6 && !a1 ? 'none' : `translate(${(x * Math.cos(a) - y * Math.sin(a)) * d - x}px, ${(x * Math.sin(a) + y * Math.cos(a)) * d - y}px) scale(${0.3 + 0.7 * near})` };
  });
}

/** What a panel holds comes in after it: a chart's bars grow, its list's rows follow each other. */
function fill(scene, look) {
  const step = look === 'editorial' ? 'cubic-bezier(.6,0,.2,1)' : look === 'fields' ? EASE : SPRING;
  scene.querySelectorAll('.gd-bars i').forEach((bar, i) => {
    const delay = 140 + Math.min(i, 14) * 28;
    play(bar, [{ transform: 'scaleY(0)' }, { transform: 'none' }], { delay, duration: 460, easing: step });
    if (bar.firstElementChild) play(bar.firstElementChild, [{ opacity: 0 }, { opacity: 1 }], { delay: delay + 380, duration: 160 });
  });
  const off = { fields: 'translateX(-40px)', bento: 'scale(.9)', editorial: 'translateY(12px)', talk: 'translateX(40px)', orbit: 'translate(-26px, 14px) rotate(-4deg)' }[look];
  [...scene.querySelectorAll('.gd-row, .gd-pick, .gd-tool')].slice(0, 12).forEach((row, i) => from(row, off, { delay: 120 + i * 35, duration: 360 }));
}

/** how: "open", "back" or "rise". `color` covers the screen and fades. */
export function arrive(root, scene, look, how, color) {
  if (still()) return;
  const back = how === 'back';
  const one = scene.matches('.one'); // one panel with everything on it moves as one
  const lead = one ? scene : scene.querySelector('.gd-lead, .gd-card, .gd-done'), title = scene.querySelector('h1');
  const items = one ? [] : [...scene.querySelectorAll('.gd-pick, .gd-row, .gd-next, .gd-tool')].slice(0, 12);
  const each = (transform, base, gap, duration, easing = EASE) => items.forEach((c, i) => from(c, transform, { delay: base + i * gap, duration, easing }));
  if (color) {
    const el = flood(color, 'over');
    root.append(el);
    play(el, [{ opacity: 1 }, { opacity: 0 }], { duration: 260, easing: 'ease-out', fill: 'both' });
    setTimeout(() => el.remove(), 260);
  }
  if (one) fill(scene, look);
  if (look === 'fields') {
    from(lead, back ? 'translateY(-20px)' : 'translateY(24px)', { duration: 320 });
    each('translateY(120px)', 30, 35, 420);
  } else if (look === 'bento') {
    from(lead, one ? 'scale(.94)' : 'scale(.8)', { duration: 460, easing: SPRING });
    each('scale(.5)', 60, 45, 480, SPRING);
  } else if (look === 'editorial') {
    if (one || !title) from(lead, 'translateY(18px)', { duration: 480 });
    else play(title, [{ clipPath: 'inset(0 0 100% 0)', transform: 'translateY(100%)' }, { clipPath: 'inset(0 0 -20% 0)', transform: 'none' }], { duration: 560 });
    each('translateY(18px)', 160, 45, 420);
  } else if (look === 'talk') {
    const wait = back ? 0 : dots(scene, lead);
    from(lead, one ? 'translateY(20px)' : 'scale(.6)', { delay: wait, duration: 360, easing: SPRING });
    each('translateY(20px) scale(.7)', wait + 120, 50, 360, SPRING);
  } else {
    from(lead, 'scale(.94)', { duration: 420 });
    const ring = scene.querySelector('.gd-ring');
    if (ring && getComputedStyle(items[0]).position === 'absolute') {
      const c = ring.getBoundingClientRect();
      items.forEach((b, i) => { const r = b.getBoundingClientRect(); from(b, `translate(${c.left + c.width / 2 - r.left - r.width / 2}px, ${c.top + c.height / 2 - r.top - r.height / 2}px) scale(.2) rotate(-90deg)`, { delay: i * 45, duration: 680, easing: SPRING }); });
      play(ring, [{ opacity: 0, transform: 'scale(.2)' }, { opacity: 1, transform: 'none' }], { duration: 600, easing: SPRING, pseudoElement: '::after' });
    } else {
      const b = root.getBoundingClientRect(), mid = { x: b.left + b.width / 2, y: b.top + b.height / 2 };
      items.map((c) => arc(c, mid, back ? 75 : -75, 0, 1.3, 1)).forEach((frames, i) => play(items[i], frames, { delay: 50 + i * 30, duration: 500 }));
    }
  }
}

/** Three typing dots before a question. A tap only skips them, so nothing unseen is pressed. Returns their time. */
function dots(scene, lead) {
  if (!lead || !scene.querySelector('.gd-lead')) return 0;
  const ms = 380, el = Object.assign(document.createElement('div'), { className: 'gd-dots' }), a = scene.getBoundingClientRect(), b = lead.getBoundingClientRect();
  el.setAttribute('aria-hidden', 'true');
  el.append(...[0, 1, 2].map((i) => { const dot = document.createElement('b'); play(dot, [{ transform: 'none' }, { transform: 'translateY(-5px)' }, { transform: 'none' }], { duration: 300, delay: i * 70 }); return dot; }));
  Object.assign(el.style, { left: `${b.left - a.left}px`, top: `${Math.min(b.bottom - a.top, a.height) - 44}px` });
  const over = () => { clearTimeout(timer); el.remove(); scene.removeEventListener('click', skip, true); };
  const skip = (e) => { e.preventDefault(); e.stopPropagation(); over(); scene.getAnimations({ subtree: true }).forEach((x) => { if (Number.isFinite(x.effect.getComputedTiming().endTime)) x.finish(); }); }; // an endless one can't finish
  const timer = setTimeout(over, ms);
  scene.addEventListener('click', skip, true);
  scene.append(el);
  return ms;
}

/** A held tile shows it. Not `:active`: that also marks the tile a scroll starts on. */
export function pressable(scene) {
  let timer = null, el = null, y = 0;
  const off = () => { clearTimeout(timer); el?.classList.remove('press'); el = null; };
  scene.addEventListener('pointerdown', (e) => { off(); const b = e.target.closest('.gd-pick, .gd-tool, .gd-bars button:not(:disabled), .btn'); if (!b || e.button) return; el = b; y = e.clientY; timer = setTimeout(() => el?.classList.add('press'), 90); });
  scene.addEventListener('pointermove', (e) => { if (el && Math.abs(e.clientY - y) > 6) off(); });
  for (const t of ['pointerup', 'pointercancel', 'pointerleave', 'contextmenu']) scene.addEventListener(t, off);
  scene.addEventListener('scroll', off, { passive: true, capture: true });
}

/** Shows the last tab, with no sliver of an older one. */
export function fitTabs(tabs) {
  const last = tabs.lastChild, box = tabs.getBoundingClientRect();
  tabs.scrollLeft = tabs.scrollWidth;
  const cut = [...tabs.children].map((t) => t.getBoundingClientRect()).find((r) => r.left < box.left - 1 && r.right > box.left - 5);
  if (cut && cut.right - box.left < 32) { last.style.minWidth = `${last.offsetWidth + cut.right - box.left + 4}px`; tabs.scrollLeft = tabs.scrollWidth; }
}
