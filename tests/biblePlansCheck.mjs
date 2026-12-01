// Node-only checker for js/biblePlans.js. Run: node tests/biblePlansCheck.mjs
import { BOOKS, PLANS, PENDING_MCHEYNE, formatReading } from '../js/biblePlans.js';

let failed = 0;
const fail = m => { failed++; console.log('FAIL: ' + m); };
const ok = (c, m) => { if (!c) fail(m); };

// books
ok(BOOKS.length === 66, `66 books (got ${BOOKS.length})`);
const total = BOOKS.reduce((a, b) => a + b.chapters, 0);
ok(total === 1189, `1189 chapters (got ${total})`);
ok(new Set(BOOKS.map(b => b.id)).size === 66, 'book ids unique');
ok(BOOKS[0].id === 'gen' && BOOKS[65].id === 'rev', 'canonical order ends');
const byId = Object.fromEntries(BOOKS.map(b => [b.id, b]));
const OT_END = BOOKS.findIndex(b => b.id === 'mal');
const isNT = id => BOOKS.findIndex(b => b.id === id) > OT_END;

// M'Cheyne is a reconstruction and is not offered in the app yet (see js/biblePlans.js); it is still checked below.
ok(PLANS.length === 2, '2 plans offered');
ok(PLANS.map(p => p.id).join() === 'canonical,chronological', 'plan ids');
ok(!PLANS.some(p => p.id === 'mcheyne'), "M'Cheyne is not offered");

// counts[book][chapter] = times read in a plan
function counts(plan) {
  const c = {};
  for (const b of BOOKS) c[b.id] = new Array(b.chapters + 1).fill(0);
  for (const day of plan.days) for (const r of day) for (let ch = r.from; ch <= r.to; ch++) c[r.book][ch]++;
  return c;
}

for (const plan of [...PLANS, PENDING_MCHEYNE]) {
  ok(plan.name && plan.description, `${plan.id}: name/description`);
  ok(plan.days.length === 365, `${plan.id}: 365 days (got ${plan.days.length})`);
  plan.days.forEach((day, i) => {
    ok(Array.isArray(day) && day.length > 0, `${plan.id}: day ${i + 1} is empty`);
    for (const r of day) {
      const b = byId[r.book];
      if (!b) { fail(`${plan.id} day ${i + 1}: unknown book ${r.book}`); continue; }
      if (!(Number.isInteger(r.from) && Number.isInteger(r.to) && r.from >= 1 && r.to >= r.from && r.to <= b.chapters))
        fail(`${plan.id} day ${i + 1}: bad range ${r.book} ${r.from}-${r.to}`);
      if (!formatReading(r)) fail(`${plan.id} day ${i + 1}: unformattable reading`);
    }
  });
}

// exactly-once plans
for (const id of ['canonical', 'chronological']) {
  const plan = PLANS.find(p => p.id === id), c = counts(plan);
  let missing = 0, dup = 0;
  for (const b of BOOKS) for (let ch = 1; ch <= b.chapters; ch++) {
    if (c[b.id][ch] === 0) { missing++; fail(`${id}: ${b.id} ${ch} never read`); }
    if (c[b.id][ch] > 1) { dup++; fail(`${id}: ${b.id} ${ch} read ${c[b.id][ch]} times`); }
  }
  console.log(`${id}: every chapter once -> missing ${missing}, duplicated ${dup}`);
}
// canonical must also be in order
{
  const order = []; PLANS.find(p => p.id === 'canonical').days.forEach(d => d.forEach(r => { for (let ch = r.from; ch <= r.to; ch++) order.push([BOOKS.findIndex(b => b.id === r.book), ch]); }));
  const inOrder = order.every((x, i) => i === 0 || x[0] > order[i - 1][0] || (x[0] === order[i - 1][0] && x[1] > order[i - 1][1]));
  ok(inOrder, 'canonical is in canonical order');
}

// M'Cheyne: OT (excl. Psalms) once, NT twice, Psalms twice
{
  const plan = PENDING_MCHEYNE, c = counts(plan);
  const bad = [];
  for (const b of BOOKS) {
    const want = b.id === 'psa' ? 2 : isNT(b.id) ? 2 : 1;
    for (let ch = 1; ch <= b.chapters; ch++) if (c[b.id][ch] !== want) bad.push(`${b.id} ${ch} read ${c[b.id][ch]}x (want ${want})`);
  }
  bad.forEach(m => fail('mcheyne: ' + m));
  console.log(`mcheyne: OT once, NT twice, Psalms twice -> deviations ${bad.length}`);
  const d1 = plan.days[0].map(formatReading).join('; ');
  ok(d1 === 'Gen 1; Matt 1; Ezra 1; Acts 1', `mcheyne day 1 (got ${d1})`);
  const per = plan.days.map(d => d.length);
  console.log(`mcheyne: readings/day min ${Math.min(...per)} max ${Math.max(...per)}`);
}

// formatting
const f = (book, from, to, extra) => formatReading({ book, from, to, ...extra });
ok(f('gen', 1, 3) === 'Gen 1–3', 'fmt Gen 1–3');
ok(f('gen', 1, 1) === 'Gen 1', 'fmt Gen 1');
ok(f('jud', 1, 1) === 'Jude', 'fmt Jude');
ok(f('psa', 23, 23) === 'Psalm 23', 'fmt Psalm 23');
ok(f('psa', 1, 3) === 'Ps 1–3', 'fmt Ps 1–3');
ok(f('psa', 119, 119, { fromVerse: 1, toVerse: 88 }) === 'Ps 119:1–88', 'fmt Ps 119:1–88');
ok(f('1jn', 2, 2) === '1 John 2', 'fmt 1 John 2');

// per-plan size balance (info only)
for (const plan of PLANS) {
  const n = plan.days.map(d => d.reduce((a, r) => a + (r.to - r.from + 1), 0));
  console.log(`${plan.id}: chapters/day min ${Math.min(...n)} max ${Math.max(...n)} total ${n.reduce((a, b) => a + b, 0)}`);
}

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll Bible plan checks passed');
process.exit(failed ? 1 : 0);
