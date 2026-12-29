// Household stats views.
import { h, openSheet } from '../ui.js';
import { getState } from '../store.js';
import { ctx } from '../ctx.js';
import { todayKey, fmtDateShort, fmtTime, toKey, pad, rangeLabel, addMonths, monthStart, weekStartDay } from '../dates.js';
import { avatarEl } from '../profiles.js';
import { icon } from '../icons.js';
import { hhPic } from '../householdPhoto.js';
import * as F from '../family.js';
import * as HH from '../household.js';
import { normalize } from '../store/normalize.js';
import { periodMenu, openRangePicker, taskBubble } from './widgets.js';
import { HH_PERIODS, hhRange, pitchedRows, inRange, pitchedSummary, taskTotals, taskDetail, personPitch, pitchedByTask } from '../pulseLogic.js';

const people = (m) => [...m.people.values()].sort((a, b) => (b.me - a.me) || a.name.localeCompare(b.name));
const nameOf = (m, aid) => (aid === m.me ? 'You' : F.personOf(aid)?.name || 'Someone');
const face = (p, size) => avatarEl({ name: p.name || p.username || '?', avatar: p.avatar }, size);

/** What this phone may count: owners see every check-off; members only the ones they are part of. */
export function data(m) {
  const hist = F.history() || [];
  let did = m.did || [];
  if (m.role !== 'owner') did = did.filter((d) => d.by === m.me || d.for === m.me);
  did = did.map((d) => ({ ...d, sid: F.seriesOf(d.task) }));
  return { hist, did, rows: pitchedRows(hist, did) };
}

export function statsWho() {
  const m = F.model();
  const w = ctx.ui.statsWho;
  if (!m || !w || w === 'me') return 'me';
  if (w === 'all') return 'all';
  return m.role === 'owner' && m.people.has(w) && w !== m.me ? w : 'me';
}

/** Me, the others (owners only: members can't read other people's habits), and Everyone. */
export function facesRow() {
  const m = F.model();
  if (!m || m.people.size < 2) return null;
  const who = statsWho();
  const pick = (w) => () => { if (w !== who) { ctx.ui.statsWho = w; ctx.rerender(); } };
  const list = m.role === 'owner' ? people(m) : people(m).filter((p) => p.me);
  return h('div.st-faces.no-swipe', { role: 'group', 'aria-label': 'Whose stats' },
    list.map((p) => h('button.st-face', { type: 'button', dataset: { who: p.me ? 'me' : p.aid }, 'aria-pressed': String(p.me ? who === 'me' : who === p.aid), onclick: pick(p.me ? 'me' : p.aid) }, face(p, 34), h('span', p.me ? 'Me' : p.name))),
    h('button.st-face', { type: 'button', dataset: { who: 'all' }, 'aria-pressed': String(who === 'all'), onclick: pick('all') }, HH.householdAvatar() ? hhPic(34) : h('span.avatar.st-all', { 'aria-hidden': 'true' }, icon('home', { size: 18 })), h('span', 'Everyone')));
}

function range() {
  const r = hhRange(ctx.ui.hhPeriod, weekStartDay(), todayKey(), ctx.ui.hhCustom || {});
  ctx.ui.hhPeriod = r.id;
  return r;
}
const rangeName = (r) => (r.id === 'custom' ? rangeLabel(r.from, r.to) : HH_PERIODS.find((p) => p.value === r.id).label);

/** Custom opens the calendar; the period only changes when its Done is pressed. */
function pickPeriod(v, redraw) {
  if (v !== 'custom') { ctx.ui.hhPeriod = v; redraw(); return; }
  const r = range(), c = r.id === 'custom' ? r : {};
  openRangePicker({ from: c.from, to: c.to, earliest: addMonths(monthStart(todayKey()), -24), onDone: (from, to) => { ctx.ui.hhCustom = { from, to }; ctx.ui.hhPeriod = 'custom'; redraw(); } });
}

/** Everyone's period button; `redraw` repaints whatever shows it. */
export function hhPeriodButton(redraw, idp = 'hh-per') {
  const r = range();
  return periodMenu(HH_PERIODS, r.id, (v) => pickPeriod(v, redraw), idp, r.id === 'custom' ? rangeLabel(r.from, r.to) : null);
}

