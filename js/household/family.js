// Family items: the model, writes and their rules.
import { SCHEMA_VERSION, getProfiles, hashOf } from '../store.js';
import * as S from '../sync.js';
import { I, ID_RE, fail, hall, hget, isObj, readView } from './core.js';
import { ownersNow } from './trust.js';
import { putRecords } from './flows.js';
import { profilesCache, shownName } from './status.js';

// ---------- family items (stage 3; SYNC.md › Stage 3 as built) ----------
// Records: items space `item/<id>` (anyone / everyone), done space `done/<id>/<date>[/<aid>]` and `person/<aid>`, and in an
// account space (the person's own, or an owner's write into it) `fam/<hid>/item/<id>` (only) and
// `fam/<hid>/done/<id>/<date>`. `famModel()` is the merged, rule-checked view; the writers' rules are applied here, on
// receipt (the server only knows spaces): every row's author is `writer` (null in the own account = this account).
const FAM_ITEM_RE = /^fam\/([A-Za-z0-9_-]{1,40})\/item\/([A-Za-z0-9_-]{1,40})$/;
const FAM_DONE_RE = /^fam\/([A-Za-z0-9_-]{1,40})\/done\/([A-Za-z0-9_-]{1,40})\/(\d{4}-\d{2}-\d{2})$/;
const ITEM_RE = /^item\/([A-Za-z0-9_-]{1,40})$/;
const DONE_RE = /^done\/([A-Za-z0-9_-]{1,40})\/(\d{4}-\d{2}-\d{2})(?:\/([A-Za-z0-9_-]{22}))?$/;
const PERSON_RE = /^person\/([A-Za-z0-9_-]{22})$/;
const MAX_WHO = 12;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_PREV = 6;
/** The rotation part of a "Take turns" item (#171 item 9): { from: 'YYYY-MM-DD', prev?: [{ from, who }] } or null when `from` is bad. */
export function normRot(r) {
  if (!isObj(r) || typeof r.from !== 'string' || !DATE_RE.test(r.from)) return null;
  // `prev` (QA L5b): the earlier rotations [{ from, who }] (oldest first): days before `from` keep the turns they had when the order was changed.
  const prev = [];
  if (Array.isArray(r.prev)) for (const x of r.prev.slice(-MAX_PREV)) if (isObj(x) && typeof x.from === 'string' && DATE_RE.test(x.from) && Array.isArray(x.who) && x.who.length >= 1 && x.who.length <= MAX_WHO && x.who.every((a) => typeof a === 'string' && ID_RE.test(a))) prev.push({ from: x.from, who: [...new Set(x.who)] });
  return { from: r.from, ...(prev.length ? { prev } : {}) };
}
/**
 * 2.1 (#172 item 2): `also` = who else may check an items-space Anyone / Take turns item off: 'all' (everyone else in the household,
 * including people who join later) or a list of account ids. A bad value is null (the field is dropped, never the item).
 */
