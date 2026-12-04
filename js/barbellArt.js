// The barbell illustration (#119, #116): one end of the bar with coloured, numbered plates that slide on and off as the weight
// changes. Used by the full-screen workout and by the PR celebration. Plate maths lives in barbell.js (pure).
import { s, h } from './ui.js';
import { platesPerSide, PLATE_COLORS, UNITS, barOptions } from './barbell.js';
import { getActiveProfile } from './store.js';

// Which bar an exercise uses (45 or 35 lb; 20 or 15 kg), remembered per exercise on this device (not synced).
const barKey = () => 'dailyTracker:bar:' + (getActiveProfile()?.id || '');
export function getBarPref(exerciseId, unit) {
  const [heavy, light] = barOptions(unit);
  try { const v = JSON.parse(localStorage.getItem(barKey()) || '{}')[exerciseId]; return v === light ? light : heavy; } catch { return heavy; }
}
export function setBarPref(exerciseId, bar) {
  try { const m = JSON.parse(localStorage.getItem(barKey()) || '{}'); m[exerciseId] = bar; localStorage.setItem(barKey(), JSON.stringify(m)); } catch { /* per-device convenience only */ }
}

// Plate size (index = position in the unit's plate list, heaviest first): face height and thickness in SVG units.
const HEIGHT = [212, 170, 132, 100, 72];
const THICK = [26, 21, 17, 13, 10];
// #134: the sleeve ends just past the last plate slot (shorter than before) and finishes in a clean, rounded tip.
const VIEW_X = 20, VIEW_W = 316, VIEW_H = 240, MID = 120, FIRST_X = 62, LAST_X = 292;
let seq = 0;

/**
 * createBarbell({ unit }) → { el, set(total, bar, { slam }), plates() }.
 * `set` diffs against what is shown: plates that stay keep their place, new ones slide on (or slam, for the PR celebration), removed ones slide off.
 */
