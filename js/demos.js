// The pages of the What's new viewer (js/whatsNew.js): what Tooz does on the practice copy of the app (demo.html) for a release item
// with `demo: '<id>'`. Each page has:
//   setup(api)  optional: skip the boring part (go to a screen, open a sheet, scroll the target into view). `api` is the copy's `window.__demo`.
//   steps(api)  Tooz tour steps. They are REAL actions on the copy (Tooz runs in act mode: his taps, holds and swipes are real input),
//               so use the real flow for the key action of the page and keep `say` lines short, in the app's voice.
// Selectors are the app's own (ids/classes of the real controls; the sample data's ids start with `dm-`, see js/demoData.js).
// Nothing here may reach the person's real data: the copy has its own in-memory storage (js/demo-boot.js).

const row = (id) => `#main li[data-id="${id}"]`;
/** Scroll an element of the copy to the middle of its screen (Tooz acts on what is visible). */
const show = (api, sel) => { api.doc().querySelector(sel)?.scrollIntoView({ block: 'center' }); };

/** In Tooz's calm mode (reduced motion) nothing is really tapped, so a step whose target only exists after an earlier real tap is just said. */
const calm = (api) => { try { return api.win().matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };
const after = (api, steps) => steps.map((st) => (calm(api) ? (st.say ? { say: st.say } : null) : st)).filter(Boolean);

export const DEMOS = {
  // 1.28.0: what this is
  intro: {
    key: 'intro', title: 'What’s new, shown for real', kind: 'change',
    text: 'Tooz now acts each new thing out on a practice copy of the app. His taps and swipes really work, but nothing of yours changes.',
    setup: (api) => api.go('today'),
    steps: (api) => {
      const w = api.win();
      return [
        { do: 'enter', variant: 'parachute', target: '.fab', where: 'left' },
        { say: 'Hi, I’m <b>Tooz</b>! This is a <b>practice copy</b> of the app.' },
        { do: 'tap', variant: 'poke', target: '.nav-item[data-tab="habits"]', say: 'My taps really work here…' },
        { do: 'tap', variant: 'poke', target: '.nav-item[data-tab="today"]' },
        { say: '…but nothing of yours changes.' },
        { do: 'point', variant: 'paw', target: { x: w.innerWidth / 2, y: w.innerHeight - 4 }, say: 'Tap <b>Next</b> or swipe for the next feature.' },
        { do: 'exit', variant: 'walkOff' },
      ];
    },
  },

  // 1.22: swipe a row
  swipe: {
    key: 'swipe', title: 'Swipe a row', kind: 'recap',
    text: 'Swipe a task or habit sideways to find its buttons, like Complete and Details. You choose them in Settings.',
    setup: async (api) => { await api.go('today'); show(api, row('dm-sam')); },
    steps: (api) => [
      { do: 'enter', variant: 'walkIn', target: row('dm-sam'), where: 'left' },
      { do: 'swipe', variant: 'chain', target: row('dm-sam'), dir: 'left', say: 'Swipe a row <b>left</b>…' },
      ...after(api, [{ do: 'tap', variant: 'poke', target: `${row('dm-sam')} .sw-btn.sw-complete`, say: '…then tap <b>Complete</b>.' }]),
      { do: 'reveal', variant: 'stepAside', target: row('dm-bill'), say: 'Done! It moved out of the list.' },
      { do: 'exit', variant: 'walkOff' },
    ],
  },

  // 1.20: press and hold a counted habit
  hold: {
    key: 'hold', title: 'Counted habits: press and hold', kind: 'recap',
    text: 'Press and hold a counted habit, like Water, for a small pad with − and +. Handy for logging several at once.',
    setup: async (api) => { await api.go('today'); show(api, `${row('dm-water')} .habit-count`); },
    steps: (api) => [
      { do: 'enter', variant: 'walkIn', target: `${row('dm-water')} .habit-count`, where: 'left' },
      { do: 'longPress', variant: 'press', target: `${row('dm-water')} .habit-count`, ms: 1000, say: 'Press and <b>hold</b> a counted habit…' },
      ...after(api, [
        { do: 'tap', variant: 'poke', target: '.counter-pad .cp-plus', say: '…then tap <b>+</b>.' },
        { do: 'tap', variant: 'poke', target: '.counter-pad .cp-plus' },
        { do: 'tap', variant: 'poke', target: '.counter-pad .cp-plus' },
        { do: 'tap', variant: 'poke', target: '.counter-pad .cp-done', say: 'Tap <b>Done</b> when you’re finished.' },
      ]),
      { do: 'exit', variant: 'walkOff' },
    ],
  },

  // 1.21: Missed and completed
  missed: {
    key: 'missed', title: 'Missed and completed', kind: 'recap',
    text: 'Finished and missed items move into one tidy section on Today, so what is left is what is still to do.',
    setup: async (api) => { await api.go('today'); show(api, row('dm-bill')); },
    steps: (api) => [
      { do: 'enter', variant: 'walkIn', target: `${row('dm-bill')} .habit-check`, where: 'left' },
      { do: 'tap', variant: 'poke', target: `${row('dm-bill')} .habit-check`, say: 'Tap the circle to complete a task…' },
      { before: () => show(api, '#mc-toggle'), do: 'tap', variant: 'poke', target: '#mc-toggle', say: '…it moves into <b>Missed and completed</b>.' },
      { before: () => show(api, '#mc-list li.task[data-id="dm-bill"]'), do: 'point', variant: 'paw', target: '#mc-list li.task[data-id="dm-bill"]', say: 'Here it is, with the time you finished.' },
      { do: 'exit', variant: 'walkOff' },
    ],
  },

  // 1.24 / 1.25: Bible reading plans
  bible: {
    key: 'bible', title: 'Bible reading plans', kind: 'recap',
    text: 'Give a habit like Bible reading a plan such as M’Cheyne. Tick each chapter as you read it and see how many days ahead or behind you are.',
    setup: async (api) => { await api.go('today'); show(api, `${row('dm-bible')} .bible-btn`); },
    steps: (api) => [
      { do: 'enter', variant: 'walkIn', target: `${row('dm-bible')} .bible-btn`, where: 'left' },
      { do: 'tap', variant: 'poke', target: `${row('dm-bible')} .bible-btn`, say: 'Tap <b>Plan</b> to see today’s readings.' },
      ...after(api, [
        { do: 'point', variant: 'paw', target: '.bible-readings', say: 'Four readings today, one row for each chapter.' },
        { do: 'tap', variant: 'poke', target: '.bible-readings li[data-idx="0"] .habit-check', say: 'Tick each one as you read it.' },
        { do: 'tap', variant: 'poke', target: '#bible-done', say: 'Your plan keeps count of days ahead or behind.' },
      ]),
      { do: 'exit', variant: 'walkOff' },
    ],
  },

  // 1.24: sleep tracking
  sleep: {
    key: 'sleep', title: 'Sleep tracking', kind: 'recap',
    text: 'Turn it on in Settings and the app asks “How did you sleep?” each morning. Journal Stats shows your last 14 days.',
    setup: async (api) => { await api.go('journal'); (await api.use('sleep.js')).openSleepCheckin(); await new Promise((r) => setTimeout(r, 500)); },
    steps: () => [
      { do: 'enter', variant: 'walkIn', target: '.sleep-rates', where: 'left' },
      { do: 'point', variant: 'paw', target: '.sleep-rates', say: 'Each morning the app asks <b>how you slept</b>.' },
      { do: 'tap', variant: 'poke', target: '.sleep-rate[data-rating="4"]', say: 'Tap a number, like <b>4 Good</b>.' },
      { do: 'tap', variant: 'poke', target: '#sleep-save', say: 'Then <b>Save</b>.' },
      { do: 'exit', variant: 'walkOff' },
    ],
  },
};

/** The What's new pages as a list: { key, title, text, kind, setup(api), steps(api) }. */
export const DEMO_PAGES = Object.values(DEMOS);

// The welcome tour (js/onboarding.js): its texts live there; these are what Tooz does behind them.
export const WELCOME = {
  welcomePlan: {
    key: 'welcomePlan',
    setup: (api) => api.go('today'),
    steps: (api) => {
      const gym = { do: 'point', variant: 'paw', say: 'It lands at <b>6 PM</b>.' };
      gym.before = () => {
        const el = [...api.doc().querySelectorAll('#main li.task')].find((li) => /Gym/.test(li.textContent));
        el?.scrollIntoView({ block: 'center' });
        gym.target = el || '.fab';
      };
      return [
        { do: 'enter', variant: 'walkIn', target: '.fab', where: 'left' },
        { do: 'tap', variant: 'poke', target: '.fab', say: 'Tap <b>+</b> and just type…' },
        ...after(api, [
          { do: 'type', variant: 'paws', target: '.qa-input', text: 'Gym 6pm' },
          { do: 'tap', variant: 'poke', target: '.qa-form .btn.primary', say: '…then <b>Add task</b>.' },
          gym,
        ]),
        { do: 'exit', variant: 'walkOff' },
      ];
    },
  },
  welcomeHabits: {
    key: 'welcomeHabits',
    setup: async (api) => { await api.go('today'); show(api, row('dm-stretch')); },
    steps: () => [
      { do: 'enter', variant: 'walkIn', target: `${row('dm-stretch')} .habit-check`, where: 'left' },
      { do: 'tap', variant: 'poke', target: `${row('dm-stretch')} .habit-check`, say: 'One tap checks a habit off.' },
      { do: 'tap', variant: 'poke', target: `${row('dm-water')} .habit-count`, say: 'Counted goals, like water, add one each tap.' },
      { do: 'exit', variant: 'walkOff' },
    ],
  },
  welcomeDevice: {
    key: 'welcomeDevice',
    setup: (api) => api.go('today'),
    steps: () => [
      { do: 'enter', variant: 'walkIn', target: '.fab', where: 'left' },
      { do: 'wave', say: 'It all stays on <b>your phone</b>. See you inside!' },
      { do: 'exit', variant: 'walkOff' },
    ],
  },
};
Object.assign(DEMOS, WELCOME);
