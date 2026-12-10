// Stats tab › Habits: the insight carousel, each habit's completion rate (30 days + all time) and the 12-week grids.
import { h, s, emptyState, onSwipe } from '../ui.js';
import { ctx } from '../ctx.js';
import { activeHabits as allHabits, isNoGoal, streaks, completionRate, isWeekly, weeklyRate, noGoalStats } from '../logic.js';
import { habitInsights, habitGrid } from '../statsLogic.js';
import { todayKey, fmtDateShort } from '../dates.js';
import { habitIcon, habitTitle } from '../habitIcon.js';
import { habitsManagePanel } from './habits.js';

/** A stats row that opens the habit's detail page when tapped (2.1.0, #172 item 13). */
const rateRow = (hb, dataset, ...kids) => h('li.rate-row.rate-open', { style: { '--c': hb.color }, dataset, tabindex: '0', role: 'link', 'aria-label': `${hb.name}: open details`,
  onclick: () => ctx.go('habit/' + hb.id), onkeydown: (e) => { if (e.key === 'Enter') ctx.go('habit/' + hb.id); } }, ...kids);

const pctStr = (x) => (x === null || Number.isNaN(x) ? '—' : Math.round(x * 100) + '%');

export function habitStatsPanel(st) {
  const root = statsBody(st);
  root.append(habitsManagePanel()); // 2.1.0: adding, ordering, archiving live here now (no Habits tab)
  return root;
}

function statsBody(st) {
  const today = todayKey();
  const habits = allHabits(st).filter((hb) => !isNoGoal(hb)); // no-goal habits have no streak or rate
  const noGoal = allHabits(st).filter((hb) => isNoGoal(hb));
  const root = h('div.habit-stats');
  if (!habits.length && !noGoal.length) {
    root.append(h('section.card', emptyState('📊', 'No habit stats yet', 'Check a habit off for a few days to see your streaks and completion rates here.')));
    return root;
  }
  if (!habits.length) { root.append(noGoalCard(st, noGoal, today)); return root; }
  root.append(insightCarousel(habitInsights(st, today)));

  const list = h('ul.rate-list');
  for (const hb of habits) {
    const r30 = completionRate(st, hb, 30, today);
    const all = completionRate(st, hb, null, today);
    // Weekly habits: weeks hit / weeks counted (current week only once met).
    const wk = isWeekly(hb) ? { r: weeklyRate(st, hb, 30, today), a: weeklyRate(st, hb, null, today) } : null;
    const sub = wk ? `${wk.r.hit} of ${wk.r.counted} week${wk.r.counted === 1 ? '' : 's'} · all time ${wk.a.hit} of ${wk.a.counted}` : `All time ${pctStr(all)}`;
    list.append(rateRow(hb, {},
      h('span.emoji-bubble.small', { 'aria-hidden': 'true' }, habitIcon(hb)),
      h('div.rate-main',
        h('div.rate-top', h('span.habit-name', hb.name), h('span.rate-val', pctStr(r30))),
        h('div.rate-bar', { role: 'img', 'aria-label': `${hb.name}: ${pctStr(r30)} over the last 30 days, ${pctStr(all)} all time` },
          h('span', { style: { width: `${Math.round((r30 || 0) * 100)}%` } })),
        h('span.muted.small', sub))));
  }
  root.append(h('section.card', h('div.section-head', h('h2.section-title', 'Habits · last 30 days')), list));
  if (noGoal.length) root.append(noGoalCard(st, noGoal, today));
  root.append(gridCard(st, habits, today));
  return root;
}

/** No-goal habits (#47, #90): days logged, total and runs of logged days; no completion rate. */
function noGoalCard(st, habits, today) {
  const list = h('ul.rate-list.nogoal-stats', { id: 'nogoal-stats' });
  for (const hb of habits) {
    const n = noGoalStats(st, hb, today);
    list.append(rateRow(hb, { habit: hb.id },
      h('span.emoji-bubble.small', { 'aria-hidden': 'true' }, habitIcon(hb)),
      h('div.rate-main',
        h('div.rate-top', h('span.habit-name', hb.name), h('span.rate-val', `${n.total} total`)),
        h('span.muted.small', `${n.days} day${n.days === 1 ? '' : 's'} logged · run ${n.current} · longest run ${n.best}`))));
  }
  return h('section.card', h('div.section-head', h('h2.section-title', 'No-goal habits')), list);
}

