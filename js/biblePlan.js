// Bible reading-plan habit UI (#75): the setup sheet ("Add a reading plan to …?") and the plan sheet that the habit's plan button opens.
import { h, openSheet, segmented, toast, choose, confirmDialog } from './ui.js';
import { icon } from './icons.js';
import { getState, subscribe } from './store.js';
import { todayKey, fmtDateShort, fmt } from './dates.js';
import { PLANS, planById, formatRow } from './biblePlans.js';
import { planStatus, behindText, aheadText, readingsOf, dayTicks, completedOn, planLength, planOn, runSummary, expandRun, resumeCandidate, finishedOn } from './bibleLogic.js';
import { toggleBibleReading, saveBibleSettings, startBiblePlan, endBiblePlan } from './actions.js';
import { ctx } from './ctx.js';

const dateLabel = (k) => fmt(k, { month: 'short', day: 'numeric', year: 'numeric' });

/** Past plans (#101): each ended run of the habit, newest first: plan, start – end, "Finished" or "Ended at day X of Y". */
function pastPlans(hid) {
  const st = getState();
  const hb = st.habits.find((x) => x.id === hid);
  const hist = hb?.bibleHistory || [];
  if (!hist.length) return null;
  return h('div.field', h('span.lb', 'Past plans'),
    h('ul.card.bible-past', { 'aria-label': 'Past plans' }, [...hist].reverse().map((r) => {
      const known = !!planById(r.plan);
      const sum = known ? runSummary(r.plan, expandRun(st.bibleRuns?.[hid]?.[r.run], r.plan)) : null;
      // A run whose plan isn't known (ticks kept from 1.24–1.25): "Earlier plan" with the dates of its ticks.
      const status = !known ? 'Plan not known' : r.finished || sum.finished ? 'Finished' : `Ended at day ${sum.cursor} of ${sum.len}`;
      return h('li.bible-past-row', { dataset: { run: r.run } },
        h('span.set-text', h('span.set-label', known ? planById(r.plan).name : 'Earlier plan'),
          h('span.set-desc', `${dateLabel(r.start)} – ${dateLabel(r.end)} · ${status}`)));
    })));
}

/**
 * Setup / settings sheet: which plan, the start date and what counts as done.
 * onSave({ plan, start, mode }) runs on "Add plan"/"Save"; onSkip on "No thanks" (new plans only). With `hid`, it lists the habit's
 * past plans, and for a running plan (`onEnd`) offers "End this plan" (#101).
 */
export function openBibleSetup({ name, initial = null, onSave, onSkip = null, hid = null, onEnd = null }) {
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
      planList,
      editing && onEnd ? h('div.field', h('button.btn.danger-ghost', { type: 'button', id: 'bible-end', onclick: () => { sheet.close(); onEnd(); } }, 'End this plan'),
        h('p.set-desc', 'Stops this plan before it’s finished. The days you read stay in your history, and you can start a new plan.')) : null,
      hid ? pastPlans(hid) : null),
    footer: [
      editing ? h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Cancel') : h('button.btn.ghost', { type: 'button', id: 'bible-skip', onclick: () => { sheet.close(); onSkip?.(); } }, 'No thanks'),
      h('button.btn.primary', { type: 'button', id: 'bible-add', onclick: save }, editing ? 'Save' : 'Add plan'),
    ],
  });
  return sheet;
}

/**
 * Start plan `b` on habit `hid` (#101). When the chosen plan is the habit's most recent unfinished ended run, ask: pick up where you
 * left off, or start over (closing the question starts nothing). Resolves to the habit's new plan, or null.
 */
