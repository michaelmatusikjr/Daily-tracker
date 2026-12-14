// Stats tab: one page; household views in hhStats.js.
import { h, s, emptyState } from '../ui.js';
import { icon } from '../icons.js';
import { appHeader } from '../header.js';
import { getState } from '../store.js';
import { ctx } from '../ctx.js';
import { todayKey, fmtDateShort, fmtTime, pad, rangeLabel } from '../dates.js';
import { insightCarousel } from './habitStats.js';
import { workoutStatsPanel } from './workouts.js';
import { sleepStatsPanel } from './sleepStats.js';
import { habitInsights } from '../statsLogic.js';
import { PERIODS, periodRange, pulse, hhDoneBy, firstDay } from '../pulseLogic.js';
import { habitIcon } from '../habitIcon.js';
import { facesRow, statsWho, householdBody, personState, personPitchCard, hhPeriodButton, checkedText, openHousehold } from './hhStats.js';
import { periodMenu, openRangePicker } from './widgets.js';
import * as F from '../family.js';

const pct = (x) => (x === null ? '—' : Math.round(x * 100) + '%');

/** ▲ / ▼ with the change, or nothing when there's nothing to compare with. `pts`: percentage points. */
function change(now, before, vs, pts = false) {
  if (now === null || before === null || before === undefined || (!now && !before)) return null;
  const d = pts ? Math.round((now - before) * 100) : now - before;
  if (!d) return h('span.chg.flat', { title: `Same as ${vs}` }, '=');
  const up = d > 0;
  return h(`span.chg.${up ? 'up' : 'dn'}`, { title: `${up ? 'Up' : 'Down'} ${Math.abs(d)}${pts ? ' points' : ''} on ${vs}` }, `${up ? '▲' : '▼'} ${Math.abs(d)}${pts ? '%' : ''}`);
}

const kpi = (id, value, label, chg, sub = null) => h('div.stat-card.kpi', { id }, h('span.stat-value', value), h('span.stat-label', label), sub ? h('span.stat-sub', sub) : null, chg);
// Review 6: the percent alone read 100% when 1 of 5 habits had come due.
const dueSoFar = (H) => (H.total ? `${H.done} of ${H.total} due so far` : 'None due yet');

/** A small line of the habit share over the period. */
function spark(pts) {
  if (pts.length < 2) return null;
  const xy = pts.map((v, i) => `${((i / (pts.length - 1)) * 100).toFixed(1)},${(40 - v * 34).toFixed(1)}`).join(' ');
  const svg = s('svg', { class: 'spark', viewBox: '0 0 100 44', preserveAspectRatio: 'none', 'aria-hidden': 'true', focusable: 'false' });
  svg.append(s('polyline', { points: `0,44 ${xy} 100,44`, class: 'spark-fill' }), s('polyline', { points: xy, class: 'spark-line', 'vector-effect': 'non-scaling-stroke' }));
  return svg;
}

const openHabit = (hb) => ({ tabindex: '0', role: 'link', 'aria-label': `${hb.name}: open details`, onclick: () => ctx.go('habit/' + hb.id), onkeydown: (e) => { if (e.key === 'Enter') ctx.go('habit/' + hb.id); } });
const periodName = (r) => (r.id === 'custom' ? rangeLabel(r.from, r.to) : PERIODS.find((p) => p.value === r.id).label);

function habitsCard(P, r, links = true) {
  const list = h('ul.rate-list');
  for (const x of P.habits.rows) {
    list.append(h('li.rate-row.rate-open', { style: { '--c': x.hb.color }, dataset: { habit: x.hb.id }, ...(links ? openHabit(x.hb) : {}) },
      h('span.emoji-bubble.small', { 'aria-hidden': 'true' }, habitIcon(x.hb)),
      h('div.rate-main',
        h('div.rate-top', h('span.habit-name', x.hb.name), h('span.rate-val', pct(x.rate)), change(x.rate, x.prev, r.vs, true)),
        h('div.rate-bar', { 'aria-hidden': 'true' }, h('span', { style: { width: `${Math.round((x.rate || 0) * 100)}%` } })))));
  }
  for (const x of P.noGoal) {
    list.append(h('li.rate-row.rate-open', { style: { '--c': x.hb.color }, dataset: { habit: x.hb.id }, ...(links ? openHabit(x.hb) : {}) },
      h('span.emoji-bubble.small', { 'aria-hidden': 'true' }, habitIcon(x.hb)),
      h('div.rate-main', h('div.rate-top', h('span.habit-name', x.hb.name), h('span.rate-val', `${x.n} logged`)),
        h('span.muted.small', `${x.days} day${x.days === 1 ? '' : 's'}, no goal`))));
  }
  return h('section.card', { id: 'pulse-habits' }, h('div.section-head', h('h2.section-title', 'Habits'), h('span.muted.small', periodName(r))),
    spark(P.habits.series), list.childNodes.length ? list : h('p.muted.small', 'No habits yet.'));
}

