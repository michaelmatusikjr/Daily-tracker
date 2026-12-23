// Asks for the household's answers together, while the own account's pull runs. Only the asking is early: cycle.js
// takes the answers one at a time, in its own order, after the own account is done (docs/sync/asking-together.md).
import { I, hget, isObj } from './core.js';
import { askView, pullSpace } from './records.js';

/** An older answer (the phone slept in between) is asked for again. */
const MAX_AGE = 30000;
const old = (at) => Math.abs(Date.now() - at) > MAX_AGE;
// An early failure is asked for again: it may have passed, or be from before the household changed (a refusal drops that
// person's copy here, so only a new one counts).
// The clock samples wait too: taken as they arrive, the slowest answer would always count last and skew edit times.
const early = (ask) => {
  const clock = [];
  return ask({ onOffset: (o) => clock.push(o) }).then((v) => ({ v, clock }), () => null);
};
function use(a) { a.clock.forEach(I().noteOffset); return a.v; }

/** Raise when the done space gets a new kind of row: an older app passed those over, so the space is read again in full once. */
export const DONE_GEN = 1;
export const sinceOf = (sp) => (!sp || sp.full || !(sp.cursor > 0) || (sp.kind === 'done' && sp.gen !== DONE_GEN) ? 0 : sp.cursor);
export const othersOf = (h, me) => (h.members || []).filter((m) => m.accountId !== me);

async function askSpace(id, opts) {
  const since = sinceOf(await hget('spaces', id).catch(() => null));
  return { since, ...(await pullSpace(id, since, opts)) };
}
/** The spaces come from the last known household; what no longer fits when the current one arrives is never used. */
export function askTogether(st) {
  const out = { at: Date.now(), view: early(askView), spaces: new Map() };
  const h = st.hhView;
  if (!isObj(h) || !isObj(h.spaces)) return out;
  const ids = [h.spaces.items, h.spaces.done];
  if (h.role === 'owner') ids.push(...othersOf(h, st.accountId).map((m) => m.accountId));
  for (const id of ids) if (id) out.spaces.set(id, early((opts) => askSpace(id, opts)));
  return out;
}

export async function takeView(c) {
  const a = await c.ahead?.view;
  const r = a && !old(c.ahead.at) ? use(a) : await askView();
  c.alive(); // nothing asked for before a sign-out may be stored after it
  return r;
}
/** The rows of a space after `since`, as pullSpace gives them. The own account's are in the pull the own cycle just made. */
export async function takeRows(c, desc, since) {
  const o = c.own;
  if (desc.kind === 'own' && o && o.since <= since && o.seq >= since && !old(o.at)) return { rows: o.records.filter((r) => !(r?.seq <= since)), seq: o.seq };
  const a = await c.ahead?.spaces.get(desc.id);
  return a && a.v.since === since && !old(c.ahead.at) ? use(a) : pullSpace(desc.id, since);
}
