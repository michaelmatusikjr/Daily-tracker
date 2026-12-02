// Sample data for the demo copy (demo.html, see js/demo.js): a believable profile "Alex" with a few tasks, habits, a journal
// entry, a workout and sleep tracking, all dated relative to today. It is written into the demo's in-memory storage only,
// in the same format the app itself saves, so the real app code loads it like any other profile.
import { todayKey, addDays } from './dates.js';
import { readingsOf } from './bibleLogic.js';

export const DEMO_PROFILE_ID = 'demo-alex';

/** Fill `storage` (an in-memory Storage-like object) with the sample profile. */
/** `look` (optional): { theme, accent, custom } from the address, so the copy looks like the person's own app (validated when the app loads it). */
export function seedDemo(storage, look = {}) {
  const today = todayKey();
  const now = Date.now();
  const day = (n) => addDays(today, n);
  const at = (k, hh, mm = 0) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d, hh, mm).getTime(); };
  let order = 0;
  const task = (id, title, o = {}) => ({
    id, title, notes: '', date: today, time: null, duration: null, priority: 0, category: null, reminder: null, reminderAt: null,
    recur: { type: 'none', days: [], interval: 2 }, done: false, doneDates: {}, exceptions: [], order: order++, createdAt: now - 86400000 * 3, ...o,
  });
  const tasks = [
    task('dm-report', 'Send the report', { done: true, completedAt: now - 2 * 3600000, category: 'work' }),
    task('dm-dentist', 'Call the dentist', { time: '17:30', duration: 15, category: 'personal' }),
    task('dm-sam', 'Reply to Sam', { category: 'personal' }),
    task('dm-bill', 'Pay the water bill', { category: 'errands' }),
    task('dm-groceries', 'Pick up groceries', { category: 'errands' }),
    task('dm-books', 'Return library books', { date: day(-2), category: 'errands' }),
    task('dm-landlord', 'Email the landlord', { date: day(-1), category: 'personal' }),
  ];

  const habit = (id, name, emoji, color, o = {}) => ({
    id, name, emoji, color, schedule: { type: 'daily', days: [] }, goal: { type: 'check', target: 1, unit: '' }, reminder: null, target: null,
    archived: false, order: order++, createdAt: day(-20), ...o,
  });
  const bibleStart = day(-9); // today is plan day 10
  const habits = [
    habit('dm-stretch', 'Stretch', '🧘', '#10b981'),
    habit('dm-water', 'Water', '💧', '#0ea5e9', { goal: { type: 'count', target: 8, unit: 'glasses' } }),
    habit('dm-bible', 'Bible reading', '📖', '#f59e0b', { createdAt: bibleStart, bible: { plan: 'mcheyne', run: 'r0', start: bibleStart, mode: 'plan' } }),
  ];
  const logs = { 'dm-stretch': {}, 'dm-water': { [today]: 3 }, 'dm-bible': {} };
  for (let n = 1; n <= 6; n++) logs['dm-stretch'][day(-n)] = 1;
  for (let n = 1; n <= 5; n++) logs['dm-water'][day(-n)] = 8;
  const bible = { 'dm-bible': {} };
  for (let n = 1; n <= 9; n++) { bible['dm-bible'][n] = readingsOf('mcheyne', n).map(() => day(n - 10)); logs['dm-bible'][day(n - 10)] = 1; } // a finished plan day checks the habit that day

  const sleep = {};
  [[1, 4, '23:10', '06:50', 1], [2, 3, '23:40', '06:30', 2], [3, 5, '22:50', '06:40', 0], [4, 4, '23:20', '06:45', 1], [5, 2, '00:10', '06:40', 3]]
    .forEach(([n, rating, asleep, woke, wakeups]) => { sleep[day(-n)] = { rating, asleep, woke, wakeups }; });

  const data = {
    version: 13,
    settings: {
      theme: ['light', 'dark'].includes(look.theme) ? look.theme : 'system', accent: typeof look.accent === 'string' ? look.accent : 'indigo',
      ...(typeof look.custom === 'string' ? { accentCustom: look.custom } : {}), weekStart: 0, timeFormat: '12', notifications: false, onboarded: true, weightUnit: 'lb', distanceUnit: 'mi',
      sleep: { on: true, askTime: '06:00', sleepReminder: { on: false, time: '07:30' }, journalReminder: { on: false, time: '21:00' } },
    },
    tasks, habits, logs, bible, sleep,
    journal: { [day(-1)]: { note: 'A quiet day. Finished the report early and went for a long walk after dinner.', updatedAt: at(day(-1), 21) } },
    exercises: [{ id: 'dm-squat', name: 'Squat', type: 'strength', archived: false, createdAt: now - 86400000 * 9 }],
    workouts: [{ id: 'dm-w1', date: day(-1), exerciseId: 'dm-squat', weightUnit: 'lb', time: null, distance: null, distanceUnit: 'mi', note: '',
      lines: [{ weight: 135, sets: 3, reps: 5 }], createdAt: at(day(-1), 18) }],
  };
  storage.setItem('dailyTracker:data:' + DEMO_PROFILE_ID, JSON.stringify(data));
  storage.setItem('dailyTracker:tips', JSON.stringify({ settingsMoved: true, itemMenu: true })); // the one-time tips are not part of the demo
  storage.setItem('dailyTracker:profiles', JSON.stringify({
    version: 1, activeId: DEMO_PROFILE_ID, deleted: [], migratedLegacy: null,
    profiles: [{ id: DEMO_PROFILE_ID, name: 'Alex', avatar: { type: 'emoji', emoji: '🙂', color: '#6366f1' }, updatedAt: 1 }],
  }));
}
