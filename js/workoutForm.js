// Workout log form (bottom sheet): pick or create an exercise, enter values, save.
import { h, openSheet, iconBtn, unsaved } from './ui.js';
import { loadDraft, keepDraft, draftBar, tellAdded } from './drafts.js';
import { icon } from './icons.js';
import { getState, CAPS } from './store.js';
import { todayKey, isValidKey, fmtDateShort } from './dates.js';
import { saveWorkout, deleteWorkout } from './actions.js';
import { blockedExternal } from './extGuard.js';
import {
  rankedExercises, lastWorkout, exerciseById, workoutSummary, CATEGORIES, IMPLEMENTS, categoryInfo, exKind, exIcon, weightLabel, distLabel,
  convWeight, convDist, trimNum, readTime, timeInputValue, lineUnit, plannedReps, isFailed, lastSuccessWeight, workPicks,
} from './workouts.js';
import { roundStep, stepFor } from './barbell.js';

const CARDIO_RE = /\b(run|running|jog|walk|walking|hike|cycle|cycling|bike|biking|ride|swim|swimming|rowing|elliptical|cardio|treadmill|stairs|skate|ski)\b/i;
const BODY_RE = /\b(push[- ]?ups?|sit[- ]?ups?|pull[- ]?ups?|chin[- ]?ups?|dips?|planks?|burpees?|lunges?|crunch(es)?|wall[- ]?sits?|air squats?|bodyweight squats?)\b/i;
// Equipment named in the name wins; then cardio and bodyweight names; then the usual barbell and dumbbell lifts.
const GUESSES = [
  ['barbell', /\bbarbell\b/i], ['dumbbell', /\b(dumbbells?|db)\b/i], ['kettlebell', /\b(kettlebells?|kb)\b/i], ['machine', /\b(machine|cable|smith|pulldowns?|leg press|pec deck)\b/i],
  ['cardio', CARDIO_RE], ['bodyweight', BODY_RE], ['kettlebell', /\b(goblet|swings?|get[- ]?ups?)\b/i],
  ['barbell', /\b(squats?|deadlifts?|bench|overhead press|military press|cleans?|snatch(es)?|barbell rows?|rows?)\b/i],
  ['dumbbell', /\b(curls?|fl(y|ies|yes)|lateral raises?|shrugs?)\b/i],
];
/** Review issue 13: a first guess for a new exercise from its name (an equipment id or 'cardio'), or null. */
export const guessType = (name) => GUESSES.find(([, re]) => re.test(name))?.[0] || null;

/** Strength or Cardio first; Strength then asks for the equipment. `cardio: false` shows the equipment only. */
export function categoryPicker({ value = null, onChange = () => {}, cardio = true, label = 'Equipment' } = {}) {
  let cur = value;
  const group = h('div.cat-picks', { role: 'group', 'aria-label': label });
  const pick = (v) => { cur = v; draw(); onChange(v); };
  const chip = (c, cls = 'cat-pick') => h(`button.chip.${cls}`, { type: 'button', 'aria-pressed': String(cur === c.id), dataset: { cat: c.id }, onclick: () => pick(c.id) }, icon(c.icon, { size: 16 }), c.label);
  const draw = () => group.replaceChildren(...[
    cardio ? h('div.type-picks', { role: 'group', 'aria-label': 'Type' },
      h('button.chip.type-pick', { type: 'button', 'aria-pressed': String(cur !== 'cardio'), onclick: () => { if (cur === 'cardio') pick(null); } }, icon('dumbbell', { size: 16 }), 'Strength'),
      chip(CATEGORIES.find((c) => c.id === 'cardio'))) : null,
    cur === 'cardio' ? null : h('div.impl-picks', { role: 'group', 'aria-label': 'Equipment' }, ...IMPLEMENTS.map((c) => chip(c)))].filter(Boolean));
  draw();
  return group;
}