export function normAlso(a) {
  if (a === 'all') return 'all';
  if (Array.isArray(a) && a.length >= 1 && a.length <= MAX_WHO && a.every((x) => typeof x === 'string' && ID_RE.test(x))) return [...new Set(a)];
  return null;
}
/** The `also` of a stored items-space value: its own field, else the pre-2.1 boolean `open: true` (Anyone only) = 'all'. */
export function alsoOf(v) {
  if (!isObj(v) || !(v.mode === 'anyone' || v.mode === 'rotate')) return null;
  return normAlso(v.also) || (v.open === true && v.mode === 'anyone' ? 'all' : null);
}
function famNormItem(v, id, sv, items) {
  if (!isObj(v)) return { ok: false };
  const { kind, mode, who, open: _open, also: _also, followers, rot, ...rest } = v;
  if (kind !== 'task' && kind !== 'habit') return { ok: false };
  if (items ? !(mode === 'anyone' || mode === 'everyone' || mode === 'rotate') : mode !== 'only') return { ok: false };
  // #171 item 9: "Take turns" = a task shared by 2+ named people (never 'all'), with the rotation's start; `who` is the turn order.
  const rotation = mode === 'rotate' ? normRot(rot) : null;
  if (mode === 'rotate' && (kind !== 'task' || !rotation || !Array.isArray(who) || new Set(who).size < 2)) return { ok: false };
  let w = null;
  if (items) {
    if (who === 'all') w = 'all';
    else if (Array.isArray(who) && who.length >= 1 && who.length <= MAX_WHO && who.every((a) => typeof a === 'string' && ID_RE.test(a))) w = [...new Set(who)];
    else return { ok: false };
  }
  if (rest.id !== id) return { ok: false };
  delete rest.attachments; // photos stay in the profile they were added in
  const r = S.validateValue({ kind, id }, rest, sv);
  if (!r.ok || !r.v) return { ok: false };
  // 2.1: `also` replaces #161's `open` (converted here: `open: true` on an Anyone item = 'all'); items space, Anyone / Take turns only.
  const helpers = items ? alsoOf(v) : null;
  // #169: `followers` = the owners (account ids) who follow the item's done / past-due; absent = nobody was chosen at creation (older items). Bad entries drop the field, never the item.
  const fol = Array.isArray(followers) && followers.length <= MAX_WHO && followers.every((a) => typeof a === 'string' && ID_RE.test(a)) ? [...new Set(followers)] : null;
  return { ok: true, v: { kind, mode, ...(items ? { who: w } : {}), ...(rotation ? { rot: rotation } : {}), ...(helpers ? { also: helpers } : {}), ...(fol ? { followers: fol } : {}), ...r.v } };
}
function famNormDone(v) {
  if (v === null) return { ok: true, v: null };
  if (!isObj(v) || !Number.isInteger(v.n) || v.n < 1 || v.n > 9999 || !Number.isFinite(v.at) || typeof v.by !== 'string' || !ID_RE.test(v.by)) return { ok: false };
  // #171 item 9: `turn` = whose turn the occurrence was (a "Take turns" completion; `by` is who did it).
  return { ok: true, v: { n: v.n, at: Math.round(v.at), by: v.by, ...(typeof v.turn === 'string' && ID_RE.test(v.turn) ? { turn: v.turn } : {}) } };
}
/** Validate and normalise a family record's value: { ok, v } (v null = a tombstone). */
export function famNorm(k, v, sv) {
  let m;
  if ((m = FAM_ITEM_RE.exec(k))) return v === null ? { ok: true, v: null } : famNormItem(v, m[2], sv, false);
  if (FAM_DONE_RE.test(k) || DONE_RE.test(k)) return famNormDone(v);
  if ((m = ITEM_RE.exec(k))) return v === null ? { ok: true, v: null } : famNormItem(v, m[1], sv, true);
  if (PERSON_RE.test(k)) {
    if (v === null) return { ok: true, v: null };
    const r = S.validateValue({ kind: 'meta' }, v, sv);
    return r.ok && r.v ? { ok: true, v: r.v } : { ok: false };
  }
  return { ok: false };
}
/** The key of a family record of the given kind (the one place the formats are built). */
export const famKey = {
  item: (id) => `item/${id}`,
  onlyItem: (hid, id) => `fam/${hid}/item/${id}`,
  onlyDone: (hid, id, date) => `fam/${hid}/done/${id}/${date}`,
  anyDone: (id, date) => `done/${id}/${date}`,
  everyDone: (id, date, aid) => `done/${id}/${date}/${aid}`,
  person: (aid) => `person/${aid}`,
};

let famCache = null; // the last famModel() (null: no household or not built yet)
let famSig = '';
let famLoading = false;
const famSubs = new Set();
/** fn() when the family items, completions or people changed (after a sync or a local edit). */
export function onFamilyChange(fn) { famSubs.add(fn); return () => famSubs.delete(fn); }
export function setFam(model, sig) {
  famCache = model;
  if (sig === famSig) return;
  famSig = sig;
  famSubs.forEach((fn) => { try { fn(); } catch { /* ignore */ } });
}
/**
 * M2: item records written by someone who is no longer an owner (demoted, removed, left) are written again by this owner
 * device under its own writer, from the copy this device accepted while that person was an owner (`ow`), never from fresh
 * server content. Once written, the row's writer is an owner, so nothing repeats (two owners doing it at once converge).
 * Everyone completions such a person ticked for others are dropped instead (they stop counting: `donePassed` / rebuildFam).
 */
