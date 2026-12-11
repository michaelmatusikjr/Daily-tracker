// Shared helpers, errors, listeners and the household IndexedDB. API: docs/sync/household-api.md.
import { closeExternal, getExternal } from '../store.js';
import * as S from '../sync.js';
import { fillAvatars, setFam } from './family.js';
import { set_openCtx } from './external.js';
import { dropKeyrings, oldRowsOf } from './cycle.js';
import { loadProfilesList, refreshName } from './status.js';


export const I = () => S.hhInternals;
export class HouseholdError extends Error { constructor(code, message, extra = {}) { super(message); this.code = code; Object.assign(this, extra); } }
export const fail = (code, message, extra) => { throw new HouseholdError(code, message, extra); };
export const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
export const ID_RE = /^[A-Za-z0-9_-]{22}$/;
export const PUB_RE = /^[A-Za-z0-9_-]{87}$/;
export const SECRET_RE = /^[A-Za-z0-9_-]{43}$/;
export const ROLES = new Set(['owner', 'member']);
export const editableKinds = ['task', 'habit', 'log'];
export const BLOB_MAX = 262144;
export const PUSH_MAX = 200;
export const COMPACT_OWNER_DELAY = 3 * 86400000;

// ---------- change listeners ----------
const listeners = new Set();
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
let changeBusy = null;
export function changed() {
  if (changeBusy) { changeBusy.again = true; return; }
  changeBusy = { again: false };
  (async () => {
    do {
      changeBusy.again = false;
      await loadProfilesList().catch(() => {});
      fillAvatars();
      await refreshName().catch(() => {});
      listeners.forEach((fn) => { try { fn(); } catch { } });
      try { I().changed(); } catch { }
    } while (changeBusy.again);
  })().finally(() => { changeBusy = null; });
}

// IndexedDB dailyTracker-household: other people's data, never in the profiles index.
const HDB = 'dailyTracker-household';
const HSTORES = ['profiles', 'spaces', 'people'];
let hdbp = null;
function hdb() {
  if (hdbp) return hdbp;
  hdbp = new Promise((resolve, reject) => {
    let req;
    try { req = indexedDB.open(HDB, 1); } catch (e) { reject(e); return; }
    req.onupgradeneeded = () => { for (const s of HSTORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s); };
    req.onsuccess = () => { const db = req.result; db.onversionchange = () => { db.close(); hdbp = null; }; resolve(db); };
    req.onerror = () => reject(req.error || new Error('IndexedDB unavailable'));
    req.onblocked = () => reject(new Error('IndexedDB blocked'));
  });
  hdbp.catch(() => { hdbp = null; });
  return hdbp;
}
export function tx(stores, mode, fn) {
  return hdb().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    const os = Object.fromEntries(stores.map((n) => [n, t.objectStore(n)]));
    let out;
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error || new Error('IndexedDB error'));
    t.onabort = () => reject(t.error || new Error('IndexedDB write was aborted'));
    try { fn(os, (v) => { out = v; }); } catch (e) { try { t.abort(); } catch { } reject(e); }
  }));
}
export const hget = (store, key) => tx([store], 'readonly', (os, done) => { const r = os[store].get(key); r.onsuccess = () => done(r.result ?? null); });
export const hput = (store, key, v) => tx([store], 'readwrite', (os) => { os[store].put(v, key); });
export const hall = (store) => tx([store], 'readonly', (os, done) => {
  const out = [];
  const r = os[store].openCursor();
  r.onsuccess = () => { const c = r.result; if (c) { out.push([c.key, c.value]); c.continue(); } else done(out); };
});
// One write queue per tab (user edits and sync merges never interleave); each write is one read-modify-write transaction.
let chain = Promise.resolve();
export function serial(fn) { const p = chain.then(fn); chain = p.catch(() => {}); return p; }
export const editSpace = (id, fn) => serial(() => tx(['spaces', 'profiles'], 'readwrite', (os, done) => {
  const r = os.spaces.get(id);
  r.onsuccess = () => {
    const out = fn(r.result || null, os);
    if (out === null) os.spaces.delete(id); else if (out) os.spaces.put(out, id);
    done(out);
  };
}));

/** Wipes other people's data and household keys; own data never. */
export async function wipeLocal({ notice = false } = {}) {
  if (getExternal()) closeExternal();
  set_openCtx(null);
  await serial(async () => {
    try { (await hdb()).close(); } catch { }
    hdbp = null;
    await new Promise((resolve) => {
      let req;
      try { req = indexedDB.deleteDatabase(HDB); } catch { resolve(); return; }
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
    });
  });
  // The own keyring stays: its later epochs read this account's own records.
  const me = I().readState().accountId;
  await dropKeyrings((k) => k !== 'kr:' + me);
  const st = I().readState();
  if (st.accountId) {
    I().patchState((x) => ({
      hh: x.hh ? { maxSeen: x.hh.maxSeen && x.accountId ? { [x.accountId]: x.hh.maxSeen[x.accountId] || 0 } : {} } : null,
      spaces: null, hhView: null, hhUnverified: null, hhWaiting: null, hhNotices: null, hhCompact: null,
      hhGone: notice ? { at: Date.now() } : null,
    }));
  }
  view = null;
  oldRowsOf.clear();
  setFam(null, '');
  changed();
}
export async function hasLocalData() {
  const st = I().readState();
  if (!st.hh?.id) return false;
  return (await hall('profiles').catch(() => [])).length > 0;
}

// ---------- in-memory cache of the last household view ----------
export let view = null;
export let lastError = null;
export let needsUnlock = false;
export function readView() {
  if (view) return view;
  const v = I().readState().hhView;
  return isObj(v) ? v : null;
}

export const set_view = (v) => (view = v);
export const set_lastError = (v) => (lastError = v);
export const set_needsUnlock = (v) => (needsUnlock = v);
