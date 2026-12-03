// Start vs Log, the start-target picker, the full-screen workout and its "Return to active workout" banner (#119; strength only).
// The active workout is kept per profile in localStorage (this device only, not synced): { exerciseId, sets, reps, weight, bar, startedAt, idx, workSet, warm }.
// Every strength implement can be started (#135); the illustration matches it, and only the barbell has the warm-up plan (#119, #136).
import { h, openSheet, iconBtn, confirmDialog, onSwipe, haptic } from './ui.js';
import { icon } from './icons.js';
import { ctx } from './ctx.js';
import { getState, getActiveProfile, CAPS } from './store.js';
import { createExercise } from './actions.js';
import { exerciseById, rankedExercises, workPicks, lastSetsReps, lastWorkout, setsRepsContext, lastSuccessWeight, fmtClock, trimNum, weightLabel, convWeight, implementOf, categoryInfo, exIcon } from './workouts.js';
import { warmupPlan, extraWarmups, isDeadlift, barOptions, stepFor, roundStep } from './barbell.js';
import { getBarPref, setBarPref } from './barbellArt.js';
import { createImplementArt } from './implementArt.js';
import { openWorkoutForm, stepper, parseNum, categoryPicker } from './workoutForm.js';

// ---------- The stored active workout ----------
const key = () => 'dailyTracker:active:' + (getActiveProfile()?.id || '');
export function getActive() {
  try {
    const a = JSON.parse(localStorage.getItem(key()) || 'null');
    if (!a || typeof a.exerciseId !== 'string' || !(a.weight >= 0) || !(a.sets >= 1) || !(a.reps >= 1) || !Number.isFinite(a.startedAt)) return null;
    const ex = exerciseById(getState(), a.exerciseId);
    if (!ex || ex.type === 'cardio') return null;
    const unit = getState().settings.weightUnit === 'kg' ? 'kg' : 'lb';
    if (a.weight > CAPS.weight[unit] || a.sets > CAPS.sets || a.reps > CAPS.reps) return null; // out of range (a typed huge weight would freeze the warm-up plan)
    return a.weight > 0 || implementOf(ex) === 'bodyweight' || a.noWeightOk ? a : null; // only a bodyweight exercise can have no (added) weight
  } catch { return null; }
}
function putActive(a) { try { localStorage.setItem(key(), JSON.stringify(a)); } catch { /* storage full: the workout just isn't kept across a reload */ } }
export function clearActive() { try { localStorage.removeItem(key()); } catch { /* ignore */ } rerender(); }
const rerender = () => ctx.rerender();

const unitOf = () => (getState().settings.weightUnit === 'kg' ? 'kg' : 'lb');
const strengthExercises = () => rankedExercises(getState()).filter((e) => e.type !== 'cardio');

// ---------- Start or log ----------
/** The choice shown by quick add and the Workouts "+": Start a workout (strength) or Log a workout. */
export function openStartOrLog({ date } = {}) {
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
/** Pick the target (work sets × reps and weight), see Previous/Best, then start. "New exercise" (#133) creates a strength exercise with its implement, then starts it. */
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
      if (!cat) { nerr.textContent = 'Pick an implement: Barbell, Dumbbell, Kettlebell, Bodyweight or Machine / cable.'; return; }
      exId = null; newEx = { name: n, cat }; renderTarget();
    };
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); next(); } });
    sheetFoot.replaceChildren(h('button.link-btn', { type: 'button', onclick: renderPick }, 'Back'), h('button.btn.primary', { type: 'button', id: 'start-new-go', onclick: next }, 'Continue'));
    body.replaceChildren(
      h('div.field', h('label.field-label', { for: 'start-new-name' }, 'New exercise'), name),
      h('div.field', { role: 'group', 'aria-label': 'Implement' }, h('span.field-label', 'What is it done with?'), categoryPicker({ value: cat, cardio: false, onChange: (v) => { cat = v; nerr.textContent = ''; } })),
      nerr);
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
  const a = { exerciseId, sets, reps, weight: weight > 0 ? roundStep(weight, unitOf()) : 0, bar: getBarPref(exerciseId, unitOf()), startedAt: Date.now(), idx: 0, workSet: 1 };
  if (implementOf(ex) !== 'barbell') delete a.bar;
  if (!(a.weight > 0)) a.noWeightOk = true; // a weightless (bodyweight) workout stays valid if the exercise's implement is changed meanwhile
  putActive(a);
  openWorkoutScreen();
}

// ---------- The full-screen workout ----------
let screen = null; // { close }