/** Number from an input: null when empty, NaN (with .why) when invalid. "2,5" is a decimal; "1,000" is rejected. */
export function parseNum(v) {
  const raw = String(v ?? '').trim();
  if (!raw) return null;
  if (/^\d{1,3}(,\d{3})+$/.test(raw)) { const n = NaN; parseNum.why = 'Don’t use thousands separators – type 1000, or 2.5 for a decimal.'; return n; }
  const s = raw.replace(',', '.');
  if (!/^\d*\.?\d+$/.test(s)) { parseNum.why = 'Use numbers only (decimals with a dot or comma).'; return NaN; }
  return parseFloat(s);
}

/** Number input with − / +. `snap`: weights move in whole steps. */
export function stepper({ label, value, step, decimal = false, id, snap = false, min = 0, max = Infinity }) {
  const input = h('input.input.step-input', {
    type: 'text', inputmode: decimal ? 'decimal' : 'numeric', autocomplete: 'off', id,
    value: value === null || value === undefined ? '' : String(value), 'aria-label': label,
  });
  const bump = (dir) => {
    const cur = parseNum(input.value);
    const base = Number.isFinite(cur) ? cur : 0;
    let next = base + dir * step;
    if (snap) next = dir > 0 ? Math.floor(base / step + 1e-9) * step + step : Math.ceil(base / step - 1e-9) * step - step;
    next = Math.min(max, Math.max(min, Math.round(next * 100) / 100));
    input.value = next || min ? trimNum(next, 2) : '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  if (snap) input.addEventListener('change', () => {
    const cur = parseNum(input.value);
    if (!Number.isFinite(cur)) return;
    const r = Math.round(Math.round(cur / step) * step * 100) / 100;
    if (r !== cur) { input.value = trimNum(r, 2); input.dispatchEvent(new Event('input', { bubbles: true })); }
  });
  const el = h('div.num-stepper',
    iconBtn('minus', `Decrease ${label}`, () => bump(-1), 'step-btn'),
    input,
    iconBtn('plus', `Increase ${label}`, () => bump(1), 'step-btn'));
  return { el, input, get: () => parseNum(input.value) };
}

