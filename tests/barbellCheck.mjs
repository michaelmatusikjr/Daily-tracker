// Node checks for js/barbell.js (backlog #119): the warm-up planner and the plate maths, against the BACKLOG examples. Run: node tests/barbellCheck.mjs
import { warmupPlan, extraWarmups, platesPerSide, isDeadlift, roundStep, barOptions } from '../js/barbell.js';
let failed = 0;
const ok = (c, m) => { if (!c) { failed++; console.log('FAIL: ' + m); } };
const fmt = (l) => l.map((x) => `${x.weight}×${x.reps}`).join(', ');

// #136: the three steps after the two start sets lean to bigger plates (the weights within ±10 lb with the fewest plates per side)
ok(fmt(warmupPlan(235, { bar: 45 })) === '45×5, 45×5, 95×5, 135×4, 185×2', 'squat 235: ' + fmt(warmupPlan(235, { bar: 45 })));
ok(fmt(warmupPlan(315, { bar: 45, deadlift: true })) === '135×5, 135×5, 185×5, 225×4, 275×2', 'deadlift 315: ' + fmt(warmupPlan(315, { bar: 45, deadlift: true })));
// BACKLOG #136's expected plans (45-lb bar, after the two bar sets)
const EXPECT = { 135: '65, 95, 115', 185: '75, 115, 145', 225: '95, 135, 185', 275: '95, 155, 225', 315: '115, 185, 245', 365: '135, 205, 275', 405: '135, 225, 315' };
for (const [w, exp] of Object.entries(EXPECT)) {
  const got = warmupPlan(Number(w), { bar: 45 }).slice(2).map((x) => x.weight).join(', ');
  ok(got === exp, `#136 work ${w}: ${exp} (got ${got})`);
}
// kg (±5 kg, steps of 2.5): 110 kg → calculated 42.5, 65, 87.5 → 40 (one plate), 60 (two), 85 (three instead of four); a tie goes to the lighter (130 kg → 45 not 50)
ok(warmupPlan(110, { bar: 20, unit: 'kg' }).slice(2).map((x) => x.weight).join(', ') === '40, 60, 85', 'kg 110: ' + fmt(warmupPlan(110, { bar: 20, unit: 'kg' })));
ok(warmupPlan(130, { bar: 20, unit: 'kg' }).slice(2).map((x) => x.weight).join(', ') === '45, 70, 100', 'kg 130: ' + fmt(warmupPlan(130, { bar: 20, unit: 'kg' })));
ok(warmupPlan(405, { bar: 45 }).slice(2).map((x) => x.weight).join() === '135,225,315' && warmupPlan(405, { bar: 45 })[0].weight === 45, '405 keeps the calculated weights');
// the bar sets and the work weight never change, and every warm-up needs no more plates per side than a plain even split would
const plateCount = (t, b, u) => platesPerSide(t, b, u).plates.length;
for (const [unit, bar, from, to, step] of [['lb', 45, 100, 700, 5], ['kg', 20, 50, 300, 2.5]]) {
  for (let w = from; w <= to; w += step) {
    const plan = warmupPlan(w, { bar, unit });
    const even = (j, n) => Math.round((bar + ((w - bar) * j) / (n + 1)) / step) * step;
    if (plan.length === 5) for (let j = 1; j <= 3; j++) if (plateCount(plan[j + 1].weight, bar, unit) > plateCount(even(j, 3), bar, unit)) ok(false, `${unit} ${w}: warm-up ${plan[j + 1].weight} needs more plates than ${even(j, 3)}`);
    if (plan[0].weight !== bar || plan[1].weight !== bar) ok(false, `${unit} ${w}: bar sets changed`);
  }
}
// Dumbbell / kettlebell / machine "Add warm-up sets": about 50% and 75% of the work weight, rounded down to 5 lb (2.5 kg); one set when light (≤ 20 lb / 10 kg)
ok(fmt(extraWarmups(135, 'lb')) === '65×5, 100×3', 'extra warm-ups 135 lb: ' + fmt(extraWarmups(135, 'lb')));
ok(fmt(extraWarmups(25, 'lb')) === '10×5, 15×3', 'extra warm-ups 25 lb: ' + fmt(extraWarmups(25, 'lb')));
ok(fmt(extraWarmups(20, 'lb')) === '10×5' && fmt(extraWarmups(15, 'lb')) === '5×5', 'light weights get one set: ' + fmt(extraWarmups(20, 'lb')) + ' / ' + fmt(extraWarmups(15, 'lb')));
ok(fmt(extraWarmups(60, 'kg')) === '30×5, 45×3' && fmt(extraWarmups(30, 'kg')) === '15×5, 22.5×3' && fmt(extraWarmups(10, 'kg')) === '5×5', 'extra warm-ups in kg: ' + fmt(extraWarmups(60, 'kg')) + ' / ' + fmt(extraWarmups(30, 'kg')));
ok(extraWarmups(5, 'lb').length === 0 || extraWarmups(5, 'lb')[0].weight > 0, 'a tiny weight never gets a zero warm-up');
ok(fmt(warmupPlan(50, { bar: 45 })) === '45×5, 45×5', 'work 50 on a 45 bar: only the two bar sets: ' + fmt(warmupPlan(50, { bar: 45 })));
ok(fmt(warmupPlan(45, { bar: 45 })) === '', 'work = bar: no warm-ups');
ok(fmt(warmupPlan(55, { bar: 45 })) === '45×5, 45×5, 50×5', 'work 55: ' + fmt(warmupPlan(55, { bar: 45 })));
ok(fmt(warmupPlan(135, { bar: 45, deadlift: true })).startsWith('45×5, 45×5'), 'deadlift 135 (not above the 135 start) starts at the bar: ' + fmt(warmupPlan(135, { bar: 45, deadlift: true })));
ok(fmt(warmupPlan(225, { bar: 35, deadlift: true })).startsWith('105×5, 105×5'), 'deadlift on the 35 bar starts at 105: ' + fmt(warmupPlan(225, { bar: 35, deadlift: true })));
ok(isDeadlift('Romanian Deadlift') && !isDeadlift('Squat'), 'deadlift is any name containing "deadlift"');

