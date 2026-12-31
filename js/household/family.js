// Family items: the model, writes and their rules.
import { SCHEMA_VERSION, getProfiles, hashOf } from '../store.js';
import * as S from '../sync.js';
import { I, ID_RE, fail, hall, hget, isObj, readView } from './core.js';
import { putRecords } from './flows.js';
import { ownersNow } from './records.js';
import { profilesCache, shownName } from './status.js';
import { askNorm, askPlanted, buildAsks, buildDid, buildAway, buildFasks, buildHoffs, buildWk, isAskKey } from './asks.js';
import { COUNT_MAX } from '../habitRules.js';
import { isValidKey, toKey, todayKey } from '../dates.js';
import { applyAccepted, linkWeeks } from '../lendPlan.js';
import { forgetNames, rememberNames } from './names.js';

// Writers' rules are applied here on receipt (the server only knows spaces); every row's author is `writer`.
// ---------- record paths ----------
const FAM_ITEM_RE = /^fam\/([A-Za-z0-9_-]{1,40})\/item\/([A-Za-z0-9_-]{1,40})$/;
const FAM_DONE_RE = /^fam\/([A-Za-z0-9_-]{1,40})\/done\/([A-Za-z0-9_-]{1,40})\/(\d{4}-\d{2}-\d{2})$/;
const ITEM_RE = /^item\/([A-Za-z0-9_-]{1,40})$/;
const DONE_RE = /^done\/([A-Za-z0-9_-]{1,40})\/(\d{4}-\d{2}-\d{2})(?:\/([A-Za-z0-9_-]{22}))?$/;
const PERSON_RE = /^person\/([A-Za-z0-9_-]{22})$/;
const MAX_WHO = 12;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_PREV = 6;
const MAX_SWAPS = 60;
export function normRot(r) {
  if (!isObj(r) || typeof r.from !== 'string' || !DATE_RE.test(r.from)) return null;
  // `prev`: earlier rotations, so days before `from` keep the turns they had.
  const prev = [];
  if (Array.isArray(r.prev)) for (const x of r.prev.slice(-MAX_PREV)) if (isObj(x) && typeof x.from === 'string' && DATE_RE.test(x.from) && Array.isArray(x.who) && x.who.length >= 1 && x.who.length <= MAX_WHO && x.who.every((a) => typeof a === 'string' && ID_RE.test(a))) prev.push({ from: x.from, who: [...new Set(x.who)] });
  // `swaps`: a day's turn given to someone else; the rotation carries on as before.
  const swaps = {};
  if (isObj(r.swaps)) for (const d of Object.keys(r.swaps).filter((x) => DATE_RE.test(x)).sort().slice(-MAX_SWAPS)) if (typeof r.swaps[d] === 'string' && ID_RE.test(r.swaps[d])) swaps[d] = r.swaps[d];
  return { from: r.from, ...(prev.length ? { prev } : {}), ...(Object.keys(swaps).length ? { swaps } : {}) };
}
/** A bad value is null: the field is dropped, never the item. */
export function normAlso(a) {
  if (a === 'all') return 'all';
  if (Array.isArray(a) && a.length >= 1 && a.length <= MAX_WHO && a.every((x) => typeof x === 'string' && ID_RE.test(x))) return [...new Set(a)];
  return null;
}
export function alsoOf(v) {
  if (!isObj(v) || !(v.mode === 'anyone' || v.mode === 'rotate')) return null;
  return normAlso(v.also) || (v.open === true && v.mode === 'anyone' ? 'all' : null);
}
function famNormItem(v, id, sv, items) {
  if (!isObj(v)) return { ok: false };
  const { kind, mode, who, open: _open, also: _also, hh, followers, rot, since, gaps, ...rest } = v;
  if (kind !== 'task' && kind !== 'habit') return { ok: false };
  if (items ? !(mode === 'anyone' || mode === 'everyone' || mode === 'rotate') : mode !== 'only') return { ok: false };
  const rotation = mode === 'rotate' ? normRot(rot) : null;
  if (mode === 'rotate' && (kind !== 'task' || !rotation || !Array.isArray(who) || new Set(who).size < 2)) return { ok: false };
  let w = null;
  if (items) {
    if (who === 'all') w = 'all';
    else if (Array.isArray(who) && who.length >= 1 && who.length <= MAX_WHO && who.every((a) => typeof a === 'string' && ID_RE.test(a))) w = [...new Set(who)];
    else return { ok: false };
  }
  if (rest.id !== id) return { ok: false };
  delete rest.attachments;
  delete rest.alsoDone; delete rest.lentDays; // worked out from the household's rows (lendPlan.js linkWeeks), never stored
  const r = S.validateValue({ kind, id }, rest, sv);
  if (!r.ok || !r.v) return { ok: false };
  const helpers = items ? alsoOf(v) : null;
  const from = kind === 'habit' && sinceOfItem(since), off = kind === 'habit' && gapsOfItem(gaps);
  // Bad `followers` entries drop the field, never the item.
  const fol = Array.isArray(followers) && followers.length <= MAX_WHO && followers.every((a) => typeof a === 'string' && ID_RE.test(a)) ? [...new Set(followers)] : null;
  return { ok: true, v: { kind, mode, ...(items ? { who: w } : {}), ...(rotation ? { rot: rotation } : {}), ...(helpers ? { also: helpers } : {}), ...(items && hh === true && (mode === 'anyone' || mode === 'rotate') ? { hh: true } : {}), ...(fol ? { followers: fol } : {}), ...(from ? { since: from } : {}), ...(off ? { gaps: off } : {}), ...r.v } };
}
/** `since`: the first day of a habit's people whose start isn't the item's own. */
function sinceOfItem(v) {
  const l = isObj(v) ? Object.entries(v).filter(([a, d]) => ID_RE.test(a) && isValidKey(d)).slice(-MAX_WHO) : [];
  return l.length ? Object.fromEntries(l) : null;
}
/** `gaps`: the days someone was taken off a habit, `to` not included. */
function gapsOfItem(v) {
  const day = (r) => isObj(r) && isValidKey(r.from) && (r.to === undefined || (isValidKey(r.to) && r.to > r.from));
  const l = isObj(v) ? Object.entries(v).filter(([a, d]) => ID_RE.test(a) && Array.isArray(d)).map(([a, d]) => [a, d.filter(day).slice(-12).map((r) => ({ from: r.from, ...(r.to ? { to: r.to } : {}) }))]).filter(([, d]) => d.length).slice(-MAX_WHO) : [];
  return l.length ? Object.fromEntries(l) : null;
}
/** `did`: whose check-off it was before an owner gave a one-person item to someone else. `nt`: `at` is only the day, no time was given. `d`: the day where it was done, since `at` can be another day in another time zone. `skip`: not done, this person sits the day out (away). Before 4.30 a skip read as done. */
function famNormDone(v) {
  if (v === null) return { ok: true, v: null };
  if (!isObj(v) || !Number.isInteger(v.n) || v.n < 1 || v.n > COUNT_MAX || !Number.isFinite(v.at) || typeof v.by !== 'string' || !ID_RE.test(v.by)) return { ok: false };
  return { ok: true, v: { n: v.n, at: Math.round(v.at), by: v.by, ...(typeof v.turn === 'string' && ID_RE.test(v.turn) ? { turn: v.turn } : {}), ...(typeof v.cov === 'string' && ID_RE.test(v.cov) ? { cov: v.cov } : {}), ...(typeof v.did === 'string' && ID_RE.test(v.did) ? { did: v.did } : {}), ...(v.nt === 1 ? { nt: 1 } : {}), ...(isValidKey(v.d) ? { d: v.d } : {}), ...(v.skip === 1 ? { skip: 1 } : {}) } };
}
export function famNorm(k, v, sv) {
  let m;
  if ((m = FAM_ITEM_RE.exec(k))) return v === null ? { ok: true, v: null } : famNormItem(v, m[2], sv, false);
  if (FAM_DONE_RE.test(k) || DONE_RE.test(k)) return famNormDone(v);
  if ((m = ITEM_RE.exec(k))) return v === null ? { ok: true, v: null } : famNormItem(v, m[1], sv, true);
  if (isAskKey(k)) return askNorm(k, v, sv);
  if (PERSON_RE.test(k)) {
    if (v === null) return { ok: true, v: null };
    const r = S.validateValue({ kind: 'meta' }, v, sv);
    return r.ok && r.v ? { ok: true, v: r.v } : { ok: false };
  }
  return { ok: false };
}
export const famKey = {
  item: (id) => `item/${id}`,
  onlyItem: (hid, id) => `fam/${hid}/item/${id}`,
  onlyDone: (hid, id, date) => `fam/${hid}/done/${id}/${date}`,
  anyDone: (id, date) => `done/${id}/${date}`,
  everyDone: (id, date, aid) => `done/${id}/${date}/${aid}`,
  person: (aid) => `person/${aid}`,
};

