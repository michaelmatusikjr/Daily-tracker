// Test helper for the task/habit form's "Assign to": pick exactly these people, and set its switches.
const S = '.sheet-root.open';
async function setWho(p, aids, me) {
  const alone = aids.length === 1 && aids[0] === me;
  const want = alone ? 'me' : 'other';
  if ((await p.getAttribute(`${S} .assign-presets [data-preset="${want}"]`, 'aria-pressed')) !== 'true') await p.click(`${S} .assign-presets [data-preset="${want}"]`);
  if (alone) return;
  const cur = await p.evaluate((s) => [...document.querySelectorAll(`${s} .assign-row[aria-checked="true"]`)].map((r) => r.dataset.aid), S);
  for (const a of aids) if (!cur.includes(a)) await p.click(`${S} .assign-row[data-aid="${a}"]`);
  for (const a of cur) if (!aids.includes(a)) await p.click(`${S} .assign-row[data-aid="${a}"]`);
}
/** id: 'assign-each' | 'assign-turns' | 'assign-help'. */
async function setSwitch(p, id, on) {
  if (((await p.getAttribute(`${S} #${id}`, 'aria-checked')) === 'true') !== on) await p.click(`${S} #${id}`);
}
module.exports = { setWho, setSwitch };
