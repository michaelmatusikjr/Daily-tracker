// A person's open tasks on a day (from earlier, timed and anytime): mirrors Today (js/views/today.js) and js/family.js dayEntries for tasks.
import { occursOn, tasksOn, isTaskDone, isTaskMissed, sortAnytime, taskWeek, overdueTasks, carriedTasks, leftDay } from '../../js/logic.js';
import { addDays, startOfWeek, fmtTime, fmtDateShort } from '../../js/dates.js';
import { turnOf } from '../../js/turns.js';

const TASK_RE = /^[A-Za-z0-9_-]{1,40}\/task\/[^/]{1,100}$/;
const FAM_ITEM_RE = /^fam\/([A-Za-z0-9_-]{1,40})\/item\/([A-Za-z0-9_-]{1,40})$/;
const FAM_DONE_RE = /^fam\/([A-Za-z0-9_-]{1,40})\/done\/([A-Za-z0-9_-]{1,40})\/(\d{4}-\d{2}-\d{2})$/;
const ITEM_RE = /^item\/([A-Za-z0-9_-]{1,40})$/;
const DONE_RE = /^done\/([A-Za-z0-9_-]{1,40})\/(\d{4}-\d{2}-\d{2})(?:\/([A-Za-z0-9_-]{22}))?$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
// The household's first day of the week (0 Sunday, 1 Monday) rides the items-space meta record an owner writes.
export const weekStartOf = (items = [], hh = null) => (hh && items.some(({ k, v, author }) => k === 'meta' && hh.owners.has(author) && isObj(v) && v.weekStart === 1) ? 1 : 0);
const okTask = (t) => isObj(t) && typeof t.title === 'string' && !!t.title.trim() && typeof t.date === 'string' && DATE_RE.test(t.date);
const timed = (t) => typeof t.time === 'string' && /^\d{2}:\d{2}$/.test(t.time);
const ticked = (r) => isObj(r) && Number.isInteger(r.n) && r.n >= 1;
const ids = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string') : []);
function rotOf(r, fields) {
  if (!isObj(r) || typeof r.from !== 'string' || !DATE_RE.test(r.from)) return { from: fields.date };
  const prev = Array.isArray(r.prev) ? r.prev.filter((x) => isObj(x) && typeof x.from === 'string' && DATE_RE.test(x.from) && ids(x.who).length).map((x) => ({ from: x.from, who: ids(x.who) })) : [];
  const swaps = isObj(r.swaps) ? Object.fromEntries(Object.entries(r.swaps).filter(([d, a]) => DATE_RE.test(d) && typeof a === 'string')) : {};
  return { from: r.from, ...(prev.length ? { prev } : {}), swaps };
}

