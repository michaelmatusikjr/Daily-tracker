// Workouts tab (history by day + filter), exercise detail (records, totals, chart)
// and exercise management.
import { h, s, iconBtn, segmented, emptyState, openSheet, choose, confirmDialog, toast } from '../ui.js';
import { icon } from '../icons.js';
import { appHeader } from '../header.js';
import { getState, update, getActiveProfile } from '../store.js';
import { ctx } from '../ctx.js';
import { fmt, fmtDateShort, relativeLabel } from '../dates.js';
import {
  computeRecords, strengthSpecs, recordPrefs, exerciseById, workoutSummary, periodStats, recentRecords, exerciseTotals, chartSeries,
  fmtClock, fmtLong, trimNum, weightLabel, distLabel, paceText, recordText, distKind, timeKind, distanceName, describeTime, stdDistanceFor,
} from '../workouts.js';
import { openWorkoutForm } from '../workoutForm.js';
import { deleteWorkout, deleteExercise, resyncExerciseDates, setExerciseArchived } from '../actions.js';
import { attachMenu, workoutMenu, exerciseMenu } from '../itemMenu.js';

export const TYPE_ICON = { strength: 'dumbbell', bodyweight: 'body', cardio: 'run' };
export const TYPE_NAME = { strength: 'Strength', bodyweight: 'Bodyweight', cardio: 'Cardio' };
export const typeIcon = (ex, size = 18) => icon(TYPE_ICON[ex?.type] || 'dumbbell', { size });
const TYPE_OPTIONS = [
  { value: 'strength', label: 'Strength', icon: 'dumbbell' }, { value: 'bodyweight', label: 'Bodyweight', icon: 'body' }, { value: 'cardio', label: 'Cardio', icon: 'run' },
];
export { TYPE_OPTIONS };
const dayLabel = (k) => fmt(k, { weekday: 'short', month: 'short', day: 'numeric' });

function allRecords(st) {
  const map = new Map();
  for (const ex of st.exercises) for (const [id, labels] of computeRecords(st, ex.id).records) map.set(id, labels);
  return map;
}

function prBadge(labels) {
  if (!labels) return null;
  const text = labels.map(recordText);
  return h('span.pr-badge', { title: text.join(' · '), 'aria-label': `Personal record: ${text.join(', ')}` }, '🏆');
}

/** One workout entry row: tap to edit, trash to delete (with Undo). */
function entryRow(w, st, records, { showName = true } = {}) {
  const ex = exerciseById(st, w.exerciseId);
  const summary = workoutSummary(w, ex, st.settings);
  const pop = ctx.anim.has('w-' + w.id);
  const li = h(`li.wo-entry${pop ? '.pop' : ''}`, { dataset: { id: w.id } },
    h('button.wo-main', { type: 'button', onclick: () => openWorkoutForm(w), 'aria-label': `Edit ${ex?.name || 'workout'}: ${summary}` },
      h('span.wo-icon', { 'aria-hidden': 'true' }, typeIcon(ex)),
      h('span.wo-text',
        h('span.wo-title', showName ? ex?.name || 'Workout' : dayLabel(w.date), prBadge(records.get(w.id))),
        h('span.wo-summary', summary),
        w.note ? h('span.wo-note', w.note) : null)),
    iconBtn('trash', `Delete ${ex?.name || 'workout'} on ${fmtDateShort(w.date)}`, () => deleteWorkout(w.id), 'wo-del'));
  attachMenu(li, () => workoutMenu(w.id), li.querySelector('.wo-main'));
  return li;
}

// ---------------- Strength progress table ----------------
const uiKey = () => 'dailyTracker:ui:' + (getActiveProfile()?.id || '');
function uiPrefs() { try { return JSON.parse(localStorage.getItem(uiKey()) || '{}'); } catch { return {}; } }
export function setUiPref(patch) { try { localStorage.setItem(uiKey(), JSON.stringify({ ...uiPrefs(), ...patch })); } catch { /* per-device convenience only */ } }

