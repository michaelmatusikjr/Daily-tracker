// Node-only checker for js/biblePlans.js. Run: node tests/biblePlansCheck.mjs
import { readFileSync } from 'node:fs';
import { BOOKS, PLANS, formatReading, expandRows, formatRow } from '../js/biblePlans.js';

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

ok(PLANS.length === 4, '4 plans offered');
ok(PLANS.map(p => p.id).join() === 'mcheyne,canonical,days90,chronological', 'plan ids and order (M’Cheyne first = the default)');
const MCH = PLANS.find(p => p.id === 'mcheyne');
ok(MCH && MCH.name === 'M’Cheyne' && MCH.description === 'Robert Murray M’Cheyne’s calendar: 4 readings a day; the Old Testament once and the New Testament and Psalms twice a year.', 'M’Cheyne name/description');

// counts[book][chapter] = times read in a plan
function counts(plan) {
  const c = {};
  for (const b of BOOKS) c[b.id] = new Array(b.chapters + 1).fill(0);
  for (const day of plan.days) for (const r of day) if (r.fromVerse == null) for (let ch = r.from; ch <= r.to; ch++) c[r.book][ch]++;
  // Verse-split chapters: count a pass each time the verses start again at 1 and chain on without a gap or overlap.
  const next = {};
  for (const day of plan.days) for (const r of day) if (r.fromVerse != null) {
    const key = r.book + ' ' + r.from;
    if (r.fromVerse === 1) { c[r.book][r.from]++; next[key] = r.toVerse + 1; }
    else if (next[key] === r.fromVerse) next[key] = r.toVerse + 1;
    else fail(`${plan.id}: ${key}:${r.fromVerse}-${r.toVerse} does not continue the previous verses`);
  }
  return c;
}

for (const plan of PLANS) {
  ok(plan.name && plan.description, `${plan.id}: name/description`);
  const want = plan.id === 'days90' ? 90 : 365;
  ok(plan.days.length === want, `${plan.id}: ${want} days (got ${plan.days.length})`);
  plan.days.forEach((day, i) => {
    ok(Array.isArray(day) && day.length > 0, `${plan.id}: day ${i + 1} is empty`);
    for (const r of day) {
      const b = byId[r.book];
      if (!b) { fail(`${plan.id} day ${i + 1}: unknown book ${r.book}`); continue; }
      if (r.fromVerse != null && !(r.from === r.to && r.fromVerse >= 1 && r.toVerse >= r.fromVerse)) fail(`${plan.id} day ${i + 1}: bad verses`);
      if (!(Number.isInteger(r.from) && Number.isInteger(r.to) && r.from >= 1 && r.to >= r.from && r.to <= b.chapters))
        fail(`${plan.id} day ${i + 1}: bad range ${r.book} ${r.from}-${r.to}`);
      if (!formatReading(r)) fail(`${plan.id} day ${i + 1}: unformattable reading`);
    }
  });
}

// exactly-once plans
for (const id of ['canonical', 'days90', 'chronological']) {
  const plan = PLANS.find(p => p.id === id), c = counts(plan);
  let missing = 0, dup = 0;
  for (const b of BOOKS) for (let ch = 1; ch <= b.chapters; ch++) {
    if (c[b.id][ch] === 0) { missing++; fail(`${id}: ${b.id} ${ch} never read`); }
    if (c[b.id][ch] > 1) { dup++; fail(`${id}: ${b.id} ${ch} read ${c[b.id][ch]} times`); }
  }
  console.log(`${id}: every chapter once -> missing ${missing}, duplicated ${dup}`);
}
// canonical and days90 must also be in order
for (const pid of ['canonical', 'days90']) {
  const order = []; PLANS.find(p => p.id === pid).days.forEach(d => d.forEach(r => { for (let ch = r.from; ch <= r.to; ch++) order.push([BOOKS.findIndex(b => b.id === r.book), ch]); }));
  const inOrder = order.every((x, i) => i === 0 || x[0] > order[i - 1][0] || (x[0] === order[i - 1][0] && x[1] > order[i - 1][1]));
  ok(inOrder, pid + ' is in canonical order');
}

// Bible in 90 days: whole chapters, about 13 a day, none empty
{
  const plan = PLANS.find(p => p.id === 'days90');
  ok(plan.description === 'Genesis to Revelation in 90 days, about 13 chapters a day.' && plan.name === 'Bible in 90 days', 'days90 name/description');
  const n = plan.days.map(d => d.reduce((a, r) => a + (r.to - r.from + 1), 0));
  ok(plan.days.every(d => d.every(r => r.fromVerse == null)), 'days90: whole chapters only');
  ok(Math.min(...n) >= 8 && Math.max(...n) <= 20, `days90: chapters/day ${Math.min(...n)}..${Math.max(...n)}`);
  ok(plan.days[0][0].book === 'gen' && plan.days[0][0].from === 1 && plan.days[89].at(-1).book === 'rev' && plan.days[89].at(-1).to === 22, 'days90 starts at Gen 1 and ends at Rev 22');
}

