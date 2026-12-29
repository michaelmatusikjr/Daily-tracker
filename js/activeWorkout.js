// The active workout: start, screen, finish.
// The active workout lives per profile in localStorage (this device only, not synced). Only the barbell has the warm-up plan.
import { h, openSheet, iconBtn, confirmDialog, onSwipe, haptic, toast } from './ui.js';
import { icon } from './icons.js';
import { ctx } from './ctx.js';
import { getState, update, getActiveProfile, CAPS, normSetTimes } from './store.js';
import { createExercise, saveWorkout } from './actions.js';
import { fmt, todayKey } from './dates.js';
import { keepAwake } from './keepAwake.js';
import { blockedExternal } from './extGuard.js';
import { exerciseById, rankedExercises, workPicks, lastSetsReps, lastWorkout, setsRepsContext, lastSuccessWeight, fmtClock, trimNum, weightLabel, convWeight, implementOf, categoryInfo, exIcon, restSec, dropWorkout } from './workouts.js';
import { warmupPlan, extraWarmups, isDeadlift, barOptions, stepFor, roundStep } from './barbell.js';
import { barFor } from './barbellArt.js';
import { createImplementArt } from './implementArt.js';
import { flipTo, announceSet, endFlip } from './setFlip.js';
import { tellAdded } from './drafts.js';
import { openFinishSheet } from './finishSheet.js';
import { dayFor, isLeft, LEFT_MS } from './workoutLeft.js';
import { openWorkoutForm, stepper, parseNum, categoryPicker } from './workoutForm.js';

// ---------- Stored workout ----------
const key = () => 'dailyTracker:active:' + (getActiveProfile()?.id || '');
export function getActive() {
  try {
    const a = JSON.parse(localStorage.getItem(key()) || 'null');
    if (!a || typeof a.exerciseId !== 'string' || !(a.weight >= 0) || !(a.sets >= 1) || !(a.reps >= 1) || !Number.isFinite(a.startedAt)) return null;
    const ex = exerciseById(getState(), a.exerciseId);
    if (!ex || ex.type === 'cardio') return null;
    const unit = activeUnit(a);
    if (a.weight > CAPS.weight[unit] || a.sets > CAPS.sets || a.reps > CAPS.reps) return null; // out of range (a typed huge weight would freeze the warm-up plan)
    for (const f of ['cur', 'view']) if (!Number.isInteger(a[f]) || a[f] < 0 || a[f] > 200) delete a[f]; // #146: bad step fields are dropped (cur is derived again)
    if ('view' in a && !('cur' in a)) delete a.view;
    if ('cur' in a && 'view' in a && a.view > a.cur) a.view = a.cur;
    if (!Number.isFinite(a.stepStart)) delete a.stepStart;
    if (!Number.isFinite(a.pausedAt) || a.pausedAt > Date.now() + 60000) delete a.pausedAt; // a clock far ahead would freeze the timers in the future
    a.times = normSetTimes(a.times);
    if (a.untimed !== true) delete a.untimed;
    return a.weight > 0 || implementOf(ex) === 'bodyweight' || a.noWeightOk ? a : null; // only a bodyweight exercise can have no (added) weight
  } catch { return null; }
}
/** `tap`: someone did something in the workout just now (workoutLeft.js). */
function putActive(a, tap = true) { if (tap) a.tappedAt = Date.now(); try { localStorage.setItem(key(), JSON.stringify(a)); } catch { /* storage full: the workout just isn't kept across a reload */ } }
export function clearActive() { try { localStorage.removeItem(key()); } catch { /* ignore */ } rerender(); }
const rerender = () => ctx.rerender();
const unpause = (a) => { const d = Math.max(0, Date.now() - a.pausedAt); a.startedAt += d; a.stepStart += d; delete a.pausedAt; };

const unitOf = () => (getState().settings.weightUnit === 'kg' ? 'kg' : 'lb');
/** A workout keeps the unit it started with, whatever Settings says meanwhile. */
const activeUnit = (a) => (a.unit === 'kg' || a.unit === 'lb' ? a.unit : unitOf());
const strengthExercises = () => rankedExercises(getState()).filter((e) => e.type !== 'cardio');