/** The task sheet keeps its chips; Custom shows its dates. */
function periodPicker(r, redraw, idp) {
  return h('div.st-periods.no-swipe', { role: 'group', 'aria-label': 'Period' }, HH_PERIODS.map((p) => h('button.chip-btn', {
    type: 'button', id: `${idp}-${p.value}`, 'aria-pressed': String(p.value === r.id),
    onclick: () => { if (p.value !== r.id || p.value === 'custom') pickPeriod(p.value, redraw); },
  }, p.value === 'custom' && r.id === 'custom' ? rangeLabel(r.from, r.to) : p.label)));
}

const bar = (n, max) => h('span.hh-bar', { 'aria-hidden': 'true' }, h('span', { style: { width: `${max ? Math.round((n / max) * 100) : 0}%` } }));

function pitchedCard(m, rows, r) {
  const { per } = pitchedSummary(rows);
  const list = people(m);
  const max = Math.max(0, ...list.map((p) => per.get(p.aid)?.length || 0));
  const body = list.map((p) => {
    const n = per.get(p.aid)?.length || 0, st = ui(p.aid);
    const wrap = h('div.hh-who-wrap');
    const draw = () => wrap.replaceChildren(h('button.hh-who', { type: 'button', dataset: { aid: p.aid }, disabled: !n, 'aria-expanded': String(!!st.everyone),
      onclick: () => { st.everyone = !st.everyone; draw(); } },
    face(p, 28), h('span.hh-name', p.me ? 'You' : p.name), bar(n, max), h('span.hh-n', String(n)), h('span.chev', { 'aria-hidden': 'true' }, n ? (st.everyone ? '⌃' : '⌄') : '')),
    ...(st.everyone && n ? [pitchList(m, rows, p.aid, 'did')] : []));
    draw();
    return wrap;
  });
  return h('section.card', { id: 'hh-pitched' }, h('div.section-head', h('h2.section-title', 'Pitched in for someone else'), h('span.muted.small', rangeName(r))),
    body, h('p.muted.small', 'Tap a name to see which tasks they did. Tap a task for each time.'));
}

/** H3: rows are who did it, columns whose it was. */
function gridCard(m, rows, r) {
  const { grid } = pitchedSummary(rows);
  const list = people(m);
  if (!rows.length) return null;
  const init = (p) => (p.me ? 'You' : (p.name || '?').split(' ')[0]);
  return h('section.card', { id: 'hh-grid' }, h('div.section-head', h('h2.section-title', 'Who covered for whom'), h('span.muted.small', rangeName(r))),
    h('div.hh-grid-wrap', h('table.hh-grid', h('thead', h('tr', h('th', { scope: 'col' }, h('span.muted.small', 'Did it ↓ · theirs →')), list.map((p) => h('th', { scope: 'col' }, init(p))))),
      h('tbody', list.map((d) => h('tr', h('th', { scope: 'row' }, init(d)), list.map((f) => {
        if (d.aid === f.aid) return h('td.z', { 'aria-label': 'Not counted' }, '·');
        const n = grid[d.aid]?.[f.aid] || 0;
        return h(`td${n ? (n >= 5 ? '.hot' : '') : '.z'}`, { 'aria-label': `${init(d)} did ${init(f)}’s tasks ${n} times` }, String(n));
    })))))));
}

function tasksCard(m, hist, r) {
  const list = taskTotals(hist, r);
  const body = list.length ? h('ul.hh-tasks', list.map((t) => h('li', h('button.hh-task', { type: 'button', dataset: { id: t.id }, onclick: () => openTaskStats(t.id, t.title) },
    h('span.hh-name', t.title || 'A task'),
    h('span.hh-stack', { 'aria-hidden': 'true' }, Object.entries(t.by).map(([a, n]) => h('span', { style: { width: `${(n / t.total) * 100}%`, background: F.personOf(a)?.avatar?.color || 'var(--accent)' } }))),
    h('span.hh-n', String(t.total)), h('span.chev', { 'aria-hidden': 'true' }, '›'))))) : h('p.muted.small', 'No shared tasks done in this period.');
  return h('section.card', { id: 'hh-tasks' }, h('div.section-head', h('h2.section-title', 'Shared tasks'), h('span.muted.small', 'who did each')), body);
}

