// First-run setup (#85): after "Sign in" / "Use without an account" on a fresh install, a short form asks for a few defaults:
// habit reminders, workout settings (#83), week start and appearance. Every step can be skipped; everything stays in Settings.
// Never shown to an existing profile (onboarded or with data), so a sign-in that downloads profiles never sees it.
// Browser automation skips it unless localStorage `dailyTracker:firstRunTest` is set (like the What's new tour), so older suites keep working.
import { h, segmented } from './ui.js';
import { icon } from './icons.js';
import { getState, update } from './store.js';
import { ACCENTS } from './theme.js';
import { QUICK_STRENGTH, strengthSpec, recordPrefs } from './workouts.js';
import { setWeatherOn } from './actions.js';
import { openAddLocation } from './weatherUi.js';
import { refreshWeather, resetRetries } from './weather.js';
import { ensureReminderPermission } from './reminders.js';

const KEY = 'dailyTracker:firstRunTest';
const set = (k, v) => update((s) => { s.settings[k] = v; });
const INTRO = 'These are your preferences: choose how you like things. Nothing is chosen for you; skip a step to keep the usual defaults. You can change all of it later in Settings.';
const DEFAULT_WEEK_START = 0; // Sunday: applied when the week-start step is skipped

/** Is this a profile that has never been set up (no tour done, nothing entered)? */
export function needsFirstSetup() {
  const st = getState();
  return !st.settings.onboarded && !st.tasks.length && !st.habits.length && !st.workouts.length && !Object.keys(st.journal).length;
}
function automationSkips() {
  try { return !!navigator.webdriver && !localStorage.getItem(KEY); } catch { return false; }
}

/** Show the form when it applies, then call `next` (always called exactly once, also when skipped). */
export function runFirstSetup(next) {
  if (!needsFirstSetup() || automationSkips() || document.querySelector('.ob-firstrun')) { next?.(); return; }
  openFirstRunSetup({ onDone: next });
}