export async function adoptOrphanItems(c, h) {
  if (h.role !== 'owner') return;
  const me = c.keys.accountId;
  const owners = await ownersNow(h);
  for (const [id, sp] of await hall('spaces').catch(() => [])) {
    if (!sp || !isObj(sp.recs) || !['items', 'own', 'acct'].includes(sp.kind)) continue;
    const re = sp.kind === 'items' ? ITEM_RE : FAM_ITEM_RE;
    const recs = {};
    for (const [k, r] of Object.entries(sp.recs)) {
      if (!r.ow || !r.v || !r.w || r.w === me || owners.has(r.w) || sp.pending?.[k]) continue;
      const m = re.exec(k);
      if (!m || (sp.kind !== 'items' && m[1] !== h.id)) continue;
      recs[k] = r.v;
    }
    if (!Object.keys(recs).length) continue;
    const desc = sp.kind === 'items' ? { kind: 'items', keyring: `hk:${h.id}` } : sp.kind === 'own' ? { kind: 'own', keyring: me, aid: me } : { kind: 'acct', keyring: sp.aid, aid: sp.aid };
    await putRecords(id, desc, recs);
  }
}
/** A done-space row whose writer may not write its key (see syncSpace): Everyone completion for <aid>, person card. */
export function donePassed(rec, owners) {
  let m;
  if ((m = DONE_RE.exec(rec.k)) && m[3]) return !(rec.w === m[3] || owners.has(rec.w));
  if ((m = PERSON_RE.exec(rec.k))) return rec.w !== m[1];
  return false;
}
/** Rebuild the family model from the stored spaces (plus this device's pending edits), applying the writers' rules. */
export async function rebuildFam() {
  const st = I().readState();
  const h = readView();
  const me = st.accountId;
  if (!h || !me || !h.spaces) { setFam(null, ''); return null; }
  const members = new Map((h.members || []).map((m) => [m.accountId, m]));
  const owners = await ownersNow(h);
  const all = await hall('spaces').catch(() => []);
  const accItems = new Map(), spItems = new Map(), done = new Map(), cards = new Map();
  const doneOf = (id, date) => { let d = done.get(id); if (!d) done.set(id, d = new Map()); let e = d.get(date); if (!e) d.set(date, e = { any: null, per: {}, only: null }); return e; };
  const sig = [];
  for (const [, sp] of all) {
    if (!sp || !isObj(sp.recs)) continue;
    const rows = [];
    for (const [k, r] of Object.entries(sp.recs)) if (!sp.pending?.[k]) rows.push({ k, v: r.v, t: r.t, author: r.w || (sp.kind === 'own' ? me : sp.aid || null) });
    for (const [k, pe] of Object.entries(sp.pending || {})) rows.push({ k, v: pe.v, t: pe.t, author: me });
    const target = sp.kind === 'own' ? me : sp.kind === 'acct' ? sp.aid : null;
    for (const { k, v, t, author } of rows) {
      let m;
      if (sp.kind === 'items' && (m = ITEM_RE.exec(k))) {
        if (v === null || !owners.has(author)) continue;
        const who = v.who === 'all' ? [...members.keys()] : v.who.filter((a) => members.has(a));
        const { kind, mode, who: _w, open: _o, also: _a, followers, rot, ...fields } = v;
        if (!who.length) continue;
        // 2.1 `also` (older stored copies may still say `open: true`): 'all', or the listed people still in the household who aren't assigned.
        const a0 = alsoOf(v);
        const also = a0 === 'all' ? 'all' : Array.isArray(a0) ? a0.filter((a) => members.has(a) && !who.includes(a)) : null;
        // `rot` (Take turns): `who` = the people still in the household, in turn order; `order` = the stored order INCLUDING people who left, so the cycle length never changes (a departed person's turns go to the next one in line: js/family.js turnOf).
        spItems.set(m[1], { id: m[1], kind, mode, who, fields, loc: 'items', author, also: also && also.length ? also : null, followers: Array.isArray(followers) ? followers : null, ...(mode === 'rotate' ? { rot: normRot(rot) || { from: fields.date || '1970-01-01' }, order: v.who.filter((a) => typeof a === 'string') } : {}), rev: Math.floor(Number(t)) || 0 });
        sig.push(`i${k}${t}${author}`);
      } else if (sp.kind === 'done' && (m = DONE_RE.exec(k))) {
        if (v === null) continue;
        const [, id, date, aid] = m;
        if (aid ? !(author === aid || owners.has(author)) || !members.has(aid) : !members.has(author)) continue;
        const e = doneOf(id, date);
        if (aid) e.per[aid] = { n: v.n, at: v.at, author, by: typeof v.by === 'string' ? v.by : null }; else e.any = { n: v.n, at: v.at, author, by: typeof v.by === 'string' ? v.by : null, turn: typeof v.turn === 'string' ? v.turn : null };
        sig.push(`d${k}${t}${author}`);
      } else if (sp.kind === 'done' && (m = PERSON_RE.exec(k))) {
        if (v === null || author !== m[1]) continue;
        cards.set(m[1], v);
        sig.push(`p${k}${t}`);
      } else if (target && (m = FAM_ITEM_RE.exec(k))) {
        if (m[1] !== h.id || v === null || !(owners.has(author) || (sp.kind === 'own' && author === me)) || !members.has(target)) continue;
        const { kind, mode, followers, ...fields } = v;
        accItems.set(m[2], { id: m[2], kind, mode: 'only', who: [target], fields, loc: sp.kind === 'own' ? 'own' : target, author, followers: Array.isArray(followers) ? followers : null, rev: Math.floor(Number(t)) || 0 });
        sig.push(`o${k}${t}${author}`);
      } else if (target && (m = FAM_DONE_RE.exec(k))) {
        if (m[1] !== h.id || v === null || !(author === target || owners.has(author))) continue;
        doneOf(m[2], m[3]).only = { n: v.n, at: v.at, author, target, by: typeof v.by === 'string' ? v.by : null }; // `target`: whose account holds the record (the person who did it)
        sig.push(`n${k}${t}${author}`);
      }
    }
  }
  const items = new Map([...accItems, ...spItems]); // the items space wins a clash of ids
  const people = new Map();
  for (const [aid, m] of members) {
    const c = cards.get(aid);
    people.set(aid, { aid, username: m.username, name: shownName(m) || c?.name || '', avatar: c?.avatar || profileAvatarOf(aid, me) || null, role: m.role, me: aid === me });
    sig.push(`m${aid}${shownName(m)}${m.role}${c ? hashOf(c.avatar || '') + c.name : ''}`);
  }
  const model = { hid: h.id, me, role: h.role, owners, people, items, done };
  setFam(model, sig.sort().join('|'));
  return model;
}
/** A person's avatar when their card has none (#169): their first profile this device holds (owners); for this account its own synced profile. */
function profileAvatarOf(aid, me = I().readState().accountId) {
  if (aid === me) return ownAvatar();
  return (profilesCache.get(aid) || []).find((p) => p.avatar)?.avatar || null;
}
/** After the profile list refreshed: people whose card has no photo get their profile's. */
export function fillAvatars() {
  if (!famCache) return;
  for (const p of famCache.people.values()) if (!p.avatar) { const av = profileAvatarOf(p.aid, famCache.me); if (av) p.avatar = av; }
}
/** The family model now (sync, from the cache): null without a household. Builds it in the background the first time. */
export function famModel() {
  if (!famCache && !famLoading && readView()) { famLoading = true; rebuildFam().catch(() => {}).finally(() => { famLoading = false; }); }
  return famCache;
}
/** Is there a household whose family items this device may show? */
export const famAvailable = () => !!readView();
/** Have this device's pulls of the household's items and done spaces completed once? (#171 item 8: a device with an empty model must never conclude an item was deleted.) */
export async function famPulled() {
  const h = readView();
  if (!h?.spaces?.items || !h.spaces.done) return false;
  const a = await hget('spaces', h.spaces.items).catch(() => null);
  const b = await hget('spaces', h.spaces.done).catch(() => null);
  return !!a?.pulled && !!b?.pulled;
}
/**
 * Queue family records: ops = [{ space: 'items' | 'done' | 'own' | <accountId>, k, v }] (v null = delete). Each lands in
 * that space's outbox (the same pending mechanism as every household edit) and is pushed by the next sync, which starts now.
 * An <accountId> space is another person's account (owners only). Rejects NOT_ALLOWED for what the writer rules forbid.
 */