/** The tracked strength bests that make the progress table's columns: 1RM first, then each sets × reps best (#105). */
export const progressSpecs = (st) => strengthSpecs(recordPrefs(st).strength);

/** Rows for every non-archived strength exercise, from computeRecords (one source of truth): `bests` follows `progressSpecs`. */
export function strengthProgress(st) {
  return st.exercises.filter((e) => !e.archived && (e.type || 'strength') === 'strength').map((ex) => {
    const { summary, list } = computeRecords(st, ex.id);
    return { ex, bests: summary.bests.map((b) => b.best), last: list.length ? list[list.length - 1].date : '' };
  });
}

/** Collapsible "Progress" card: Exercise · 1RM (if tracked) · each tracked sets × reps best (remembered per profile). Scrolls sideways when wide. */
function progressCard(st) {
  const prefs = uiPrefs();
  const open = prefs.progressOpen !== false;
  const sort = prefs.progressSort === 'az' ? 'az' : 'recent';
  const unit = weightLabel(st.settings.weightUnit);
  const head = h('button.collapse-btn.progress-head', {
    type: 'button', 'aria-expanded': String(open), 'aria-controls': 'progress-body',
    onclick: () => { setUiPref({ progressOpen: !open }); ctx.rerender(); },
  }, icon('dumbbell', { size: 16 }), 'Progress', h('span.chev', icon('chevronDown', { size: 16 })));
  const card = h('section.card.progress-table-card', { id: 'progress-card' }, head);
  if (!open) return card;
  const rows = strengthProgress(st);
  const specs = progressSpecs(st);
  if (!rows.length) { card.append(h('p.hint-line', { id: 'progress-body' }, 'Log a strength exercise to see your progress.')); return card; }
  rows.sort(sort === 'az' ? (a, b) => a.ex.name.localeCompare(b.ex.name) : (a, b) => b.last.localeCompare(a.last) || a.ex.name.localeCompare(b.ex.name));
  // Number + unit never split ("106.5 kg"); the date below may wrap instead.
  const cell = (r) => (r ? h('td', h('span.pt-val', h('b', trimNum(r.v, 1)), h('small', ` ${unit}`)), r.date ? h('span.pt-date', fmtDateShort(r.date)) : null) : h('td.muted', '—'));
  const table = h('table.progress-table', { style: { minWidth: `${130 + 84 * specs.length}px` } },
    h('caption.sr-only', `Strength progress in ${unit}, sorted ${sort === 'az' ? 'A to Z' : 'by most recently trained'}`),
    h('thead', h('tr', h('th', { scope: 'col' }, 'Exercise'), specs.map((b) => h('th', { scope: 'col' }, b.id === '1rm' ? '1RM' : `Best ${b.sets}×${b.reps}`)))),
    // The name is a real link (keyboard/screen readers); the whole row is also tappable.
    h('tbody', rows.map((r) => h('tr', { onclick: (e) => { if (!e.target.closest('a')) ctx.go('exercise/' + r.ex.id); } },
      h('th', { scope: 'row' }, h('a', { href: '#exercise/' + encodeURIComponent(r.ex.id) }, r.ex.name)), r.bests.map(cell)))));
  card.append(h('div', { id: 'progress-body' },
    h('div.pt-sort', segmented([{ value: 'recent', label: 'Recent' }, { value: 'az', label: 'A–Z' }], sort, (v) => { setUiPref({ progressSort: v }); ctx.rerender(); }, { label: 'Sort exercises', small: true })),
    specs.length ? h('div.pt-scroll.no-swipe', table) : h('p.muted.small', 'No strength records are being tracked. Choose some in Settings › Workouts.')));
  return card;
}

function matchesFilter(w, f, st) {
  if (f === 'all') return true;
  const ex = exerciseById(st, w.exerciseId);
  if (f in TYPE_NAME) return (ex?.type || 'strength') === f;
  return f === 'ex:' + w.exerciseId;
}

