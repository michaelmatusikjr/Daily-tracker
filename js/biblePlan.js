// Bible reading-plan habit UI (#75): the setup sheet ("Add a reading plan to …?") and the plan sheet that the habit's plan button opens.
import { h, openSheet, segmented, toast } from './ui.js';
import { icon } from './icons.js';
import { getState, subscribe } from './store.js';
import { todayKey, fmtDateShort, fmt } from './dates.js';
import { PLANS, planById, formatRow } from './biblePlans.js';
import { planStatus, behindText, aheadText, readingsOf, dayTicks, completedOn, planLength, planOn } from './bibleLogic.js';
import { toggleBibleReading, saveBibleSettings } from './actions.js';
import { ctx } from './ctx.js';

const dateLabel = (k) => fmt(k, { month: 'short', day: 'numeric', year: 'numeric' });

/**
 * Setup / settings sheet: which plan, the start date and what counts as done.
 * onSave({ plan, start, mode }) runs on "Add plan"/"Save"; onSkip on "No thanks" (new plans only).
 */
export function openBibleSetup({ name, initial = null, onSave, onSkip = null }) {
  const cur = { plan: initial?.plan || PLANS[0].id, start: initial?.start || todayKey(), mode: initial?.mode || 'any' };
  const editing = !!initial;
  const planList = h('div.bible-plans.card', { role: 'radiogroup', 'aria-label': 'Reading plan' });
  const drawPlans = () => planList.replaceChildren(...PLANS.map((p) => h('button.bible-plan-row', {
    type: 'button', role: 'radio', 'aria-checked': String(cur.plan === p.id), dataset: { plan: p.id },
    onclick: () => { cur.plan = p.id; drawPlans(); },
  }, h('span.radio', { 'aria-hidden': 'true' }), h('span.set-text', h('span.set-label', p.name), h('span.set-desc', p.description)))));
  drawPlans();
  const start = h('input.input', { type: 'date', id: 'bible-start', value: cur.start, 'aria-label': 'Start date', onchange: (e) => { if (e.target.value) cur.start = e.target.value; else e.target.value = cur.start; } });
  const mode = segmented([{ value: 'any', label: 'Any Bible reading' }, { value: 'plan', label: 'Day’s readings done' }], cur.mode, (v) => { cur.mode = v; }, { label: 'The habit counts as done when' });
  const save = () => { sheet.close(); onSave({ ...cur }); };
  const sheet = openSheet({
    title: editing ? 'Reading plan' : `Add a reading plan to “${name}”?`, cls: 'bible-setup',
    content: h('div.form',
      editing ? null : h('p.set-desc', 'From the start date, the habit gets a plan button instead of a circle. You can skip this and keep a plain habit.'),
      h('div.field', h('span.lb', 'The habit counts as done when'), mode),
      h('div.field', h('label.lb', { for: 'bible-start' }, 'Start date'), start),
      planList),
    footer: [
      editing ? h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel') : h('button.btn.ghost', { type: 'button', id: 'bible-skip', onclick: () => { sheet.close(); onSkip?.(); } }, 'No thanks'),
      h('button.btn.primary', { type: 'button', id: 'bible-add', onclick: save }, editing ? 'Save' : 'Add plan'),
    ],
  });
  return sheet;
}

/**
 * The plan day the sheet opens on: the first unfinished day, or, once the habit is done for the day with whole plan days,
 * the latest of those days (so the ticks you just made stay in view; "Show me the next day's readings" goes on from there).
 * A started but unfinished day always wins (it shows its ticked passages).
 */
function baseDay(bible, prog, s, k) {
  const cur = prog[s.cursor];
  if (s.finished) return planLength(bible.plan);
  if (cur && cur.some(Boolean)) return s.cursor;
  let last = 0;
  for (const n of Object.keys(prog)) if (completedOn(prog, bible.plan, Number(n)) === k) last = Math.max(last, Number(n));
  return last || s.cursor;
}