// ---------- The insight carousel (#113) ----------
const ROTATE_MS = 5000;
const ill = (tag, cls, attrs = {}) => s(tag, { class: cls, ...attrs });
const P = (d, cls, extra) => ill('path', cls, { d, ...extra });
const C = (cx, cy, r, cls, extra) => ill('circle', cls, { cx, cy, r, ...extra });
const R = (x, y, w, hh, cls, rx = 2) => ill('rect', cls, { x, y, width: w, height: hh, rx });
/** One small custom illustration per insight type (56×56, colours from the app's CSS variables, see .ill in styles.css). */
const ILLUSTRATIONS = {
  risk: () => [C(28, 28, 22, 'k-track'), P('M28 6a22 22 0 1 1-22 22', 'k-line k-danger', { 'stroke-dasharray': '3 4' }), P('M28 15c2 5 8 8 8 15a8 8 0 0 1-16 0c0-4 2-6 3-9 2 2 3 3 4 3 1-3 0-6 1-9z', 'k-fill k-streak'), P('M28 25c1 3 4 4 4 8a4 4 0 0 1-8 0c0-3 3-5 4-8z', 'k-fill k-warm')],
  record: () => [R(6, 36, 10, 14, 'k-fill k-soft'), R(23, 28, 10, 22, 'k-fill k-soft'), R(40, 20, 10, 30, 'k-fill k-acc'), ill('line', 'k-line k-mute', { x1: 4, y1: 12, x2: 52, y2: 12, 'stroke-dasharray': '3 3' }), P('M45 4l1.7 3.6 3.8.5-2.8 2.7.7 3.8-3.4-1.9-3.4 1.9.7-3.8-2.8-2.7 3.8-.5z', 'k-fill k-warn'), P('M45 17v-3', 'k-line k-warn')],
  milestone: () => [P('M18 30l-6 20 10-5 6 7 4-15zM38 30l6 20-10-5-6 7-4-15z', 'k-fill k-soft'), C(28, 22, 15, 'k-fill k-acc'), C(28, 22, 10.5, 'k-ring'), P('M28 15l2.3 4.9 5.3.7-3.9 3.7 1 5.3-4.7-2.6-4.7 2.6 1-5.3-3.9-3.7 5.3-.7z', 'k-fill k-star'), C(8, 10, 2, 'k-fill k-warn'), C(49, 8, 2.5, 'k-fill k-ok'), C(50, 34, 1.8, 'k-fill k-acc'), C(6, 34, 1.8, 'k-fill k-danger')],
  'best-day': () => [C(28, 28, 12, 'k-fill k-warn'), ...Array.from({ length: 8 }, (_, k) => { const a = k * Math.PI / 4; return ill('line', 'k-line k-warn', { x1: 28 + Math.cos(a) * 17, y1: 28 + Math.sin(a) * 17, x2: 28 + Math.cos(a) * 23, y2: 28 + Math.sin(a) * 23 }); }), C(24, 24, 4, 'k-gloss')],
  'worst-day': () => [P('M16 34a9 9 0 0 1 1-18 12 12 0 0 1 23 3 8 8 0 0 1 0 15z', 'k-fill k-soft'), P('M16 34a9 9 0 0 1 1-18 12 12 0 0 1 23 3 8 8 0 0 1 0 15z', 'k-line k-mute'), P('M19 40l-3 7M29 40l-3 7M39 40l-3 7', 'k-line k-acc')],
  consistent: () => [C(26, 30, 21, 'k-fill k-soft'), C(26, 30, 14, 'k-fill k-surface'), C(26, 30, 7, 'k-fill k-acc'), P('M26 30L46 10', 'k-line k-text'), P('M40 8l6 2 2 6', 'k-line k-text'), C(26, 30, 2, 'k-fill k-surface')],
  slipping: () => [P('M6 14l12 6 10 12 8 4 12 12V50H6z', 'k-fill k-danger-soft'), P('M6 14l12 6 10 12 8 4 12 12', 'k-line k-danger'), P('M40 41h9v-9', 'k-line k-danger')],
  improved: () => [P('M6 50V38l12-6 10-10 8-4 12-12V50z', 'k-fill k-ok-soft'), P('M6 38l12-6 10-10 8-4 12-12', 'k-line k-ok'), P('M38 8h10v10', 'k-line k-ok')],
  perfect: () => [C(28, 30, 20, 'k-fill k-ok-soft'), C(28, 30, 20, 'k-line k-ok'), P('M18 30l7 7 13-14', 'k-line k-ok k-thick'), P('M47 6v8M43 10h8', 'k-line k-warn'), P('M8 8v6M5 11h6', 'k-line k-acc')],
  pair: () => [C(21, 28, 16, 'k-fill k-acc-soft'), C(35, 28, 16, 'k-fill k-ok-soft'), C(21, 28, 16, 'k-line k-acc'), C(35, 28, 16, 'k-line k-ok'), P('M24 28l3 3.5 5-6', 'k-line k-text')],
  pace: () => [R(6, 10, 44, 40, 'k-fill k-soft', 6), R(6, 10, 44, 11, 'k-fill k-acc', 6), ...[0, 1, 2, 3, 4, 5, 6].map((k) => C(13 + (k % 4) * 10, 30 + Math.floor(k / 4) * 10, 3.4, k < 3 ? 'k-fill k-acc' : 'k-fill k-surface')), P('M16 6v6M40 6v6', 'k-line k-text')],
};
const illustration = (id) => {
  const svg = s('svg', { class: 'ill', viewBox: '0 0 56 56', 'aria-hidden': 'true', focusable: 'false' });
  for (const n of (ILLUSTRATIONS[id] || ILLUSTRATIONS.milestone)()) svg.append(n);
  return svg;
};