export function householdBody(redraw) {
  const m = F.model();
  const r = range();
  const { hist, rows } = data(m);
  const inR = inRange(rows, r);
  return [pitchedCard(m, inR, r), gridCard(m, inR, r), tasksCard(m, hist, r),
    m.role === 'owner' ? null : h('p.muted.small.hh-note', 'Counts the household tasks and requests you’re part of.')];
}

// ---------- person ----------
const cache = new Map();
async function loadPerson(aid, shown) {
  const p = (await HH.tabProfiles().catch(() => [])).find((x) => x.aid === aid);
  let st = null;
  try { st = p ? normalize(JSON.parse(JSON.stringify(p.data))) : null; } catch { st = null; }
  cache.set(aid, { st, at: Date.now() });
  if (shown()) ctx.rerender();
}
/** `shown`: whether their page is still open when the data arrives. */
export function personState(aid, shown = () => statsWho() === aid) {
  const c = cache.get(aid);
  if (!c || Date.now() - c.at > 60000) loadPerson(aid, shown);
  return c ? c.st : undefined;
}
const pitchUi = new Map(); // aid -> { dir, open: Set of task ids }; kept while the app runs
const ui = (aid) => pitchUi.get(aid) || pitchUi.set(aid, { dir: null, open: new Set() }).get(aid);

/** The task's own picture; a task no longer on this phone gets one from its title. */
function taskIconOf(g) {
  const it = F.itemById(F.latestOf(g.id))?.item || getState().tasks.find((t) => t.id === g.id);
  return h('span.hh-tpic', { 'aria-hidden': 'true' }, taskBubble(it ? { ...it, title: it.title || g.title } : { title: g.title }));
}

/** Tasks with a count right on the page, newest first; tap one to see its times grouped by the other person. */
function pitchList(m, rows, aid, dir) {
  const st = ui(aid), groups = pitchedByTask(rows, aid, dir);
  const other = (x) => (dir === 'did' ? x.for : x.doer);
  const once = (g) => (dir === 'did' ? g.list.filter((x) => !x.dup) : g.list); // a shared task done once counts once
  const who = (a) => (a === m.me ? 'you' : F.personOf(a)?.name || 'someone');
  const byPerson = (g, ppl) => h('div.hh-grps', ppl.map((a) => {
    const list = g.list.filter((x) => other(x) === a), p = F.personOf(a); // a check-off shared by several people shows under each
    return h('div.hh-grp', { dataset: { aid: a } }, h('div.hh-grp-head', p ? face(p, 22) : null, h('span.hh-grp-name', nameOf(m, a)), h('span.muted.small', `${list.length}×`)),
      h('ul.hh-times', list.map((x) => h('li', h('span', checkedText(x)), x.ho ? h('span.hh-ho', 'Handed off') : null))));
  }));
  const ul = h('ul.hh-pp-list', { dataset: { dir } });
  const draw = () => ul.replaceChildren(...groups.map((g) => {
    const ppl = [...new Set(g.list.map(other))], open = st.open.has(`${dir}:${g.id}`);
    return h('li', h('button.hh-task', { type: 'button', dataset: { id: g.id }, 'aria-expanded': String(open),
      onclick: () => { const k = `${dir}:${g.id}`; st.open.has(k) ? st.open.delete(k) : st.open.add(k); draw(); } },
    taskIconOf(g),
    h('span.hh-name', g.title || 'A task', h('span.muted.small.hh-sub', `${dir === 'did' ? 'for' : 'by'} ${ppl.map(who).join(', ')}`, g.list.some((x) => x.ho) ? h('span.hh-ho', 'Handed off') : null)),
    h('span.hh-cnt', `${once(g).length}×`), h('span.chev', { 'aria-hidden': 'true' }, open ? '⌃' : '⌄')),
    open ? [byPerson(g, ppl), openTask(g.id, g.list[0].k)] : null);
  }));
  draw();
  return ul;
}

/** A household task's details, if it is still on this phone. */
export function openHousehold(id, k) {
  const e = F.entryById(id, k) || F.entryById(F.latestOf(id));
  if (e) import('../familyDetails.js').then((m) => m.openFamilyDetails(e));
}