export async function beginBiblePlan(hid, b, opts = {}) {
  const st = getState();
  const hb = st.habits.find((x) => x.id === hid);
  if (!hb) return null;
  const cand = resumeCandidate(hb, st.bibleRuns?.[hid], b.plan);
  if (!cand) return startBiblePlan(hid, b, opts);
  const name = planById(b.plan)?.name || 'this plan';
  // Ticks whose plan isn't known (kept from 1.24–1.25) are not presented as this plan's progress.
  const v = cand.unknown
    ? await choose('Use your earlier readings?', `This habit has earlier ticks whose plan isn’t known. Read as ${name}, they reach day ${cand.cursor} of ${cand.len}. The days you read stay in your history either way.`, [
      { value: 'resume', label: `Earlier readings (plan unknown) – pick up at day ${cand.cursor}?`, style: 'primary' },
      { value: 'fresh', label: 'Start over', style: 'secondary' },
    ])
    : await choose(`Pick up ${name}?`, `You stopped this plan at day ${cand.cursor} of ${cand.len}. The days you read before stay in your history either way.`, [
      { value: 'resume', label: `Pick up where you left off (Day ${cand.cursor} of ${cand.len})`, style: 'primary' },
      { value: 'fresh', label: 'Start over', style: 'secondary' },
    ]);
  if (v === 'resume') return startBiblePlan(hid, b, { ...opts, resume: cand.run });
  if (v === 'fresh') return startBiblePlan(hid, b, opts);
  return null;
}

/** Plan settings of a habit's plan: a different plan while this one has ticks starts a new run (asking about picking up); else a settings change. */
export function saveOrBegin(hid, b) {
  const st = getState();
  const hb = st.habits.find((x) => x.id === hid);
  if (hb?.bible && b.plan !== hb.bible.plan && Object.keys(st.bible[hid] || {}).length) return beginBiblePlan(hid, b);
  return saveBibleSettings(hid, b);
}

/** The setup sheet for a new plan on a habit (no current plan, or a finished one). */
export function openNewPlan(hid) {
  const hb = getState().habits.find((x) => x.id === hid);
  if (!hb) return null;
  return openBibleSetup({ name: hb.name, hid, onSave: (b) => beginBiblePlan(hid, b) });
}

/** "End this plan" (#101): confirm, end it (Undo in the toast), then offer the setup sheet for a new plan ("No thanks" leaves the habit plain). */
export async function confirmEndPlan(hid) {
  const hb = getState().habits.find((x) => x.id === hid);
  if (!hb?.bible) return false;
  const name = planById(hb.bible.plan)?.name || 'this plan';
  if (!await confirmDialog('End this plan?', `${name} stops here. The days you read stay in your history and in Past plans, and “${hb.name}” becomes a normal check-off habit until you start a new plan.`, { ok: 'End plan', danger: true })) return false;
  if (!endBiblePlan(hid)) return false;
  setTimeout(() => openNewPlan(hid), 320);
  return true;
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
    else if (hb.bible.from && k < hb.bible.from) nodes.push(h('p.set-desc', `The plan picks up again ${dateLabel(hb.bible.from)}. You can read ahead now.`));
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
      s.finished ? h('button.btn.primary', { type: 'button', id: 'bible-new', onclick: () => { sheet.close(); openNewPlan(hid); } }, 'Start a new plan') : null,
      h('button.btn.ghost', { type: 'button', id: 'bible-settings', onclick: () => openBibleSetup({ name: hb.name, initial: hb.bible, hid, onSave: (b) => saveOrBegin(hid, b), onEnd: s.finished ? null : () => { sheet.close(); confirmEndPlan(hid); } }) }, icon('edit', { size: 16 }), 'Plan settings')));
    body.replaceChildren(...nodes);
  };
  /** Tapped a passage on a future day: switch the Today tab to today and open the plan there with that passage ticked. */
  const readOnToday = (n, i) => {
    sheet.close();
    const t = todayKey();
    const finish = () => {
      const hb = getState().habits.find((x) => x.id === hid);
      if (!hb?.bible) return;
      const prog = getState().bible[hid] || {};
      if (!planOn(hb, t, prog)) { // still a plain habit today (before the start, or the plan is finished)
        toast(finishedOn(prog, hb.bible.plan) ? 'You have finished this reading plan.' : `Your reading plan starts ${dateLabel(hb.bible.from || hb.bible.start)}.`);
        return;
      }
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