// Properties for every work weight from the bar to 1000 lb (steps of 5) and a 35 bar, kg too.
for (const [unit, bar, from, to, step, cap] of [['lb', 45, 50, 1000, 5, 90], ['lb', 35, 40, 800, 5, 90], ['kg', 20, 22.5, 400, 2.5, 40]]) {
  for (const dl of [false, true]) {
    for (let w = from; w <= to; w += step) {
      const plan = warmupPlan(w, { bar, unit, deadlift: dl });
      const all = [...plan.map((x) => x.weight), w];
      let good = plan.length === 0 || (all[0] === all[1] || plan.length === 1);
      for (let i = 1; i < all.length; i++) {
        const d = all[i] - all[i - 1];
        if (d > cap + 1e-9) good = false;
        if (i >= 2 && d < step - 1e-9) good = false; // rises of at least one step (the two opening sets may repeat)
        if (all[i] % step !== 0) good = false;
      }
      if (plan.length > 5 && Math.ceil((w - plan[0].weight) / cap) - 1 + 2 < plan.length - 1) good = false; // more steps only when the cap needs them
      const n = plan.length;
      const reps = plan.map((x) => x.reps);
      const expect = plan.map((_, i) => { const e = n - 1 - i; return n >= 5 ? (e === 0 ? 2 : e === 1 ? 4 : 5) : n === 4 ? (e === 0 ? 3 : 5) : 5; });
      if (reps.join() !== expect.join()) good = false;
      if (!good) ok(false, `${unit} work ${w}${dl ? ' deadlift' : ''}: ${fmt(plan)}`);
    }
  }
}
ok(warmupPlan(100, { bar: 45 }).length === 5, 'a normal gap aims for 5 warm-ups: ' + fmt(warmupPlan(100, { bar: 45 })));
ok(warmupPlan(60, { bar: 45 }).length === 4, 'work 60 → 4 warm-ups (45, 45, 50, 55): ' + fmt(warmupPlan(60, { bar: 45 })));
ok(warmupPlan(60, { bar: 45 }).map((x) => x.reps).join() === '5,5,5,3', 'exactly 4 warm-ups: last 3, rest 5');

// A gap smaller than one step: just the two start sets, never a runaway list (QA F2)
ok(fmt(warmupPlan(47.5, { bar: 45 })) === '45×5, 45×5', 'work 47.5 on a 45 bar: two bar sets: ' + fmt(warmupPlan(47.5, { bar: 45 })));
ok(fmt(warmupPlan(137.5, { bar: 45, deadlift: true })) === '135×5, 135×5', 'deadlift 137.5: two start sets: ' + fmt(warmupPlan(137.5, { bar: 45, deadlift: true })));
ok(fmt(warmupPlan(21.25, { bar: 20, unit: 'kg' })) === '20×5, 20×5', '21.25 kg on the 20 kg bar: ' + fmt(warmupPlan(21.25, { bar: 20, unit: 'kg' })));
for (let w = 45.5; w < 70; w += 0.25) ok(warmupPlan(w, { bar: 45 }).length <= 6, 'short list at ' + w);

// Plates: 45 bar, plates 45/25/10/5/2.5 per side
const pl = (t, b = 45, u = 'lb') => platesPerSide(t, b, u).plates.map((p) => p.w).join('+');
ok(pl(135) === '45', '135 = bar + 45 each side');
ok(pl(225) === '45+45', '225 = two 45s a side: ' + pl(225));
ok(pl(235) === '45+45+5', '235: 45+45+5: ' + pl(235));
ok(pl(45) === '', 'the bar alone has no plates');
ok(pl(50) === '2.5', '50 = 2.5 each side');
ok(pl(95, 35) === '25+5', '95 on the 35 bar: 25+5 a side: ' + pl(95, 35));
ok(pl(100, 20, 'kg') === '20+20', '100 kg on the 20 kg bar: 40 a side = 20+20: ' + pl(100, 20, 'kg'));
ok(pl(62.5, 20, 'kg') === '20+1.25', '62.5 kg: 21.25 a side: ' + pl(62.5, 20, 'kg'));
ok(platesPerSide(46, 45, 'lb').rest === 0.5, 'a weight the plates cannot make leaves a remainder');
ok(roundStep(92.5, 'lb') === 95 && roundStep(187.5, 'lb') === 190 && roundStep(61, 'kg') === 60, 'roundStep');
ok(barOptions('lb').join() === '45,35' && barOptions('kg').join() === '20,15', 'bars');
ok(warmupPlan(1e9, { bar: 45 }).length === 0 || warmupPlan(1e9, { bar: 45 }).length <= 5, 'absurd work weight does not hang or explode: ' + warmupPlan(1e9, { bar: 45 }).length);
console.log(failed ? `\n${failed} check(s) FAILED` : 'All barbell checks passed');
process.exit(failed ? 1 : 0);
