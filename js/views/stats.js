// Stats tab (#103): a segmented section switcher (Overview · Habits · Workouts · Journal), swipe left/right to change section.
// Overview = three headline tiles that each open their section; the sections reuse the old Habits / Workouts / Journal Stats panels.
import { h, tabs, onSwipe, emptyState } from '../ui.js';
import { appHeader } from '../header.js';
import { getState } from '../store.js';
import { ctx } from '../ctx.js';
import { todayKey } from '../dates.js';
import { habitStatsPanel } from './habitStats.js';
import { workoutStatsPanel } from './workouts.js';
import { journalStatsPanel } from './journalStats.js';
import { habitOverview, workoutDaysIn, journalOverview, goalHabits } from '../statsLogic.js';

export const STATS_SECTIONS = [
  { value: 'overview', label: 'Overview' }, { value: 'habits', label: 'Habits' }, { value: 'workouts', label: 'Workouts' }, { value: 'journal', label: 'Journal' },
];
const ids = STATS_SECTIONS.map((x) => x.value);

export function setStatsSection(v, dir = null) {
  if (!ids.includes(v)) return;
  const from = ids.indexOf(ctx.ui.statsSection);
  ctx.slide = dir || (ids.indexOf(v) > from ? 'r' : 'l');
  ctx.ui.statsSection = v;
  ctx.rerender();
}

function tile(section, value, label, sub) {
  return h('button.stat-card.stat-tile', { type: 'button', id: `tile-${section}`, dataset: { section }, onclick: () => setStatsSection(section),
    'aria-label': `${label}: ${value}. ${sub}. Open ${section}` },
  h('span.stat-value', value), h('span.stat-label', label), h('span.stat-sub', sub));
}

/** Overview tiles: habits (30-day completion), workout days, journal days (hidden with no entries in the last 30 days). */
function overviewPanel(st, today) {
  const ho = habitOverview(st, 30, today);
  const tiles = [];
  tiles.push(tile('habits', ho.pct === null ? '—' : Math.round(ho.pct * 100) + '%', 'Habits', goalHabits(st).length ? 'Completion, last 30 days' : 'No habits with a goal yet'));
  const wd = workoutDaysIn(st, 30, today);
  tiles.push(tile('workouts', String(wd), 'Workouts', wd === 1 ? 'Workout day, last 30 days' : 'Workout days, last 30 days'));
  const jo = journalOverview(st, today);
  if (jo) tiles.push(tile('journal', `${jo.n}/${jo.of}`, 'Journal', 'Days journaled'));
  return h('div.stats-overview',
    h(`section.stat-grid.tiles-${tiles.length}`, { id: 'overview-tiles', 'aria-label': 'Overview' }, tiles),
    h('p.hint-line', 'Tap a tile to open it. Habits count scheduled days with a goal (a weekly habit counts once a week, a count habit only when complete). Swipe to change section.'));
}

export function renderStats() {
  const st = getState();
  const today = todayKey();
  if (!ids.includes(ctx.ui.statsSection)) ctx.ui.statsSection = 'overview';
  const sec = ctx.ui.statsSection;
  const root = h('div.view.view-stats');
  root.append(appHeader({
    title: 'Stats',
    below: [tabs(STATS_SECTIONS, sec, (v) => setStatsSection(v), { label: 'Stats section', idPrefix: 'st-tab' })],
  }));
  const body = h('div.tab-panel', { id: 'st-tab-panel', role: 'tabpanel', 'aria-labelledby': `st-tab-${sec}` });
  root.append(body);
  if (sec === 'overview') body.append(overviewPanel(st, today));
  else if (sec === 'habits') body.append(habitStatsPanel(st));
  else if (sec === 'workouts') body.append(...workoutStatsPanel(st));
  else body.append(journalStatsPanel());
  const i = ids.indexOf(sec);
  onSwipe(root, {
    left: () => { if (i < ids.length - 1) setStatsSection(ids[i + 1], 'r'); },
    right: () => { if (i > 0) setStatsSection(ids[i - 1], 'l'); },
  });
  return root;
}
