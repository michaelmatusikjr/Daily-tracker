// Quick taps: each one counts.
// Browsers drop a tap during a redraw or with two thumbs down, and a list that moved puts another button there.

const AIM_MS = 450; // a tap this soon after another was aimed at the screen before it
const NEW_MS = 300; // sooner, nobody has seen a button that just appeared
const NEAR = 40, SLOP = 10, HOLD_MS = 500, SAME_MS = 700;
const CONTROL = 'button, a[href], input, textarea, select, summary, label, [role="button"], [role="checkbox"], [role="switch"], [role="tab"]';
const LEAVING = '.closing, .takeover.leaving, .arc-root:not(.show)', OVER = `${LEAVING}, .gd-cheer`;

const touches = new Map();
let shots = []; // the controls just before each recent tap
let last = null;

const controlOf = (n) => (n?.nodeType === 1 ? n : n?.parentElement)?.closest(CONTROL) || null;
const counts = /\d+ of \d+|\d+\/\d+|\b\d+ times?\b/g;
/** Survives a redraw; differs on another screen or card. */
function keyOf(el) {
  if (el.dataset.fk) return el.dataset.fk;
  const place = el.closest('[data-at]')?.dataset.at || el.closest('.sheet')?.getAttribute('aria-labelledby') || el.closest('.toast')?.textContent || el.closest('.onboarding')?.querySelector('h1, h2')?.textContent || (el.closest('.main') ? location.hash : '');
  const item = el.closest('[data-id], [data-key]'), name = el.getAttribute('aria-label') || (el.querySelector(':scope > span') || el).textContent;
  return [el.tagName, el.id, place, item?.dataset.id || item?.dataset.key, name.trim().slice(0, 80).replace(counts, '#')].join('|');
}
function record(el, all = [...document.querySelectorAll(CONTROL)]) {
  const key = keyOf(el), same = all.filter((x) => keyOf(x) === key);
  return { el, key, n: same.indexOf(el), of: same.length };
}
function now(rec) {
  const same = [...document.querySelectorAll(CONTROL)].filter((x) => keyOf(x) === rec.key && !x.closest(OVER));
  if (same.length === rec.of) return same[rec.n];
  return same[shots.some((s) => s.tapped.key === rec.key && s.tapped.n < rec.n) ? rec.n - 1 : rec.n] || null;
}
const seenAt = (x, y) => document.elementsFromPoint(x, y).find((n) => !n.closest(OVER)) || null;
function reachable(el, x = null, y = null) {
  const r = el.getBoundingClientRect();
  return r.width > 0 && (controlOf(seenAt(r.left + r.width / 2, r.top + r.height / 2)) === el || (x !== null && controlOf(seenAt(x, y)) === el));
}

function remember(el, at) {
  const all = [...document.querySelectorAll(CONTROL)], boxes = [];
  for (const x of all) {
    const r = x.getBoundingClientRect();
    if (r.width && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth && reachable(x)) boxes.push({ x, r });
  }
  const keys = new Map(all.map((x) => [x, keyOf(x)])), nth = (x) => { const same = all.filter((y) => keys.get(y) === keys.get(x)); return { el: x, key: keys.get(x), n: same.indexOf(x), of: same.length }; };
  shots = [...shots.slice(-5), { at, from: at, tapped: nth(el), boxes: boxes.map((b) => ({ r: b.r, rec: nth(b.x) })) }];
}
/** Null: nothing was there. Undefined: no recent tap. */
function aimedAt(x, y, at) {
  const shot = shots.find((s) => s.at > at - AIM_MS);
  if (!shot) return undefined;
  const hit = shot.boxes.filter(({ r }) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom).sort((a, b) => a.r.width * a.r.height - b.r.width * b.r.height)[0];
  return hit ? hit.rec : null;
}

function press(el, at) {
  remember(el, at);
  if (el.matches('textarea, select, input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"])')) el.focus(); else el.click();
}
/** A control to press, null to do nothing, or undefined to leave it to the browser. */
function instead(t) {
  const { x, y, at } = t, aimed = aimedAt(x, y, at), under = controlOf(seenAt(x, y));
  let cheered = false;
  if (aimed !== undefined) {
    const here = under && record(under), again = aimed && shots.some((s) => s.at > at - AIM_MS && s.tapped.key === aimed.key && s.tapped.n === aimed.n);
    if ((aimed || here) && !(aimed && here && here.key === aimed.key && here.n === aimed.n)) {
      const moved = aimed && !again && now(aimed), near = Math.hypot(x - last.x, y - last.y) < NEAR;
      if (moved && reachable(moved)) return moved;
      if (near) { const s = shots.at(-1); if (at - s.from < SAME_MS) s.at = at; }
      if (near || at - last.at < NEW_MS) return null;
    } else cheered = aimed && !again && !!document.elementFromPoint(x, y)?.closest('.gd-cheer');
  }
  if (t.target.isConnected && !t.leaving && !t.shared && !cheered) return undefined;
  const el = cheered ? under : t.control && now(t.control);
  return el && reachable(el, x, y) ? el : null;
}

function down(e) {
  const on = new Set([...e.touches].map((f) => f.identifier));
  for (const id of touches.keys()) if (!on.has(id)) touches.delete(id);
  for (const f of e.changedTouches) {
    const x = f.clientX, y = f.clientY, leaving = !!f.target.closest?.(LEAVING), control = controlOf(leaving ? seenAt(x, y) : f.target);
    touches.set(f.identifier, { x, y, at: e.timeStamp, target: f.target, leaving, control: control && record(control), shared: false });
    // Once a redraw takes the target out, only the target itself hears the finger lift.
    f.target.addEventListener('touchend', up, { passive: false });
    f.target.addEventListener('touchcancel', off);
  }
  if (touches.size > 1) for (const t of touches.values()) t.shared = true;
}
function lift(f) {
  const t = touches.get(f.identifier);
  touches.delete(f.identifier);
  if (t && ![...touches.values()].some((o) => o.target === t.target)) { t.target.removeEventListener('touchend', up); t.target.removeEventListener('touchcancel', off); }
  return t;
}
function off(e) { for (const f of e.changedTouches) lift(f); }
function up(e) {
  for (const f of e.changedTouches) {
    const t = lift(f);
    if (!t) continue;
    // Its row would wait for the finger and open its menu.
    if (!t.target.isConnected) t.target.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerType: 'touch', isPrimary: true }));
    if (Math.hypot(f.clientX - t.x, f.clientY - t.y) > SLOP || e.timeStamp - t.at >= HOLD_MS || e.defaultPrevented || !e.cancelable) continue;
    const el = instead(t);
    if (el === undefined) { const c = controlOf(t.target); if (c) remember(c, e.timeStamp); }
    else { e.preventDefault(); if (el) press(el, e.timeStamp); }
    last = { x: t.x, y: t.y, at: e.timeStamp };
  }
}

export function initTaps() {
  document.addEventListener('touchstart', down, { capture: true, passive: true });
  document.addEventListener('touchend', up, { capture: true, passive: false });
  document.addEventListener('touchcancel', off, true);
}
