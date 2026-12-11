// How long the opening check (js/freshGate.js) takes on this device, so Mick can decide whether it needs speeding up.
import { h } from './ui.js';

const KEY = 'dailyTracker:gateTimes';
const KEEP = 50;

export function readGateTimes() {
  try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}

/** `why`: ok | failed | timeout | offline | hidden. */
export function recordGateTime(ms, why) {
  const list = readGateTimes();
  list.push({ at: Date.now(), ms: Math.max(0, Math.round(ms)), why });
  try { localStorage.setItem(KEY, JSON.stringify(list.slice(-KEEP))); } catch { /* storage full: timings are optional */ }
}

const secs = (ms) => (ms / 1000).toFixed(1) + ' s';

export function gateSummary(list = readGateTimes()) {
  const done = list.filter((x) => x.why === 'ok').map((x) => x.ms).sort((a, b) => a - b);
  if (!done.length) return 'No checks timed yet. Each time the app opens and gets the latest changes, it notes how long that took.';
  const mid = done[Math.floor((done.length - 1) / 2)];
  const slow = list.filter((x) => x.why === 'timeout').length;
  const failed = list.filter((x) => x.why === 'failed').length;
  const extra = [slow ? `${slow} took over 8 s` : '', failed ? `${failed} couldn’t connect` : ''].filter(Boolean).join(', ');
  return `Last ${list.length} opens: usually ${secs(mid)}, slowest ${secs(done[done.length - 1])}.${extra ? ' ' + extra[0].toUpperCase() + extra.slice(1) + '.' : ''}`;
}

export const gateTimesNote = () => h('p.set-desc.pad', { id: 'gate-times' }, gateSummary());
