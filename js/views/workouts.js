// Workouts tab (history by day + filter), exercise detail (records, totals, chart)
// and exercise management.
import { h, s, iconBtn, segmented, tabs, emptyState, openSheet, choose, confirmDialog, makeSortable, claimSwipe } from '../ui.js';
import { icon } from '../icons.js';
import { appHeader } from '../header.js';
import { getState, update, getActiveProfile } from '../store.js';
import { ctx } from '../ctx.js';
import { fmt, fmtDateShort, fmtMonthYear, diffDays, todayKey, addDays } from '../dates.js';
import {
  computeRecords, strengthSpecs, recordPrefs, exerciseById, workoutSummary, periodStats, exerciseTotals, chartSeries,
  CATEGORIES, IMPLEMENTS, categoryInfo, categoryOf, implementOf, exKind, exIcon,
  fmtClock, fmtLong, trimNum, weightLabel, distLabel, paceText, recordText, distKind, timeKind, distanceName, describeTime, stdDistanceFor,
} from '../workouts.js';
import { openStartPicker } from '../activeWorkout.js';
import { openWorkoutForm, categoryPicker, guessType } from '../workoutForm.js';
import { deleteWorkout, deleteExercise, resyncExerciseDates, setExerciseArchived } from '../actions.js';
import { attachMenu, workoutMenu, exerciseMenu } from '../itemMenu.js';
import { hoverActions } from '../rowSwipe.js';

export const typeIcon = (ex, size = 18) => icon(exIcon(ex), { size });
const dayLabel = (k) => fmt(k, { weekday: 'short', month: 'short', day: 'numeric' });

function allRecords(st) {
  const map = new Map();
  for (const ex of st.exercises) for (const [id, labels] of computeRecords(st, ex.id).records) map.set(id, labels);
  return map;
}

/** 🏆 filled = a current record; an outline trophy = a record that was later beaten. `latest` maps record kind → the entry that holds it now. */
function prBadge(labels, workoutId = null, latest = null) {
  if (!labels) return null;
  const text = labels.map(recordText);
  const current = !latest || labels.some((l) => latest.get(l.kind) === workoutId);
  const label = `${current ? 'Personal record' : 'Earlier personal record (since beaten)'}: ${text.join(', ')}`;
  return current
    ? h('span.pr-badge.current', { title: text.join(' · '), 'aria-label': label }, '🏆')
    : h('span.pr-badge.beaten', { title: `${text.join(' · ')} (beaten since)`, 'aria-label': label, role: 'img' }, icon('trophy', { size: 16 }));
}

/** Set times from `setTimes` (skipped warm-ups left out); null when none. */
export function setTimesText(w) {
  const t = (w.setTimes || []).filter((x) => !x.skip && Number.isFinite(x.s));
  if (!t.length) return null;
  const wu = t.filter((x) => x.w).map((x) => fmtClock(x.s)), ws = t.filter((x) => !x.w).map((x) => fmtClock(x.s));
  const parts = [];
  if (wu.length) parts.push('Warm-ups ' + wu.join(' · '));
  if (ws.length) parts.push('Sets ' + ws.join(' · '));
  return parts.join(' · ') + ` · Total ${fmtClock(t.reduce((n, x) => n + x.s, 0))}`;
}

/** Swipe a history card left to delete it (with Undo); a short swipe springs back. */
function swipeToDelete(card, onDelete) {
  let sx = null, sy = 0, dx = 0, mode = null;
  const reset = () => { card.style.transition = 'transform .18s'; card.style.transform = ''; card.parentElement?.classList.remove('swiping'); };
  card.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) { sx = null; return; }
    sx = e.touches[0].clientX; sy = e.touches[0].clientY; dx = 0; mode = null; card.style.transition = 'none';
  }, { passive: true });
  card.addEventListener('touchmove', (e) => {
    if (sx === null) return;
    const mx = e.touches[0].clientX - sx, my = e.touches[0].clientY - sy;
    if (!mode && (Math.abs(mx) > 8 || Math.abs(my) > 8)) mode = Math.abs(mx) > Math.abs(my) * 1.4 ? 'x' : 'y';
    if (mode !== 'x') return;
    claimSwipe();
    dx = Math.min(0, mx);
    card.parentElement.classList.add('swiping');
    card.style.transform = `translateX(${dx}px)`;
  }, { passive: true });
  const end = () => {
    if (sx === null) return;
    const done = mode === 'x' && dx < -Math.min(110, card.offsetWidth * 0.4);
    sx = null; mode = null;
    if (done) { card.style.transition = 'transform .15s'; card.style.transform = 'translateX(-110%)'; setTimeout(onDelete, 120); } else reset();
  };
  card.addEventListener('touchend', end);
  card.addEventListener('touchcancel', () => { sx = null; mode = null; reset(); });
}

