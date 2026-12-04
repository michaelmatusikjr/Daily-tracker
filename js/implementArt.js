// The active-workout illustrations for the other implements (#135), in the style of the barbell (barbellArt.js): steel with cylinder
// shading, coloured numbered weights, a soft shadow. Each returns the same small interface as createBarbell:
// { el, set(weight), destroy, plates() }. The barbell itself is drawn by barbellArt.js.
import { s, h } from './ui.js';
import { PLATE_COLORS } from './barbell.js';
import { createBarbell } from './barbellArt.js';

let seq = 0;
const W = 300, H = 240;

/** Weight → one of the plate colours (heavier = the first colours), judged in pounds so both units look alike. */
function tier(weight, unit) {
  const lb = unit === 'kg' ? weight * 2.2046 : weight;
  return lb >= 70 ? 0 : lb >= 45 ? 1 : lb >= 25 ? 2 : lb >= 12 ? 3 : 4;
}
const num = (v) => String(Number(Number(v).toFixed(2)));
const text = (x, y, label, size, dark = false, rot = 0) => s('text', {
  x: 0, y: 0, transform: `translate(${x} ${y})${rot ? ` rotate(${rot})` : ''}`, 'text-anchor': 'middle', 'dominant-baseline': 'central', class: 'bb-num',
  fill: dark ? '#0f172a' : '#fff', stroke: dark ? 'rgba(255,255,255,.55)' : 'rgba(0,0,0,.55)', 'stroke-width': 2.4, 'paint-order': 'stroke', 'font-size': size,
}, label);

function defs(id) {
  return s('defs', {},
    s('linearGradient', { id: `${id}-steel`, x1: 0, y1: 0, x2: 0, y2: 1 },
      s('stop', { offset: 0, 'stop-color': '#f1f5f9' }), s('stop', { offset: 0.3, 'stop-color': '#cbd5e1' }), s('stop', { offset: 0.55, 'stop-color': '#94a3b8' }), s('stop', { offset: 1, 'stop-color': '#475569' })),
    s('linearGradient', { id: `${id}-shade`, x1: 0, y1: 0, x2: 0, y2: 1 },
      s('stop', { offset: 0, 'stop-color': '#000', 'stop-opacity': 0.42 }), s('stop', { offset: 0.16, 'stop-color': '#000', 'stop-opacity': 0.06 }),
      s('stop', { offset: 0.34, 'stop-color': '#fff', 'stop-opacity': 0.3 }), s('stop', { offset: 0.5, 'stop-color': '#fff', 'stop-opacity': 0.08 }),
      s('stop', { offset: 1, 'stop-color': '#000', 'stop-opacity': 0.5 })),
    s('radialGradient', { id: `${id}-ball`, cx: 0.35, cy: 0.3, r: 0.85 },
      s('stop', { offset: 0, 'stop-color': '#fff', 'stop-opacity': 0.5 }), s('stop', { offset: 0.35, 'stop-color': '#fff', 'stop-opacity': 0.08 }), s('stop', { offset: 1, 'stop-color': '#000', 'stop-opacity': 0.55 })),
    s('pattern', { id: `${id}-knurl`, width: 5, height: 4, patternUnits: 'userSpaceOnUse' }, s('rect', { width: 2, height: 4, fill: '#0f172a', opacity: 0.35 })),
    s('filter', { id: `${id}-shadow`, x: '-20%', y: '-10%', width: '150%', height: '140%' }, s('feDropShadow', { dx: 3, dy: 5, stdDeviation: 4, 'flood-color': '#0f172a', 'flood-opacity': 0.35 })));
}