export function openWorkoutForm(workout, opts = {}) {
  if (blockedExternal('Workouts')) return;
  const st = getState();
  const settings = st.settings;
  const wu = settings.weightUnit, du = settings.distanceUnit;
  const isNew = !workout;
  const today = todayKey();
  const tpl = opts.template && exerciseById(st, opts.template.exerciseId) ? opts.template : null;
  let exId = workout?.exerciseId || tpl?.exerciseId || (opts.exerciseId && exerciseById(st, opts.exerciseId) ? opts.exerciseId : null);
  // A log left unsaved comes back, unless this form was opened for another exercise or to repeat a workout.
  const saved = isNew && !tpl && !opts.prefill ? loadDraft('workout') : null;
  const draft = saved && saved.units === wu + du && (saved.newEx ? !exId : exerciseById(st, saved.exId) && (!exId || exId === saved.exId)) ? saved : null;
  if (draft) exId = draft.newEx ? null : draft.exId;
  let newEx = draft?.newEx || null; // { name, cat } for an exercise created while logging (cat = an implement or 'cardio'; null until picked)
  let showNote = !!(workout?.note || draft?.note);
  // #118: "Completed all reps" (on unless the entry being edited failed) and, when off, how many reps were completed.
  let allDone = !(workout && isFailed(workout));
  let repsDoneVal = workout && isFailed(workout) ? workout.repsDone : null;
  let weightTouched = !!workout || !!opts.prefill; // an edited/prefilled weight is never replaced by the "last successful" one

  const date = h('input.input', { type: 'date', value: workout?.date || (opts.date && opts.date <= today ? opts.date : today), max: today, required: true, 'aria-label': 'Date' });
  const day0 = date.value;
  if (draft?.dateSet && draft.date <= today) date.value = draft.date;
  const exBox = h('div.ex-picker');
  const fieldsBox = h('div.wo-fields');
  const lastLine = h('p.last-time', { 'aria-live': 'polite' });
  const err = h('p.form-error', { role: 'alert' });
  const noteBox = h('div');
  const note = h('textarea.input', { rows: 2, maxlength: 300, placeholder: 'How did it go?', 'aria-label': 'Note' }, workout?.note || draft?.note || '');

  const exType = () => (newEx ? (newEx.cat === 'cardio' ? 'cardio' : newEx.cat === 'bodyweight' ? 'bodyweight' : 'strength') : exKind(exerciseById(getState(), exId)));
  let query = '';
  // `orig`: a value shown in converted units is saved back unchanged when not edited (no drift).
  let lines = []; // [{ weight, sets, reps, orig: { value, unit, shown } | null }]
  let timeText = null; // current text of the time box (null → take it from the source entry)
  let flip = false; // user tapped the hint to swap an ambiguous a:bb reading
  let dist = null; // { shown, orig: { value, unit } | null }
  let timeInput = null, distStep = null;
  let base = ''; // the values as loaded, to tell what was typed
  const values = () => { captureInputs(); return { lines, timeText, dist, allDone, repsDoneVal: allDone ? null : repsDoneVal }; };

  // ---- exercise picker ----
  function renderPicker() {
    const st2 = getState();
    if (exId || newEx) {
      const ex = newEx || exerciseById(st2, exId);
      exBox.replaceChildren(...[
        h('div.ex-selected',
          h('span.ex-chip.selected', icon(newEx ? categoryInfo(newEx.cat || 'barbell').icon : exIcon(ex), { size: 18 }), h('b', ex.name)),
          isNew ? h('button.link-btn', { type: 'button', onclick: () => { exId = null; newEx = null; query = ''; renderAll(true); } }, 'Change') : null),
        newEx ? h('div.field', h('span.field-label', `What kind of exercise is “${newEx.name}”?`),
          categoryPicker({ value: newEx.cat, onChange: (v) => { newEx.cat = v; flip = false; renderFields(); renderPicker(); } }),
          h('p.cat-err', { id: 'cat-err', role: 'alert' })) : null].filter(Boolean));
      return;
    }
    const search = h('input.input.ex-search', { type: 'text', value: query, autofocus: !exBox.isConnected, placeholder: 'Exercise – pick or type a new one', autocomplete: 'off', 'aria-label': 'Exercise', maxlength: 60 });
    const chips = h('div.ex-chips', { role: 'list' });
    const renderChips = () => {
      const q = query.trim().toLowerCase();
      const all = rankedExercises(getState());
      const shown = (q ? all.filter((e) => e.name.toLowerCase().includes(q)) : all).slice(0, q ? 12 : 8);
      const exact = getState().exercises.some((e) => e.name.toLowerCase() === q);
      const items = shown.map((e) => h('button.ex-chip', { type: 'button', role: 'listitem', onclick: () => { exId = e.id; renderAll(true); } },
        icon(exIcon(e), { size: 18 }), e.name));
      if (q && !exact) {
        const name = query.trim().replace(/\s+/g, ' ');
        items.push(h('button.ex-chip.add', { type: 'button', role: 'listitem', onclick: () => { newEx = { name, cat: guessType(name) }; renderAll(true); } },
          icon('plus', { size: 18 }), `Add “${name}”`));
      }
      // An archived exercise typed by exact name can be used again.
      const archived = q && getState().exercises.find((e) => e.archived && e.name.toLowerCase() === q);
      if (archived) items.push(h('button.ex-chip', { type: 'button', role: 'listitem', onclick: () => { exId = archived.id; renderAll(true); } }, icon('archive', { size: 18 }), `${archived.name} (archived)`));
      chips.replaceChildren(...(items.length ? items : [h('p.field-hint', 'Type the name of your first exercise, e.g. “Squats” or “Walk”.')]));
    };
    search.addEventListener('input', () => { query = search.value; renderChips(); });
    search.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      chips.querySelector('.ex-chip')?.click();
    });
    renderChips();
    exBox.replaceChildren(search, chips);
    if (exBox.isConnected) requestAnimationFrame(() => search.focus());
  }

  // ---- values ----
  function lineFromSource(l, srcEntry) {
    const unit = lineUnit(l, srcEntry);
    const w = convWeight(l.weight, unit, wu);
    const shown = w === null ? '' : trimNum(w, 2);
    return { weight: shown, sets: l.sets ?? '', reps: l.reps ?? '', orig: l.weight !== null ? { value: l.weight, unit, shown } : null };
  }

  /** Load values from the entry being edited, or from the last time this exercise was logged. */
  function loadValues() {
    lines = []; timeText = null; dist = null; flip = false;
    const st2 = getState();
    const src = workout || (tpl && tpl.exerciseId === exId ? tpl : null) || (exId ? lastWorkout(st2, exId) : null);
    lastLine.textContent = '';
    if (!src) return;
    const ex = exerciseById(st2, exId);
    if (!workout) lastLine.textContent = `${src === tpl ? 'Copied from' : 'Last time'}: ${workoutSummary(src, ex, st2.settings)} · ${fmtDateShort(src.date)}`;
    lines = src.lines.map((l) => lineFromSource(l, src));
    if (!workout && !tpl && lines.length === 1 && exKind(ex) === 'strength') {
      // The weight comes from the last SUCCESSFUL lift at this sets × reps (a failed one doesn't set the bar for next time).
      const w = lastSuccessWeight(st2, exId, Number(lines[0].sets), Number(lines[0].reps));
      if (w !== null) lines[0] = { ...lines[0], weight: trimNum(w, 2), orig: null };
    }
    timeText = timeInputValue(src.time, exKind(ex) === 'cardio' ? 'cardio' : 'strength');
    if (src.distance !== null) {
      const shown = trimNum(convDist(src.distance, src.distanceUnit, du), 2);
      dist = { shown, orig: { value: src.distance, unit: src.distanceUnit, shown } };
    }
  }

  /** Copy what's typed into `lines`/`timeText`/`dist` before re-rendering. */
  function captureInputs() {
    fieldsBox.querySelectorAll('.wo-line').forEach((row, i) => {
      const v = (f) => row.querySelector(`[data-f="${f}"] input`)?.value;
      if (lines[i]) Object.assign(lines[i], { weight: v('weight'), sets: v('sets'), reps: v('reps') });
    });
    if (timeInput) timeText = timeInput.value;
    if (distStep) dist = { ...(dist || {}), shown: distStep.input.value };
  }

  function timeHint(type) {
    const hint = h('button.time-hint', { type: 'button', 'aria-live': 'polite' });
    const update = () => {
      const r = readTime(timeInput.value, type, flip);
      hint.disabled = !(r.ambiguous);
      hint.classList.toggle('error', !!r.error);
      if (r.error) hint.textContent = r.error;
      else if (r.sec === null) hint.textContent = type === 'cardio' ? 'Minutes (30), 25:30, 1:15 (h:mm) or 1h15m' : 'Seconds (45) or m:ss (1:30)';
      else hint.textContent = r.ambiguous ? `= ${r.text} · tap if you meant ${r.altText}` : `= ${r.text}`;
      hint.setAttribute('aria-label', r.ambiguous ? `Read as ${r.text}. Activate to read it as ${r.altText} instead.` : hint.textContent);
    };
    hint.addEventListener('click', () => { flip = !flip; update(); });
    timeInput.addEventListener('input', () => { flip = false; update(); });
    update();
    return hint;
  }

  /** "Completed all reps", and when off how many were done of `total()`. `update` keeps the count under a changed plan. */
  function doneSwitch(total) {
    const box = h('div.wo-done');
    const draw = () => {
      const t = total();
      const sw = h('button.switch', { type: 'button', role: 'switch', id: 'wo-all', 'aria-checked': String(allDone), 'aria-label': 'Completed all reps',
        onclick: () => { allDone = !allDone; if (!allDone && repsDoneVal === null) repsDoneVal = Math.max(0, t - 1); draw(); } }, h('span.knob'));
      const kids = [h('div.set-row.compact', h('div.set-text', h('span.set-label', 'Completed all reps'), h('span.set-desc', allDone ? 'Every rep of every set.' : 'Say how far you got.')), sw)];
      if (!allDone) {
        const max = Math.max(0, t - 1);
        repsDoneVal = Math.min(repsDoneVal ?? max, max);
        const st2 = stepper({ label: 'Reps completed', value: repsDoneVal, step: 1, id: 'wo-done', min: 0, max });
        st2.input.addEventListener('input', () => { const v = parseNum(st2.input.value); repsDoneVal = Number.isFinite(v) ? Math.min(Math.round(v), max) : repsDoneVal; of.textContent = `${repsDoneVal} of ${t} reps`; });
        const of = h('span.wo-of', { 'aria-live': 'polite' }, `${repsDoneVal} of ${t} reps`);
        kids.push(h('div.field.compact', h('label.field-label', { for: 'wo-done' }, 'Reps completed'), h('div.wo-done-row', st2.el, of)));
      }
      box.replaceChildren(...kids);
    };
    const update = () => { if (!allDone) { const max = Math.max(0, total() - 1); if (repsDoneVal > max) repsDoneVal = max; } draw(); };
    return { box, update };
  }

  /** Strength, one work line (#118): sets × reps quick picks, the weight in whole steps, and "Completed all reps". */
  function renderWorkSet() {
    const l = lines[0];
    const step = stepFor(wu);
    const sets = stepper({ label: 'Sets', value: l.sets, step: 1, id: 'wo-sets', min: 1, max: CAPS.sets });
    const reps = stepper({ label: 'Reps', value: l.reps, step: 1, id: 'wo-reps', min: 1, max: CAPS.reps });
    const weight = stepper({ label: `Weight (${weightLabel(wu)})`, value: l.weight, step, decimal: true, id: 'wo-weight', snap: true });
    const picks = h('div.wk-picks', { role: 'group', 'aria-label': 'Sets × reps' });
    const prevLine = h('p.field-hint.last-ok', { 'aria-live': 'polite' });
    const num = (i) => parseNum(i.value);
    const total = () => (Number.isFinite(num(sets.input)) && Number.isFinite(num(reps.input)) ? Math.max(1, Math.round(num(sets.input))) * Math.round(num(reps.input)) : 0);
    const done = doneSwitch(total);
    const update = (fromSets) => {
      const ss = num(sets.input), rr = num(reps.input);
      if (!workout && !weightTouched && Number.isFinite(ss) && Number.isFinite(rr) && fromSets) {
        const w = lastSuccessWeight(getState(), exId, Math.round(ss), Math.round(rr));
        if (w !== null) weight.input.value = trimNum(w, 2);
      }
      const w = Number.isFinite(ss) && Number.isFinite(rr) ? lastSuccessWeight(getState(), exId, Math.round(ss), Math.round(rr)) : null;
      prevLine.textContent = w !== null ? `Last successful ${Math.round(ss)}×${Math.round(rr)}: ${trimNum(w, 2)} ${weightLabel(wu)}` : '';
      picks.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.s) === Math.round(ss) && Number(b.dataset.r) === Math.round(rr))));
      done.update();
    };
    const choices = workPicks(getState());
    const cur = { sets: Number(l.sets), reps: Number(l.reps) };
    if (cur.sets > 0 && cur.reps > 0 && !choices.some((c) => c.sets === cur.sets && c.reps === cur.reps)) choices.push(cur);
    for (const c of choices) {
      picks.append(h('button.chip.wk-pick', { type: 'button', 'aria-pressed': 'false', dataset: { s: c.sets, r: c.reps },
        onclick: () => { sets.input.value = String(c.sets); reps.input.value = String(c.reps); update(true); } }, `${c.sets}×${c.reps}`));
    }
    sets.input.addEventListener('input', () => update(true));
    reps.input.addEventListener('input', () => update(true));
    weight.input.addEventListener('input', () => { weightTouched = true; });
    fieldsBox.replaceChildren(h('div.wo-line.work', { dataset: { f: 'line' } },
      h('div.field.compact', h('span.field-label', 'Work sets × reps'), picks),
      h('div.grid-2',
        h('div.wo-cell', { dataset: { f: 'sets' } }, h('span.cell-label', 'Sets'), sets.el),
        h('div.wo-cell', { dataset: { f: 'reps' } }, h('span.cell-label', 'Reps'), reps.el)),
      h('div.wo-cell.w', { dataset: { f: 'weight' } }, h('span.cell-label', `Weight (${weightLabel(wu)}, steps of ${trimNum(step, 1)})`), weight.el),
      prevLine),
      done.box,
      ...(workout?.time > 0 ? [h('p.field-hint', `Logged time ${timeInputValue(workout.time, 'strength')} is kept.`)] : []));
    timeInput = null; distStep = null;
    update(false);
  }

  function renderFields() {
    captureInputs();
    const type = exType();
    if (!exId && !newEx) { fieldsBox.replaceChildren(); lastLine.textContent = ''; timeInput = null; distStep = null; return; }
    timeInput = h('input.input', { type: 'text', inputmode: 'text', value: timeText ?? '', autocomplete: 'off', id: 'wo-time', 'aria-describedby': 'wo-time-hint' });
    if (type !== 'cardio') {
      const body = type === 'bodyweight';
      const wLabel = body ? `Extra weight (${weightLabel(wu)})` : `Weight (${weightLabel(wu)})`;
      if (!lines.length) lines.push({ weight: '', sets: '', reps: '', orig: null });
      if (!body && lines.length === 1) { renderWorkSet(); return; }
      const rows = lines.map((l, i) => {
        const weight = stepper({ label: `${wLabel}${i ? ` line ${i + 1}` : ''}`, value: l.weight, step: stepFor(wu), decimal: true, snap: !body });
        const sets = stepper({ label: `Sets${i ? ` line ${i + 1}` : ''}`, value: l.sets, step: 1 });
        const reps = stepper({ label: `Reps${i ? ` line ${i + 1}` : ''}`, value: l.reps, step: 1 });
        return h('div.wo-line',
          h('div.wo-cell.w', { dataset: { f: 'weight' } }, h('span.cell-label', i ? '' : wLabel), weight.el),
          h('div.wo-cell', { dataset: { f: 'sets' } }, h('span.cell-label', i ? '' : 'Sets'), sets.el),
          h('div.wo-cell', { dataset: { f: 'reps' } }, h('span.cell-label', i ? '' : 'Reps'), reps.el),
          lines.length > 1 ? iconBtn('x', `Remove line ${i + 1}`, () => { captureInputs(); lines.splice(i, 1); renderFields(); }, 'line-remove') : null);
      });
      timeInput.placeholder = 'e.g. 1:30 or 45';
      const hint = body ? timeHint('strength') : null;
      if (hint) hint.id = 'wo-time-hint';
      // Strength has no time box; an older strength entry's stored time is kept and shown here.
      const keptTime = !body && workout?.time > 0 ? h('p.field-hint', `Logged time ${timeInputValue(workout.time, 'strength')} is kept. For holds like planks, use a Bodyweight exercise.`) : null;
      // A workout cut short can say how far it got here, too, as one with a weight does.
      const short = workout && isFailed(workout) ? doneSwitch(() => { captureInputs(); return plannedReps({ lines: lines.map((l) => ({ sets: Math.round(parseNum(l.sets) || 0), reps: Math.round(parseNum(l.reps) || 0) })) }); }) : null;
      if (short) rows.forEach((r) => r.addEventListener('input', () => short.update()));
      fieldsBox.replaceChildren(...[
        h(`div.wo-lines${lines.length === 1 ? '.single' : ''}`, rows),
        body ? h('div.field.compact', h('label.field-label', { for: 'wo-time' }, 'Hold time (optional, m:ss)'), timeInput, hint) : keptTime,
        short ? short.box : null,
        body ? h('p.field-hint', 'Extra weight is optional (e.g. a weight vest).') : null].filter(Boolean));
      if (!body) timeInput = null;
      distStep = null;
      short?.update();
    } else {
      timeInput.placeholder = 'Minutes, m:ss or h:mm';
      const hint = timeHint('cardio');
      hint.id = 'wo-time-hint';
      distStep = stepper({ label: `Distance (${distLabel(du)})`, value: dist?.shown ?? '', step: 0.5, decimal: true, id: 'wo-dist' });
      fieldsBox.replaceChildren(
        h('div.grid-2',
          h('div.field', h('label.field-label', { for: 'wo-time' }, 'Time'), timeInput),
          h('div.field', h('label.field-label', { for: 'wo-dist' }, `Distance (${distLabel(du)})`), distStep.el)),
        hint);
    }
  }

  function renderNote() {
    noteBox.replaceChildren(showNote
      ? h('div.field', h('label.field-label', 'Note'), note)
      : h('button.link-btn', { type: 'button', onclick: () => { showNote = true; renderNote(); note.focus(); } }, icon('note', { size: 16 }), ' Add note'));
  }

  function renderAll(resetValues = false) {
    if (resetValues) {
      lines = []; timeText = null; dist = null; fieldsBox.replaceChildren(); loadValues();
      // From the full-screen workout: sets, reps and weight of what was just lifted.
      const pf = opts.prefill;
      if (pf && exId && exId === opts.exerciseId && exKind(exerciseById(getState(), exId)) !== 'cardio') {
        lines = [{ weight: pf.weight > 0 ? trimNum(pf.weight, 2) : '', sets: pf.sets ?? '', reps: pf.reps ?? '', orig: null }];
        lastLine.textContent = '';
      }
    }
    renderPicker();
    renderFields();
    if (resetValues) base = JSON.stringify(values());
  }

  function save() {
    err.textContent = '';
    captureInputs();
    const d = date.value;
    if (!isValidKey(d)) { err.textContent = 'Please pick a valid date.'; date.focus(); return; }
    if (d > todayKey()) { err.textContent = 'Workouts can’t be logged in the future.'; date.focus(); return; }
    if (!exId && !newEx) { err.textContent = 'Pick an exercise, or type a new one.'; exBox.querySelector('input')?.focus(); return; }
    if (newEx && !newEx.cat) {
      // Review issue 13: the message sits under the choices, which scroll into view (the bottom one hid behind Save).
      const ce = exBox.querySelector('#cat-err');
      ce.textContent = 'Pick the equipment it’s done with, or Cardio.';
      ce.scrollIntoView({ block: 'center' }); exBox.querySelector('.cat-pick')?.focus({ preventScroll: true }); return;
    }
    const type = exType();
    const fail = (msg) => { err.textContent = msg; return null; };
    const outLines = [];
    if (type !== 'cardio') {
      for (const l of lines) {
        const wt = parseNum(l.weight), sets = parseNum(l.sets), reps = parseNum(l.reps);
        if ([wt, sets, reps].some((v) => Number.isNaN(v))) return fail(parseNum.why);
        const line = { weight: wt, sets: sets === null ? null : Math.round(sets), reps: reps === null ? null : Math.round(reps) };
        // Unchanged weight shown in converted units → keep the original value and unit.
        let unit = wu;
        if (l.orig && String(l.weight).trim() === l.orig.shown) { line.weight = l.orig.value; unit = l.orig.unit; }
        // Save can be tapped with the box still open: a new weight goes to the whole step here, too.
        else if (type === 'strength' && wt > 0) line.weight = Math.max(stepFor(wu), roundStep(wt, wu));
        if (line.weight !== null && line.weight > CAPS.weight[unit]) return fail(`Weight looks too high (max ${CAPS.weight[unit]} ${weightLabel(unit)}).`);
        if (line.sets !== null && line.sets > CAPS.sets) return fail(`Sets: max ${CAPS.sets}.`);
        if (line.reps !== null && line.reps > CAPS.reps) return fail(`Reps: max ${CAPS.reps}.`);
        if ([line.weight, line.sets, line.reps].some((v) => v > 0)) outLines.push({ ...line, unit });
      }
    }
    let time = null;
    if (type === 'strength') time = workout?.time > 0 ? workout.time : null; // no time box: keep what was stored
    else {
      const tr = readTime(timeText, type === 'cardio' ? 'cardio' : 'strength', flip);
      if (tr.error) { timeInput?.focus(); return fail(tr.error); }
      time = tr.sec;
    }
    let distance = null, distanceUnit = du;
    if (type === 'cardio' && dist) {
      const dv = parseNum(dist.shown);
      if (Number.isNaN(dv)) return fail(`Distance: ${parseNum.why}`);
      distance = dv;
      if (dist.orig && String(dist.shown).trim() === dist.orig.shown) { distance = dist.orig.value; distanceUnit = dist.orig.unit; }
      if (distance !== null && distance > CAPS.distance) return fail(`Distance looks too high (max ${CAPS.distance}).`);
    }
    if (!outLines.length && !(time > 0) && !(distance > 0)) {
      return fail({ cardio: 'Enter a time or a distance.', bodyweight: 'Enter sets, reps or a hold time.' }[type] || 'Enter a weight, sets or reps.');
    }
    // #118: not every rep was completed → `repsDone`, fewer than planned (never more; zero means the lift never moved).
    let repsDone = null;
    if (!allDone && type !== 'cardio' && ((workout && isFailed(workout)) || (type === 'strength' && outLines.length === 1))) {
      const total = plannedReps({ lines: outLines });
      if (total < 1 && type === 'strength') return fail('Enter the sets and reps first.');
      if (total >= 1) repsDone = Math.min(Math.max(0, Math.round(repsDoneVal ?? 0)), total - 1);
    }
    // One unit for the entry; a line keeps its own unit only if it differs (unchanged, logged in the other unit).
    const units = [...new Set(outLines.filter((l) => l.weight !== null).map((l) => l.unit))];
    const weightUnit = units.length === 1 ? units[0] : wu;
    const data = {
      date: d, exerciseId: exId, weightUnit,
      lines: outLines.map(({ unit, ...l }) => (l.weight !== null && unit !== weightUnit ? { ...l, unit } : l)),
      time: time > 0 ? time : null, distance: distance > 0 ? distance : null, distanceUnit,
      note: showNote ? note.value.trim().slice(0, 300) : (workout?.note || ''),
    };
    if (workout) data.id = workout.id;
    if (repsDone !== null) data.repsDone = repsDone;
    // #146: the set times of a full-screen workout (kept when an entry is edited; none for a hand-logged one).
    if (workout?.setTimes && type !== 'cardio' && exId === workout.exerciseId) data.setTimes = workout.setTimes;
    else if (!workout && opts.setTimes?.length && type !== 'cardio' && exId === opts.exerciseId) data.setTimes = opts.setTimes;
    keep?.done();
    sheet.close();
    const id = saveWorkout(data, { newExercise: newEx && { name: newEx.name, type: newEx.cat === 'cardio' ? 'cardio' : 'strength', ...(newEx.cat === 'cardio' ? {} : { implement: newEx.cat }) } });
    opts.onSaved?.(id);
    if (isNew) tellAdded('workout', id, { newEx: !!newEx });
    return null;
  }

  const form = h('form.form.wo-form', { onsubmit: (e) => { e.preventDefault(); save(); }, novalidate: true },
    draft ? draftBar(() => keep.fresh(() => sheet.close(), () => openWorkoutForm(null, opts))) : null,
    h('div.field', h('span.field-label', 'Exercise'), exBox, lastLine),
    fieldsBox,
    h('div.field', h('label.field-label', 'Date'), date),
    noteBox,
    err);
  renderAll(true);
  if (draft) {
    fieldsBox.replaceChildren(); timeInput = null; distStep = null;
    ({ lines, timeText, dist, allDone, repsDoneVal } = draft.values);
    weightTouched = !!draft.weightTouched; flip = !!draft.flip;
    renderFields();
  }
  renderNote();
  const footer = [
    !isNew ? h('button.btn.danger-ghost', { type: 'button', onclick: () => { sheet.close(); deleteWorkout(workout.id); } }, icon('trash', { size: 18 }), 'Delete') : h('span'),
    h('button.btn.primary', { type: 'button', onclick: save }, isNew ? 'Save workout' : 'Save'),
  ];
  const sheet = openSheet({ title: isNew ? 'Log workout' : 'Edit workout', content: form, footer, cancel: true, changed: isNew ? null : unsaved(() => [values(), note.value, date.value, exId]), onClose: () => keep?.closed() });
  const keep = isNew ? keepDraft('workout', sheet.panel, () => {
    if (!exId && !newEx) return null;
    const v = values(), text = showNote ? note.value.trim() : '';
    if (!newEx && !text && JSON.stringify(v) === base) return null;
    return { exId, newEx, values: v, note: text, weightTouched, flip, units: wu + du, date: date.value, dateSet: !!draft?.dateSet || date.value !== day0 };
  }, { restored: !!draft }) : null;
  if (exId && !draft) requestAnimationFrame(() => fieldsBox.querySelector('input')?.focus());
}
