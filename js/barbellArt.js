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
const HEIGHT = [176, 142, 112, 86, 64];
const THICK = [24, 20, 16, 12, 9];
const VIEW_W = 340, VIEW_H = 200, MID = 100, FIRST_X = 62, LAST_X = 318;
let seq = 0;

/**
 * createBarbell({ unit }) → { el, set(total, bar, { slam }), plates() }.
 * `set` diffs against what is shown: plates that stay keep their place, new ones slide on (or slam, for the PR celebration), removed ones slide off.
 */
export function createBarbell({ unit = 'lb' } = {}) {
  const id = 'bb' + ++seq;
  const labelOf = (w) => String(w);
  const gShaft = s('g', { class: 'bb-bar' },
    s('rect', { x: 0, y: MID - 5, width: VIEW_W, height: 10, rx: 3, fill: `url(#${id}-steel)` }),
    s('rect', { x: 40, y: MID - 8, width: VIEW_W - 40, height: 16, rx: 3, fill: `url(#${id}-steel)` }),
    s('rect', { x: 40, y: MID - 8, width: 6, height: 16, rx: 2, fill: '#64748b' }),
    s('rect', { x: 30, y: MID - 17, width: 12, height: 34, rx: 4, fill: `url(#${id}-steel)`, stroke: '#64748b', 'stroke-width': 1 }), // the collar of the bar
    s('rect', { x: VIEW_W - 8, y: MID - 8, width: 8, height: 16, rx: 3, fill: '#94a3b8' }),
    s('rect', { x: 0, y: MID - 5, width: VIEW_W, height: 2, fill: '#fff', opacity: 0.35 }));
  const gPlates = s('g', { class: 'bb-plates' });
  const svg = s('svg', { class: 'barbell', viewBox: `0 0 ${VIEW_W} ${VIEW_H}`, role: 'img', 'aria-label': 'Barbell' },
    s('defs', {},
      s('linearGradient', { id: `${id}-steel`, x1: 0, y1: 0, x2: 0, y2: 1 },
        s('stop', { offset: 0, 'stop-color': '#e2e8f0' }), s('stop', { offset: 0.5, 'stop-color': '#94a3b8' }), s('stop', { offset: 1, 'stop-color': '#64748b' }))),
    gShaft, gPlates);
  const el = h('div.barbell-art', svg);
  let shown = []; // [{ w, n, node }]
  let timers = [];

  function plateNode(w, n, x, thick, slam, delay) {
    const hgt = HEIGHT[n], y = MID - hgt / 2;
    const dark = n === 4;
    const g = s('g', { class: `bb-plate${slam ? ' slam' : ' in'}`, style: { '--d': `${delay}ms` } },
      s('rect', { x, y, width: thick, height: hgt, rx: Math.min(6, thick / 2), fill: PLATE_COLORS[n], stroke: 'rgba(0,0,0,.35)', 'stroke-width': 1 }),
      s('rect', { x: x + 2, y: y + 5, width: Math.max(2, thick * 0.22), height: hgt - 10, rx: 1.5, fill: '#fff', opacity: 0.28 }),
      s('text', {
        x: 0, y: 0, transform: `translate(${x + thick / 2 + 0.5} ${MID}) rotate(-90)`, 'text-anchor': 'middle', 'dominant-baseline': 'central',
        class: 'bb-num', fill: dark ? '#0f172a' : '#fff', 'font-size': Math.max(9, Math.min(15, thick - 3)),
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