export function openFirstRunSetup({ onDone = null } = {}) {
  const behind = [...document.querySelectorAll('body > .app, body > .fab, body > .skip-link, body > #toasts')];
  behind.forEach((el) => el.setAttribute('inert', ''));
  let i = 0;
  const st0 = () => getState().settings;
  // Nothing is shown as selected until the person picks it (#125); a skipped step keeps the defaults (Sunday weeks).
  const picked = new Set();
  const pick = (id, k, v) => { picked.add(id); set(k, v); };

  const steps = [
    { id: 'reminders', title: 'Habit reminders', text: 'For habits with a “complete by” time, get a heads-up before it runs out. You can change or turn it off for each habit.',
      body: () => {
        const cur = st0().habitWarnDefault;
        return [segmented([{ value: 0, label: 'Off' }, { value: 15, label: '15 min' }, { value: 30, label: '30 min' }, { value: 60, label: '1 hour' }],
          picked.has('warn') ? cur : null, (v) => { pick('warn', 'habitWarnDefault', v); if (v > 0) ensureReminderPermission(); }, { label: 'Warn me before the complete-by time' }),
        h('p.set-desc', 'Notifications need your permission; you will be asked when you pick a time.')];
      } },
    { id: 'workouts', title: 'Workouts', text: 'Your units, and which strength bests to track. Cardio distances follow your distance unit; add your own sets × reps, distances and times in Settings › Workouts.',
      body: () => {
        const s = st0();
        const box = h('div.set-checks');
        const draw = () => {
          const p = recordPrefs(getState());
          // The 1-rep max switch, then quick picks for common sets × reps (any sets × reps can be added in Settings).
          const ids = ['1rm', ...QUICK_STRENGTH];
          const chosen = picked.has('strength') ? p.strength : []; // the first tap starts the list from nothing
          box.replaceChildren(...ids.map((id) => { const b = strengthSpec(id); return h('button.set-pick', {
            type: 'button', role: 'checkbox', 'aria-checked': String(chosen.includes(id)), dataset: { best: id },
            onclick: () => { const on = !chosen.includes(id); picked.add('strength'); set('workoutRecords', { ...p, strength: on ? [...chosen, id] : chosen.filter((x) => x !== id) }); draw(); },
          }, h('span.set-box', { 'aria-hidden': 'true' }, chosen.includes(id) ? icon('check', { size: 16 }) : null), h('span.set-text', h('span.set-label', b.label))); }));
        };
        draw();
        return [
          h('div.fr-row', h('span.set-label', 'Weight'), segmented([{ value: 'lb', label: 'lbs' }, { value: 'kg', label: 'kg' }], picked.has('wu') ? s.weightUnit : null, (v) => pick('wu', 'weightUnit', v), { label: 'Weight unit', small: true })),
          h('div.fr-row', h('span.set-label', 'Distance'), segmented([{ value: 'mi', label: 'mi' }, { value: 'km', label: 'km' }], picked.has('du') ? s.distanceUnit : null, (v) => pick('du', 'distanceUnit', v), { label: 'Distance unit', small: true })),
          h('span.set-label', 'Strength bests to track'), box,
          h('p.set-desc', 'Want 3×8 or 4×6? Add your own sets × reps in Settings › Workouts.')];
      } },
    { id: 'weather', title: 'Weather on Today', text: 'Show the forecast under the week strip? You can change this any time in Settings.',
      body: () => {
        const box = h('div.set-checks');
        const draw = () => {
          const w = st0().weather;
          const city = w.locations.find((l) => l.id === w.selected);
          const mode = !picked.has('weather') ? null : !w.on ? 'off' : city ? 'city' : 'current';
          const wpick = (id, label, desc, onclick) => h('button.set-pick', { type: 'button', role: 'radio', 'aria-checked': String(mode === id), dataset: { weather: id }, onclick },
            h('span.set-box.radio', { 'aria-hidden': 'true' }, mode === id ? icon('check', { size: 16 }) : null), h('span.set-text', h('span.set-label', label), desc ? h('span.set-desc', desc) : null));
          box.replaceChildren(
            wpick('off', 'No weather', null, () => { picked.add('weather'); setWeatherOn(false); draw(); }),
            wpick('current', 'My location', 'Your device asks permission first.', () => { picked.add('weather'); setWeatherOn(true, 'current'); resetRetries(); refreshWeather(st0().weather); draw(); }),
            wpick('city', city ? `A city: ${city.name}` : 'Pick a city', 'Search for a city or ZIP code.', () => { openAddLocation({ onPick: () => { picked.add('weather'); setWeatherOn(true); draw(); } }); }));
        };
        draw();
        return [box, h('p.set-desc', 'Rather not share your location? Pick a city instead; the forecast works the same.')];
      } },
    { id: 'week', title: 'Week start', text: 'Which day your weeks begin on (calendars, weekly habits and stats).',
      body: () => [segmented([{ value: 0, label: 'Sunday' }, { value: 1, label: 'Monday' }], picked.has('week') ? st0().weekStart : null, (v) => pick('week', 'weekStart', v), { label: 'Week starts on' })] },
    { id: 'look', title: 'Appearance', text: 'Light or dark, and your accent colour.',
      body: () => [
        segmented([{ value: 'system', label: 'Auto' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }], picked.has('theme') ? st0().theme : null, (v) => pick('theme', 'theme', v), { label: 'Theme' }),
        h('div.swatches', { role: 'radiogroup', 'aria-label': 'Accent color' }, ACCENTS.map((a) => h('button.swatch', {
          type: 'button', role: 'radio', 'aria-checked': String(picked.has('accent') && st0().accent === a.id), 'aria-label': a.name, title: a.name, style: { '--c': a.color },
          onclick: (e) => { pick('accent', 'accent', a.id); e.currentTarget.parentElement.querySelectorAll('.swatch').forEach((x) => x.setAttribute('aria-checked', String(x === e.currentTarget))); },
        })))] },
  ];

  const title = h('h2.ob-title');
  const text = h('p.ob-text');
  const body = h('div.fr-body');
  const dots = h('div.ob-dots', { 'aria-hidden': 'true' }, steps.map(() => h('span.ob-dot')));
  const skipStep = h('button.btn.ghost', { type: 'button', id: 'fr-skip-step', onclick: () => go(i + 1) }, 'Skip');
  const next = h('button.btn.primary', { type: 'button', id: 'fr-next', onclick: () => go(i + 1) }, 'Next');
  const skipAll = h('button.btn.ghost.ob-skip', { type: 'button', id: 'fr-skip-all', onclick: () => finish() }, 'Skip all');
  const root = h('div.onboarding.ob-firstrun', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Set up Daily Tracker' },
    h('div.ob-panel',
      h('div.ob-top', h('span.ob-brand', icon('check', { size: 16 }), 'Set up'), skipAll),
      h('div.fr-main', title, text, body),
      h('div.ob-foot', dots, h('div.fr-foot-btns', skipStep, next))));
  function draw() {
    const s = steps[i];
    title.textContent = s.title; text.textContent = s.text;
    body.replaceChildren(h('p.fr-intro', INTRO), ...s.body());
    [...dots.children].forEach((d, n) => d.setAttribute('aria-selected', String(n === i)));
    next.textContent = i === steps.length - 1 ? 'Done' : 'Next';
    skipStep.hidden = i === steps.length - 1;
    root.dataset.step = s.id;
  }
  function go(n) { if (n >= steps.length) { finish(); return; } i = n; draw(); }
  function finish() {
    if (!picked.has('week')) set('weekStart', DEFAULT_WEEK_START); // skipped (or Skip all): Sunday
    behind.forEach((el) => el.removeAttribute('inert'));
    root.remove(); // at once: the welcome tour refuses to open beside another .onboarding
    onDone?.();
  }
  draw();
  document.body.append(root);
  requestAnimationFrame(() => { root.classList.add('show'); next.focus(); });
  return root;
}