/**
 * One insight at a time with its own illustration. Auto-advances every ~5 s (slides out left, next slides in from the right), loops.
 * Swipe left/right or the arrow keys move manually (the timer restarts). Paused while the page is hidden, the carousel is off-screen,
 * the mouse is over it or it has keyboard focus. No dots, no live announcements. Never changes the Stats section (.no-swipe).
 */
export function insightCarousel(items) {
  if (!items.length) return h('section.card.insights-empty', { id: 'insights' }, h('p.muted.small', 'Insights appear here once you have a few days of habit history.'));
  const n = items.length;
  let i = Math.min(Math.max(0, ctx.ui.insightIdx || 0), n - 1);
  const slides = items.map((it, j) => h('div.insight', { role: 'group', 'aria-roledescription': 'slide', 'aria-label': `${j + 1} of ${n}`, dataset: { id: it.id } },
    illustration(it.id), h('div.insight-body', h('b.insight-title', it.title), h('span.insight-text', it.text))));
  const wrap = h('section.card.insights.no-swipe', { id: 'insights', tabindex: '0', 'aria-roledescription': 'carousel', 'aria-label': 'Insights' },
    h('div.insight-stage', { 'aria-live': 'off' }, slides));
  const setPos = (el, pos, snap) => {
    if (snap) { el.classList.add('snap'); el.dataset.pos = pos; void el.offsetWidth; el.classList.remove('snap'); } else el.dataset.pos = pos;
  };
  function show(j, dir = 1) {
    const next = (j + n) % n;
    if (next === i && slides[i].dataset.pos === 'now') return;
    slides.forEach((sl, k) => { if (k !== i && k !== next) setPos(sl, 'after', true); });
    if (next !== i) { setPos(slides[i], dir > 0 ? 'before' : 'after'); slides[i].setAttribute('aria-hidden', 'true'); setPos(slides[next], dir > 0 ? 'after' : 'before', true); }
    setPos(slides[next], 'now'); slides[next].setAttribute('aria-hidden', 'false');
    i = next; ctx.ui.insightIdx = i;
  }
  slides.forEach((sl, k) => { sl.dataset.pos = k === i ? 'now' : 'after'; sl.setAttribute('aria-hidden', String(k !== i)); });

  // auto-advance: a setTimeout chain that only runs while visible, not hovered/focused, and the page is shown
  let timer = null, onScreen = typeof IntersectionObserver === 'undefined', hover = false, focus = false, io = null;
  const running = () => n > 1 && onScreen && !document.hidden && !hover && !focus;
  function sync() { clearTimeout(timer); timer = running() ? setTimeout(tick, ROTATE_MS) : null; }
  function tick() { if (!wrap.isConnected) return cleanup(); show(i + 1, 1); sync(); }
  const manual = (dir) => { if (n > 1) { show(i + dir, dir); sync(); } };
  function cleanup() { clearTimeout(timer); timer = null; io?.disconnect(); document.removeEventListener('visibilitychange', sync); }
  document.addEventListener('visibilitychange', sync);
  if (typeof IntersectionObserver !== 'undefined') {
    io = new IntersectionObserver((es) => { onScreen = es[es.length - 1].isIntersecting; if (!onScreen && !wrap.isConnected) cleanup(); else sync(); });
    io.observe(wrap);
  }
  wrap.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') { hover = true; sync(); } });
  wrap.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') { hover = false; sync(); } });
  wrap.addEventListener('focusin', () => { focus = wrap.matches(':focus-visible'); sync(); });
  wrap.addEventListener('focusout', () => { focus = false; sync(); });
  onSwipe(wrap, { left: () => manual(1), right: () => manual(-1), threshold: 40 });
  wrap.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') { e.preventDefault(); manual(1); } else if (e.key === 'ArrowLeft') { e.preventDefault(); manual(-1); }
  });
  sync();
  return wrap;
}

/** 12 weeks × 7 days per goal habit (done / missed / not scheduled) with its best streak. */
function gridCard(st, habits, today) {
  const list = h('ul.grid-list', { id: 'habit-grids' });
  for (const hb of habits) {
    const weeks = habitGrid(st, hb, today);
    const sk = streaks(st, hb, today);
    list.append(h('li.hg-row', { style: { '--c': hb.color }, dataset: { habit: hb.id } },
      h('div.rate-top', h('span.habit-name', hb.name), h('span.muted.small', `Best streak ${sk.best} ${sk.unit}${sk.best === 1 ? '' : 's'}`)),
      h('div.hg-grid', { role: 'img', 'aria-label': `${hb.name}: the last 12 weeks, ${weeks.flat().filter((d) => d.state === 'done').length} days done` },
        weeks.map((wk) => h('div.hg-week', wk.map((d) => h(`i.hg-cell.hg-${d.state}`, { title: `${fmtDateShort(d.k)}${d.state === 'done' ? ': done' : ''}` })))))));
  }
  return h('section.card', h('div.section-head', h('h2.section-title', 'Last 12 weeks')), list);
}
