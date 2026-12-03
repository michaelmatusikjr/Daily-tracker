// Node checks for js/barbell.js (backlog #119): the warm-up planner and the plate maths, against the BACKLOG examples. Run: node tests/barbellCheck.mjs
import { warmupPlan, platesPerSide, isDeadlift, roundStep, barOptions } from '../js/barbell.js';
let failed = 0;
const ok = (c, m) => { if (!c) { failed++; console.log('FAIL: ' + m); } };
const fmt = (l) => l.map((x) => `${x.weight}×${x.reps}`).join(', ');

ok(fmt(warmupPlan(235, { bar: 45 })) === '45×5, 45×5, 95×5, 140×4, 190×2', 'squat 235: ' + fmt(warmupPlan(235, { bar: 45 })));
ok(fmt(warmupPlan(315, { bar: 45, deadlift: true })) === '135×5, 135×5, 180×5, 225×4, 270×2', 'deadlift 315: ' + fmt(warmupPlan(315, { bar: 45, deadlift: true })));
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
console.log(failed ? `\n${failed} check(s) FAILED` : 'All barbell checks passed');
process.exit(failed ? 1 : 0);