// ---------- Start or log ----------
/** The choice shown by quick add and the Workouts "+": Start a workout (strength) or Log a workout. */
export function openStartOrLog({ date } = {}) {
  if (blockedExternal('Workouts')) return;
  const sheet = openSheet({
    title: 'Workout', cls: 'dialog',
    content: h('div.dialog-actions.start-log',
      h('button.btn.primary.block.big', { type: 'button', id: 'choose-start', onclick: () => { sheet.close(); openStartPicker(); } },
        icon('dumbbell', { size: 20 }), h('span.sl-text', h('b', 'Start a workout'), h('small', 'Strength: timer, plates and warm-ups'))),
      h('button.btn.secondary.block.big', { type: 'button', id: 'choose-log', onclick: () => { sheet.close(); openWorkoutForm(null, { date }); } },
        icon('edit', { size: 20 }), h('span.sl-text', h('b', 'Log a workout'), h('small', 'Enter one you already did')))),
  });
}

// ---------- Start picker ----------
export function openStartPicker({ exerciseId = null } = {}) {
  const step = stepFor(unitOf());
  let exId = exerciseId && strengthExercises().some((e) => e.id === exerciseId) ? exerciseId : null;
  let newEx = null; // { name, cat }: an exercise typed in the sheet, created when the workout starts
  let weightTouched = false;
  const body = h('div.start-body');
  const err = h('p.form-error', { role: 'alert' });
  let sheet;

  function renderPick() {
    newEx = null; exId = null;
    const list = strengthExercises();
    sheetFoot.replaceChildren();
    body.replaceChildren(
      h('p.field-hint', 'Which exercise?'),
      list.length ? h('div.ex-chips', { role: 'list' }, list.slice(0, 12).map((e) => h('button.ex-chip', { type: 'button', role: 'listitem', onclick: () => { exId = e.id; renderTarget(); } }, icon(exIcon(e), { size: 18 }), e.name)))
        : h('p.hint-line', 'You have no strength exercises yet. Add one to start it.'),
      h('div.ex-chips', h('button.ex-chip.add', { type: 'button', id: 'start-new', onclick: renderNew }, icon('plus', { size: 18 }), 'New exercise')));
  }

  function renderNew() {
    let cat = newEx?.cat || null;
    const name = h('input.input', { type: 'text', id: 'start-new-name', maxlength: 60, value: newEx?.name || '', autocomplete: 'off', placeholder: 'e.g. Bench press', 'aria-label': 'Exercise name' });
    const nerr = h('p.form-error', { role: 'alert' });
    const next = () => {
      const n = name.value.trim().replace(/\s+/g, ' ');
      if (!n) { nerr.textContent = 'Please enter a name.'; name.focus(); return; }
      const same = getState().exercises.find((e) => e.name.toLowerCase() === n.toLowerCase());
      if (same && same.type !== 'cardio' && !same.archived) { exId = same.id; newEx = null; renderTarget(); return; } // already there: just use it
      if (same) { nerr.textContent = `You already have “${same.name}”${same.archived ? ' (archived)' : ''}.`; name.focus(); return; }
      if (!cat) { nerr.textContent = 'Pick the equipment it’s done with.'; return; }
      exId = null; newEx = { name: n, cat }; renderTarget();
    };
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); next(); } });
    sheetFoot.replaceChildren(h('button.link-btn', { type: 'button', onclick: renderPick }, 'Back'), h('button.btn.primary', { type: 'button', id: 'start-new-go', onclick: next }, 'Continue'));
    body.replaceChildren(
      h('div.field', h('label.field-label', { for: 'start-new-name' }, 'New exercise'), name),
      h('div.field', h('span.field-label', 'What is it done with?'), categoryPicker({ value: cat, cardio: false, onChange: (v) => { cat = v; nerr.textContent = ''; } }), nerr));
    requestAnimationFrame(() => name.focus({ preventScroll: true }));
  }

  function renderTarget() {
    const ex = newEx ? { name: newEx.name, type: 'strength', implement: newEx.cat } : exerciseById(getState(), exId);
    const impl = implementOf(ex);
    const isBody = impl === 'bodyweight';
    const last = lastSetsReps(getState(), exId) || { sets: 3, reps: isBody ? 10 : 5 };
    const sets = stepper({ label: 'Sets', value: last.sets, step: 1, id: 'st-sets', min: 1, max: 20 });
    const reps = stepper({ label: 'Reps', value: last.reps, step: 1, id: 'st-reps', min: 1, max: 50 });
    const wAtStart = exId ? (lastSuccessWeight(getState(), exId, last.sets, last.reps) ?? convWeight(lastWorkout(getState(), exId)?.lines?.find((l) => l.weight > 0)?.weight ?? null, lastWorkout(getState(), exId)?.weightUnit || unitOf(), unitOf())) : null;
    const wLabel = isBody ? `Added weight (${weightLabel(unitOf())}, optional)` : `Weight (${weightLabel(unitOf())})`;
    const weight = stepper({ label: wLabel, value: wAtStart > 0 ? trimNum(wAtStart, 2) : '', step, decimal: true, id: 'st-weight', snap: true });
    const info = h('div.start-info', { 'aria-live': 'polite' });
    const picks = h('div.wk-picks', { role: 'group', 'aria-label': 'Sets × reps' });
    const num = (i) => Math.round(parseNum(i.value));
    const refresh = (fromSets) => {
      const ss = num(sets.input), rr = num(reps.input);
      if (!(ss >= 1 && rr >= 1) || !exId) { info.replaceChildren(); return; }
      const ctx2 = setsRepsContext(getState(), exId, ss, rr);
      if (fromSets && !weightTouched) { const w = lastSuccessWeight(getState(), exId, ss, rr); if (w !== null) weight.input.value = trimNum(w, 2); }
      const u = weightLabel(unitOf());
      info.replaceChildren(
        h('div.start-stat', h('span', 'Previous'), h('b', ctx2.previous ? `${trimNum(ctx2.previous.weight, 2)} ${u}${ctx2.previous.failed ? ' (missed reps)' : ''}` : '—')),
        h('div.start-stat', h('span', 'Best'), h('b', ctx2.best !== null ? `${trimNum(ctx2.best, 2)} ${u}` : '—')));
      picks.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.s) === ss && Number(b.dataset.r) === rr)));
    };
    const choices = workPicks(getState());
    if (!choices.some((c) => c.sets === last.sets && c.reps === last.reps)) choices.push(last);
    for (const c of choices) picks.append(h('button.chip.wk-pick', { type: 'button', 'aria-pressed': 'false', dataset: { s: c.sets, r: c.reps },
      onclick: () => { sets.input.value = String(c.sets); reps.input.value = String(c.reps); refresh(true); } }, `${c.sets}×${c.reps}`));
    sets.input.addEventListener('input', () => refresh(true));
    reps.input.addEventListener('input', () => refresh(true));
    weight.input.addEventListener('input', () => { weightTouched = true; });
    const go = async () => {
      err.textContent = '';
      const w = parseNum(weight.input.value), ss = num(sets.input), rr = num(reps.input);
      if (!(ss >= 1) || !(rr >= 1)) { err.textContent = 'Pick the sets and reps.'; return; }
      if (Number.isNaN(w)) { err.textContent = parseNum.why; weight.input.focus(); return; }
      if (w > CAPS.weight[unitOf()]) { err.textContent = `Weight looks too high (max ${CAPS.weight[unitOf()]} ${weightLabel(unitOf())}).`; weight.input.focus(); return; }
      if (ss > CAPS.sets || rr > CAPS.reps) { err.textContent = `Sets: max ${CAPS.sets}, reps: max ${CAPS.reps}.`; return; }
      if (!(w > 0) && !isBody) { err.textContent = 'Enter the work weight.'; weight.input.focus(); return; }
      const cur = getActive();
      if (cur && !(await confirmDialog('Replace the active workout?', `${exerciseById(getState(), cur.exerciseId)?.name || 'A workout'} is still running. Starting a new one discards it.`, { ok: 'Start new', danger: true }))) return;
      let id = exId;
      if (newEx) {
        const dup = getState().exercises.some((e) => e.name.toLowerCase() === newEx.name.toLowerCase());
        if (dup) { err.textContent = `You already have “${newEx.name}”.`; return; }
        id = createExercise({ name: newEx.name, type: 'strength', implement: newEx.cat });
      }
      sheet.close();
      startWorkout({ exerciseId: id, sets: ss, reps: rr, weight: w > 0 ? w : 0 });
    };
    body.replaceChildren(
      h('div.ex-selected', h('span.ex-chip.selected', icon(exIcon(ex), { size: 18 }), h('b', ex.name), h('small.ex-impl', ` · ${categoryInfo(impl).label}`)),
        exerciseId ? null : h('button.link-btn', { type: 'button', onclick: () => { weightTouched = false; renderPick(); } }, 'Change')),
      h('div.field.compact', h('span.field-label', 'Work sets × reps'), picks),
      h('div.grid-2', h('div.field.compact', h('label.field-label', { for: 'st-sets' }, 'Sets'), sets.el), h('div.field.compact', h('label.field-label', { for: 'st-reps' }, 'Reps'), reps.el)),
      h('div.field.compact', h('label.field-label', { for: 'st-weight' }, `${isBody ? 'Added weight' : 'Weight'} (${weightLabel(unitOf())}, steps of ${trimNum(step, 1)}${isBody ? ', optional' : ''})`), weight.el),
      info, err);
    sheetFoot.replaceChildren(h('span'), h('button.btn.primary', { type: 'button', id: 'start-go', onclick: go }, icon('play', { size: 18 }), 'Start workout'));
    refresh(false);
  }
  const sheetFoot = h('div.sheet-foot-inner.start-foot');
  sheet = openSheet({ title: 'Start a workout', content: body, footer: [sheetFoot] });
  if (exId) renderTarget(); else renderPick();
}