/** One workout entry row; in History (`dayNum`) it swipes left to delete. */
function entryRow(w, st, records, { showName = true, latest = null, dayNum = false } = {}) {
  const ex = exerciseById(st, w.exerciseId);
  const summary = workoutSummary(w, ex, st.settings);
  const pop = ctx.anim.has('w-' + w.id);
  const card = h(`div.wo-entry${pop ? '.pop' : ''}`, { dataset: { id: w.id } },
    h('button.wo-main', { type: 'button', onclick: () => openWorkoutForm(w), 'aria-label': `Edit ${ex?.name || 'workout'}: ${summary}` },
      h('span.wo-icon', { 'aria-hidden': 'true' }, typeIcon(ex)),
      h('span.wo-text',
        h('span.wo-title', showName ? ex?.name || 'Workout' : dayLabel(w.date), prBadge(records.get(w.id), w.id, latest)),
        h('span.wo-summary', summary),
        setTimesText(w) ? h('span.wo-times', setTimesText(w)) : null,
        w.note ? h('span.wo-note', w.note) : null)));
  const del = () => deleteWorkout(w.id);
  const li = h('li.wo-hrow', { dataset: { id: w.id } },
    dayNum ? h('span.wo-daynum', { 'aria-hidden': 'true' }, String(Number(w.date.slice(8, 10)))) : null,
    h('div.wo-swipe', card, h('div.wo-delbg', { 'aria-hidden': 'true' }, icon('trash', { size: 20 }), 'Delete')));
  swipeToDelete(card, del);
  hoverActions(li.querySelector('.wo-swipe'), () => [{ name: 'delete', label: 'Delete', icon: 'trash', run: del }]);
  attachMenu(li, () => workoutMenu(w.id), li.querySelector('.wo-main'));
  return li;
}

// ---------------- PRs card (Stats › Workouts) ----------------
const uiKey = () => 'dailyTracker:ui:' + (getActiveProfile()?.id || '');
function uiPrefs() { try { return JSON.parse(localStorage.getItem(uiKey()) || '{}'); } catch { return {}; } }
export function setUiPref(patch) { try { localStorage.setItem(uiKey(), JSON.stringify({ ...uiPrefs(), ...patch })); } catch { /* per-device convenience only */ } }

/** The strength columns of the PRs table: each tracked sets × reps best first (by sets, then reps), the 1-rep max last. */
export const progressSpecs = (st) => { const all = strengthSpecs(recordPrefs(st).strength); return [...all.filter((b) => b.id !== '1rm'), ...all.filter((b) => b.id === '1rm')]; };

const lastDate = (st, id) => st.workouts.reduce((m, w) => (w.exerciseId === id && w.date > m ? w.date : m), '');
/** Exercises in the saved PRs order (`settings.exerciseOrder`, synced); exercises not in it follow, most recently trained first. */
export function orderedExercises(st, list) {
  const pos = new Map((st.settings.exerciseOrder || []).map((id, i) => [id, i]));
  const rest = list.filter((e) => !pos.has(e.id)).sort((a, b) => lastDate(st, b.id).localeCompare(lastDate(st, a.id)) || a.name.localeCompare(b.name));
  return [...list.filter((e) => pos.has(e.id)).sort((a, b) => pos.get(a.id) - pos.get(b.id)), ...rest];
}