// M'Cheyne: OT (excl. Psalms) once, NT twice, Psalms twice
{
  const plan = MCH, c = counts(plan);
  const bad = [];
  for (const b of BOOKS) {
    const want = b.id === 'psa' ? 2 : isNT(b.id) ? 2 : 1;
    for (let ch = 1; ch <= b.chapters; ch++) if (c[b.id][ch] !== want) bad.push(`${b.id} ${ch} read ${c[b.id][ch]}x (want ${want})`);
  }
  bad.forEach(m => fail('mcheyne: ' + m));
  console.log(`mcheyne: OT once, NT twice, Psalms twice -> deviations ${bad.length}`);
  // Every day is exactly the user-supplied calendar (fixture), in the order family 1, family 2, secret 1, secret 2.
  const fx = JSON.parse(readFileSync(new URL('./fixtures/mcheyne.json', import.meta.url), 'utf8'));
  ok(fx.length === 365, 'fixture has 365 days');
  // Every fixture track is split at its commas into parts ("Book chapter-string"); the plan's readings must be those parts, same order.
  let mism = 0;
  fx.forEach((e, i) => {
    const want = e.r.flatMap(([b, c]) => c.split(',').map(p => b + ' ' + p));
    const got = plan.days[i].map(r => byId[r.book].name + ' ' + (r.fromVerse != null ? `${r.from}:${r.fromVerse}` + (r.toVerse !== r.fromVerse ? '-' + r.toVerse : '') : r.from === r.to ? r.from : `${r.from}-${r.to}`));
    if (want.join('|') !== got.join('|')) { mism++; fail(`mcheyne day ${i + 1} (${e.m}/${e.d}): want ${want.join('; ')} got ${got.join('; ')}`); }
    // each track's readings must also format to the fixture's chapters when grouped by book in order
    const gotTracks = []; let k = 0;
    for (const [, c] of e.r) { const n = c.split(',').length; gotTracks.push(plan.days[i].slice(k, k + n)); k += n; }
    gotTracks.forEach((tr, ti) => {
      if (tr.length === 0 || tr.some(r => byId[r.book].name !== e.r[ti][0])) { mism++; fail(`mcheyne day ${i + 1} track ${ti + 1}: wrong book`); }
    });
  });
  console.log(`mcheyne: ${fx.length} days match the fixture -> mismatches ${mism}`);
  const d1 = plan.days[0].map(formatReading).join('; ');
  ok(d1 === 'Gen 1; Matt 1; Ezra 1; Acts 1', `mcheyne day 1 (got ${d1})`);
  // The user-corrected typos stay.
  const lab = (n) => expandRows(plan.days[n - 1]).map(formatRow).join(' | ');
  ok(lab(65).includes('2 Corinthians 5'), 'Mar 6 secret 2 = 2 Corinthians 5 (got ' + lab(65) + ')');
  ok(lab(131).includes('Isaiah 9:8–21 | Isaiah 10:1–4'), 'May 11 secret 1 = Isaiah 9:8–21, 10:1–4 (got ' + lab(131) + ')');
  // Rows (#92): one per chapter, verse parts stay one row each.
  ok(lab(130).includes('Psalm 56 | Psalm 57 | Isaiah 8 | Isaiah 9:1–7'), 'rows day 130: ' + lab(130));
  ok(lab(131).includes('Psalm 58 | Psalm 59'), 'two Psalm rows: ' + lab(131));
  ok(lab(220).includes('Jeremiah 36 | Jeremiah 45'), 'Jeremiah 36 and 45 are two rows: ' + lab(220));
  ok(lab(359).includes('Zechariah 12 | Zechariah 13:1'), 'Zechariah 13:1 is one row: ' + lab(359));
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
ok(f('zec', 13, 13, { fromVerse: 1, toVerse: 1 }) === 'Zech 13:1', 'fmt Zech 13:1 (single verse)');
ok(formatRow({ book: 'isa', from: 9, to: 9, fromVerse: 1, toVerse: 7 }) === 'Isaiah 9:1–7', 'row label Isaiah 9:1–7');
ok(formatRow({ book: 'zec', from: 13, to: 13, fromVerse: 1, toVerse: 1 }) === 'Zechariah 13:1', 'row label Zechariah 13:1');

// per-plan size balance (info only)
for (const plan of PLANS) {
  const n = plan.days.map(d => d.reduce((a, r) => a + (r.to - r.from + 1), 0));
  console.log(`${plan.id}: chapters/day min ${Math.min(...n)} max ${Math.max(...n)} total ${n.reduce((a, b) => a + b, 0)}`);
}

console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll Bible plan checks passed');
process.exit(failed ? 1 : 0);