// Writer rules as on the phones (js/household/family.js rebuildFam): a row from anyone else counts for nothing.
export function openTasks({ me, day, own = [], items = [], done = [], hh = null }) {
  const tasks = [], fam = new Map(), weekDone = new Map();
  // The whole week's check-offs: a times-a-week task leaves the list once its count is met.
  const wsDay = weekStartOf(items, hh), ws = startOfWeek(day, wsDay), we = addDays(ws, 6);
  const doneOf = (id, d) => { let w = weekDone.get(id); if (!w) weekDone.set(id, w = new Map()); let e = w.get(d); if (!e) w.set(d, e = { any: null, per: {}, only: null }); return e; };
  // A carried task needs its due day's check-off (js/logic.js CARRY_SCAN); older ones are left out.
  const lo = addDays(day, -400);
  const inWeek = (d) => d >= (lo < ws ? lo : ws) && d <= we;
  for (const { k, v, author } of own) {
    if (!isObj(v)) continue;
    let m;
    if (TASK_RE.test(k)) { if (okTask(v)) tasks.push(v); continue; }
    if (!hh) continue;
    if ((m = FAM_ITEM_RE.exec(k))) {
      if (m[1] !== hh.id || v.kind !== 'task' || !(author === me || hh.owners.has(author))) continue;
      const { kind: _k, mode: _m, followers: _f, ...fields } = v;
      if (okTask(fields)) fam.set(m[2], { id: m[2], mode: 'only', who: [me], fields });
    } else if ((m = FAM_DONE_RE.exec(k))) {
      if (m[1] === hh.id && inWeek(m[3]) && (author === me || hh.owners.has(author))) doneOf(m[2], m[3]).only = v;
    }
  }
  if (hh) {
    for (const { k, v, author } of items) {
      const m = ITEM_RE.exec(k);
      if (!m || !isObj(v) || v.kind !== 'task' || !hh.owners.has(author) || !['anyone', 'everyone', 'rotate'].includes(v.mode)) continue;
      const { kind: _k, mode, who: w, open, also, followers: _f, rot, ...fields } = v;
      if (!okTask(fields)) continue;
      const who = w === 'all' ? [...hh.members] : ids(w).filter((a) => hh.members.has(a));
      if (!who.length) continue;
      const a0 = mode === 'everyone' ? null : also === 'all' || (open === true && mode === 'anyone' && !Array.isArray(also)) ? 'all' : ids(also).filter((a) => hh.members.has(a) && !who.includes(a));
      const helpers = a0 === 'all' || (Array.isArray(a0) && a0.length > 0);
      fam.set(m[1], { id: m[1], mode, who, fields, helpers, ...(mode === 'rotate' ? { rot: rotOf(rot, fields), order: ids(w) } : {}) });
    }
    for (const { k, v, author } of done) {
      const m = DONE_RE.exec(k);
      if (!m || !inWeek(m[2]) || !isObj(v)) continue;
      const [, id, d, aid] = m;
      // Also by someone who has left since.
      if (aid) { if (author === aid || hh.owners.has(author)) doneOf(id, d).per[aid] = v; }
      else if (author) doneOf(id, d).any = v;
    }
  }
  const mine = tasksOn({ tasks }, day, wsDay).filter((t) => !isTaskDone(t, day) && !isTaskMissed(t, day));
  const row = (t) => ({ title: t.title.trim(), ...(timed(t) ? { time: t.time } : {}) });
  const ownTimed = mine.filter(timed).map(row);
  const ownAny = sortAnytime(mine.filter((t) => !timed(t)).map((t) => ({ kind: 'task', item: t }))).map((x) => row(x.item));
  const model = { done: weekDone, people: hh?.members };
  // js/family.js anyRec: a tick made in one person's account still counts.
  const isDone = (it, e) => {
    if (!e) return false;
    const any = e.any || (it.helpers || (it.mode === 'anyone' && it.who.length === 1) ? e.only : null);
    return it.mode === 'only' ? ticked(e.only) : it.mode === 'everyone' ? ticked(e.per[me]) || !!e.per[me]?.skip : ticked(any) || Object.values(e.per).some(ticked);
  };
  const famOpen = [];
  for (const it of fam.values()) {
    if (!occursOn(it.fields, day)) continue;
    if (it.mode === 'rotate' ? turnOf(model, it, day) !== me : !it.who.includes(me)) continue;
    const w = weekDone.get(it.id);
    if (isDone(it, w?.get(day)) || taskWeek(it.fields, day, (d) => isDone(it, w?.get(d)), wsDay)?.hidden) continue;
    famOpen.push(it.fields);
  }
  famOpen.sort((a, b) => (a.order || 0) - (b.order || 0) || a.title.localeCompare(b.title));
  const early = [...overdueTasks({ tasks }, day).map((t) => ({ t, k: t.date })), ...carriedTasks({ tasks }, day)]
    .map(({ t, k }) => ({ title: t.title.trim(), due: k }));
  for (const it of fam.values()) {
    const d = leftDay(it.fields, day);
    if (!d || d < lo || (it.mode === 'rotate' ? turnOf(model, it, d) !== me : !it.who.includes(me)) || isDone(it, weekDone.get(it.id)?.get(d))) continue;
    early.push({ title: it.fields.title.trim(), due: d });
  }
  early.sort((a, b) => a.due.localeCompare(b.due));
  const allTimed = [...ownTimed, ...famOpen.filter(timed).map(row)].sort((a, b) => a.time.localeCompare(b.time));
  return [...early, ...allTimed, ...ownAny, ...famOpen.filter((f) => !timed(f)).map(row)];
}

const MAX_BODY = 240, MAX_LINE = 60;
// The service worker shows at most 240 characters of body.
export function listText(kind, rows) {
  const title = kind === 'am' ? `Today’s tasks: ${rows.length}` : `Still to do today: ${rows.length}`;
  const lines = rows.map(({ title: t, time, due }) => `• ${due ? fmtDateShort(due) + ' ' : time ? fmtTime(time) + ' ' : ''}${t.length > MAX_LINE ? t.slice(0, MAX_LINE - 1) + '…' : t}`);
  let shown = lines.length;
  const text = (n) => [...lines.slice(0, n), ...(n < lines.length ? [`+ ${lines.length - n} more`] : [])].join('\n');
  while (shown > 1 && text(shown).length > MAX_BODY) shown--;
  return { title, body: text(shown) };
}