/** Progress chart for one exercise (exercise chips on top, records marked on the line). */
function progressChartCard(st) {
  const used = [...new Set(st.workouts.map((w) => w.exerciseId))].map((id) => exerciseById(st, id)).filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name));
  const last = (ex) => st.workouts.filter((w) => w.exerciseId === ex.id).reduce((m, w) => (w.date > m ? w.date : m), '');
  let ex = used.find((e) => e.id === ctx.ui.statsEx);
  if (!ex) ex = [...used].sort((a, b) => last(b).localeCompare(last(a)))[0];
  const card = h('section.card.chart-card.stats-card', { id: 'wo-chart-card' }, h('div.section-head', h('h2.section-title', 'Progress charts')));
  if (!ex) return card;
  card.append(h('div.filter-row.no-swipe', { role: 'group', 'aria-label': 'Exercise' }, used.map((e) => h('button.chip.filter-chip', {
    type: 'button', 'aria-pressed': String(e.id === ex.id), onclick: () => { ctx.ui.statsEx = e.id; ctx.rerender(); },
  }, e.name))));
  const series = chartSeries(st, ex.id);
  const cur = series.primary.points.length ? series.primary : series.pace.points.length ? series.pace : series.time;
  card.append(h('p.muted.small', cur.points.length ? `${cur.label} · ${cur.points.length} day${cur.points.length === 1 ? '' : 's'}${cur.markLabel && cur.points.some((p) => p.mark) ? ` · ◆ = ${cur.markLabel}` : ''}` : 'No data'),
    cur.points.length ? lineChart(cur.points, cur.fmt, cur.markLabel) : h('p.hint-line', 'Nothing to chart yet.'),
    h('a.chip-btn.ex-open', { href: '#exercise/' + encodeURIComponent(ex.id) }, `Open ${ex.name}`));
  return card;
}

/** Stats › Workouts: progress charts and the progress table up front; the rest behind "More stats". */
export function workoutStatsPanel(st) {
  const out = [];
  if (!st.workouts.length) {
    out.push(h('section.card.stats-card', emptyState('📊', 'No workout stats yet', 'Log a workout to see your totals, records and progress here.')));
    return out;
  }
  out.push(progressChartCard(st), progressCard(st));
  const more = !!ctx.ui.statsMore;
  out.push(h('button.btn.secondary.block.more-stats', { type: 'button', id: 'more-stats', 'aria-expanded': String(more), onclick: () => { ctx.ui.statsMore = !more; ctx.rerender(); } },
    more ? 'Fewer stats' : 'More stats'));
  if (!more) return out;
  const ps = periodStats(st);
  const set = st.settings;
  out.push(h('div.stat-grid.stats-card', { id: 'wo-more' },
    statCard(String(ps.week), 'Workout days', 'This week'),
    statCard(String(ps.month), 'Workout days', 'This month'),
    statCard(ps.cardioTime ? fmtLong(ps.cardioTime) : '—', 'Cardio time', 'This month'),
    statCard(ps.cardioDist ? `${trimNum(ps.cardioDist, 1)} ${distLabel(set.distanceUnit)}` : '—', 'Cardio distance', 'This month')));
  const total = ps.strength + ps.bodyweight + ps.cardio;
  if (total) {
    const pct = (n) => (n / total) * 100;
    out.push(h('div.card.stats-card',
      h('div.section-head', h('h2.section-title', 'Strength · bodyweight · cardio'), h('span.muted.small', 'This month')),
      h('div.split-bar', { role: 'img', 'aria-label': `${ps.strength} strength, ${ps.bodyweight} bodyweight and ${ps.cardio} cardio entries this month` },
        ps.strength ? h('span.split-s', { style: { width: pct(ps.strength) + '%' } }) : null,
        ps.bodyweight ? h('span.split-b', { style: { width: pct(ps.bodyweight) + '%' } }) : null,
        ps.cardio ? h('span.split-c', { style: { width: pct(ps.cardio) + '%' } }) : null),
      h('div.split-legend', h('span', h('i.lg-s'), `Strength ${ps.strength}`), h('span', h('i.lg-b'), `Bodyweight ${ps.bodyweight}`), h('span', h('i.lg-c'), `Cardio ${ps.cardio}`))));
  }
  const prs = recentRecords(st, 5);
  if (prs.length) {
    out.push(h('div.card.stats-card', h('div.section-head', h('h2.section-title', '🏆 Recent records')),
      h('ul.pr-list', prs.map(({ w, ex, labels }) => h('li', h('a.pr-item', { href: '#exercise/' + encodeURIComponent(ex.id) },
        h('b', ex.name), h('span', labels.map(recordText).join(' · ')), h('small', fmtDateShort(w.date))))))));
  }
  return out;
}