/** PR rows for one implement, from computeRecords (one source of truth). */
export function strengthProgress(st, cat) {
  const specs = progressSpecs(st);
  return orderedExercises(st, st.exercises.filter((e) => !e.archived && exKind(e) === 'strength' && (!cat || categoryOf(e) === cat) && st.workouts.some((w) => w.exerciseId === e.id))).map((ex) => {
    const { summary, list } = computeRecords(st, ex.id);
    return { ex, bests: specs.map((sp) => summary.bests.find((b) => b.id === sp.id)?.best ?? null), last: list.length ? list[list.length - 1].date : '' };
  });
}

/** The categories (implements, then Cardio) that have at least one entry (#114: a category without entries appears nowhere). */
export function usedCategories(st) {
  const have = new Set(st.workouts.map((w) => categoryOf(exerciseById(st, w.exerciseId))));
  return CATEGORIES.map((c) => c.id).filter((c) => have.has(c));
}

function saveOrder(st, visibleIds) {
  // The visible rows' new order replaces their places in the full order (the other categories keep theirs).
  const all = orderedExercises(st, st.exercises.filter((e) => !e.archived)).map((e) => e.id);
  const slots = all.map((id, i) => (visibleIds.includes(id) ? i : -1)).filter((i) => i >= 0);
  const next = [...all];
  slots.forEach((slot, n) => { next[slot] = visibleIds[n]; });
  update((s2) => { s2.settings.exerciseOrder = next; });
}

/** Rows that can be dragged (touch or mouse by the grip, or ↑/↓ on the focused grip). */
function draggableRows(st, rows, cells) {
  const body = h('tbody', rows.map((r) => h('tr', { dataset: { id: r.ex.id }, onclick: (e) => { if (!e.target.closest('a, .drag-handle')) ctx.go('exercise/' + r.ex.id); } },
    h('th', { scope: 'row' }, h('div.pt-name', h('button.drag-handle.pt-grip', { type: 'button', 'aria-label': `Reorder ${r.ex.name}: arrow keys move it up or down`, title: 'Drag to reorder' }, icon('grip', { size: 16 })),
      h('a', { href: '#exercise/' + encodeURIComponent(r.ex.id) }, r.ex.name))), cells(r))));
  makeSortable(body, { onReorder: (ids) => saveOrder(getState(), ids) });
  return body;
}