const LINES = [['open', 'Still to do today'], ['all', 'All tasks completed'], ['day', 'Done on the day'], ['missed', 'Missed'], ['hh', 'Household tasks done']];

/** Household check-offs this person did in the period (and the one before): they count in Tasks done too. */
function hhTasks(aid, r) {
  const hist = F.model() ? F.history() || [] : [];
  return { list: hhDoneBy(hist, aid, r.id === 'all' ? '0000-01-01' : r.from, r.to), prev: r.prev ? hhDoneBy(hist, aid, r.prev.from, r.prev.to).length : undefined };
}
const tasksKpi = (P, hh, r) => kpi('kpi-tasks', String(P.tasks.done + hh.list.length), 'Tasks done',
  change(P.tasks.done + hh.list.length, P.tasks.prev === undefined ? undefined : P.tasks.prev + (hh.prev || 0), r.vs), hh.list.length ? `${hh.list.length} household` : null);
const SHOW = 20;

function whenText(x, line, fmt) {
  const day = x.day || x.k;
  const d = x.at ? new Date(x.at) : null;
  const time = d ? ' · ' + fmtTime(`${pad(d.getHours())}:${pad(d.getMinutes())}`, fmt) : '';
  if (line === 'missed' || line === 'open') return fmtDateShort(x.k);
  return fmtDateShort(day) + time + (line === 'all' && x.due !== day ? ` · was due ${fmtDateShort(x.due)}` : '');
}

/** Each line opens its tasks right under it; a task opens the usual task view (Edit, Delete). */
function tasksCard(P, r) {
  const t = P.tasks, L = t.lists, fmt = getState().settings.timeFormat;
  const ui = (ctx.ui.statsLines ||= { open: null, shown: SHOW });
  const value = { open: String(t.open), all: String(L.all.length), day: t.due ? `${t.done} of ${t.due} (${pct(t.rate)})` : '0', missed: String(t.missed), hh: String(L.hh.length) };
  const card = h('section.card', { id: 'pulse-tasks' });
  const redraw = () => card.replaceWith(tasksCard(P, r));
  const lines = LINES.filter(([id]) => (id !== 'open' || t.open) && (id !== 'hh' || L.hh.length)).map(([id, label]) => {
    const list = L[id], open = ui.open === id && list.length;
    const btn = h('button.st-line', { type: 'button', id: `st-line-${id}`, 'aria-expanded': String(!!open), disabled: !list.length,
      onclick: () => { ui.open = open ? null : id; ui.shown = SHOW; redraw(); } },
    h('span.set-label', label), h('span.t', value[id]), h('span.chev', { 'aria-hidden': 'true' }, list.length ? (open ? '⌃' : '⌄') : ''));
    if (!open) return btn;
    const more = list.length - ui.shown;
    return [btn, h('ul.st-tasks', { dataset: { line: id } }, list.slice(0, ui.shown).map((x) => h('li', h('button.st-task', { type: 'button', dataset: { id: x.id, k: x.k },
      onclick: () => (x.hh ? openHousehold(x.id, x.k) : import('../taskView.js').then((m) => m.openTaskView(x.id, x.k))) }, h('span.st-title', x.title || 'A task'), h('span.muted.small', x.hh ? checkedText(x) : whenText(x, id, fmt))))),
    more > 0 ? h('li', h('button.btn.secondary.st-more', { type: 'button', onclick: () => { ui.shown += 50; redraw(); } }, `Show ${Math.min(more, 50)} more`)) : null)];
  });
  card.append(h('div.section-head', h('h2.section-title', 'Tasks'), h('span.muted.small', periodName(r))),
    ...(t.due || t.open || L.all.length || L.hh.length ? lines.flat() : [h('p.muted.small', r.to >= todayKey() ? 'No tasks were due in this period yet.' : 'No tasks were due in this period.')]));
  return card;
}