/** The warm-ups for the active workout: the barbell plan on its current bar (#119, #136); for dumbbell, kettlebell and machine only the ones the person added; none for bodyweight. */
function planFor(a) {
  const ex = exerciseById(getState(), a.exerciseId);
  const impl = implementOf(ex);
  if (impl === 'barbell') return warmupPlan(a.weight, { bar: a.bar, unit: unitOf(), deadlift: isDeadlift(ex?.name) });
  if (impl === 'bodyweight' || !a.warm) return [];
  return extraWarmups(a.weight, unitOf());
}

export function openWorkoutScreen() {
  if (screen) return;
  const a = getActive();
  if (!a) return;
  const st = getState();
  const ex = exerciseById(st, a.exerciseId);
  const impl = implementOf(ex);
  const unit = unitOf();
  const u = weightLabel(unit);
  if (impl === 'barbell' && !barOptions(unit).includes(a.bar)) a.bar = getBarPref(a.exerciseId, unit); // implement changed to Barbell mid-workout
  let warm = planFor(a);
  const bb = createImplementArt(impl, { unit });
  const timer = h('div.aw-timer', { role: 'timer', 'aria-label': 'Workout time' }, '0:00');
  const phase = h('div.aw-phase', { 'aria-live': 'polite' });
  const weightEl = h('div.aw-weight');
  const repsEl = h('div.aw-reps');
  const counter = h('div.aw-counter');
  const skip = h('button.btn.secondary.aw-skip', { type: 'button', onclick: () => go(warm.length) }, icon('chevronRight', { size: 16 }), 'Skip to work sets');
  // Dumbbell, kettlebell and machine / cable: work sets only until the person asks for warm-ups.
  const canAddWarm = impl !== 'barbell' && impl !== 'bodyweight' && extraWarmups(a.weight, unit).length > 0;
  const addWarm = h('button.btn.secondary.aw-addwarm', { type: 'button', id: 'aw-addwarm', onclick: () => { a.warm = true; warm = planFor(a); a.idx = 0; putActive(a); paint(true); } }, icon('plus', { size: 16 }), 'Add warm-up sets');
  const pips = h('div.aw-pips', { 'aria-hidden': 'true' });
  const barToggle = h('div.aw-bars', { role: 'radiogroup', 'aria-label': 'Bar' });
  const prev = iconBtn('chevronLeft', 'Previous set', () => go(a.idx - 1), 'aw-arrow');
  const next = iconBtn('chevronRight', 'Next set', () => go(a.idx + 1), 'aw-arrow');

  const total = () => warm.length + 1;
  const curStep = () => (a.idx < warm.length ? { warm: true, weight: warm[a.idx].weight, reps: warm[a.idx].reps } : { warm: false, weight: a.weight, reps: a.reps });

  function go(i) {
    a.idx = Math.max(0, Math.min(warm.length, i));
    putActive(a);
    paint(true);
  }
  function paint(animate = false) {
    const c = curStep();
    phase.textContent = c.warm ? `Warm-up ${a.idx + 1} of ${warm.length}` : `Work set ${a.workSet} of ${a.sets}`;
    phase.className = `aw-phase${c.warm ? ' warm' : ' work'}`;
    if (c.weight > 0) weightEl.replaceChildren(h('b', trimNum(c.weight, 2)), h('small', ` ${u}`));
    else weightEl.replaceChildren(h('b.aw-bodyword', 'Bodyweight'));
    repsEl.textContent = `× ${c.reps} rep${c.reps === 1 ? '' : 's'}`;
    bb.set(c.weight, a.bar);
    skip.hidden = !c.warm;
    addWarm.hidden = !canAddWarm || warm.length > 0 || a.idx !== warm.length;
    prev.disabled = a.idx === 0;
    next.disabled = a.idx >= warm.length;
    pips.replaceChildren(...Array.from({ length: total() }, (_, i) => h(`i.aw-pip${i === a.idx ? '.on' : ''}${i < a.idx ? '.done' : ''}${i === warm.length ? '.work' : ''}`)));
    counter.hidden = c.warm;
    counter.replaceChildren(
      iconBtn('minus', 'Fewer sets done', () => { a.workSet = Math.max(1, a.workSet - 1); putActive(a); paint(); }, 'aw-cbtn'),
      h('div.aw-cval', { 'aria-live': 'polite' }, h('span', 'Set'), h('b', String(a.workSet)), h('span', `of ${a.sets}`)),
      iconBtn('plus', 'One more set done', () => { a.workSet = Math.min(a.sets, a.workSet + 1); putActive(a); paint(); }, 'aw-cbtn'));
    if (animate) haptic(8);
  }
  function paintBars() {
    if (impl !== 'barbell') return;
    barToggle.replaceChildren(...barOptions(unit).map((b) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(a.bar === b), onclick: () => {
      a.bar = b; setBarPref(a.exerciseId, b); warm = planFor(a); a.idx = Math.min(a.idx, warm.length); putActive(a); paintBars(); paint();
    } }, `${b} ${u} bar`)));
  }
  paintBars();

  const tick = () => { timer.textContent = fmtClock(Math.max(0, (Date.now() - a.startedAt) / 1000)); };
  tick();
  const tickId = setInterval(tick, 1000);

  // Keep the screen on while the workout is open (re-acquired when the app comes back to the front).
  let lock = null, closed = false, requesting = false;
  const wake = async () => {
    if (closed || requesting || lock) return;
    requesting = true;
    try {
      if (document.visibilityState === 'visible' && navigator.wakeLock) {
        const got = await navigator.wakeLock.request('screen');
        if (closed) { try { got.release(); } catch { /* ignore */ } } // the screen closed while the request was pending
        else { lock = got; got.addEventListener('release', () => { if (lock === got) lock = null; }); }
      }
    } catch { lock = null; }
    requesting = false;
  };
  const onVis = () => { if (document.visibilityState === 'visible') wake(); };
  document.addEventListener('visibilitychange', onVis);
  wake();

  function close() {
    closed = true;
    clearInterval(tickId);
    document.removeEventListener('visibilitychange', onVis);
    document.removeEventListener('keydown', onKey, true);
    try { lock?.release(); } catch { /* ignore */ }
    lock = null;
    bb.destroy();
    root.remove();
    document.body.classList.remove('aw-open');
    screen = null;
    rerender();
  }
  const pause = () => { close(); };
  const complete = () => {
    const done = { exerciseId: a.exerciseId, sets: a.sets, reps: a.reps, weight: a.weight };
    close();
    openWorkoutForm(null, { exerciseId: done.exerciseId, prefill: { sets: done.sets, reps: done.reps, weight: done.weight }, onSaved: () => clearActive() });
  };
  const discard = async () => {
    if (!(await confirmDialog('Discard this workout?', 'The timer stops and nothing is logged.', { ok: 'Discard', danger: true }))) return;
    clearActive(); close();
  };
  function onKey(e) {
    if (document.body.classList.contains('sheet-open')) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); go(a.idx + 1); } else if (e.key === 'ArrowLeft') { e.preventDefault(); go(a.idx - 1); }
  }
  document.addEventListener('keydown', onKey, true);

  const stage = h('div.aw-stage.no-swipe', bb.el);
  const card = h('div.aw-card.no-swipe', { role: 'group', 'aria-roledescription': 'carousel', 'aria-label': 'Sets' },
    h('div.aw-set', prev, h('div.aw-set-main', phase, weightEl, repsEl), next), pips, skip, addWarm, counter);
  const root = h('div.aw', { role: 'dialog', 'aria-label': `${ex.name} workout`, 'aria-modal': 'true' },
    h('header.aw-head', iconBtn('x', 'Discard workout', discard, 'aw-x'), h('div.aw-title', h('b', ex.name), h('span', a.weight > 0 ? `${a.sets}×${a.reps} at ${trimNum(a.weight, 2)} ${u}` : `${a.sets}×${a.reps}`)), timer),
    impl === 'barbell' ? barToggle : null, stage, card,
    h('footer.aw-foot',
      h('button.btn.secondary.aw-pause', { type: 'button', onclick: pause }, icon('pause', { size: 18 }), 'Pause workout'),
      h('button.btn.primary.aw-complete', { type: 'button', onclick: complete }, icon('check', { size: 18 }), 'Complete workout')));
  onSwipe(card, { left: () => go(a.idx + 1), right: () => go(a.idx - 1), threshold: 40 });
  onSwipe(stage, { left: () => go(a.idx + 1), right: () => go(a.idx - 1), threshold: 40 });
  document.body.append(root);
  document.body.classList.add('aw-open');
  screen = { close };
  rerender(); // the "Return to active workout" banner goes while the screen is open
  paint();
  requestAnimationFrame(() => root.querySelector('.aw-complete')?.focus({ preventScroll: true }));
}

/** The sticky banner under the app header while a workout is paused (or after a reload); null when there is none. */
export function activeBanner() {
  if (screen) return null;
  const a = getActive();
  if (!a) return null;
  const ex = exerciseById(getState(), a.exerciseId);
  return h('button.aw-banner', { type: 'button', id: 'aw-banner', onclick: () => openWorkoutScreen() },
    icon('dumbbell', { size: 18 }), h('span.aw-banner-text', `Return to active ${ex.name} workout`), icon('chevronRight', { size: 18 }));
}