/** Collapsible "PRs" card: one tab per category with data; rows can be reordered. */
function progressCard(st) {
  const prefs = uiPrefs();
  const open = prefs.progressOpen !== false;
  const unit = weightLabel(st.settings.weightUnit);
  const head = h('button.collapse-btn.progress-head', {
    type: 'button', 'aria-expanded': String(open), 'aria-controls': 'progress-body',
    onclick: () => { setUiPref({ progressOpen: !open }); ctx.rerender(); },
  }, icon('trophy', { size: 16 }), 'PRs', h('span.chev', icon('chevronDown', { size: 16 })));
  const card = h('section.card.progress-table-card', { id: 'progress-card' }, head);
  if (!open) return card;
  const types = usedCategories(st);
  if (!types.length) { card.append(h('p.hint-line', { id: 'progress-body' }, 'Log a workout to see your records.')); return card; }
  const tab = types.includes(ctx.ui.prTab) ? ctx.ui.prTab : types[0];
  const body = h('div', { id: 'progress-body' });
  card.append(body);
  body.append(tabs(types.map((t) => ({ value: t, label: categoryInfo(t).label })), tab, (v) => { ctx.ui.prTab = v; ctx.rerender(); }, { label: 'Record type', idPrefix: 'pr' }));
  const panel = h('div', { id: 'pr-panel', role: 'tabpanel', 'aria-labelledby': 'pr-' + tab });
  body.append(panel);
  // Number + unit never split ("106.5 kg"); the date below may wrap instead.
  const cell = (r, fmtV) => (r ? h('td', h('span.pt-val', fmtV(r)), r.date ? h('span.pt-date', fmtDateShort(r.date)) : null) : h('td.muted', '—'));
  const wt = (r) => [h('b', trimNum(r.v, 1)), h('small', ` ${unit}`)];
  const table = (cap, heads, bodyEl, cols) => h('div.pt-scroll.no-swipe', h('table.progress-table', { dataset: { tab }, style: { minWidth: `${130 + 84 * cols}px` } },
    h('caption.sr-only', cap), h('thead', h('tr', h('th', { scope: 'col' }, 'Exercise'), heads.map((t) => h('th', { scope: 'col' }, t)))), bodyEl));
  if (tab !== 'cardio' && tab !== 'bodyweight') {
    const rows = strengthProgress(st, tab);
    const specs = progressSpecs(st);
    panel.append(specs.length
      ? table(`${categoryInfo(tab).label} records in ${unit}; drag an exercise to reorder`, specs.map((b) => (b.id === '1rm' ? '1RM' : `Best ${b.sets}×${b.reps}`)), draggableRows(st, rows, (r) => r.bests.map((b) => cell(b, wt))), specs.length)
      : h('p.muted.small', 'No strength records are being tracked. Choose some in Settings › Workouts.'));
  } else if (tab === 'bodyweight') {
    const rows = orderedExercises(st, st.exercises.filter((e) => !e.archived && exKind(e) === 'bodyweight' && st.workouts.some((w) => w.exerciseId === e.id))).map((ex) => ({ ex, sum: computeRecords(st, ex.id).summary }));
    const per = (k) => (r) => cell(r.sum[k] ? { v: r.sum[k].v, date: k === 'day' ? r.sum[k].date : null } : null, (x) => [h('b', String(x.v)), h('small', ' reps')]);
    const cols = [['Day', 'day'], ['Week', 'week'], ['Month', 'month'], ['Year', 'year']];
    panel.append(table('Bodyweight records; drag an exercise to reorder', [...cols.map((c) => `Most in a ${c[0].toLowerCase()}`), 'Longest hold'],
      draggableRows(st, rows, (r) => [...cols.map((c) => per(c[1])(r)), cell(r.sum.hold ? { v: r.sum.hold.v, date: r.sum.hold.date } : null, (x) => h('b', fmtClock(x.v)))]), 5));
  } else {
    const rows = orderedExercises(st, st.exercises.filter((e) => !e.archived && exKind(e) === 'cardio' && st.workouts.some((w) => w.exerciseId === e.id))).map((ex) => ({ ex, sum: computeRecords(st, ex.id).summary }));
    const dists = recordPrefs(st).distances;
    panel.append(dists.length
      ? table('Fastest times by distance; drag an exercise to reorder', dists.map((km) => distanceName(km, st.settings.distanceUnit)),
        draggableRows(st, rows, (r) => dists.map((km) => { const b = r.sum.distances[distKind(km)]; return cell(b ? { v: b.time, date: b.date } : null, (x) => h('b', fmtClock(x.v))); })), dists.length)
      : h('p.muted.small', 'No cardio distances are being tracked. Add some in Settings › Workouts.'));
  }
  return card;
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
  const cats = CATEGORIES.filter((c) => ps.byCat[c.id]);
  const total = cats.reduce((n, c) => n + ps.byCat[c.id], 0);
  if (total) {
    const pct = (n) => (n / total) * 100;
    out.push(h('div.card.stats-card',
      h('div.section-head', h('h2.section-title', 'By category'), h('span.muted.small', 'This month')),
      h('div.split-bar', { role: 'img', 'aria-label': `Entries this month: ${cats.map((c) => `${ps.byCat[c.id]} ${c.label.toLowerCase()}`).join(', ')}` },
        cats.map((c) => h(`span.split-${c.id}`, { style: { width: pct(ps.byCat[c.id]) + '%' } }))),
      h('div.split-legend', cats.map((c) => h('span', h(`i.lg-${c.id}`), `${c.label} ${ps.byCat[c.id]}`)))));
  }
  return out;
}

const agoText = (date, today = todayKey()) => {
  const d = diffDays(date, today);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d < 60 ? `${d} days ago` : fmtDateShort(date);
};

