// Settings › Advanced › Erase this device (#131): wipes everything this app keeps on THIS device and starts like a fresh install.
// Goes: every `dailyTracker:*` localStorage key (profiles, settings, reminders, sync state), every `dailyTracker-*` IndexedDB
// database (photos, sync records and keys, the reminder key), and this device's closed-app reminder registration.
// Stays: the service worker's caches (they hold the app's own files, no data), and the account's data on the server.
// Before it starts other open windows are told (they stop writing at once), and it first checks whether everything is uploaded.
import { h, confirmDialog, choose, toast } from './ui.js';
import { isSignedIn, signOut, checkRemove } from './sync.js';
import { disablePush } from './push.js';
import { freezeStorage } from './store.js';

const DBS = ['dailyTracker-files', 'dailyTracker-sync', 'dailyTracker-push', 'dailyTracker-household', 'dailyTracker-notifs'];
const MARKER = 'dailyTracker:erasing';
const PUSH_KEY = 'dailyTracker:push';

function deleteDb(name) {
  return new Promise((resolve) => {
    let req;
    try { req = indexedDB.deleteDatabase(name); } catch { resolve(false); return; }
    // A connection another part of the app still holds delays it; the reload closes it, and the deletion then goes through.
    const t = setTimeout(() => resolve(false), 2500);
    req.onsuccess = () => { clearTimeout(t); resolve(true); };
    req.onerror = () => { clearTimeout(t); resolve(false); };
    req.onblocked = () => { /* wait for the timeout */ };
  });
}

/** Sign out, unregister reminders, delete all app data on this device, then reload into the first screen. */
export async function eraseThisDevice() {
  try { localStorage.setItem(MARKER, 'start:' + Date.now()); } catch { /* ignore */ }
  freezeStorage(true); // nothing in this window writes erased data back
  if (isSignedIn()) { try { await signOut({ remove: false }); } catch { /* the data is wiped below either way */ } }
  try { await Promise.race([disablePush(), new Promise((r) => setTimeout(r, 6000))]); } catch { /* best effort */ }
  // A reminder-server delete that could not finish (offline) is carried over the wipe so the fresh app completes it.
  let carry = null;
  try { const pd = JSON.parse(localStorage.getItem(PUSH_KEY) || 'null')?.pendingDelete; if (pd) carry = { pendingDelete: pd }; } catch { /* ignore */ }
  let names = [...DBS];
  try { const all = await indexedDB.databases?.(); if (all) names = [...new Set([...names, ...all.map((d) => d.name).filter((n) => /^dailyTracker/.test(n || ''))])]; } catch { /* use the fixed list */ }
  await Promise.all(names.map(deleteDb));
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith('dailyTracker') && k !== MARKER) localStorage.removeItem(k);
    if (carry) localStorage.setItem(PUSH_KEY, JSON.stringify(carry));
    sessionStorage.clear();
    localStorage.setItem(MARKER, 'done'); // other windows reload; the fresh app removes the marker a moment later
  } catch { /* ignore */ }
  location.hash = '';
  location.reload();
}

/** What is known about the account's copy: { ok } (everything uploaded), { text } (what isn't / why it can't be told), or null (not signed in). */
async function accountStatus() {
  if (!isSignedIn()) return null;
  toast('Checking that everything is uploaded…', { force: true });
  const why = await checkRemove().catch(() => 'This device couldn’t check what is uploaded (are you offline?).');
  if (why === null) return { ok: true };
  return { text: typeof why === 'string' ? why : `${why.text} (photos only on this device)` };
}

/** The two-step confirm (with an Export backup offer first). `exportData` downloads the backup and resolves true when it worked. */
export async function openEraseDevice({ exportData }) {
  const acct = await accountStatus();
  const lossNote = acct?.text ? ` Not everything is in your account: ${acct.text} Erasing now would lose what isn’t uploaded, so export a backup first.` : '';
  const first = await choose('Erase this device?',
    `This deletes everything the app keeps on this phone or browser: all your tasks, habits, workouts and journal, photos, settings and reminders. Export a backup first if you might want it back.${lossNote}`, [
      { value: 'export', label: 'Export a backup first', style: 'primary' },
      { value: 'go', label: 'Continue without a backup', style: 'danger' },
      { value: null, label: 'Cancel', style: 'ghost' },
    ]);
  if (!first) return;
  if (first === 'export') {
    if (!(await exportData())) return; // no backup was made: stop
    const saved = await choose('Did the backup save?', 'Check your downloads for the backup file before erasing: the app can’t tell whether it was kept.', [
      { value: true, label: 'Yes, continue', style: 'primary' },
      { value: false, label: 'No, stop', style: 'ghost' },
    ]);
    if (!saved) return;
  }
  const keep = acct?.ok ? ' Everything in your account is uploaded and stays on the server; data that is only on this device is gone for good.'
    : acct ? ' What isn’t uploaded to your account is gone for good.'
      : ' Data on this device that isn’t in an account is gone for good.';
  if (!(await confirmDialog('Are you absolutely sure?',
    `All your data, photos, settings and reminders on this device are erased and the app starts like a fresh install. This can’t be undone.${keep}${acct ? ' You are signed out first.' : ''}`,
    { ok: 'Erase this device', danger: true }))) return;
  toast('Erasing…', { force: true });
  await eraseThisDevice();
}