export function renderStats() {
  const st = getState();
  const today = todayKey();
  const r = periodRange(ctx.ui.statsPeriod, st, today, ctx.ui.statsCustom || {});
  ctx.ui.statsPeriod = r.id;
  const who = statsWho();
  const root = h('div.view.view-stats');
  const pick = (v) => {
    if (v !== 'custom') { ctx.ui.statsPeriod = v; ctx.rerender(); return; }
    const c = r.id === 'custom' ? r : {};
    openRangePicker({ from: c.from, to: c.to, earliest: firstDay(st, today), weekStart: st.settings.weekStart, onDone: (from, to) => { ctx.ui.statsCustom = { from, to }; ctx.ui.statsPeriod = 'custom'; ctx.rerender(); } });
  };
  const per = who === 'all' ? hhPeriodButton(() => ctx.rerender())
    : periodMenu(PERIODS, r.id, pick, 'st-per', r.id === 'custom' ? rangeLabel(r.from, r.to) : null);
  root.append(appHeader({ title: 'Stats', actions: [per], below: [facesRow()] }));
  const body = h('div.stats-pulse', { id: 'stats-body', dataset: { who } });
  root.append(body);
  if (who === 'all') { body.append(...householdBody(() => ctx.rerender()).filter(Boolean)); return root; }
  if (who !== 'me') { body.append(...personBody(who, r, today)); return root; }
  const P = pulse(st, r, today);
  const hh = hhTasks(F.model()?.me, r);
  P.tasks.lists.hh = hh.list;
  if (P.habits.rows.length) body.append(insightCarousel(habitInsights(st, today), { auto: false }));
  else if (!st.habits.length) body.append(h('section.card', emptyState('📊', 'No habit stats yet', 'Add a habit and check it off for a few days to see how it’s going here.')));
  body.append(h('section.stat-grid.tiles-3', { id: 'pulse-kpis', 'aria-label': r.vs ? `Compared with ${r.vs}` : 'Summary' },
    kpi('kpi-habits', pct(P.habits.rate), 'Habits', change(P.habits.rate, P.habits.prev, r.vs, true), dueSoFar(P.habits)),
    tasksKpi(P, hh, r),
    kpi('kpi-workouts', String(P.workouts.days), 'Workout days', change(P.workouts.days, P.workouts.prev, r.vs))));
  body.append(habitsCard(P, r), tasksCard(P, r));
  if (F.model()) body.append(personPitchCard(F.model().me, r, periodName(r)));
  body.append(h('section', { id: 'st-workouts' }, h('div.section-head', h('h2.section-title', 'Workouts')), ...workoutStatsPanel(st)));
  body.append(h('section', { id: 'st-sleep' }, h('div.section-head', h('h2.section-title', 'Sleep')), sleepStatsPanel()));
  body.append(h('button.btn.secondary.block', { type: 'button', id: 'st-manage-habits', onclick: () => ctx.go('settings/habits') }, icon('settings', { size: 16 }), 'Add, order or archive habits'));
  if (ctx.ui.statsFocus) { const id = ctx.ui.statsFocus; ctx.ui.statsFocus = null; requestAnimationFrame(() => document.getElementById('st-' + id)?.scrollIntoView({ block: 'start' })); }
  return root;
}

/** Another person's habits, read only (owners). Workouts and sleep stay off this page. */
function personBody(aid, r, today) {
  const ost = personState(aid);
  if (ost === undefined) return [h('p.muted.small.hh-note', { id: 'hh-person-loading' }, 'Loading…')];
  if (!ost) return [h('section.card', h('p.muted.small', 'Their habits aren’t on this phone yet. Try again once it has synced.'))];
  const P = pulse(ost, r, today);
  const pp = personPitchCard(aid, r, periodName(r));
  const hh = hhTasks(aid, r);
  return [h('section.stat-grid.tiles-3', { id: 'pulse-kpis', 'aria-label': r.vs ? `Compared with ${r.vs}` : 'Summary' },
    kpi('kpi-habits', pct(P.habits.rate), 'Habits', change(P.habits.rate, P.habits.prev, r.vs, true), dueSoFar(P.habits)),
    tasksKpi(P, hh, r),
    kpi('kpi-pitched', pp.querySelector('.t').textContent, 'Pitched in', null)),
  habitsCard(P, r, false), pp, h('p.muted.small.hh-note', 'Read only. Their workouts and sleep aren’t shown here.')];
}
