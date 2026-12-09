// Household reminders scheduled on the server by an OWNER's device (#171 item 8; SYNC.md › 2.0 household reminders; server 2.0.0).
// For every household task with a reminder, this device (an owner) uploads one reminder per assignee other than itself (`PUT
// /api/household/reminders`, full replace per item). The server fires it at reminder time to that person's devices, so it arrives even if
// they have not opened the app since the task was made; the assignee's own device also sends the same reminder through its ordinary push
// rules (js/familyRemind.js) with the SAME notification tag (`fam:<item id>:<date>`), so only one shows. A completion event (the
// completion tag, js/watch.js) cancels that day. The text is sealed under the assignee's account-keyring notifyKey (like a nudge);
// the server sees tags, times and ciphertext only.
//   Anyone / Only: the assignees; Everyone: each person's own tick cancels their reminder (the `famx/` tag on their account keyring);
//   Take turns: one rule per person that skips the days that aren't their turn, valid ROT_HORIZON days ahead (re-sent daily).
import * as F from './family.js';
import * as HH from './household.js';
import * as S from './sync.js';
import * as W from './watch.js';
import * as C from './syncCrypto.js';
import { todayKey, addDays } from './dates.js';
import { reminderText } from './logic.js';
import { getState } from './store.js';
import { reminderMinutes, notTurnDays, ROT_HORIZON } from './familyRemind.js';

const I = () => S.hhInternals;
const SENT_KEY = 'dailyTracker:hhRemSent';
const RECUR = new Set(['daily', 'weekdays', 'weekly', 'monthly', 'interval']);
const te = new TextEncoder();
const near = (keys, from, to) => [...new Set(keys)].filter((k) => k >= from && k <= to).sort().slice(-400);
const sha22 = async (t) => C.b64u(new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(t)))).slice(0, 22);
const hashStr = (t) => { let h = 0; for (let i = 0; i < t.length; i++) h = (Math.imul(31, h) + t.charCodeAt(i)) | 0; return String(h); };
const readSent = () => { try { const v = JSON.parse(localStorage.getItem(SENT_KEY) || 'null'); return v && typeof v === 'object' && v.items ? v : null; } catch { return null; } };
const writeSent = (v) => { try { if (v) localStorage.setItem(SENT_KEY, JSON.stringify(v)); else localStorage.removeItem(SENT_KEY); } catch { /* ignore */ } };

let apiOff = false; // a 404 from the server: it is older than 2.0.0
const api = async () => !apiOff && I().householdRemindApi();
const myAid = () => I().readState().accountId || null;

/** The completion tag's keyring and ref for one assignee of an item. */
function completionTarget(m, it, aid) {
  if (it.mode === 'everyone') return { kr: aid, ref: `famx/${m.hid}/${it.id}` };
  if (it.mode === 'only') return { kr: aid, ref: `fam/${m.hid}/item/${it.id}` };
  return { kr: `hk:${m.hid}`, ref: `item/${it.id}` };
}
/**
 * The reminders of one household task: [{ id, to, keyring, epoch, tag, encEpoch, ptag, rule, enc, plain }] (`plain` for the signature only),
 * [] when nothing is to be scheduled, or null when this device lacks keys it needs (then nothing about the item is sent).
 */