/** One exercise tile: the last session, and a trophy when it set a current record. */
function exerciseTile(ex, st) {
  const { list, records, latest } = computeRecords(st, ex.id);
  const last = list[list.length - 1];
  const hasPr = !!last && (records.get(last.id) || []).some((r) => latest.get(r.kind) === last.id);
  const summary = last ? workoutSummary(last, ex, st.settings) : '';
  const tile = h('a.ex-tile', { href: '#exercise/' + encodeURIComponent(ex.id), dataset: { id: ex.id }, 'aria-label': `${ex.name}${last ? `: ${summary}, ${agoText(last.date)}` : ''}${hasPr ? ', new personal record' : ''}` },
    h('span.ex-tile-top', h('span.wo-icon', { 'aria-hidden': 'true' }, typeIcon(ex)), hasPr ? h('span.ex-tile-pr', { title: 'Latest session set a personal record', 'aria-hidden': 'true' }, '🏆') : null),
    h('span.ex-tile-name', ex.name + (ex.archived ? ' (archived)' : '')),
    h('span.ex-tile-last', last ? [summary, h('span.ex-tile-ago', ` · ${agoText(last.date)}`)] : 'No sessions yet'));
  attachMenu(tile, () => exerciseMenu(ex.id), tile);
  return tile;
}

