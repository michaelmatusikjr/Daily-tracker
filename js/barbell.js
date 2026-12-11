// Barbell maths, pure: plates per side and the warm-up plan (rules: docs/logic-rules.md › Barbell).

export const UNITS = {
  lb: { bars: [45, 35], plates: [45, 25, 10, 5, 2.5], step: 5, maxJump: 90, deadliftStart: { 45: 135, 35: 105 } },
  kg: { bars: [20, 15], plates: [20, 10, 5, 2.5, 1.25], step: 2.5, maxJump: 40, deadliftStart: { 20: 60, 15: 47.5 } },
};
export const PLATE_COLORS = ['#2563eb', '#16a34a', '#eab308', '#ef4444', '#94a3b8'];

const unitOf = (unit) => UNITS[unit === 'kg' ? 'kg' : 'lb'];
export const stepFor = (unit) => unitOf(unit).step;
export const barOptions = (unit) => unitOf(unit).bars;
export const isDeadlift = (name) => /deadlift/i.test(String(name || ''));
export const roundStep = (v, unit) => { const st = stepFor(unit); return Math.round(v / st + 1e-9) * st; };

export function platesPerSide(total, bar, unit) {
  const plates = unitOf(unit).plates;
  let left = Math.max(0, (total - bar) / 2);
  const out = [];
  plates.forEach((w, n) => {
    while (left + 1e-9 >= w) { out.push({ w, n, color: PLATE_COLORS[n] }); left -= w; }
  });
  return { plates: out, rest: Math.round(left * 1000) / 1000 };
}

/** Warm-ups lean to bigger plates (#136): the fewest plates per side within ±10 lb (±5 kg); sets stay a step apart. */
function preferBigPlates(w, { bar, unit }) {
  const u = unitOf(unit);
  const step = u.step, win = unit === 'kg' ? 5 : 10;
  const out = [...w];
  for (let i = 2; i < w.length - 1; i++) {
    const lo = out[i - 1] + step, hi = w[i + 1] - step;
    let best = null;
    for (let c = w[i] - win; c <= w[i] + win + 1e-9; c += step) {
      if (c < lo - 1e-9 || c > hi + 1e-9 || c - out[i - 1] > u.maxJump + 1e-9 || w[i + 1] - c > u.maxJump + 1e-9) continue;
      const n = platesPerSide(c, bar, unit).plates.length;
      const cand = { c, n, d: Math.abs(c - w[i]) };
      if (!best || n < best.n || (n === best.n && (cand.d < best.d - 1e-9 || (Math.abs(cand.d - best.d) < 1e-9 && c < best.c)))) best = cand;
    }
    if (best) out[i] = best.c;
  }
  const good = out.every((x, i) => (i < 2 || x - out[i - 1] >= step - 1e-9) && (i < 1 || x - out[i - 1] <= u.maxJump + 1e-9));
  return good ? out : w;
}

export function warmupPlan(work, { bar, unit = 'lb', deadlift = false } = {}) {
  const u = unitOf(unit);
  const b = bar ?? u.bars[0];
  const step = u.step;
  if (!(work > b)) return [];
  const dlStart = u.deadliftStart[b] ?? u.deadliftStart[u.bars[0]];
  const start = deadlift && work > dlStart ? dlStart : b;
  const gap = work - start;
  if (gap < step - 1e-9) return [{ weight: start, reps: 5 }, { weight: start, reps: 5 }];
  if (gap / u.maxJump > 50) return []; // an absurd weight: no plan (and no runaway list)
  let k = Math.max(0, Math.min(3, Math.floor(gap / step + 1e-9) - 1));
  const needed = Math.max(k, Math.ceil(gap / u.maxJump) - 1);
  const build = (n) => {
    const w = [start, start];
    for (let j = 1; j <= n; j++) w.push(roundStep(start + (gap * j) / (n + 1), unit));
    w.push(work);
    return w;
  };
  const ok = (w) => w.every((x, i) => i < 2 || (x - w[i - 1] >= step - 1e-9)) && w.every((x, i) => i < 1 || x - w[i - 1] <= u.maxJump + 1e-9);
  k = Math.max(k, needed);
  let built = build(k);
  for (let n = k; n < k + 40 && !ok(built); n++) built = build(n + 1);
  if (!ok(built)) {
    for (let n = k; n >= 0; n--) { built = build(n); if (ok(built)) break; }
  }
  built = preferBigPlates(built, { bar: b, unit });
  const warm = built.slice(0, -1);
  const count = warm.length;
  return warm.map((weight, i) => {
    const fromEnd = count - 1 - i;
    let reps = 5;
    if (count >= 5) reps = fromEnd === 0 ? 2 : fromEnd === 1 ? 4 : 5;
    else if (count === 4) reps = fromEnd === 0 ? 3 : 5;
    return { weight, reps };
  });
}

/** Warm-ups for implements without a plan of their own (#135): about 50% and 75% of the work weight. */
export function extraWarmups(work, unit = 'lb') {
  const step = stepFor(unit);
  const floorStep = (v) => Math.floor(v / step + 1e-9) * step;
  const light = unit === 'kg' ? 10 : 20;
  const lo = floorStep(work * 0.5), hi = floorStep(work * 0.75);
  const ok = (w) => w >= step - 1e-9 && w < work - 1e-9;
  const out = [];
  if (ok(lo)) out.push({ weight: lo, reps: 5 });
  if (work > light && ok(hi) && hi > lo + 1e-9) out.push({ weight: hi, reps: out.length ? 3 : 5 });
  return out;
}