export function startWorkout({ exerciseId, sets, reps, weight }) {
  const ex = exerciseById(getState(), exerciseId);
  const unit = unitOf();
  const a = { exerciseId, sets, reps, unit, weight: weight > 0 ? roundStep(weight, unit) : 0, bar: barFor(unit), day: todayKey(), began: Date.now(), startedAt: Date.now(), cur: 0, view: 0, stepStart: Date.now(), times: [] };
  if (implementOf(ex) !== 'barbell') delete a.bar;
  if (!(a.weight > 0)) a.noWeightOk = true; // a weightless (bodyweight) workout stays valid if the exercise's implement is changed meanwhile
  putActive(a);
  openWorkoutScreen({ fresh: true });
}

// ---------- Finishing ----------
function endStep(a, c, s) {
  if (a.untimed) { delete a.untimed; return; }
  if (a.times.length < 60) a.times.push({ w: c.warm, wt: c.weight, r: c.reps, s });
}
const sumOf = (a, ex) => `${ex.name} · ${a.sets}×${a.reps}${a.weight > 0 ? ` at ${trimNum(a.weight, 2)} ${weightLabel(activeUnit(a))}` : ''}`;
/** The workout as it is logged. */
function entryOf(a, repsDone, date) {
  const setTimes = normSetTimes(a.times);
  return {
    date, exerciseId: a.exerciseId, weightUnit: activeUnit(a), lines: [{ weight: a.weight > 0 ? a.weight : null, sets: a.sets, reps: a.reps }], time: null, distance: null, distanceUnit: getState().settings.distanceUnit === 'km' ? 'km' : 'mi', note: '',
    ...(repsDone === null ? {} : { repsDone }), ...(setTimes.length ? { setTimes } : {}),
  };
}