export function renderWorkouts() {
  const st = getState();
  const root = h('div.view.view-workouts');
  root.append(appHeader({
    title: 'Workouts',
    actions: [iconBtn('list', 'Manage exercises', () => openExerciseManager())],
  }));
  const body = h('div.tab-panel', { id: 'wo-tab-panel' });
  root.append(body);

  if (!st.workouts.length) {
    body.append(h('section.card', emptyState('💪', 'No workouts yet',
      'Log anything: “Squats, 225 lbs, 3 × 5” or “Walk, 30 min, 2.5 mi”. Your exercises appear as quick picks next time.')));
    return root;
  }

  // Filter: All / Strength / Cardio / one exercise
  let f = ctx.ui.workoutFilter || 'all';
  if (f.startsWith('ex:') && !exerciseById(st, f.slice(3))) f = ctx.ui.workoutFilter = 'all';
  const used = new Set(st.workouts.map((w) => w.exerciseId));
  const exChips = st.exercises.filter((e) => used.has(e.id)).sort((a, b) => a.name.localeCompare(b.name));
  const chip = (value, label, ic = null) => h('button.chip.filter-chip', {
    type: 'button', 'aria-pressed': String(f === value),
    onclick: () => { ctx.ui.workoutFilter = value; ctx.ui.workoutDays = 30; ctx.rerender(); },
  }, ic, label);
  body.append(h('div.wo-filters', { role: 'group', 'aria-label': 'Filter workouts' },
    h('div.filter-wrap', chip('all', 'All'), ...TYPE_OPTIONS.map((o) => chip(o.value, o.label, icon(o.icon, { size: 14 })))),
    exChips.length ? h('div.filter-row.ex-filter-row.no-swipe', exChips.map((e) => { const c = chip('ex:' + e.id, e.name); attachMenu(c, () => exerciseMenu(e.id), c); return c; })) : null));

  if (f.startsWith('ex:')) {
    const ex = exerciseById(st, f.slice(3));
    body.append(h('a.card.ex-link', { href: '#exercise/' + encodeURIComponent(ex.id) },
      h('span', typeIcon(ex)), h('span.ex-link-text', h('b', ex.name), h('small', 'Records, totals and progress chart')), icon('chevronRight', { size: 18 })));
  }

  const records = allRecords(st);
  const list = st.workouts.filter((w) => matchesFilter(w, f, st))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  const days = [...new Set(list.map((w) => w.date))];
  const shownDays = days.slice(0, ctx.ui.workoutDays || 30);
  if (!list.length) body.append(h('p.hint-line', 'No workouts match this filter.'));
  for (const d of shownDays) {
    const items = list.filter((w) => w.date === d);
    const names = [...new Set(items.map((w) => exerciseById(st, w.exerciseId)?.name || 'Workout'))];
    body.append(h('section.section.wo-day',
      h('h2.wo-day-head', h('b', relativeLabel(d) === 'Today' || relativeLabel(d) === 'Yesterday' ? `${relativeLabel(d)}, ${fmtDateShort(d)}` : dayLabel(d)), h('span', ` · ${names.join(', ')}`)),
      h('ul.wo-list', items.map((w) => entryRow(w, st, records)))));
  }
  if (days.length > shownDays.length) {
    body.append(h('button.btn.secondary.block', { type: 'button', onclick: () => { ctx.ui.workoutDays = (ctx.ui.workoutDays || 30) + 30; ctx.rerender(); } }, 'Show older workouts'));
  }
  return root;
}