export function createBarbell({ unit = 'lb' } = {}) {
  const id = 'bb' + ++seq;
  const labelOf = (w) => String(w);
  const steel = `url(#${id}-steel)`;
  // The sleeve ends a short way past the last plate (#134) and finishes in a clean, rounded tip; `setEnd` moves that end as plates come and go.
  const sleeve = [s('rect', { x: 40, y: MID - 10, height: 20, fill: steel }), s('rect', { x: 40, y: MID - 10, height: 3, fill: '#fff', opacity: 0.55 }), s('rect', { x: 40, y: MID + 7, height: 3, fill: '#0f172a', opacity: 0.25 })];
  const tip = s('g', { class: 'bb-tip' },
    s('rect', { x: -4, y: MID - 7.5, width: 18, height: 15, rx: 5, fill: steel }), // a narrower, rounded end
    s('rect', { x: -4, y: MID - 7.5, width: 18, height: 3, rx: 1.5, fill: '#fff', opacity: 0.5 }),
    s('rect', { x: -4, y: MID - 7.5, width: 18, height: 15, rx: 5, fill: 'none', stroke: '#475569', 'stroke-opacity': 0.55, 'stroke-width': 1 }),
    s('rect', { x: -5, y: MID - 10, width: 2, height: 20, fill: '#0f172a', opacity: 0.3 })); // the step down from the sleeve
  const setEnd = (end) => { sleeve.forEach((r) => r.setAttribute('width', String(end - 40 - 6))); tip.setAttribute('transform', `translate(${end - 14} 0)`); };
  setEnd(FIRST_X + 5 * (THICK[0] + 2) + (THICK[0] + 2) / 2);
  const gShaft = s('g', { class: 'bb-bar' },
    s('rect', { x: 0, y: MID - 6, width: 48, height: 12, rx: 4, fill: steel }), // the bar's grip, left of the sleeve
    s('rect', { x: 0, y: MID - 6, width: 48, height: 12, rx: 4, fill: `url(#${id}-knurl)`, opacity: 0.5 }),
    ...sleeve, tip,
    s('rect', { x: 36, y: MID - 17, width: 12, height: 34, rx: 4, fill: steel, stroke: '#64748b', 'stroke-width': 1 }), // the fixed stop where the plates rest
    s('rect', { x: 38, y: MID - 17, width: 2.5, height: 34, fill: '#fff', opacity: 0.5 }),
    s('rect', { x: 44, y: MID - 17, width: 2, height: 34, fill: '#0f172a', opacity: 0.25 }));
  const gPlates = s('g', { class: 'bb-plates', filter: `url(#${id}-shadow)` });
  const svg = s('svg', { class: 'barbell', viewBox: `${VIEW_X} 0 ${VIEW_W - VIEW_X} ${VIEW_H}`, role: 'img', 'aria-label': 'Barbell' },
    s('defs', {},
      s('linearGradient', { id: `${id}-steel`, x1: 0, y1: 0, x2: 0, y2: 1 },
        s('stop', { offset: 0, 'stop-color': '#f1f5f9' }), s('stop', { offset: 0.3, 'stop-color': '#cbd5e1' }), s('stop', { offset: 0.55, 'stop-color': '#94a3b8' }), s('stop', { offset: 1, 'stop-color': '#475569' })),
      s('linearGradient', { id: `${id}-shade`, x1: 0, y1: 0, x2: 0, y2: 1 }, // cylinder shading laid over each plate's colour
        s('stop', { offset: 0, 'stop-color': '#000', 'stop-opacity': 0.42 }), s('stop', { offset: 0.16, 'stop-color': '#000', 'stop-opacity': 0.06 }),
        s('stop', { offset: 0.34, 'stop-color': '#fff', 'stop-opacity': 0.3 }), s('stop', { offset: 0.5, 'stop-color': '#fff', 'stop-opacity': 0.08 }),
        s('stop', { offset: 1, 'stop-color': '#000', 'stop-opacity': 0.5 })),
      s('pattern', { id: `${id}-knurl`, width: 5, height: 4, patternUnits: 'userSpaceOnUse' }, s('rect', { width: 2, height: 4, fill: '#0f172a', opacity: 0.35 })),
      s('filter', { id: `${id}-shadow`, x: '-20%', y: '-10%', width: '150%', height: '130%' }, s('feDropShadow', { dx: 3, dy: 5, stdDeviation: 4, 'flood-color': '#0f172a', 'flood-opacity': 0.35 }))),
    gShaft, gPlates);
  const el = h('div.barbell-art', svg);
  let shown = []; // [{ w, n, node }]
  let timers = [];

  function plateNode(w, n, x, thick, slam, delay) {
    const hgt = HEIGHT[n], y = MID - hgt / 2;
    const dark = n === 4;
    const rim = Math.max(2, Math.min(5, thick * 0.2));
    const g = s('g', { class: `bb-plate${slam ? ' slam' : ' in'}`, style: { '--d': `${delay}ms` } },
      s('rect', { x, y, width: thick, height: hgt, rx: Math.min(7, thick / 2), fill: PLATE_COLORS[n] }),
      s('rect', { x, y, width: thick, height: hgt, rx: Math.min(7, thick / 2), fill: `url(#${id}-shade)` }),
      s('rect', { x: x + rim, y: y + rim + 2, width: Math.max(1, thick - rim * 2), height: hgt - rim * 2 - 4, rx: Math.min(4, thick / 3), fill: 'none', stroke: '#000', 'stroke-opacity': 0.28, 'stroke-width': 1.2 }), // the raised rim
      s('rect', { x: x + 1.5, y: y + 6, width: Math.max(1.5, thick * 0.16), height: hgt - 12, rx: 1.5, fill: '#fff', opacity: 0.38 }),
      s('rect', { x, y, width: thick, height: hgt, rx: Math.min(7, thick / 2), fill: 'none', stroke: 'rgba(0,0,0,.5)', 'stroke-width': 1 }),
      s('text', {
        x: 0, y: 0, transform: `translate(${x + thick / 2 + 0.5} ${MID}) rotate(-90)`, 'text-anchor': 'middle', 'dominant-baseline': 'central',
        class: 'bb-num', fill: dark ? '#0f172a' : '#fff', stroke: dark ? 'rgba(255,255,255,.55)' : 'rgba(0,0,0,.55)', 'stroke-width': 2.2, 'paint-order': 'stroke',
        'font-size': Math.max(11, Math.min(19, thick - 2)),
      }, labelOf(w)));
    return g;
  }

  function layout(list) {
    // Shrink the plates when many are loaded so they always fit on the sleeve.
    const total = list.reduce((a, p) => a + THICK[p.n] + 2, 0);
    const k = total > LAST_X - FIRST_X ? (LAST_X - FIRST_X) / total : 1;
    let x = FIRST_X;
    return list.map((p) => { const thick = Math.max(5, Math.round(THICK[p.n] * k)); const at = x; x += thick + 2 * k; return { at, thick }; });
  }

  function set(total, bar, { slam = false, stagger = 0 } = {}) {
    const { plates } = platesPerSide(total, bar, unit);
    const next = plates.map((p) => ({ w: p.w, n: p.n }));
    let keep = 0;
    while (keep < shown.length && keep < next.length && shown[keep].w === next[keep].w && !slam) keep++;
    const pos = layout(next);
    // A fixed length: room for 5 plates of 45 (thickness + gap) and half a plate extra; longer only when more plates are loaded.
    setEnd(Math.min(VIEW_W, Math.max(FIRST_X + 5 * (THICK[0] + 2) + (THICK[0] + 2) / 2, (next.length ? pos[next.length - 1].at + pos[next.length - 1].thick : FIRST_X) + (THICK[0] + 2) / 2)));
    // Everything after the common prefix leaves, then the new plates come in. A shrinking stack (k < 1) re-lays the kept plates too.
    for (const old of shown.slice(keep)) { old.node.classList.remove('in', 'slam'); old.node.classList.add('out'); const node = old.node; timers.push(setTimeout(() => node.remove(), 280)); }
    shown = shown.slice(0, keep);
    shown.forEach((p, i) => { p.node.setAttribute('transform', `translate(${pos[i].at - (p.at ?? pos[i].at)} 0)`); });
    next.slice(keep).forEach((p, j) => {
      const i = keep + j;
      const node = plateNode(p.w, p.n, pos[i].at, pos[i].thick, slam, slam ? stagger * j : 0);
      gPlates.append(node);
      shown.push({ ...p, node, at: pos[i].at });
    });
    const desc = next.length ? `${total} ${unit === 'kg' ? 'kg' : 'lb'} on a ${bar} ${unit === 'kg' ? 'kg' : 'lb'} bar: plates ${next.map((p) => p.w).join(', ')} each side` : `Empty ${bar} ${unit === 'kg' ? 'kg' : 'lb'} bar`;
    svg.setAttribute('aria-label', desc);
    el.dataset.plates = next.map((p) => p.w).join(',');
    return next;
  }
  const destroy = () => { timers.forEach(clearTimeout); timers = []; };
  return { el, set, destroy, plates: () => shown.map((p) => p.w) };
}

export { UNITS };
