// Household stats views.
import { h, openSheet } from '../ui.js';
import { getState } from '../store.js';
import { ctx } from '../ctx.js';
import { todayKey, fmtDateShort } from '../dates.js';
import { avatarEl } from '../profiles.js';
import * as F from '../family.js';
import * as HH from '../household.js';
import { normalize } from '../store/normalize.js';
import { HH_PERIODS, hhRange, pitchedRows, inRange, pitchedSummary, taskTotals, taskDetail, personPitch } from '../pulseLogic.js';

const people = (m) => [...m.people.values()].sort((a, b) => (b.me - a.me) || a.name.localeCompare(b.name));
const nameOf = (m, aid) => (aid === m.me ? 'You' : m.people.get(aid)?.name || 'Someone');
const face = (p, size) => avatarEl({ name: p.name || p.username || '?', avatar: p.avatar }, size);

/** What this phone may count: owners see every check-off; members only the ones they are part of. */
function data(m) {
  const hist = F.history() || [];
  let did = m.did || [];
  if (m.role !== 'owner') did = did.filter((d) => d.by === m.me || d.for === m.me);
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
    h('button.st-face', { type: 'button', dataset: { who: 'all' }, 'aria-pressed': String(who === 'all'), onclick: pick('all') }, h('span.avatar.st-all', { 'aria-hidden': 'true' }, '✦'), h('span', 'Everyone')));
}

function range() {
  const r = hhRange(ctx.ui.hhPeriod, getState().settings.weekStart, todayKey(), ctx.ui.hhCustom || {});
  ctx.ui.hhPeriod = r.id;
  return r;
}
const rangeName = (r) => (r.id === 'custom' ? `${fmtDateShort(r.from)} to ${fmtDateShort(r.to)}` : HH_PERIODS.find((p) => p.value === r.id).label);

/** Week, Month, Year, Custom (with two dates). `redraw` repaints whatever shows them. */
function periodPicker(r, redraw, idp = 'hh-per') {
  const chips = h('div.st-periods.no-swipe', { role: 'group', 'aria-label': 'Period' }, HH_PERIODS.map((p) => h('button.chip-btn', {
    type: 'button', id: `${idp}-${p.value}`, 'aria-pressed': String(p.value === r.id),
    onclick: () => { if (p.value !== r.id) { ctx.ui.hhPeriod = p.value; redraw(); } },
  }, p.label)));
  if (r.id !== 'custom') return chips;
  const set = (key) => (e) => { if (e.target.value) { ctx.ui.hhCustom = { ...(ctx.ui.hhCustom || {}), from: r.from, to: r.to, [key]: e.target.value }; redraw(); } };
  return h('div', chips, h('div.hh-dates', h('input', { type: 'date', id: `${idp}-from`, value: r.from, max: todayKey(), 'aria-label': 'From', onchange: set('from') }),
    h('span.muted.small', 'to'), h('input', { type: 'date', id: `${idp}-to`, value: r.to, max: todayKey(), 'aria-label': 'To', onchange: set('to') })));
}

const bar = (n, max) => h('span.hh-bar', { 'aria-hidden': 'true' }, h('span', { style: { width: `${max ? Math.round((n / max) * 100) : 0}%` } }));

function pitchedCard(m, rows, r) {
  const { per } = pitchedSummary(rows);
  const list = people(m);
  const max = Math.max(0, ...list.map((p) => per.get(p.aid)?.length || 0));
  const body = list.map((p) => {
    const mine = per.get(p.aid) || [];
    const more = h('ul.hh-pit-list', { hidden: true }, mine.length ? mine.slice(0, 30).map((x) => h('li', `${x.title || 'A task'} for ${nameOf(m, x.for)} · ${fmtDateShort(x.k)}`)) : h('li.muted', 'Nothing in this period.'));
    const row = h('button.hh-who', { type: 'button', dataset: { aid: p.aid }, 'aria-expanded': 'false', onclick: () => { more.hidden = !more.hidden; row.setAttribute('aria-expanded', String(!more.hidden)); } },
      face(p, 28), h('span.hh-name', p.me ? 'You' : p.name), bar(mine.length, max), h('span.hh-n', String(mine.length)));
    return h('div', row, more);
  });
  return h('section.card', { id: 'hh-pitched' }, h('div.section-head', h('h2.section-title', 'Pitched in for someone else'), h('span.muted.small', rangeName(r))),
    body, h('p.muted.small', 'Tap a name to see what they did.'));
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
    h('span.hh-stack', { 'aria-hidden': 'true' }, Object.entries(t.by).map(([a, n]) => h('span', { style: { width: `${(n / t.total) * 100}%`, background: m.people.get(a)?.avatar?.color || 'var(--accent)' } }))),
    h('span.hh-n', String(t.total)), h('span.chev', { 'aria-hidden': 'true' }, '›'))))) : h('p.muted.small', 'No shared tasks done in this period.');
  return h('section.card', { id: 'hh-tasks' }, h('div.section-head', h('h2.section-title', 'Shared tasks'), h('span.muted.small', 'who did each')), body);
}

export function householdBody(redraw) {
  const m = F.model();
  const r = range();
  const { hist, rows } = data(m);
  const inR = inRange(rows, r);
  return [periodPicker(r, redraw), pitchedCard(m, inR, r), gridCard(m, inR, r), tasksCard(m, hist, r),
    m.role === 'owner' ? null : h('p.muted.small.hh-note', 'Counts the household tasks and requests you’re part of.')];
}

// ---------- person ----------
const cache = new Map();
async function loadPerson(aid) {
  const p = (await HH.tabProfiles().catch(() => [])).find((x) => x.aid === aid);
  let st = null;
  try { st = p ? normalize(JSON.parse(JSON.stringify(p.data))) : null; } catch { st = null; }
  cache.set(aid, { st, at: Date.now() });
  if (statsWho() === aid) ctx.rerender();
}
export function personState(aid) {
  const c = cache.get(aid);
  if (!c || Date.now() - c.at > 60000) loadPerson(aid);
  return c ? c.st : undefined;
}
export function personPitchCard(aid, r, label) {
  const m = F.model();
  const { rows } = data(m);
  const p = personPitch(rows.filter((x) => x.k >= r.from && x.k <= r.to), aid);
  const row = (label, n) => h('div.set-row', h('span.set-label', label), h('span.t', String(n)));
  const me = aid === m.me;
  return h('section.card', { id: 'hh-person-pitch' }, h('div.section-head', h('h2.section-title', 'Pitched in'), h('span.muted.small', label)),
    row(me ? 'You did others’ tasks' : 'Did others’ tasks', p.did), row(me ? 'Others did yours' : 'Others did theirs', p.got));
}

// ---------- task ----------
export function openTaskStats(id, title = null) {
  const m = F.model();
  if (!m) return null;
  const it = F.itemById(id);
  const name = title || (it ? it.item.title || it.item.name : '') || 'Shared task';
  const content = h('div.hh-task-sheet');
  const draw = () => {
    const r = range();
    const { hist, did } = data(m);
    const d = taskDetail(hist, did, id, r);
    const list = people(m).filter((p) => d.by[p.aid] || (it && it.who.includes(p.aid)));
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