const HISTORY_PAGE = 30;
const RANGES = [{ value: 'all', label: 'All' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' }, { value: 'year', label: 'This year' }, { value: 'custom', label: 'Custom' }];
/** The [from, to] date keys of the History range chip ('' = open ended). */
function historyBounds(r) {
  const today = todayKey();
  if (r === '30') return [addDays(today, -30), ''];
  if (r === '90') return [addDays(today, -90), ''];
  if (r === 'year') return [today.slice(0, 4) + '-01-01', ''];
  if (r === 'custom') return [ctx.ui.woFrom || '', ctx.ui.woTo || ''];
  return ['', ''];
}

function openRangeSheet() {
  const from = h('input.input', { type: 'date', id: 'wo-from', value: ctx.ui.woFrom || '', max: todayKey(), 'aria-label': 'From' });
  const to = h('input.input', { type: 'date', id: 'wo-to', value: ctx.ui.woTo || '', max: todayKey(), 'aria-label': 'To' });
  const err = h('p.form-error', { role: 'alert' });
  const sheet = openSheet({
    title: 'Custom range',
    content: h('div.wo-range-form', h('div.field', h('label.field-label', { for: 'wo-from' }, 'From'), from), h('div.field', h('label.field-label', { for: 'wo-to' }, 'To'), to), err),
    footer: [h('button.link-btn', { type: 'button', onclick: () => { sheet.close(); ctx.ui.woRange = 'all'; ctx.ui.woFrom = ctx.ui.woTo = ''; ctx.rerender(); } }, 'Clear'),
      h('button.btn.primary', { type: 'button', id: 'wo-range-apply', onclick: () => {
        if (from.value && to.value && from.value > to.value) { err.textContent = 'The start date is after the end date.'; return; }
        sheet.close(); ctx.ui.woRange = 'custom'; ctx.ui.woFrom = from.value; ctx.ui.woTo = to.value; ctx.rerender();
      } }, 'Apply')],
  });
}

/** Every workout, newest first, by month, loaded 30 at a time as you scroll. */
function historyPanel(st, f) {
  let range = ctx.ui.woRange || 'all';
  if (!RANGES.some((r) => r.value === range)) range = 'all';
  const [from, to] = historyBounds(range);
  const exOf = new Map(st.exercises.map((e) => [e.id, e]));
  const entries = st.workouts
    .filter((w) => (f === 'all' || (exOf.get(w.exerciseId) && categoryOf(exOf.get(w.exerciseId)) === f)) && (!from || w.date >= from) && (!to || w.date <= to))
    .sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0));
  const chips = h('div.wo-ranges', { role: 'group', 'aria-label': 'Date range' }, RANGES.map((r) => h('button.chip.wo-range', {
    type: 'button', 'aria-pressed': String(r.value === range), dataset: { range: r.value },
    onclick: () => { if (r.value === 'custom') openRangeSheet(); else { ctx.ui.woRange = r.value; ctx.rerender(); } },
  }, r.label + (r.value === 'custom' && range === 'custom' && (from || to) ? ` · ${from ? fmtDateShort(from) : '…'} – ${to ? fmtDateShort(to) : '…'}` : ''))));
  const count = h('p.muted.small.wo-count', { 'aria-live': 'polite' }, `${entries.length} workout${entries.length === 1 ? '' : 's'}${range === 'all' ? '' : ' in range'}`);
  const panel = h('div.wo-history-panel', { id: 'wo-cat-panel', role: 'tabpanel', 'aria-labelledby': 'wo-cat-' + f }, chips, count);
  if (!entries.length) { panel.append(h('div.card', emptyState('🗓️', 'No workouts in this range', 'Try a longer range or another category.'))); return panel; }
  const list = h('div.wo-history-list');
  const sentinel = h('div.wo-sentinel', { 'aria-hidden': 'true' });
  const perEx = new Map(); // records per exercise, worked out when its first row shows
  const recOf = (id) => { if (!perEx.has(id)) perEx.set(id, computeRecords(st, id)); return perEx.get(id); };
  let shown = 0, curMonth = null, curUl = null;
  const append = () => {
    for (const w of entries.slice(shown, shown + HISTORY_PAGE)) {
      const m = w.date.slice(0, 7);
      if (m !== curMonth) {
        curMonth = m; curUl = h('ul.wo-list');
        list.append(h('section.wo-month-group', h('h3.wo-month', fmtMonthYear(w.date)), curUl));
      }
      const r = exOf.has(w.exerciseId) ? recOf(w.exerciseId) : { records: new Map(), latest: null };
      curUl.append(entryRow(w, st, r.records, { showName: true, latest: r.latest, dayNum: true }));
    }
    shown = Math.min(entries.length, shown + HISTORY_PAGE);
    sentinel.hidden = shown >= entries.length;
  };
  append();
  panel.append(list, sentinel);
  if (shown < entries.length && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver((hits) => {
      if (!sentinel.isConnected) { io.disconnect(); return; }
      if (!hits.some((x) => x.isIntersecting) || shown >= entries.length) return;
      append();
      io.unobserve(sentinel); io.observe(sentinel); // still in view after the batch? it reports again
    }, { rootMargin: '300px' });
    io.observe(sentinel);
  } else while (shown < entries.length) append();
  return panel;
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

  // Category chips: only once there are 2+ categories to pick between.
  const types = usedCategories(st);
  let f = ctx.ui.workoutFilter || 'all';
  if (f !== 'all' && !types.includes(f)) f = ctx.ui.workoutFilter = 'all';
  const bar = types.length < 2 ? null : h('div.cat-chips', { role: 'group', 'aria-label': 'Exercise category' },
    [{ value: 'all', label: 'All' }, ...types.map((t) => ({ value: t, label: categoryInfo(t).label }))].map((o) =>
      h('button.chip', { type: 'button', 'aria-pressed': String(o.value === f), dataset: { cat: o.value }, onclick: () => { ctx.ui.workoutFilter = o.value; ctx.rerender(); } }, o.label)));
  // Exercises (the tiles) | History (every workout, newest first).
  const view = uiPrefs().woView === 'history' ? 'history' : 'exercises';
  const switcher = segmented([{ value: 'exercises', label: 'Exercises' }, { value: 'history', label: 'History' }], view,
    (v) => { setUiPref({ woView: v }); ctx.rerender(); }, { label: 'Workouts view' });
  switcher.classList.add('wo-switch');
  body.append(switcher);
  if (view === 'history') { body.append(bar, historyPanel(st, f)); return root; }
  const used = new Set(st.workouts.map((w) => w.exerciseId));
  const lastOf = new Map();
  for (const w of st.workouts) { const k = w.date + String(w.createdAt).padStart(15, '0'); if (!lastOf.has(w.exerciseId) || k > lastOf.get(w.exerciseId)) lastOf.set(w.exerciseId, k); }
  const list = st.exercises.filter((e) => used.has(e.id) && (f === 'all' || categoryOf(e) === f))
    .sort((a, b) => lastOf.get(b.id).localeCompare(lastOf.get(a.id)) || a.name.localeCompare(b.name));
  body.append(bar, h('div.ex-grid', { id: 'wo-cat-panel' }, list.map((e) => exerciseTile(e, st))));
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
  const { summary, records, list, latest } = computeRecords(st, id);
  const tot = exerciseTotals(st, id);
  root.append(appHeader({
    cls: 'detail',
    back: { label: 'Back to workouts', onclick: () => ctx.go('workouts') },
    title: ex.name + (ex.archived ? ' (archived)' : ''),
    actions: [iconBtn('edit', `Edit ${ex.name}`, () => openExerciseEditor(ex))],
  }));
  // Strength exercises (any implement) split into Start (the full-screen workout) and Log; cardio keeps only Log.
  const logBtn = (cls) => h(`button.btn.${cls}.block.log-btn`, { type: 'button', id: 'log-btn', onclick: () => openWorkoutForm(null, { exerciseId: id }) }, icon(cls === 'primary' ? 'plus' : 'edit', { size: 20 }), `Log ${ex.name}`);
  root.append(ex.type !== 'cardio'
    ? h('div.log-split',
      h('button.btn.primary.block.log-btn.start-btn', { type: 'button', id: 'start-btn', onclick: () => openStartPicker({ exerciseId: id }) }, icon('play', { size: 20 }), `Start ${ex.name}`),
      logBtn('secondary'))
    : logBtn('primary'));

  if (!list.length) {
    root.append(h('section.card', emptyState({ cardio: '🏃', bodyweight: '🤸' }[exKind(ex)] || '🏋️', 'No history yet', 'Log this exercise to see records and progress.')));
    return root;
  }

  // The most recent workout first, then records, totals and the chart; the older ones are the "Workout history" below.
  const newest = list[list.length - 1];
  root.append(h('section.section.latest-workout', h('div.section-head', h('h2.section-title', 'Latest workout')),
    h('ul.wo-list', entryRow(newest, st, records, { showName: false, latest }))));

  root.append(recordsCard(ex, summary, s));

  const totals = [statCard(String(tot.sessions), tot.sessions === 1 ? 'Day logged' : 'Days logged')];
  if (exKind(ex) === 'cardio') {
    if (tot.time) totals.push(statCard(fmtLong(tot.time), 'Total time'));
    if (tot.dist) totals.push(statCard(`${trimNum(tot.dist, 1)} ${distLabel(s.distanceUnit)}`, 'Total distance'));
  } else {
    if (tot.sets) totals.push(statCard(String(tot.sets), 'Total sets'));
    if (tot.reps) totals.push(statCard(String(tot.reps), 'Total reps'));
    if (exKind(ex) === 'bodyweight' && tot.time) totals.push(statCard(fmtClock(tot.time), 'Total hold time'));
  }
  root.append(h('section.section', h('div.section-head', h('h2.section-title', 'Totals')), h('div.stat-grid', totals)));

  const series = chartSeries(st, id);
  let key = 'primary';
  if (exKind(ex) === 'cardio') {
    key = ctx.ui.exChart === 'pace' && series.pace.points.length ? 'pace' : ctx.ui.exChart === 'time' && series.time.points.length ? 'time' : 'primary';
    if (!series.primary.points.length) key = series.pace.points.length ? 'pace' : 'time';
  }
  const cur = series[key];
  const toggle = exKind(ex) === 'cardio' ? segmented([
    { value: 'primary', label: 'Distance' }, { value: 'pace', label: 'Pace' }, { value: 'time', label: 'Time' },
  ], key, (v) => { ctx.ui.exChart = v; ctx.rerender(); }, { label: 'Chart', small: true }) : null;
  root.append(h('section.card.chart-card',
    h('div.section-head', h('div', h('h2.section-title', cur.label), h('p.muted.small', cur.points.length ? `${cur.points.length} day${cur.points.length === 1 ? '' : 's'}${cur.markLabel && cur.points.some((p) => p.mark) ? ` · ◆ = ${cur.markLabel}` : ''}` : 'No data')), toggle),
    cur.points.length ? lineChart(cur.points, cur.fmt, cur.markLabel) : h('p.hint-line', 'Nothing to chart yet.'),
    h('table.sr-only', h('caption', cur.label), h('tbody', cur.points.map((p) => h('tr', h('th', { scope: 'row' }, fmtDateShort(p.date)), h('td', cur.fmt(p.v))))))));

  const older = [...list].reverse().slice(1);
  if (older.length) {
    root.append(h('section.section.wo-history', h('div.section-head', h('h2.section-title', 'Workout history')),
      h('ul.wo-list', older.map((w) => entryRow(w, st, records, { showName: false, latest })))));
  }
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
    // Only the bests chosen in Settings › Workouts; the default is 1-rep max and 3×5.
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
  // Cardio: the tracked distances (fastest time) and times (farthest distance), from Settings › Workouts.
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
  if (exKind(e) !== 'strength') return false;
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
        h('span.ex-manage-text', h('b', e.name), h('small', `${categoryInfo(categoryOf(e)).label} · ${counts.get(e.id) || 0} logged${e.archived ? ' · Archived' : ''}`),
          looksBodyweight(st, e) ? h('small.ex-hint', 'Has time-only or no-weight entries – the Bodyweight implement may fit better.') : null),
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
  let cat = ex ? categoryOf(ex) : null; // the implement, or 'cardio'; a new exercise must pick one (#135)
  let archived = !!ex?.archived;
  const name = h('input.input', { type: 'text', maxlength: 60, value: ex?.name || '', autofocus: true, 'aria-label': 'Exercise name' });
  const err = h('p.form-error', { role: 'alert' });
  const catErr = h('p.cat-err', { id: 'cat-err', role: 'alert' });
  const picker = h('div');
  const drawPicker = () => picker.replaceChildren(categoryPicker({ value: cat, onChange: (v) => { cat = v; catErr.textContent = ''; } }));
  drawPicker();
  // A new exercise starts on the equipment its name suggests (Squats: Barbell), which can be changed.
  if (isNew) name.addEventListener('change', () => { const g = guessType(name.value); if (!cat && g) { cat = g; catErr.textContent = ''; drawPicker(); } });
  const arch = h('button.switch', { type: 'button', role: 'switch', 'aria-checked': String(archived), 'aria-label': 'Archived', onclick: () => { archived = !archived; arch.setAttribute('aria-checked', String(archived)); } }, h('span.knob'));
  const save = () => {
    const n = name.value.trim().replace(/\s+/g, ' ');
    if (!n) { err.textContent = 'Please enter a name.'; name.focus(); return; }
    if (getState().exercises.some((e) => e.id !== ex?.id && e.name.toLowerCase() === n.toLowerCase())) { err.textContent = `You already have “${n}”.`; name.focus(); return; }
    if (!cat) { catErr.textContent = 'Pick the equipment it’s done with, or Cardio.'; catErr.scrollIntoView({ block: 'center' }); return; }
    const fields = cat === 'cardio' ? { type: 'cardio' } : { type: 'strength', implement: cat };
    update((s2) => {
      if (isNew) s2.exercises.push({ id: 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: n, ...fields, archived: false, createdAt: Date.now() });
      else {
        const kindChanged = exKind(ex) !== exKind(fields);
        const target = s2.exercises.find((e) => e.id === ex.id);
        if (fields.type === 'cardio') delete target.implement;
        Object.assign(target, { name: n, ...fields, archived });
        if (kindChanged) resyncExerciseDates(s2, ex.id); // a Strength/Bodyweight/Cardio-only habit link may change
      }
    });
    sheet.close();
  };
  const remove = () => confirmDeleteExercise(ex, () => sheet.close());
  const content = h('form.form', { onsubmit: (e) => { e.preventDefault(); save(); }, novalidate: true },
    h('div.field', h('label.field-label', 'Name'), name, !isNew ? h('p.field-hint', 'Renaming keeps all history.') : null),
    h('div.field', h('span.field-label', 'Type and equipment'), picker, catErr,
      h('p.field-hint', 'Equipment sets the picture in a workout and the warm-ups. Bodyweight: reps and hold time, weight is optional. Cardio: time and distance. Changing it keeps all history.')),
    !isNew ? h('div.set-row.compact', h('div.set-text', h('span.set-label', 'Archived'), h('span.set-desc', 'Hidden from quick picks; history is kept.')), arch) : null,
    err);
  const footer = [
    !isNew ? h('button.btn.danger-ghost', { type: 'button', onclick: remove }, icon('trash', { size: 18 }), 'Delete') : h('span'),
    h('button.btn.primary', { type: 'button', onclick: save }, isNew ? 'Add exercise' : 'Save'),
  ];
  const sheet = openSheet({ title: isNew ? 'New exercise' : 'Edit exercise', content, footer });
}