export async function famWrite(ops) {
  const h = readView();
  const me = I().readState().accountId;
  if (!h || !me) fail('NO_HOUSEHOLD', 'You’re not in a household.');
  const owner = h.role === 'owner';
  const by = new Map();
  for (const op of ops) {
    let desc;
    if (op.space === 'items') { if (!owner) fail('NOT_ALLOWED', 'Only owners can change family items.'); desc = { id: h.spaces.items, kind: 'items', keyring: `hk:${h.id}` }; }
    else if (op.space === 'done') desc = { id: h.spaces.done, kind: 'done', keyring: `hk:${h.id}` };
    else if (op.space === 'own' || op.space === me) { if (!owner && !/^fam\/[^/]+\/done\//.test(op.k)) fail('NOT_ALLOWED', 'Only owners can change family items.'); desc = { id: me, kind: 'own', keyring: me, aid: me }; }
    else { if (!owner) fail('NOT_ALLOWED', 'Only owners can change family items.'); desc = { id: op.space, kind: 'acct', keyring: op.space, aid: op.space }; }
    if (!by.has(desc.id)) by.set(desc.id, { desc, recs: {} });
    by.get(desc.id).recs[op.k] = op.v;
  }
  // One request per space; spaces that receive records go first and spaces that only lose records last (2.1 QA: a move writes the new
  // item / check-offs before the source copies are deleted, so a failure half-way never loses a check-off; at worst both exist).
  const groups = [...by.values()].sort((a, b) => Number(Object.values(b.recs).some((v) => v !== null)) - Number(Object.values(a.recs).some((v) => v !== null)));
  for (const { desc, recs } of groups) await putRecords(desc.id, desc, recs);
  await rebuildFam();
  if (I().readState().token) S.scheduleSync(0);
}
/**
 * This account's avatar for its person card (#169): the first synced, non-merged profile (ids sorted, so two devices agree) that has an
 * avatar the sync accepts; null when none does. (A photo the sync can't take must not stop the card from being written.)
 */
export function ownAvatar() {
  const merged = I().readState().merged || {};
  const ids = [...S.syncedIds()].filter((id) => !merged[id]).sort();
  const profs = getProfiles();
  let first = null;
  for (const id of ids) {
    const av = profs.find((p) => p.id === id)?.avatar;
    if (!av) continue;
    const r = S.validateValue({ kind: 'meta' }, { name: 'x', avatar: av }, SCHEMA_VERSION);
    if (!r.ok || !r.v?.avatar) continue;
    if (r.v.avatar.type === 'photo') return r.v.avatar; // a photo wins over an emoji / colour avatar of another profile
    first = first || r.v.avatar;
  }
  return first;
}
/** The card { name, avatar } this account writes, or null when even the name-only card is refused (a photo the sync can't take is left out). */
function personCardOf(st) {
  const name = st.displayName || st.username || 'Me';
  let r = S.validateValue({ kind: 'meta' }, { name, avatar: ownAvatar() }, SCHEMA_VERSION);
  if (!r.ok || !r.v) { console.warn('Household: person card refused, trying without the photo'); r = S.validateValue({ kind: 'meta' }, { name, avatar: null }, SCHEMA_VERSION); }
  return r.ok && r.v ? r.v : null;
}
/** This account's person card (name, avatar) in the done space, rewritten only when it changed. */
export async function ensurePersonCard(h, keys) {
  if (!h.spaces?.done) return;
  const st = I().readState();
  const card = personCardOf(st);
  if (!card) return;
  const sp = await hget('spaces', h.spaces.done).catch(() => null);
  const key = famKey.person(keys.accountId);
  const cur = sp?.pending?.[key] ? sp.pending[key].v : sp?.recs?.[key]?.v;
  if (cur && hashOf(cur) === hashOf(card)) return;
  await putRecords(h.spaces.done, { kind: 'done', keyring: `hk:${h.id}` }, { [key]: card });
}