export async function remindersFor(m, it, today = todayKey()) {
  if (it.kind !== 'task') return [];
  const rem = reminderMinutes(it.fields, it.mode);
  if (!rem) return [];
  const f = it.fields;
  const recur = RECUR.has(f.recur?.type) ? f.recur.type : 'none';
  const rot = it.mode === 'rotate';
  const from = addDays(today, -1), until = addDays(today, ROT_HORIZON);
  const out = [];
  for (const aid of it.who) {
    if (aid === m.me) continue; // the owner's own reminders are their own push rules (js/familyRemind.js)
    const done = it.mode === 'everyone' ? F.doneDays(it.id, aid) : F.doneDays(it.id);
    if (recur === 'none' && (done.length || f.date < from)) continue;
    const ct = completionTarget(m, it, aid);
    const e = W.curEpoch(ct.kr);
    const k1 = e === null ? null : await W.ringKeys(ct.kr, e);
    const er = W.curEpoch(aid);
    const k2 = er === null ? null : await W.ringKeys(aid, er);
    if (!k1 || !k2) return null;
    const mins = rem.mins;
    const time = `${String(Math.floor((((mins % 1440) + 1440) % 1440) / 60)).padStart(2, '0')}:${String((((mins % 1440) + 1440) % 1440) % 60).padStart(2, '0')}`;
    const rule = {
      time, offsetDays: Math.floor(mins / 1440),
      recur: recur === 'none' ? { type: 'none' } : { type: recur, start: f.date, ...(recur === 'weekly' ? { days: f.recur.days || [] } : {}), ...(recur === 'interval' ? { interval: Math.max(1, f.recur.interval || 1) } : {}) },
      exceptions: near(f.exceptions || [], from, '9999-12-31'),
      skipDates: near([...done, ...(rot ? notTurnDays(m, it, aid, from, until) : [])], from, rot ? until : addDays(today, 60)),
      ...(rot ? { until } : {}),
    };
    if (rule.offsetDays < -1 || rule.offsetDays > 1) continue; // the server only takes -1..1: skip this row, never fail the whole chunk
    if (recur === 'none') rule.date = f.date;
    const t = reminderText({ kind: rem.timed ? 'task' : 'anytime', name: f.title, profile: 'Household', lead: rem.lead, time: f.time, fmt: getState().settings?.timeFormat || '12' });
    const plain = { title: t.title.slice(0, 120), body: t.body.slice(0, 240), url: W.familyItemLink(it.id, 'today') };
    const id = `r${(await sha22('r:' + it.id + ':' + aid)).slice(0, 21)}`;
    const tag = await W.tagOf(k1, ct.ref);
    out.push({ id, to: aid, keyring: ct.kr, epoch: e, tag, encEpoch: er, ptag: `fam:${it.id}`, rule, plain, enc: await W.seal(k2.notifyKey, id, plain) });
  }
  return out;
}

let running = null, queued = false;
/**
 * Send what changed (owners with the 2.0 server, the household loaded). Items whose reminders are unchanged since the last send are skipped
 * (`dailyTracker:hhRemSent`); items sent before and gone / without reminders now are sent with an empty list. → 'sent' | 'same' | 'skip' | 'offline'.
 */
export function sync({ force = false } = {}) {
  if (running) { queued = true; return running; }
  running = (async () => {
    const m = F.model();
    const aid = myAid();
    if (!m || m.role !== 'owner' || !aid || !I().readState().token) return 'skip';
    if (!(await HH.famPulled())) return 'skip'; // an empty model must never read as "everything was deleted"
    if (!(await api())) return 'skip';
    const today = todayKey();
    // What the server holds for the household's items (a clear after an edit by ANOTHER owner device must reach it too).
    let srv;
    try { srv = new Map(((await I().authed('GET', '/api/household/reminders'))?.items || []).map((x) => [x.item, x])); } catch (e) { if (e?.status === 0) return 'offline'; srv = new Map(); }
    const prev = readSent();
    const sent = prev && prev.aid === aid ? { ...prev.items } : {};
    const horizon = today; // the signature includes the day: rotation rules move on each day
    const changes = [];
    const next = { ...sent };
    for (const it of m.items.values()) {
      let rows;
      try { rows = await remindersFor(m, it, today); } catch { rows = null; }
      if (rows === null) continue; // keys missing: leave what the server has
      const sig = hashStr(JSON.stringify([horizon, it.rev, rows.map((r) => [r.id, r.to, r.keyring, r.epoch, r.tag, r.encEpoch, r.rule, r.plain])]));
      const onServer = srv.get(it.id);
      if (!rows.length && !(it.id in sent) && !(onServer && onServer.rev <= (it.rev || 0))) continue; // never had any, has none
      if (!force && sent[it.id] === sig) continue;
      // A rev from the future can only come from a device with a wrong clock: it must not strand later edits.
      const rev = onServer && onServer.rev > Date.now() + 300000 ? onServer.rev + 1 : it.rev || 0;
      changes.push({ item: it.id, rev, reminders: rows.map(({ plain, ...r }) => r), sig, empty: !rows.length });
    }
    // Items this device sent before that are gone from the (loaded) model: delete their rows.
    for (const id of Object.keys(sent)) if (!m.items.has(id)) changes.push({ item: id, rev: Number.MAX_SAFE_INTEGER, reminders: [], sig: null, gone: true });
    if (!changes.length) return 'same';
    const tz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } })();
    for (let i = 0; i < changes.length; i += 10) { // few items per request: the server's database budget
      const part = changes.slice(i, i + 10);
      try {
        const r = await I().authed('PUT', '/api/household/reminders', { tz, items: part.map((c) => ({ item: c.item, rev: c.rev, reminders: c.reminders })) });
        const stale = new Set(r?.stale || []);
        for (const c of part) {
          if (stale.has(c.item)) continue; // refused as stale: stays pending (sent again at the next cycle)
          if (c.empty || c.gone) delete next[c.item]; else next[c.item] = c.sig;
        }
        writeSent({ aid, items: next });
      } catch (e) {
        if (e?.status === 0) return 'offline';
        if (e?.status === 404 && !e?.code) { apiOff = true; return 'skip'; }
        if (e?.code === 'EPOCH' || e?.code === 'NOT_ENTITLED' || e?.code === 'NOT_IN_HOUSEHOLD' || e?.code === 'REMIND_LIMIT') return 'skip'; // keys moved / someone left: the next cycle recomputes
        throw e;
      }
    }
    return 'sent';
  })().catch(() => 'skip').finally(() => { running = null; if (queued) { queued = false; schedule(1500); } });
  return running;
}
let timer = null;
/** Debounced `sync()`. */
export function schedule(delay = 4000) { clearTimeout(timer); timer = setTimeout(() => { sync().catch(() => {}); }, delay); }