let famCache = null;
let famSig = '';
let famLoading = false;
const famSubs = new Set();
export function onFamilyChange(fn) { famSubs.add(fn); return () => famSubs.delete(fn); }
export function setFam(model, sig) {
  famCache = model;
  if (sig === famSig) return;
  famSig = sig;
  famSubs.forEach((fn) => { try { fn(); } catch { } });
}
/**
 * Items by someone no longer an owner are rewritten by this owner device from the copy it accepted while they were an
 * owner, never from fresh server content. Their Everyone completions for others are dropped.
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
    const desc = sp.kind === 'items' ? { kind: 'items' } : sp.kind === 'own' ? { kind: 'own', aid: me } : { kind: 'acct', aid: sp.aid };
    await putRecords(id, desc, recs);
  }
}
/** `aid` is no longer here: what they finished goes from their account (this phone's copy) to the household's items. */
export async function keepPast(h, aid) {
  const sp = h?.role === 'owner' && h.spaces ? await hget('spaces', aid).catch(() => null) : null;
  if (!sp || !isObj(sp.recs)) return;
  const rows = new Map(Object.entries(sp.recs).map(([k, r]) => [k, r.v])), shared = await hget('spaces', h.spaces.items).catch(() => null);
  for (const [k, p] of Object.entries(sp.pending || {})) rows.set(k, p.v);
  const today = todayKey(), items = {}, ticks = {};
  for (const [k, v] of rows) {
    const id = FAM_ITEM_RE.exec(k)?.[2], key = id && famKey.item(id);
    if (!v || v.kind !== 'task' || !id || shared?.recs?.[key] || shared?.pending?.[key]) continue;
    const mine = [...rows].filter(([x, r]) => r && FAM_DONE_RE.exec(x)?.[2] === id);
    if (!mine.length || !((v.recur?.type || 'none') === 'none' || v.endsOn < today)) continue;
    items[key] = { ...v, mode: 'anyone', who: [aid] };
    for (const [x, r] of mine) ticks[famKey.anyDone(id, x.slice(-10))] = { n: r.n, at: r.at, by: r.did || aid, ...(r.nt ? { nt: 1 } : {}), ...(r.d ? { d: r.d } : {}) };
  }
  if (!Object.keys(items).length) return;
  await putRecords(h.spaces.done, { kind: 'done' }, ticks);
  await putRecords(h.spaces.items, { kind: 'items' }, items);
}
export function donePassed(rec, owners) {
  let m;
  if ((m = DONE_RE.exec(rec.k)) && m[3]) return !(rec.w === m[3] || owners.has(rec.w));
  if ((m = PERSON_RE.exec(rec.k))) return rec.w !== m[1];
  return isAskKey(rec.k) && askPlanted(rec.k, rec.w);
}
/** A check-off that arrived after a one-person habit went to someone else is still its doer's. */
export function adoptLate(items, done) {
  for (const it of items.values()) if (it.kind === 'habit' && it.mode === 'everyone') for (const e of done.get(it.id)?.values() || []) {
    const aid = e.only && (e.only.did || e.only.target);
    if (aid && !e.per[aid] && !e.off.has(aid)) e.per[aid] = e.only;
  }
}
export async function rebuildFam() {
  const st = I().readState();
  const h = readView();
  const me = st.accountId;
  if (!h || !me || !h.spaces) { forgetNames(); setFam(null, ''); return null; }
  const members = new Map((h.members || []).map((m) => [m.accountId, m]));
  const owners = await ownersNow(h);
  const all = await hall('spaces').catch(() => []);
  const accItems = new Map(), spItems = new Map(), done = new Map(), cards = new Map();
  const doneOf = (id, date) => { let d = done.get(id); if (!d) done.set(id, d = new Map()); let e = d.get(date); if (!e) d.set(date, e = { any: null, per: {}, only: null, off: new Set() }); return e; };
  const sig = [], askRows = [], once = [], today = todayKey();
  for (const [, sp] of all) if (sp?.kind === 'done' && isObj(sp.recs)) for (const [k, r] of Object.entries(sp.recs)) { const m = PERSON_RE.exec(k); if (m && r.v && r.w === m[1]) cards.set(m[1], r.v); }
  // Someone who left still did what they did: their card keeps the name.
  const known = (aid) => members.has(aid) || cards.has(aid);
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
        const { kind, mode, who: _w, open: _o, also: _a, hh: _h, followers, rot, since, gaps, ...fields } = v;
        let who = v.who === 'all' ? [...members.keys()] : v.who.filter((a) => members.has(a));
        const gone = !who.length && v.who !== 'all';
        if (gone) who = v.who.filter(known);
        if (!who.length) continue;
        if (gone && !(fields.endsOn < today)) { if (kind !== 'task' || (fields.recur?.type || 'none') !== 'none') continue; once.push(m[1]); }
        const a0 = alsoOf(v);
        const also = a0 === 'all' ? 'all' : Array.isArray(a0) ? a0.filter((a) => members.has(a) && !who.includes(a)) : null;
        // `order` keeps people who left, so the cycle length never changes.
        spItems.set(m[1], { id: m[1], kind, mode, who, fields, loc: 'items', author, also: also && also.length ? also : null, hh: v.hh === true && (mode === 'anyone' || mode === 'rotate'), followers: Array.isArray(followers) ? followers : null, ...(since ? { since } : {}), ...(gaps ? { gaps } : {}), ...(mode === 'rotate' ? { rot: normRot(rot) || { from: fields.date || '1970-01-01' }, order: v.who.filter((a) => typeof a === 'string') } : {}), rev: Math.floor(Number(t)) || 0 });
        sig.push(`i${k}${t}${author}`);
      } else if (sp.kind === 'done' && (m = DONE_RE.exec(k))) {
        if (v === null) continue;
        const [, id, date, aid] = m;
        if (aid ? !(author === aid || owners.has(author)) || !known(aid) : !known(author)) continue;
        const e = doneOf(id, date);
        const nt = { ...(v.nt ? { nt: 1 } : {}), ...(v.d ? { d: v.d } : {}) };
        if (aid && v.skip) e.off.add(aid); else if (aid) e.per[aid] = { n: v.n, at: v.at, author, by: typeof v.by === 'string' ? v.by : null, ...nt }; else e.any = { n: v.n, at: v.at, author, by: typeof v.by === 'string' ? v.by : null, turn: typeof v.turn === 'string' ? v.turn : null, cov: typeof v.cov === 'string' ? v.cov : null, ...nt };
        sig.push(`d${k}${t}${author}`);
      } else if (sp.kind === 'done' && isAskKey(k)) {
        askRows.push({ k, v, t, author });
        sig.push(`a${k}${t}${author}`);
      } else if (sp.kind === 'done' && (m = PERSON_RE.exec(k))) {
        if (v === null || author !== m[1]) continue;
        cards.set(m[1], v);
        sig.push(`p${k}${t}`);
      } else if (target && (m = FAM_ITEM_RE.exec(k))) {
        if (m[1] !== h.id || v === null || !(owners.has(author) || (sp.kind === 'own' && author === me)) || !members.has(target)) continue;
        const { kind, mode, followers, since, gaps, ...fields } = v;
        accItems.set(m[2], { id: m[2], kind, mode: 'only', who: [target], fields, loc: sp.kind === 'own' ? 'own' : target, author, followers: Array.isArray(followers) ? followers : null, ...(since ? { since } : {}), ...(gaps ? { gaps } : {}), rev: Math.floor(Number(t)) || 0 });
        sig.push(`o${k}${t}${author}`);
      } else if (target && (m = FAM_DONE_RE.exec(k))) {
        if (m[1] !== h.id || v === null || !(author === target || owners.has(author))) continue;
        doneOf(m[2], m[3]).only = { n: v.n, at: v.at, author, target, by: typeof v.by === 'string' ? v.by : null, ...(v.did && owners.has(author) ? { did: v.did } : {}), ...(v.nt ? { nt: 1 } : {}), ...(v.d ? { d: v.d } : {}) };
        sig.push(`n${k}${t}${author}`);
      }
    }
  }
  // Nobody left on it: kept once it was done.
  for (const id of once) if (![...(done.get(id)?.values() || [])].some((e) => e.any || Object.keys(e.per).length)) spItems.delete(id);
  const items = new Map([...accItems, ...spItems]);
  adoptLate(items, done);
  const people = new Map();
  for (const [aid, m] of members) {
    const c = cards.get(aid);
    people.set(aid, { aid, username: m.username, name: shownName(m) || c?.name || '', avatar: c?.avatar || profileAvatarOf(aid, me) || null, role: m.role, me: aid === me, ...(m.joinedAt ? { joined: toKey(new Date(m.joinedAt)) } : {}) });
    sig.push(`m${aid}${shownName(m)}${m.role}${c ? hashOf(c.avatar || '') + c.name : ''}`);
  }
  const past = new Map([...cards].filter(([aid]) => !members.has(aid)).map(([aid, c]) => [aid, { aid, username: '', name: c.name || '', avatar: c.avatar || null, role: null, me: false, left: true }]));
  const { asks, orphans } = buildAsks(askRows, members, owners);
  const did = buildDid(askRows, members), away = buildAway(askRows, members, owners), fa = buildFasks(askRows, members, owners), ho = buildHoffs(askRows, asks, fa.fasks, members, owners);
  sig.push(`t${new Date().toDateString()}`); // a request can expire overnight
  const model = { hid: h.id, me, role: h.role, owners, people, past, items, done, asks, askOrphans: orphans, did, away, fasks: fa.fasks, faskOrphans: fa.orphans, hoffs: ho.hoffs, hoffStale: ho.stale };
  model.names = await rememberNames(h.id, items, done);
  const { wk, old } = buildWk(askRows, members);
  Object.assign(model, { wk, wkOld: old }, applyAccepted(model));
  linkWeeks(model);
  setFam(model, sig.sort().join('|'));
  return model;
}
function profileAvatarOf(aid, me = I().readState().accountId) {
  if (aid === me) return ownAvatar();
  return (profilesCache.get(aid) || []).find((p) => p.avatar)?.avatar || null;
}
export function fillAvatars() {
  if (!famCache) return;
  for (const p of famCache.people.values()) if (!p.avatar) { const av = profileAvatarOf(p.aid, famCache.me); if (av) p.avatar = av; }
}
export function famModel() {
  if (!famCache && !famLoading && readView()) { famLoading = true; rebuildFam().catch(() => {}).finally(() => { famLoading = false; }); }
  return famCache;
}
export const famAvailable = () => !!readView();
/** A device with an empty model must never conclude an item was deleted. */
export async function famPulled(aid = null) {
  const h = readView();
  if (!h?.spaces?.items || !h.spaces.done) return false;
  const a = await hget('spaces', h.spaces.items).catch(() => null);
  const b = await hget('spaces', h.spaces.done).catch(() => null);
  const c = !aid || aid === I().readState().accountId || (await hget('spaces', aid).catch(() => null))?.pulled;
  return !!a?.pulled && !!b?.pulled && !!c;
}
/** Rejects NOT_ALLOWED for what the writer rules forbid. */
export async function famWrite(ops) {
  const h = readView();
  const me = I().readState().accountId;
  if (!h || !me) fail('NO_HOUSEHOLD', 'You’re not in a household.');
  const owner = h.role === 'owner';
  const by = new Map();
  for (const op of ops) {
    let desc;
    if (op.space === 'items') { if (!owner) fail('NOT_ALLOWED', 'Only owners can change family items.'); desc = { id: h.spaces.items, kind: 'items' }; }
    else if (op.space === 'done') desc = { id: h.spaces.done, kind: 'done' };
    else if (op.space === 'own' || op.space === me) { if (!owner && !/^fam\/[^/]+\/done\//.test(op.k)) fail('NOT_ALLOWED', 'Only owners can change family items.'); desc = { id: me, kind: 'own', aid: me }; }
    else { if (!owner) fail('NOT_ALLOWED', 'Only owners can change family items.'); desc = { id: op.space, kind: 'acct', aid: op.space }; }
    if (!by.has(desc.id)) by.set(desc.id, { desc, recs: {} });
    by.get(desc.id).recs[op.k] = op.v;
  }
  // Spaces that receive records go first: a move writes the new copy before deleting the old, so a failure never loses a check-off.
  const groups = [...by.values()].sort((a, b) => Number(Object.values(b.recs).some((v) => v !== null)) - Number(Object.values(a.recs).some((v) => v !== null)));
  for (const { desc, recs } of groups) await putRecords(desc.id, desc, recs);
  await rebuildFam();
  if (I().readState().token) S.scheduleSync(0);
}
/** Ids sorted, so two devices agree; a photo sync can't take must not stop the card being written. */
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
    if (r.v.avatar.type === 'photo') return r.v.avatar;
    first = first || r.v.avatar;
  }
  return first;
}
/** The name the household knows them by, invite name included: it stays on what they did after they leave. */
function personCardOf(st, h, aid) {
  const name = st.displayName || shownName((h.members || []).find((m) => m.accountId === aid)) || st.username || 'Me';
  let r = S.validateValue({ kind: 'meta' }, { name, avatar: ownAvatar() }, SCHEMA_VERSION);
  if (!r.ok || !r.v) { console.warn('Household: person card refused, trying without the photo'); r = S.validateValue({ kind: 'meta' }, { name, avatar: null }, SCHEMA_VERSION); }
  return r.ok && r.v ? r.v : null;
}
export async function ensurePersonCard(h, keys) {
  if (!h.spaces?.done) return;
  const st = I().readState();
  const card = personCardOf(st, h, keys.accountId);
  if (!card) return;
  const sp = await hget('spaces', h.spaces.done).catch(() => null);
  const key = famKey.person(keys.accountId);
  const cur = sp?.pending?.[key] ? sp.pending[key].v : sp?.recs?.[key]?.v;
  if (cur && hashOf(cur) === hashOf(card)) return;
  await putRecords(h.spaces.done, { kind: 'done' }, { [key]: card });
}