/** One nobody tapped for 2 hours: the question when the app opens (user, 2026-12-29: 11A). True: it is asked. */
export function checkLeft() {
  const a = getActive();
  if (!a || !isLeft(a) || document.body.classList.contains('sheet-open')) return false;
  screen?.close();
  askLeft();
  return true;
}
const askLeft = () => import('./leftWorkout.js').then((m) => m.askLeft());
export function keepGoing() {
  const a = getActive();
  if (!a) return;
  if (Number.isFinite(a.pausedAt)) unpause(a);
  putActive(a); openWorkoutScreen({ going: true });
}
/** Finished at `when` ({ day, at }). Reps are asked only when sets were still open. */
export function finishLeft(when) {
  const a = getActive();
  if (!a) return;
  const was = JSON.parse(JSON.stringify(a)), ex = exerciseById(getState(), a.exerciseId), warm = planFor(a).length, cur = Number.isInteger(a.cur) ? a.cur : warm;
  const openSets = Math.max(0, Math.min(a.sets, warm + a.sets - 1 - cur)), last = (when.at || 0) - (a.stepStart || 0);
  const save = (repsDone) => {
    if (!Array.isArray(a.times)) a.times = [];
    // How long the last set took is known only from a time given for it.
    if (when.at && last > 0 && last < LEFT_MS) endStep(a, { warm: cur < warm, weight: a.weight, reps: a.reps }, Math.round(last / 1000));
    const day = when.at ? dayFor(a, when.at) : when.day;
    const id = saveWorkout(entryOf(a, repsDone, day));
    clearActive();
    toast(`${ex.name} logged for ${day === todayKey() ? 'today' : fmt(day, { weekday: 'short', month: 'short', day: 'numeric' })}`, { action: 'Undo', onAction: () => {
      if (getActive()) { toast('You started another workout, so this one stays logged.', { force: true }); return; }
      update((s) => dropWorkout(s, id)); putActive(was, false); rerender();
    } });
  };
  if (openSets) openFinishSheet({ summary: sumOf(a, ex), sets: a.sets, reps: a.reps, openSets, onSave: save });
  else save(null);
}
export function throwAway() {
  const a = getActive();
  clearActive();
  if (a) toast('Workout thrown away', { action: 'Undo', onAction: () => { if (!getActive()) { putActive(a, false); rerender(); } } });
}