function shell(label, id, body) {
  const svg = s('svg', { class: 'barbell impl-art', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': label }, defs(id), body);
  return { svg, el: h('div.barbell-art.impl', svg) };
}

/** A pair of dumbbell heads on a knurled handle, side on. The heads grow and change colour with the weight; the number sits on each head. */
function dumbbell({ unit }) {
  const id = 'ia' + ++seq;
  const g = s('g', { filter: `url(#${id}-shadow)` });
  const { svg, el } = shell('Dumbbell', id, g);
  const set = (w) => {
    const n = tier(w, unit), color = PLATE_COLORS[n];
    const hh = 64 + Math.min(1, w / (unit === 'kg' ? 45 : 100)) * 70, tw = 40 + Math.min(1, w / (unit === 'kg' ? 45 : 100)) * 14; // head height / thickness
    const cy = 120;
    const head = (x) => s('g', {},
      s('rect', { x, y: cy - hh / 2, width: tw, height: hh, rx: 12, fill: color }),
      s('rect', { x, y: cy - hh / 2, width: tw, height: hh, rx: 12, fill: `url(#${id}-shade)` }),
      s('rect', { x: x + 4, y: cy - hh / 2 + 6, width: tw - 8, height: hh - 12, rx: 8, fill: 'none', stroke: '#000', 'stroke-opacity': 0.28, 'stroke-width': 1.3 }),
      s('rect', { x: x + 4, y: cy - hh / 2 + 10, width: 4, height: hh - 20, rx: 2, fill: '#fff', opacity: 0.38 }),
      s('rect', { x, y: cy - hh / 2, width: tw, height: hh, rx: 12, fill: 'none', stroke: 'rgba(0,0,0,.5)', 'stroke-width': 1 }),
      text(x + tw / 2 + 0.5, cy, num(w), Math.max(14, Math.min(22, tw - 12)), n === 4, -90));
    const hl = W / 2 - 60, hr = W / 2 + 60; // handle between the heads
    g.replaceChildren(
      s('rect', { x: hl - 6, y: cy - 7, width: hr - hl + 12, height: 14, rx: 5, fill: `url(#${id}-steel)` }),
      s('rect', { x: hl + 12, y: cy - 7, width: hr - hl - 24, height: 14, fill: `url(#${id}-knurl)`, opacity: 0.55 }),
      s('rect', { x: hl - 6, y: cy - 7, width: hr - hl + 12, height: 3, rx: 1.5, fill: '#fff', opacity: 0.5 }),
      head(hl - 6 - tw + 2), head(hr + 6 - 2));
    svg.setAttribute('aria-label', `Dumbbell, ${num(w)} ${unit === 'kg' ? 'kg' : 'lb'}`);
  };
  return { el, set, destroy() {}, plates: () => [] };
}

/** A kettlebell, front on: a round bell with a thick handle; the bell grows and changes colour with the weight, the number on its face. */
function kettlebell({ unit }) {
  const id = 'ia' + ++seq;
  const g = s('g', { filter: `url(#${id}-shadow)` });
  const { svg, el } = shell('Kettlebell', id, g);
  const set = (w) => {
    const n = tier(w, unit), color = PLATE_COLORS[n];
    const k = Math.min(1, w / (unit === 'kg' ? 40 : 90));
    const r = 56 + k * 22, cx = W / 2, cy = 212 - r;
    const hw = r * 0.58, hy = cy - r * 0.62, ht = cy - r * 1.78; // the handle: an arch from the bell's shoulders
    const handle = `M ${cx - hw} ${hy} C ${cx - hw} ${ht}, ${cx + hw} ${ht}, ${cx + hw} ${hy}`;
    g.replaceChildren(
      s('ellipse', { cx, cy: cy + r + 1, rx: r * 0.8, ry: 7, fill: '#0f172a', opacity: 0.2 }), // the floor shadow
      s('path', { d: handle, fill: 'none', stroke: '#0f172a', 'stroke-width': 17, 'stroke-linecap': 'round', opacity: 0.5 }),
      s('path', { d: handle, fill: 'none', stroke: `url(#${id}-steel)`, 'stroke-width': 14, 'stroke-linecap': 'round' }),
      s('circle', { cx, cy, r, fill: color }),
      s('circle', { cx, cy, r, fill: `url(#${id}-ball)` }),
      s('circle', { cx, cy, r, fill: 'none', stroke: 'rgba(0,0,0,.5)', 'stroke-width': 1 }),
      s('circle', { cx, cy: cy + 2, r: r * 0.62, fill: 'none', stroke: '#000', 'stroke-opacity': 0.2, 'stroke-width': 1.5 }),
      text(cx, cy + 4, num(w), r > 66 ? 34 : 28, n === 4));
    svg.setAttribute('aria-label', `Kettlebell, ${num(w)} ${unit === 'kg' ? 'kg' : 'lb'}`);
  };
  return { el, set, destroy() {}, plates: () => [] };
}

/** A person in a push-up position (side view). Added weight, if any, is a vest with its number on it. */
function bodyweight({ unit }) {
  const id = 'ia' + ++seq;
  const g = s('g', { filter: `url(#${id}-shadow)` });
  const { svg, el } = shell('Bodyweight exercise', id, g);
  const set = (w) => {
    const limb = (d, width) => [
      s('path', { d, fill: 'none', stroke: '#0f172a', 'stroke-width': width + 2, 'stroke-linecap': 'round', opacity: 0.4 }),
      s('path', { d, fill: 'none', stroke: 'var(--accent, #6366f1)', 'stroke-width': width, 'stroke-linecap': 'round' }),
      s('path', { d, fill: 'none', stroke: `url(#${id}-shade)`, 'stroke-width': width, 'stroke-linecap': 'round' })];
    const floor = 190;
    const added = w > 0;
    const x1 = 70, y1 = floor - 16, x2 = 222, y2 = floor - 78; // feet to shoulders: one straight plank line
    const ang = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
    const mx = (x1 + x2) / 2 + 6, my = (y1 + y2) / 2;
    const tier4 = tier(w, unit) === 4;
    g.replaceChildren(
      s('rect', { x: 14, y: floor, width: W - 28, height: 10, rx: 5, fill: `url(#${id}-steel)` }), // the floor
      s('rect', { x: 14, y: floor, width: W - 28, height: 3, rx: 1.5, fill: '#fff', opacity: 0.5 }),
      s('rect', { x: x1 - 14, y: floor - 12, width: 24, height: 12, rx: 6, fill: '#334155' }), // the toes
      ...limb(`M ${x2} ${y2} L ${x2 + 6} ${floor - 6}`, 15), // the arm
      ...limb(`M ${x1} ${y1} L ${x2} ${y2}`, 28), // legs and torso
      s('circle', { cx: x2 + 30, cy: y2 - 12, r: 16, fill: '#f2c9a0' }), s('circle', { cx: x2 + 30, cy: y2 - 12, r: 16, fill: `url(#${id}-ball)` }), // the head
      added ? s('g', { transform: `translate(${mx} ${my}) rotate(${ang})` },
        s('rect', { x: -34, y: -19, width: 68, height: 38, rx: 10, fill: PLATE_COLORS[tier(w, unit)] }), s('rect', { x: -34, y: -19, width: 68, height: 38, rx: 10, fill: `url(#${id}-shade)` }),
        s('rect', { x: -34, y: -19, width: 68, height: 38, rx: 10, fill: 'none', stroke: 'rgba(0,0,0,.5)', 'stroke-width': 1 }), text(0, 1, `+${num(w)}`, 20, tier4)) : null);
    svg.setAttribute('aria-label', added ? `Bodyweight exercise with ${num(w)} ${unit === 'kg' ? 'kg' : 'lb'} added` : 'Bodyweight exercise');
  };
  return { el, set, destroy() {}, plates: () => [] };
}

/** A cable / weight-stack machine: the stack with its pin at the selected slab, the cable over a pulley down to a handle. */
function machine({ unit }) {
  const id = 'ia' + ++seq;
  const g = s('g', { filter: `url(#${id}-shadow)` });
  const { svg, el } = shell('Machine or cable', id, g);
  const SLABS = 10;
  const set = (w) => {
    const pin = Math.max(0, Math.min(SLABS - 1, Math.round((w / (unit === 'kg' ? 90 : 200)) * (SLABS - 1))));
    const n = tier(w, unit);
    const x0 = 78, sw = 96, sh = 15, top = 66;
    const lift = 14; // the slabs above the pin are lifted while working
    const slabs = Array.from({ length: SLABS }, (_, i) => {
      const y = top + i * (sh + 2) - (i <= pin ? lift : 0);
      const sel = i === pin;
      return s('g', {},
        s('rect', { x: x0, y, width: sw, height: sh, rx: 4, fill: i <= pin ? PLATE_COLORS[n] : '#64748b' }),
        s('rect', { x: x0, y, width: sw, height: sh, rx: 4, fill: `url(#${id}-shade)` }),
        s('rect', { x: x0, y, width: sw, height: sh, rx: 4, fill: 'none', stroke: 'rgba(0,0,0,.45)', 'stroke-width': 1 }),
        sel ? s('rect', { x: x0 + sw - 6, y: y + sh / 2 - 3, width: 24, height: 6, rx: 3, fill: `url(#${id}-steel)`, stroke: '#475569', 'stroke-width': 0.8 }) : null); // the selector pin
    });
    const px = x0 + sw / 2, pulleyY = 36;
    const bottom = top + SLABS * (sh + 2);
    g.replaceChildren(
      s('rect', { x: x0 - 14, y: pulleyY - 4, width: 8, height: bottom - pulleyY + 24, rx: 4, fill: `url(#${id}-steel)` }), // the guide rods
      s('rect', { x: x0 + sw + 6, y: pulleyY - 4, width: 8, height: bottom - pulleyY + 24, rx: 4, fill: `url(#${id}-steel)` }),
      s('rect', { x: x0 - 22, y: bottom + 16, width: sw + 44, height: 10, rx: 4, fill: `url(#${id}-steel)` }),
      s('rect', { x: x0 - 14, y: pulleyY - 8, width: sw + 28, height: 8, rx: 4, fill: `url(#${id}-steel)` }),
      ...slabs,
      s('line', { x1: px, y1: pulleyY, x2: px, y2: top - lift, stroke: '#0f172a', 'stroke-width': 3, opacity: 0.7 }), // the cable down to the stack
      s('circle', { cx: px, cy: pulleyY - 4, r: 11, fill: `url(#${id}-steel)`, stroke: '#475569', 'stroke-width': 1.2 }), s('circle', { cx: px, cy: pulleyY - 4, r: 3.5, fill: '#475569' }),
      s('path', { d: `M ${px + 11} ${pulleyY - 4} C ${px + 70} ${pulleyY - 4}, ${px + 94} ${pulleyY + 40}, ${px + 96} 150`, fill: 'none', stroke: '#0f172a', 'stroke-width': 3, opacity: 0.7 }), // over the pulley to the handle
      s('rect', { x: px + 82, y: 150, width: 28, height: 10, rx: 5, fill: `url(#${id}-steel)`, stroke: '#475569', 'stroke-width': 1 }),
      s('rect', { x: px + 88, y: 146, width: 4, height: 18, rx: 2, fill: '#475569' }), s('rect', { x: px + 100, y: 146, width: 4, height: 18, rx: 2, fill: '#475569' }),
      s('rect', { x: x0 + sw + 40, y: top - 10, width: 46, height: 28, rx: 8, fill: '#0f172a', opacity: 0.85 }), // the weight readout
      s('text', { x: x0 + sw + 63, y: top + 4, 'text-anchor': 'middle', 'dominant-baseline': 'central', fill: '#fff', 'font-size': 18, 'font-weight': 800, class: 'bb-num' }, num(w)));
    svg.setAttribute('aria-label', `Machine or cable, ${num(w)} ${unit === 'kg' ? 'kg' : 'lb'}`);
  };
  return { el, set, destroy() {}, plates: () => [] };
}

/**
 * createImplementArt(implement, { unit }) → { el, set(weight, bar), destroy, plates() }. The barbell is the plate illustration; the others
 * redraw for the weight (`bar` is only used by the barbell).
 */
export function createImplementArt(implement, { unit = 'lb' } = {}) {
  if (implement === 'dumbbell') return dumbbell({ unit });
  if (implement === 'kettlebell') return kettlebell({ unit });
  if (implement === 'bodyweight') return bodyweight({ unit });
  if (implement === 'machine') return machine({ unit });
  return createBarbell({ unit });
}
