// Stats tab: Tasks (taskStats.js), Habits (habitsTab.js) and More, with one period and one person for all of it.
import { h, tabs } from '../ui.js';
import { icon } from '../icons.js';
import { appHeader } from '../header.js';
import { getState } from '../store.js';
import { ctx } from '../ctx.js';
import * as HH from '../household.js';
import { hhPic } from '../householdPhoto.js';
import { personAvatar } from '../assignUi.js';
import { sleepStats } from '../sleep.js';
import { todayKey } from '../dates.js';
import { workoutDays } from '../pulseLogic.js';
import { home, meId, people } from '../taskHistory.js';
import { period, periodButton, tasksTab } from './taskStats.js';
import { habitsTab } from './habitsTab.js';
import { workoutStatsPanel } from './workouts.js';
import { sleepStatsPanel } from './sleepStats.js';

/** Whose tasks or habits: 'all', 'me' or an account id. Tasks start with everyone's, habits with your own; a member's habits page is always theirs. */
function statsWho(tab) {
  const m = home();
  if (!m || (tab === 'habits' && m.role !== 'owner')) return 'me';
  const w = ctx.ui.statsWho || (tab === 'habits' ? 'me' : 'all');
  return w === 'all' || (m.people.has(w) && w !== m.me) ? w : 'me';
}
function facesRow(tab, who) {
  const m = home();
  if (!m || (tab === 'habits' && m.role !== 'owner')) return null;
  const one = (id, pic, name) => h('button.st-face', { type: 'button', dataset: { who: id }, 'aria-pressed': String(who === id), onclick: () => { if (who !== id) { ctx.ui.statsWho = id; ctx.rerender(); } } }, pic, h('span', name));
  const house = HH.householdAvatar() ? hhPic(34) : h('span.avatar.st-all', { 'aria-hidden': 'true' }, icon('home', { size: 18 }));
  const pic = (p) => { const el = personAvatar(p, 34).cloneNode(true); el.classList.remove('avatar-zoom'); for (const a of ['role', 'tabindex', 'aria-label']) el.removeAttribute(a); return el; };
  return h('div.st-faces.no-swipe', { role: 'group', 'aria-label': 'Whose stats' }, one('all', house, 'Everyone'), people().map((p) => one(p.me ? 'me' : p.aid, pic(p), p.me ? 'You' : p.name)));
}

function moreTab() {
  const st = getState(), r = period(), n = workoutDays(st, r.from, r.to), slept = st.settings.sleep?.on || sleepStats(st, todayKey(), 3650).recorded > 0;
  return [h('section', { id: 'st-workouts' }, h('div.section-head', h('h2.section-title', 'Workouts'), h('span.muted.small', { id: 'kpi-workouts' }, `${n} workout day${n === 1 ? '' : 's'}`)), ...workoutStatsPanel(st)),
    slept ? h('section', { id: 'st-sleep' }, h('div.section-head', h('h2.section-title', 'Sleep')), sleepStatsPanel()) : null].filter(Boolean);
}

export function renderStats() {
  const focus = ctx.ui.statsFocus;
  if (focus) { ctx.ui.statsFocus = null; ctx.ui.statsTab = 'more'; requestAnimationFrame(() => document.getElementById('st-' + focus)?.scrollIntoView({ block: 'start' })); }
  const tab = ctx.ui.statsTab || 'tasks', who = statsWho(tab), aid = who === 'all' ? null : who === 'me' ? meId() : who;
  const root = h('div.view.view-stats');
  root.append(appHeader({ title: 'Stats', actions: [periodButton(() => ctx.rerender())], below: [
    tabs([{ value: 'tasks', label: 'Tasks' }, { value: 'habits', label: 'Habits' }, { value: 'more', label: 'More' }], tab, (v) => { ctx.ui.statsTab = v; ctx.rerender(); }, { label: 'Stats', idPrefix: 'st-tab' }),
    tab === 'more' ? null : facesRow(tab, who)] }));
  root.append(h('div', { id: 'st-tab-panel', role: 'tabpanel', 'aria-labelledby': `st-tab-${tab}` }, h('div.stats-pulse', { id: 'stats-body', dataset: { who, tab } }, tab === 'tasks' ? tasksTab(aid) : tab === 'habits' ? habitsTab(aid) : moreTab())));
  return root;
}
/** The whole household's tasks by day: where old links to the household's history go. */
export function showHistory() { Object.assign(ctx.ui, { statsTab: 'tasks', statsWho: 'all', statsBy: 'day', statsShow: 'all' }); }