// ---------------- Exercise detail ----------------
function statCard(value, label, sub = null) {
  return h('div.stat-card', h('span.stat-value', value), h('span.stat-label', label), sub ? h('span.stat-sub', sub) : null);
}

export function renderExercise(id) {
  const st = getState();
  const ex = exerciseById(st, id);
  const root = h('div.view.view-exercise');
  if (!ex) {
    root.append(h('div.card', h('p', 'This exercise no longer exists.'), h('a.btn.secondary', { href: '#workouts' }, 'Back to workouts')));
    return root;
  }
  const s = st.settings;
  const { summary, records, list } = computeRecords(st, id);
  const tot = exerciseTotals(st, id);
  root.append(appHeader({
    cls: 'detail',
    back: { label: 'Back to workouts', onclick: () => ctx.go('workouts') },
    title: ex.name + (ex.archived ? ' (archived)' : ''),
    actions: [iconBtn('edit', `Edit ${ex.name}`, () => openExerciseEditor(ex))],
  }));
  root.append(h('button.btn.primary.block.log-btn', { type: 'button', onclick: () => openWorkoutForm(null, { exerciseId: id }) }, icon('plus', { size: 20 }), `Log ${ex.name}`));

  if (!list.length) {
    root.append(h('section.card', emptyState({ cardio: '🏃', bodyweight: '🤸' }[ex.type] || '🏋️', 'No history yet', 'Log this exercise to see records and progress.')));
    return root;
  }

  // Personal records
  root.append(recordsCard(ex, summary, s));

  // Totals
  const totals = [statCard(String(tot.sessions), tot.sessions === 1 ? 'Day logged' : 'Days logged')];
  if (ex.type === 'cardio') {
    if (tot.time) totals.push(statCard(fmtLong(tot.time), 'Total time'));
    if (tot.dist) totals.push(statCard(`${trimNum(tot.dist, 1)} ${distLabel(s.distanceUnit)}`, 'Total distance'));
  } else {
    if (tot.sets) totals.push(statCard(String(tot.sets), 'Total sets'));
    if (tot.reps) totals.push(statCard(String(tot.reps), 'Total reps'));
    if (ex.type === 'bodyweight' && tot.time) totals.push(statCard(fmtClock(tot.time), 'Total hold time'));
  }
  root.append(h('section.section', h('div.section-head', h('h2.section-title', 'Totals')), h('div.stat-grid', totals)));

  // Progress chart
  const series = chartSeries(st, id);
  let key = 'primary';
  if (ex.type === 'cardio') {
    key = ctx.ui.exChart === 'pace' && series.pace.points.length ? 'pace' : ctx.ui.exChart === 'time' && series.time.points.length ? 'time' : 'primary';
    if (!series.primary.points.length) key = series.pace.points.length ? 'pace' : 'time';
  }
  const cur = series[key];
  const toggle = ex.type === 'cardio' ? segmented([
    { value: 'primary', label: 'Distance' }, { value: 'pace', label: 'Pace' }, { value: 'time', label: 'Time' },
  ], key, (v) => { ctx.ui.exChart = v; ctx.rerender(); }, { label: 'Chart', small: true }) : null;
  root.append(h('section.card.chart-card',
    h('div.section-head', h('div', h('h2.section-title', cur.label), h('p.muted.small', cur.points.length ? `${cur.points.length} day${cur.points.length === 1 ? '' : 's'}${cur.markLabel && cur.points.some((p) => p.mark) ? ` · ◆ = ${cur.markLabel}` : ''}` : 'No data')), toggle),
    cur.points.length ? lineChart(cur.points, cur.fmt, cur.markLabel) : h('p.hint-line', 'Nothing to chart yet.'),
    h('table.sr-only', h('caption', cur.label), h('tbody', cur.points.map((p) => h('tr', h('th', { scope: 'row' }, fmtDateShort(p.date)), h('td', cur.fmt(p.v))))))));

  // History
  const recs = new Map([...records]);
  root.append(h('section.section', h('div.section-head', h('h2.section-title', 'History')),
    h('ul.wo-list', [...list].reverse().map((w) => entryRow(w, st, recs, { showName: false })))));
  return root;
}