/** An item was deleted on this device (js/family.js): its reminders are removed from the server right away (queued when offline). */
const DEL_KEY = 'dailyTracker:hhRemDel';
const readDel = () => { try { const v = JSON.parse(localStorage.getItem(DEL_KEY) || '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 60) : []; } catch { return []; } };
async function flushDeletes() {
  const ids = readDel();
  if (!ids.length || !(await api())) return;
  const batch = ids.slice(0, 10);
  try {
    const r = await I().authed('PUT', '/api/household/reminders', { tz: 'UTC', items: batch.map((item) => ({ item, rev: Number.MAX_SAFE_INTEGER, reminders: [] })) });
    const stale = new Set(r?.stale || []); // refused as stale: stays queued, never dropped
    const left = [...ids.slice(10), ...batch.filter((x) => stale.has(x))];
    if (left.length) localStorage.setItem(DEL_KEY, JSON.stringify(left)); else localStorage.removeItem(DEL_KEY);
    const prev = readSent();
    if (prev) { for (const id of batch) if (!stale.has(id)) delete prev.items[id]; writeSent(prev); }
    if (ids.length > 10) setTimeout(() => flushDeletes().catch(() => {}), 300);
  } catch (e) { if (e?.status === 404 && !e?.code) apiOff = true; /* offline or refused: tried again at the next sync */ }
}
F.onFamilyDeleted((id) => {
  if (F.model()?.role !== 'owner') return;
  try { localStorage.setItem(DEL_KEY, JSON.stringify([...new Set([...readDel(), id])])); } catch { /* ignore */ }
  setTimeout(() => flushDeletes().catch(() => {}), 500);
});

let started = false;
/** Wire it: after household changes and syncs, when the app is back, and once a day. Call once at start. */
export function initHhRemind() {
  if (started) return;
  started = true;
  HH.onFamilyChange(() => schedule(3000));
  S.onSyncChange(() => schedule(5000));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) schedule(3000); });
  window.addEventListener('online', () => schedule(1500));
  setInterval(() => schedule(1000), 6 * 3600000);
  setTimeout(() => { flushDeletes().catch(() => {}); schedule(2000); }, 2500);
  S.onSyncChange(() => {
    if (!I().readState().token) { try { localStorage.removeItem(DEL_KEY); localStorage.removeItem(SENT_KEY); } catch { /* ignore */ } return; } // signed out: nothing of this account stays queued
    flushDeletes().catch(() => {});
  });
}
export const _test = { remindersFor, sync };
