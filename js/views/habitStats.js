// Stats tab › Habits: the insight carousel, each habit's completion rate (30 days + all time) and the 12-week grids.
import { h, emptyState, onSwipe } from '../ui.js';
import { ctx } from '../ctx.js';
import { activeHabits as allHabits, isNoGoal, streaks, completionRate, isWeekly, weeklyRate, noGoalStats } from '../logic.js';
import { habitInsights, habitGrid } from '../statsLogic.js';
import { todayKey, fmtDateShort } from '../dates.js';
import { habitIcon, habitTitle } from '../habitIcon.js';

const pctStr = (x) => (x === null || Number.isNaN(x) ? '—' : Math.round(x * 100) + '%');

export function habitStatsPanel(st) {
  const today = todayKey();
  const habits = allHabits(st).filter((hb) => !isNoGoal(hb)); // no-goal habits have no streak or rate
  const noGoal = allHabits(st).filter((hb) => isNoGoal(hb));
  const root = h('div.habit-stats');
  if (!habits.length && !noGoal.length) {
    root.append(h('section.card', emptyState('📊', 'No habit stats yet', 'Create a habit and check it off to see your streaks and completion rates here.')));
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
    list.append(h('li.rate-row', { style: { '--c': hb.color } },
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
    list.append(h('li.rate-row', { style: { '--c': hb.color }, dataset: { habit: hb.id } },
      h('span.emoji-bubble.small', { 'aria-hidden': 'true' }, habitIcon(hb)),
      h('div.rate-main',
        h('div.rate-top', h('span.habit-name', hb.name), h('span.rate-val', `${n.total} total`)),
        h('span.muted.small', `${n.days} day${n.days === 1 ? '' : 's'} logged · run ${n.current} · longest run ${n.best}`))));
  }
  return h('section.card', h('div.section-head', h('h2.section-title', 'No-goal habits')), list);
}

/** One insight at a time, animating in and out; swipe (or the dots, or the arrow keys) moves between them. Never changes the Stats section. */
export function insightCarousel(items) {
  if (!items.length) return h('section.card.insights-empty', { id: 'insights' }, h('p.muted.small', 'Insights appear here once you have a few days of habit history.'));
  const n = items.length;
  let i = Math.min(Math.max(0, ctx.ui.insightIdx || 0), n - 1);
  const slides = items.map((it, j) => h('div.insight', { role: 'group', 'aria-roledescription': 'slide', 'aria-label': `${j + 1} of ${n}`, dataset: { id: it.id } },
    h('span.insight-ic', { 'aria-hidden': 'true' }, it.icon), h('div.insight-body', h('b.insight-title', it.title), h('span.insight-text', it.text))));
  const dots = items.map((it, j) => h('button.insight-dot', { type: 'button', 'aria-label': `Insight ${j + 1} of ${n}: ${it.title}`, onclick: () => show(j) }));
  const wrap = h('section.card.insights.no-swipe', { id: 'insights', tabindex: '0', 'aria-roledescription': 'carousel', 'aria-label': 'Insights' },
    h('div.insight-stage', { 'aria-live': 'polite' }, slides), n > 1 ? h('div.insight-dots', dots) : null);
  function show(j) {
    i = (j + n) % n;
    ctx.ui.insightIdx = i;
    slides.forEach((s, k) => { s.dataset.pos = k === i ? 'now' : k < i ? 'before' : 'after'; s.setAttribute('aria-hidden', String(k !== i)); });
    dots.forEach((d, k) => d.setAttribute('aria-current', String(k === i)));
  }
  show(i);
  onSwipe(wrap, { left: () => n > 1 && show(i + 1), right: () => n > 1 && show(i - 1), threshold: 40 });
  wrap.addEventListener('keydown', (e) => {
    if (n < 2) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); show(i + 1); } else if (e.key === 'ArrowLeft') { e.preventDefault(); show(i - 1); }
  });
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