// ---------- Screen ----------
let screen = null; // { close }

function planFor(a) {
  const ex = exerciseById(getState(), a.exerciseId);
  const impl = implementOf(ex);
  if (impl === 'barbell') return warmupPlan(a.weight, { bar: a.bar, unit: activeUnit(a), deadlift: isDeadlift(ex?.name) });
  if (impl === 'bodyweight' || !a.warm) return [];
  return extraWarmups(a.weight, activeUnit(a));
}

/** `fresh`: the workout just started, so its first set is announced. `auto`: the app opened it. `going`: they said it still runs. */
export function openWorkoutScreen({ fresh = false, auto = false, going = false } = {}) {
  if (screen) return;
  const a = getActive();
  if (!a) return;
  if (!going && isLeft(a)) { askLeft(); return; }
  const st = getState();
  const ex = exerciseById(st, a.exerciseId);
  const impl = implementOf(ex);
  const unit = a.unit = activeUnit(a);
  const u = weightLabel(unit);
  if (impl === 'barbell' && !barOptions(unit).includes(a.bar)) a.bar = barFor(unit); // implement changed to Barbell mid-workout
  let warm = planFor(a);
  // Every set is one step (#145). `cur` = the step in progress, `view` = the one shown (review never resets `cur`).
  if (!Number.isInteger(a.cur)) a.cur = (Number(a.idx) || 0) < warm.length ? Number(a.idx) || 0 : warm.length + Math.max(1, Number(a.workSet) || 1) - 1; // an older active workout (idx / workSet)
  delete a.idx; delete a.workSet;
  a.cur = Math.max(0, Math.min(warm.length + a.sets - 1, a.cur));
  if (!Number.isInteger(a.view) || a.view > a.cur || a.view < 0) a.view = a.cur;
  if (!Number.isFinite(a.stepStart)) { a.stepStart = Date.now(); a.untimed = true; } // an older workout: the step in progress has no known start, so no time is recorded for it
  if (!Array.isArray(a.times)) a.times = [];
  putActive(a, !auto);
  const bb = createImplementArt(impl, { unit, closeUp: true });
  const timer = h('b.aw-timer.aw-clocknum', { role: 'timer', 'aria-label': 'Workout time' }, '0:00');
  const timerLab = h('span.aw-clocklab', 'Workout');
  const splitLab = h('span.aw-clocklab'), splitNum = h('b.aw-clocknum');
  const split = h('div.aw-split', h('div.aw-cliprow', h('span', { 'aria-hidden': 'true' }, splitLab)), h('span', { 'aria-hidden': 'true' }, splitNum));
  const board = h('div.aw-board', { role: 'group', 'aria-label': 'Set', 'aria-live': 'polite' });
  const review = h('div.aw-review', { hidden: true });
  // Dumbbell, kettlebell and machine / cable: work sets only until the person asks for warm-ups.
  const canAddWarm = impl !== 'barbell' && impl !== 'bodyweight' && extraWarmups(a.weight, unit).length > 0;
  const addWarm = h('button.btn.secondary.aw-addwarm', { type: 'button', id: 'aw-addwarm', onclick: () => { a.warm = true; warm = planFor(a); a.cur = 0; a.view = 0; announce(); } }, icon('plus', { size: 16 }), 'Add warm-up sets');
  const nextBtn = h('button.btn.primary.aw-next', { type: 'button', id: 'aw-next', onclick: () => next() });

  const total = () => warm.length + a.sets;
  const planStep = (i) => (i < warm.length ? { warm: true, weight: warm[i].weight, reps: warm[i].reps } : { warm: false, weight: a.weight, reps: a.reps });
  const off = () => a.times.length - a.cur; // a bar change can move `cur` away from the number of recorded steps; recorded times line up with the steps just before `cur`
  function stepInfo(i) {
    const rec = i < a.cur ? a.times[i + off()] : null;
    if (rec && !rec.skip) return { warm: rec.w, weight: rec.wt, reps: rec.r, rec, n: Math.max(1, rec.w ? i + 1 : i - warm.length + 1) };
    const c = planStep(i);
    return { ...c, rec, n: c.warm ? i + 1 : i - warm.length + 1 };
  }
  const nOf = (c) => (c.warm ? Math.max(c.n, warm.length) : a.sets);
  const stepName = (c) => `${c.warm ? 'Warm-up' : 'Set'} ${c.n}`;
  const now = () => (Number.isFinite(a.pausedAt) ? a.pausedAt : Date.now()); // paused: every timer stands still
  const seconds = () => Math.max(0, Math.min(86400, Math.round((now() - a.stepStart) / 1000)));
  /** Close the step in progress: record how long it took. */
  const record = () => endStep(a, planStep(a.cur), seconds());
  /** Pause or resume: the start times move by the paused time, so both timers carry on where they stood. */
  function setPaused(on) {
    if (on === Number.isFinite(a.pausedAt)) return;
    if (on) a.pausedAt = Date.now();
    else unpause(a);
    putActive(a); paintPause(); tick();
  }
  function next() {
    if (a.view < a.cur) { a.view++; showSet(); return; }
    if (a.cur >= total() - 1) return;
    setPaused(false);
    record();
    a.cur++; a.view = a.cur; a.stepStart = Date.now();
    announce();
  }
  function back() {
    if (a.view <= 0) return;
    a.view--; showSet(true);
  }

  const showSet = (back = false) => { putActive(a); flipTo(root, () => { paint(true); tick(); }, { back }); };

  /** The first time a set is seen: `cur` only moves forward, so each set gets this once. */
  function announce(first = false) {
    putActive(a);
    const c = stepInfo(a.cur);
    announceSet(root, () => { paint(!first); tick(); }, { first, warm: c.warm, reps: c.reps, title: `${c.warm ? 'Warm-up set' : 'Work set'} ${c.n} of ${nOf(c)}`, weight: c.weight > 0 ? `${trimNum(c.weight, 2)} ${u}` : 'Bodyweight' });
  }

  function paint(animate = false) {
    const c = stepInfo(a.view);
    const reviewing = a.view < a.cur;
    board.replaceChildren(
      h(`div.aw-set.${c.warm ? 'warm' : 'work'}`, h('span.aw-lab', c.warm ? 'Warm-up set' : 'Work set'), ' ', h('b.aw-setnum', String(c.n)), ' ', h('span.aw-of', `of ${nOf(c)}`)),
      h('div.aw-line', h('span.sr-only', `${c.reps} ${c.reps === 1 ? 'rep' : 'reps'} at ${c.weight > 0 ? `${trimNum(c.weight, 2)} ${u}` : 'bodyweight'}`),
        h('span.aw-reps', { 'aria-hidden': 'true' }, h('b', String(c.reps))), h('span.aw-times', { 'aria-hidden': 'true' }, icon('x', { size: 30 })),
        h('span.aw-weight', { 'aria-hidden': 'true' }, c.weight > 0 ? h('b', trimNum(c.weight, 2)) : h('b.aw-bodyword', 'bodyweight'))));
    board.classList.toggle('long', c.weight > 0 && trimNum(c.weight, 2).length >= 5); // a wide weight still fits one line
    board.classList.toggle('warm', c.warm);
    bb.set(c.weight, a.bar);
    addWarm.hidden = !canAddWarm || warm.length > 0 || a.cur !== 0 || reviewing || a.times.length > 0;
    review.hidden = !reviewing;
    if (reviewing) {
      review.replaceChildren(
        h('span.aw-review-text', `${stepName(c)} ${c.rec ? (c.rec.skip ? 'skipped' : `took ${fmtClock(c.rec.s)}, rest ${fmtClock(restSec(c.rec))}`) : ''}`.trim()),
        h('button.link-btn.aw-review-back', { type: 'button', onclick: () => { a.view = a.cur; showSet(); } }, 'Back to current'));
    }
    const last = !reviewing && a.cur >= total() - 1;
    nextBtn.disabled = last;
    completeBtn.classList.toggle('early', a.cur < total() - 1); // review issue 14: small until the last set
    nextBtn.replaceChildren(...(last ? ['Last set'] : [reviewing ? 'Next' : 'Next set', icon('chevronRight', { size: 26 })]));
    if (animate) haptic(8);
  }
  /** This workout's bar only (the setting stays): the plan follows the bar; the work set stays the same one, a warm-up number is clamped, finished steps keep their own weight and reps. */
  function setBar(b) {
    if (b === a.bar) return;
    const wi = a.cur - warm.length, off0 = a.times.length - a.cur;
    a.bar = b; warm = planFor(a);
    a.cur = wi >= 0 ? warm.length + wi : Math.min(a.cur, warm.length);
    a.view = a.cur;
    a.times.forEach((t, k) => { const i = k - off0; if (t.skip && warm[i]) { t.wt = warm[i].weight; t.r = warm[i].reps; } });
    putActive(a); paint();
  }
  const openBarPicker = () => {
    if (impl !== 'barbell') return;
    haptic(10);
    const sheet = openSheet({ title: 'Bar for this workout', cls: 'dialog', content: h('div.dialog-actions.aw-barpick', barOptions(unit).map((b) =>
      h(`button.btn.block.${b === a.bar ? 'primary' : 'secondary'}`, { type: 'button', 'aria-pressed': String(b === a.bar), dataset: { bar: String(b) }, onclick: () => { sheet.close(); setBar(b); } }, `${b} ${u} bar`))) });
  };

  const clockText = (el, sec) => { el.textContent = fmtClock(sec); el.classList.toggle('long', el.textContent.length > 5); };
  const tick = () => {
    clockText(timer, Math.max(0, (now() - a.startedAt) / 1000));
    const c = planStep(a.cur);
    split.className = `aw-split${c.warm ? '' : ' work'}`;
    splitLab.textContent = `${c.warm ? 'Warm-up' : 'Set'} ${c.warm ? a.cur + 1 : a.cur - warm.length + 1}`;
    clockText(splitNum, Math.max(0, (now() - a.stepStart) / 1000));
  };
  tick();
  const tickId = setInterval(tick, 1000);

  const letSleep = keepAwake();

  function close() {
    clearInterval(tickId);
    letSleep();
    document.removeEventListener('keydown', onKey, true);
    endFlip();
    bb.destroy();
    root.remove();
    document.body.classList.remove('aw-open');
    screen = null;
    rerender();
  }
  const leave = () => { close(); };
  const complete = () => {
    const wasPaused = Number.isFinite(a.pausedAt);
    setPaused(true); // the clock stops while the question is open; the in-progress set ends at the tap
    const openSets = Math.max(0, Math.min(a.sets, total() - 1 - a.cur));
    openFinishSheet({
      summary: `${sumOf(a, ex)} · ${timer.textContent}`,
      sets: a.sets, reps: a.reps, openSets,
      onCancel: () => { if (!wasPaused) setPaused(false); },
      onSave: (repsDone) => {
        const was = JSON.parse(JSON.stringify(a));
        record();
        const data = entryOf(a, repsDone, dayFor(a, Date.now()));
        close(); clearActive();
        const back = (takeOut) => {
          if (getActive()) { toast('You started another workout, so this one stays logged.', { force: true }); return; }
          takeOut();
          if (!wasPaused) unpause(was);
          putActive(was); openWorkoutScreen();
        };
        tellAdded('workout', saveWorkout(data), { back });
      },
    });
  };
  const discard = async () => {
    if (!(await confirmDialog('Discard this workout?', 'The timer stops and nothing is logged.', { ok: 'Discard', danger: true }))) return;
    clearActive(); close();
  };
  function onKey(e) {
    if (document.body.classList.contains('sheet-open')) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); next(); } else if (e.key === 'ArrowLeft') { e.preventDefault(); back(); }
  }
  document.addEventListener('keydown', onKey, true);

  const completeBtn = h('button.btn.primary.aw-complete', { type: 'button', onclick: complete }, icon('check', { size: 18 }), 'Complete workout');
  const pauseBtn = h('button.btn.secondary.aw-pause', { type: 'button', onclick: () => setPaused(!Number.isFinite(a.pausedAt)) });
  const leaveBtn = h('button.link-btn.aw-leave', { type: 'button', onclick: leave }, 'Return to app');
  function paintPause() {
    const p = Number.isFinite(a.pausedAt);
    root.classList.toggle('paused', p);
    timerLab.textContent = p ? 'Paused' : 'Workout';
    pauseBtn.replaceChildren(icon(p ? 'play' : 'pause', { size: 30 }), p ? 'Resume' : 'Pause');
    pauseBtn.setAttribute('aria-label', p ? 'Resume workout' : 'Pause workout');
    leaveBtn.setAttribute('aria-label', p ? 'Return to app' : 'Return to app without pausing');
  }
  const stage = h(`div.aw-stage.no-swipe${impl === 'barbell' ? '.closeup' : ''}`, review, bb.el, impl === 'barbell' ? [h('div.aw-glass.top'), h('div.aw-glass.bot')] : null);
  const panel = h('div.aw-panel.no-swipe', board, addWarm);
  const root = h('div.aw', { role: 'dialog', 'aria-label': `${ex.name} workout`, 'aria-modal': 'true' },
    h('header.aw-head', iconBtn('x', 'Discard workout', discard, 'aw-x'), h('div.aw-title', h('b', ex.name), h('span', a.weight > 0 ? `${a.sets}×${a.reps} at ${trimNum(a.weight, 2)} ${u}` : `${a.sets}×${a.reps}`)), leaveBtn),
    panel, stage,
    h('div.aw-clocks', h('div.aw-clock', timerLab, timer), split),
    h('div.aw-actions', pauseBtn, nextBtn),
    h('footer.aw-foot', completeBtn));
  onSwipe(panel, { left: () => next(), right: () => back(), threshold: 40 });
  onSwipe(stage, { left: () => next(), right: () => back(), threshold: 40 });
  // Press and hold the barbell to change this workout's bar (no hint on purpose: user, 2026-12-21).
  if (impl === 'barbell') {
    let holdId = 0, sx = 0, sy = 0;
    const stop = () => { clearTimeout(holdId); holdId = 0; };
    stage.addEventListener('pointerdown', (e) => { stop(); sx = e.clientX; sy = e.clientY; holdId = setTimeout(() => { holdId = 0; openBarPicker(); }, 550); });
    stage.addEventListener('pointermove', (e) => { if (holdId && Math.hypot(e.clientX - sx, e.clientY - sy) > 10) stop(); });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach((t) => stage.addEventListener(t, stop));
    stage.addEventListener('contextmenu', (e) => { e.preventDefault(); stop(); openBarPicker(); });
  }
  document.body.append(root);
  document.body.classList.add('aw-open');
  screen = { close };
  rerender(); // the "Return to active workout" banner goes while the screen is open
  if (fresh) announce(true); else paint();
  paintPause();
  requestAnimationFrame(() => nextBtn.focus({ preventScroll: true }));
}

export function activeBanner() {
  if (screen) return null;
  const a = getActive();
  if (!a) return null;
  const ex = exerciseById(getState(), a.exerciseId);
  return h('button.aw-banner', { type: 'button', id: 'aw-banner', onclick: () => openWorkoutScreen() },
    icon('dumbbell', { size: 18 }), h('span.aw-banner-text', `Return to ${Number.isFinite(a.pausedAt) ? 'paused' : 'active'} ${ex.name} workout`), icon('chevronRight', { size: 18 }));
}