/** "Open task": the household task's details (owners can edit or delete there), or my own task. Gone or on someone else's phone: nothing. */
function openTask(id, k) {
  const e = F.entryById(id, k) || F.entryById(F.latestOf(id));
  const run = e ? () => import('../familyDetails.js').then((m) => m.openFamilyDetails(e))
    : getState().tasks.some((t) => t.id === id) ? () => import('../taskView.js').then((m) => m.openTaskView(id, k)) : null;
  return run ? h('div.hh-open-row', h('button.btn.secondary.small.hh-open', { type: 'button', dataset: { id }, onclick: run }, 'Open task')) : null;
}

export function personPitchCard(aid, r, label) {
  const m = F.model();
  const rows = data(m).rows.filter((x) => x.k >= r.from && x.k <= r.to);
  const p = personPitch(rows, aid);
  const me = aid === m.me, st = ui(aid);
  const dir = st.dir && p[st.dir] ? st.dir : p.did || !p.got ? 'did' : 'got';
  const card = h('section.card', { id: 'hh-person-pitch' });
  const tab = (d, text) => h('button.hh-pp-tab', { type: 'button', id: `hh-pp-${d}`, role: 'tab', 'aria-selected': String(d === dir), disabled: !p[d],
    onclick: () => { st.dir = d; card.replaceWith(personPitchCard(aid, r, label)); } }, h('span.t', String(p[d])), h('span.small', text));
  card.append(h('div.section-head', h('h2.section-title', 'Pitched in'), h('span.muted.small', label)),
    h('div.hh-pp-tabs', { role: 'tablist' }, tab('did', me ? 'You did others’ tasks' : 'Did others’ tasks'), tab('got', me ? 'Others did yours' : 'Others did theirs')),
    p[dir] ? pitchList(m, rows, aid, dir) : h('p.muted.small', 'Nothing in this period.'));
  return card;
}

export function checkedText(x) {
  if (!(x.at > 1e12)) return fmtDateShort(x.k);
  const d = new Date(x.at), k = toKey(d);
  const t = fmtTime(`${pad(d.getHours())}:${pad(d.getMinutes())}`, getState().settings.timeFormat);
  return k === x.k ? `${fmtDateShort(x.k)} · ${t}` : `${fmtDateShort(x.k)} · checked off ${fmtDateShort(k)}, ${t}`;
}

// ---------- task ----------
export function openTaskStats(id, title = null) {
  const m = F.model();
  if (!m) return null;
  const it = F.itemById(F.latestOf(id));
  const name = title || (it ? it.item.title || it.item.name : '') || 'Shared task';
  const content = h('div.hh-task-sheet');
  const draw = () => {
    const r = range();
    const { hist, did } = data(m);
    const d = taskDetail(hist, did, id, r);
    const list = [...people(m), ...Object.keys(d.by).filter((a) => !m.people.has(a)).map(F.personOf).filter(Boolean)].filter((p) => d.by[p.aid] || (it && it.who.includes(p.aid)));
    const max = Math.max(0, ...list.map((p) => d.by[p.aid] || 0));
    content.replaceChildren(periodPicker(r, draw, 'hht-per'),
      h('section.card', { id: 'hht-who' }, h('div.section-head', h('h2.section-title', 'Who did it'), h('span.muted.small', rangeName(r))),
        list.length ? list.map((p) => h('div.hh-who', { dataset: { aid: p.aid } }, face(p, 28), h('span.hh-name', p.me ? 'You' : p.name), bar(d.by[p.aid] || 0, max), h('span.hh-n', `${d.by[p.aid] || 0}×`))) : h('p.muted.small', 'Nobody did it in this period.')),
      h('section.card', { id: 'hht-covered' }, h('div.section-head', h('h2.section-title', 'Who covered for whom'), h('span.muted.small', rangeName(r))),
        d.covered.length ? d.covered.map((c) => h('div.hh-cov', { dataset: { for: c.for } }, h('strong', `${nameOf(m, c.for) === 'You' ? 'Your' : nameOf(m, c.for) + '’s'} turns`),
          c.doers.map(([a, n]) => h('div.muted.small', `Done by ${nameOf(m, a) === 'You' ? 'you' : nameOf(m, a)}: ${n}×`)))) : h('p.muted.small', 'Nobody covered for anyone in this period.')));
  };
  draw();
  return openSheet({ title: name, content, cls: 'hh-stats-sheet' });
}
