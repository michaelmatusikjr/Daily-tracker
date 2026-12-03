// Barbell maths (#119), pure functions: plates per side and the warm-up plan.
// Pounds: bar 45 (or 35), plates 45 · 25 · 10 · 5 · 2.5, steps of 5, warm-up jumps up to 90.
// Kilograms: bar 20 (or 15), plates 20 · 10 · 5 · 2.5 · 1.25, steps of 2.5, jumps up to 40.

export const UNITS = {
  lb: { bars: [45, 35], plates: [45, 25, 10, 5, 2.5], step: 5, maxJump: 90, deadliftStart: { 45: 135, 35: 105 } },
  kg: { bars: [20, 15], plates: [20, 10, 5, 2.5, 1.25], step: 2.5, maxJump: 40, deadliftStart: { 20: 60, 15: 47.5 } },
};
/** Plate colours, heaviest first (the same for both units). */
export const PLATE_COLORS = ['#2563eb', '#16a34a', '#eab308', '#ef4444', '#94a3b8'];

const unitOf = (unit) => UNITS[unit === 'kg' ? 'kg' : 'lb'];
export const stepFor = (unit) => unitOf(unit).step;
export const barOptions = (unit) => unitOf(unit).bars;
export const isDeadlift = (name) => /deadlift/i.test(String(name || ''));
/** Round to the unit's step (halves go up: 92.5 → 95). */
export const roundStep = (v, unit) => { const st = stepFor(unit); return Math.round(v / st + 1e-9) * st; };

/**
 * Plates for one side of the bar, heaviest first: [{ w, color, n }] (n = index into the unit's plate list, for the colour).
 * `rest` is what the plates cannot make up (a weight that isn't a multiple of the smallest plate × 2).
 */
export function platesPerSide(total, bar, unit) {
  const plates = unitOf(unit).plates;
  let left = Math.max(0, (total - bar) / 2);
  const out = [];
  plates.forEach((w, n) => {
    while (left + 1e-9 >= w) { out.push({ w, n, color: PLATE_COLORS[n] }); left -= w; }
  });
  return { plates: out, rest: Math.round(left * 1000) / 1000 };
}

/**
 * #136: the warm-ups after the two start sets lean to bigger plates. For each one, the weights within ±10 lb (±5 kg) of the calculated one
 * are considered and the one needing the fewest plates per side wins (ties: the closer to the calculated weight, then the lighter). Every set
 * stays at least one step above the already-chosen previous set and one step below the next calculated set (the work weight for the last),
 * and within the biggest jump. When nothing qualifies, or the result would break a rule, the calculated weights stay. Work sets never change.
 * `w` = [start, start, ...warm-ups, work].
 */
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

/**
 * The warm-up sets before the work weight: [{ weight, reps }].
 * Rules (BACKLOG #119): the first two warm-ups are the bar (a deadlift starts at 135 on the 45 bar / 105 on the 35 bar; if the work
 * weight isn't above that, at the bar). Then, aiming for 5 warm-ups in all, 3 steps as even as possible (rounded to the unit's step)
 * up to the work weight (then leaning to bigger plates, #136); fewer when the gap is too small for rises of a full step, more only when the biggest jump (90 lb / 40 kg)
 * needs it. Reps: 5 warm-ups or more → the last 2 reps, the one before 4, the rest 5; exactly 4 → the last 3, the rest 5; fewer → all 5.
 */
export function warmupPlan(work, { bar, unit = 'lb', deadlift = false } = {}) {
  const u = unitOf(unit);
  const b = bar ?? u.bars[0];
  const step = u.step;
  if (!(work > b)) return []; // lifting the bar itself needs no warm-up
  const dlStart = u.deadliftStart[b] ?? u.deadliftStart[u.bars[0]];
  const start = deadlift && work > dlStart ? dlStart : b;
  const gap = work - start;
  if (gap < step - 1e-9) return [{ weight: start, reps: 5 }, { weight: start, reps: 5 }]; // less than one step to the work weight: just the two start sets
  // How many steps between the second bar set and the work weight: aim for 3, at most gap/step - 1 (every rise at least one step).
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
  // Rounding can push a jump over the limit or a rise below one step: add steps for the first, drop them for the second.
  for (let n = k; n < k + 40 && !ok(built); n++) built = build(n + 1);
  if (!ok(built)) { // too tight for the target count: fewer steps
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

/**
 * Warm-ups for implements without a plan of their own (dumbbell, kettlebell, machine / cable; #135), added on request: one or two lighter sets
 * at about 50% and 75% of the work weight, rounded down to the unit's step. A light work weight (20 lb / 10 kg or less) gets just one (the 50% set).
 * [{ weight, reps }]: the 50% set is 5 reps, the 75% set 3 (a lone set 5).
 */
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