/** The plan sheet: today's readings (each passage its own line with the habit check marker), behind-by-N, "Show me the next day's readings". */
export function openBiblePlan(hid, k = todayKey(), { show = null } = {}) {
  const first = getState().habits.find((x) => x.id === hid);
  if (!first?.bible) return null;
  let shown = show; // the plan day on screen; null = the day the plan is on (see baseDay)
  const body = h('div.bible-sheet');
  const render = () => {
    const st = getState();
    const hb = st.habits.find((x) => x.id === hid);
    if (!hb?.bible) { sheet.close(); return; }
    const plan = planById(hb.bible.plan);
    const prog = st.bible[hid] || {};
    const s = planStatus(hb.bible, prog, k);
    const base = baseDay(hb.bible, prog, s, k);
    const len = planLength(hb.bible.plan);
    const n = Math.min(len, shown ?? base);
    const ahead = n > base;
    const can = k <= todayKey();
    const tag = s.behind > 0 ? h('span.tag.warn', behindText(s.behind)) : s.ahead > 0 ? h('span.tag.ok', aheadText(s.ahead)) : null;
    const endLine = s.finished ? 'Plan complete' : `Ends ${dateLabel(s.endDate)}${s.endDate !== s.onTimeEnd ? ` (was ${fmtDateShort(s.onTimeEnd)}${s.endDate.slice(0, 4) !== s.onTimeEnd.slice(0, 4) ? ', ' + s.onTimeEnd.slice(0, 4) : ''})` : ''}`;
    const nodes = [
      h('div.bible-head', h('h3.bible-title', hb.name), tag),
      h('p.set-desc.bible-meta', `${plan.name} · ${s.finished ? `All ${len} days read` : `Day ${n} of ${len}`} · ${endLine}`),
    ];
    if (s.notStarted) nodes.push(h('p.set-desc', `The plan starts ${dateLabel(hb.bible.start)}. You can read ahead now.`));
    {
      if (s.finished) nodes.push(h('div.bible-note', 'You have read the whole plan. Well done!'));
      else {
        const readings = readingsOf(hb.bible.plan, n);
        const ticks = dayTicks(prog, hb.bible.plan, n);
        nodes.push(h('div.sec', h('span', ahead ? `Day ${n} readings (ahead)` : `Day ${n} readings`)));
        nodes.push(h('ul.card.bible-readings', { 'aria-label': `Day ${n} readings` }, readings.map((r, i) => {
          const done = !!ticks[i];
          const label = formatRow(r);
          return h('li.bible-reading', { dataset: { idx: String(i) }, style: { '--c': hb.color } },
            h(`button.habit-check${done ? '.done' : ''}`, {
              type: 'button', 'aria-pressed': String(done), 'data-fk': 'br-' + i,
              'aria-label': !can ? `Mark ${label} read today` : done ? `${label}: read. Tap to undo` : `Mark ${label} read`,
              // A future day can't be completed: jump to today and tick the passage there instead.
              onclick: () => (can ? toggleBibleReading(hid, n, i, k) : readOnToday(n, i)),
            }, icon('check', { size: 22 })),
            h('span.bible-ref', label));
        })));
        const left = ticks.filter((t) => !t).length;
        if (!ahead && left) {
          nodes.push(h('p.bible-note', hb.bible.mode === 'plan'
            ? `Finish ${left === readings.length ? 'all ' + readings.length : 'the last ' + left} to complete ${k === todayKey() ? 'today' : 'that day'}${s.behind > 0 ? ' and catch up' : ''}. Skipped days stay missed.`
            : 'Any reading counts for the habit; tick the passages as you read them. Skipped days stay missed.'));
        }
      }
    }
    nodes.push(h('div.bible-actions',
      ahead ? h('button.btn.secondary', { type: 'button', id: 'bible-today', onclick: () => { shown = null; render(); } }, 'Back to today’s readings') : null,
      !s.finished && n < len ? h('button.btn.secondary', { type: 'button', id: 'bible-tomorrow', onclick: () => { shown = n + 1; render(); } }, 'Show me the next day’s readings') : null,
      h('button.btn.ghost', { type: 'button', id: 'bible-settings', onclick: () => openBibleSetup({ name: hb.name, initial: hb.bible, onSave: (b) => saveBibleSettings(hid, b) }) }, icon('edit', { size: 16 }), 'Plan settings')));
    body.replaceChildren(...nodes);
  };
  /** Tapped a passage on a future day: switch the Today tab to today and open the plan there with that passage ticked. */
  const readOnToday = (n, i) => {
    sheet.close();
    const t = todayKey();
    const finish = () => {
      const hb = getState().habits.find((x) => x.id === hid);
      if (!hb?.bible) return;
      if (!planOn(hb, t)) { toast(`Your reading plan starts ${dateLabel(hb.bible.start)}.`); return; } // still a plain habit today
      if (!dayTicks(getState().bible[hid] || {}, hb.bible.plan, n)[i]) toggleBibleReading(hid, n, i, t);
      openBiblePlan(hid, t, { show: n });
    };
    const onToday = ['', '#', '#today', '#calendar'].includes(location.hash);
    if (onToday) { ctx.setDate(t); finish(); return; }
    ctx.ui.date = t;
    window.addEventListener('hashchange', () => setTimeout(finish, 0), { once: true }); // after the route change closes sheets
    ctx.go('today');
  };
  const sheet = openSheet({
    title: 'Bible reading', cls: 'bible-plan', content: body,
    footer: [h('span'), h('button.btn.primary', { type: 'button', id: 'bible-done', onclick: () => sheet.close() }, 'Done')],
    onClose: () => off(),
  });
  const off = subscribe(() => { if (body.isConnected) render(); });
  render();
  return sheet;
}
ctx.openBiblePlan = (id, k) => openBiblePlan(id, k);