/** Simple single-series line chart (inline SVG) with a point tooltip per day. */
function lineChart(points, fmtV, markLabel = '') {
  const mainW = document.getElementById('main')?.clientWidth || 360;
  const W = Math.round(Math.max(280, Math.min(680, mainW - 66))), H = 170, padL = 46, padR = 10, padT = 10, padB = 24;
  const iw = W - padL - padR, ih = H - padT - padB;
  const vals = points.map((p) => p.v);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (lo === hi) { lo = lo * 0.9; hi = hi * 1.1 || 1; }
  const pad = (hi - lo) * 0.1;
  lo = Math.max(0, lo - pad); hi += pad;
  const x = (i) => padL + (points.length === 1 ? iw / 2 : (iw * i) / (points.length - 1));
  const y = (v) => padT + ih - ((v - lo) / (hi - lo)) * ih;
  const svg = s('svg', { class: 'line-chart', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Line chart, ${points.length} points` });
  for (const g of [0, 0.5, 1]) {
    const v = lo + (hi - lo) * g;
    svg.append(s('line', { x1: padL, x2: W - padR, y1: y(v), y2: y(v), class: 'grid' }),
      s('text', { x: padL - 6, y: y(v) + 3, class: 'axis', 'text-anchor': 'end' }, fmtV(v)));
  }
  if (points.length > 1) svg.append(s('path', { class: 'line', d: points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ') }));
  points.forEach((p, i) => svg.append(s('g', { class: `pt${p.mark ? ' marked' : ''}` },
    s('title', {}, `${fmtDateShort(p.date)}: ${fmtV(p.v)}${p.mark ? ` · ${markLabel}` : ''}`),
    s('circle', { cx: x(i), cy: y(p.v), r: 12, class: 'hit' }),
    p.mark ? s('rect', { x: x(i) - 5, y: y(p.v) - 5, width: 10, height: 10, rx: 2, class: 'mark', transform: `rotate(45 ${x(i)} ${y(p.v)})` }) : s('circle', { cx: x(i), cy: y(p.v), r: 4, class: 'dot' }))));
  svg.append(s('text', { x: padL, y: H - 6, class: 'axis' }, fmtDateShort(points[0].date)));
  if (points.length > 1) svg.append(s('text', { x: W - padR, y: H - 6, class: 'axis', 'text-anchor': 'end' }, fmtDateShort(points[points.length - 1].date)));
  return svg;
}

/** Records card by type. */
function recordsCard(ex, sum, s) {
  const wt = (v) => `${trimNum(v, 1)} ${weightLabel(s.weightUnit)}`;
  const cell = (value, label, sub) => statCard(value ?? '—', label, sub);
  const card = h('section.section', h('div.section-head', h('h2.section-title', '🏆 Records')));
  if (sum.type === 'strength') {
    // Only the bests chosen in Settings › Workouts (#83); the default is 1-rep max and 3×5.
    if (!sum.bests.length) { card.append(h('p.muted.small', 'No strength records are being tracked. Choose some in Settings › Workouts.')); return card; }
    card.append(h('div.stat-grid', sum.bests.map((b) => cell(b.best && wt(b.best.v), b.label,
      b.best ? fmtDateShort(b.best.date) : b.id === '1rm' ? 'Log a lift' : `${b.sets} sets of ${b.reps}+ reps at one weight`))));
    return card;
  }
  if (sum.type === 'bodyweight') {
    const period = (p, label) => {
      const b = sum[p];
      const so = p !== 'day' && sum.current[p] ? `This ${p} so far: ${sum.current[p]}` : null;
      return cell(b ? `${b.v} reps` : null, `Most in a ${label}`, [b ? (p === 'day' ? fmtDateShort(b.date) : null) : null, so].filter(Boolean).join(' · ') || null);
    };
    card.append(h('div.stat-grid', period('day', 'day'), period('week', 'week'), period('month', 'month'), period('year', 'year'),
      sum.hold ? cell(fmtClock(sum.hold.v), 'Longest hold', fmtDateShort(sum.hold.date)) : null));
    return card;
  }
  // Cardio: the tracked distances (fastest time) and times (farthest distance), from Settings › Workouts (#83).
  const tracked = sum.tracked;
  const dkm = tracked.distances.filter((km) => sum.distances[distKind(km)]);
  const missing = tracked.distances.find((km) => !sum.distances[distKind(km)]);
  const tkm = tracked.times.filter((t) => sum.farthest[timeKind(t)]);
  card.append(h('div.card.dist-records',
    dkm.length ? h('table.dist-table',
      h('thead', h('tr', h('th', { scope: 'col' }, 'Distance'), h('th', { scope: 'col' }, 'Time'), h('th', { scope: 'col' }, 'Pace'), h('th', { scope: 'col' }, 'Date'))),
      h('tbody', dkm.map((km) => { const b = sum.distances[distKind(km)]; return h('tr', h('th', { scope: 'row' }, distanceName(km, s.distanceUnit)), h('td', fmtClock(b.time)), h('td', paceText(b.w, s)), h('td', fmtDateShort(b.date))); })))
      : null,
    tkm.length ? h('table.dist-table.time-records',
      h('thead', h('tr', h('th', { scope: 'col' }, 'Time'), h('th', { scope: 'col' }, 'Distance'), h('th', { scope: 'col' }, 'Pace'), h('th', { scope: 'col' }, 'Date'))),
      h('tbody', tkm.map((t) => { const b = sum.farthest[timeKind(t)]; return h('tr', h('th', { scope: 'row' }, describeTime(t)), h('td', `${trimNum(b.dist)} ${distLabel(s.distanceUnit)}`), h('td', paceText(b.w, s)), h('td', fmtDateShort(b.date))); })))
      : null,
    missing !== undefined ? h('p.muted.small', `Log a ${stdDistanceFor(missing)?.hint || distanceName(missing, s.distanceUnit)} to set a record.`) : null,
    !tracked.distances.length && !tracked.times.length ? h('p.muted.small', 'No cardio records are being tracked. Add distances or times in Settings › Workouts.') : null));
  return card;
}

/** Strength exercise whose entries look like bodyweight work (time-only or no weight). */
function looksBodyweight(st, e) {
  if (e.type !== 'strength') return false;
  const ws = st.workouts.filter((w) => w.exerciseId === e.id);
  return ws.length > 0 && ws.some((w) => w.time > 0 || !w.lines.some((l) => l.weight > 0));
}

// ---------------- Exercise management ----------------
const withExMenu = (e, li) => { attachMenu(li, () => exerciseMenu(e.id), li.querySelector('button')); return li; };
export function openExerciseManager() {
  const st = getState();
  const counts = new Map();
  st.workouts.forEach((w) => counts.set(w.exerciseId, (counts.get(w.exerciseId) || 0) + 1));
  const sorted = [...st.exercises].sort((a, b) => a.archived - b.archived || a.name.localeCompare(b.name));
  const list = sorted.length
    ? h('ul.ex-manage', sorted.map((e) => withExMenu(e, h(`li${e.archived ? '.archived' : ''}`,
      h('button.ex-manage-row', { type: 'button', onclick: () => { sheet.close(); openExerciseEditor(e); }, 'aria-label': `Edit ${e.name}` },
        typeIcon(e),
        h('span.ex-manage-text', h('b', e.name), h('small', `${TYPE_NAME[e.type] || 'Strength'} · ${counts.get(e.id) || 0} logged${e.archived ? ' · Archived' : ''}`),
          looksBodyweight(st, e) ? h('small.ex-hint', 'Has time-only or no-weight entries – Bodyweight may fit better.') : null),
        icon('chevronRight', { size: 18 }))))))
    : h('p.hint-line', 'No exercises yet. They’re created when you log a workout, or add one here.');
  const sheet = openSheet({
    title: 'Exercises',
    content: [list],
    footer: [h('span'), h('button.btn.primary', { type: 'button', onclick: () => { sheet.close(); openExerciseEditor(null); } }, icon('plus', { size: 18 }), 'New exercise')],
  });
}

/** Delete an exercise, offering "Archive instead" when it has history. onDone runs before deleting/archiving. */
export async function confirmDeleteExercise(ex, onDone = () => {}) {
  const count = getState().workouts.filter((w) => w.exerciseId === ex.id).length;
  const leave = () => { if (location.hash === '#exercise/' + encodeURIComponent(ex.id)) ctx.go('workouts'); };
  if (count) {
    const c = await choose(`Delete ${ex.name}?`, `${count} logged workout${count === 1 ? '' : 's'} would be deleted too. Archive it instead to hide it but keep the history.`, [
      { value: 'archive', label: 'Archive instead', style: 'primary' },
      { value: 'delete', label: `Delete with ${count} workout${count === 1 ? '' : 's'}`, style: 'danger' },
      { value: null, label: 'Cancel', style: 'ghost' },
    ]);
    if (c === 'archive') { onDone(); setExerciseArchived(ex.id, true); }
    if (c === 'delete') { onDone(); deleteExercise(ex.id); leave(); }
    return;
  }
  if (!(await confirmDialog(`Delete ${ex.name}?`, 'It has no logged workouts.', { ok: 'Delete', danger: true }))) return;
  onDone();
  deleteExercise(ex.id);
  leave();
}

export function openExerciseEditor(ex) {
  const isNew = !ex;
  let type = ex?.type || 'strength';
  let archived = !!ex?.archived;
  const name = h('input.input', { type: 'text', maxlength: 60, value: ex?.name || '', autofocus: true, 'aria-label': 'Exercise name' });
  const err = h('p.form-error', { role: 'alert' });
  const arch = h('button.switch', { type: 'button', role: 'switch', 'aria-checked': String(archived), 'aria-label': 'Archived', onclick: () => { archived = !archived; arch.setAttribute('aria-checked', String(archived)); } }, h('span.knob'));
  const save = () => {
    const n = name.value.trim().replace(/\s+/g, ' ');
    if (!n) { err.textContent = 'Please enter a name.'; name.focus(); return; }
    if (getState().exercises.some((e) => e.id !== ex?.id && e.name.toLowerCase() === n.toLowerCase())) { err.textContent = `You already have “${n}”.`; name.focus(); return; }
    update((s2) => {
      if (isNew) s2.exercises.push({ id: 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: n, type, archived: false, createdAt: Date.now() });
      else {
        const typeChanged = ex.type !== type;
        Object.assign(s2.exercises.find((e) => e.id === ex.id), { name: n, type, archived });
        if (typeChanged) resyncExerciseDates(s2, ex.id); // a Strength/Cardio-only habit link may change
      }
    });
    sheet.close();
  };
  const remove = () => confirmDeleteExercise(ex, () => sheet.close());
  const content = h('form.form', { onsubmit: (e) => { e.preventDefault(); save(); }, novalidate: true },
    h('div.field', h('label.field-label', 'Name'), name, !isNew ? h('p.field-hint', 'Renaming keeps all history.') : null),
    h('div.field', { role: 'group', 'aria-label': 'Type' }, h('span.field-label', 'Type'),
      segmented(TYPE_OPTIONS, type, (v) => { type = v; }, { label: 'Type', small: true }),
      h('p.field-hint', 'Strength: weight, sets, reps. Bodyweight: sets, reps, optional weight vest and hold time. Cardio: time and distance. Changing the type keeps all history.')),
    !isNew ? h('div.set-row.compact', h('div.set-text', h('span.set-label', 'Archived'), h('span.set-desc', 'Hidden from quick picks; history is kept.')), arch) : null,
    err);
  const footer = [
    !isNew ? h('button.btn.danger-ghost', { type: 'button', onclick: remove }, icon('trash', { size: 18 }), 'Delete') : h('span'),
    h('button.btn.primary', { type: 'button', onclick: save }, isNew ? 'Add exercise' : 'Save'),
  ];
  const sheet = openSheet({ title: isNew ? 'New exercise' : 'Edit exercise', content, footer });
}

