// Settings › Advanced › Erase this device (#131): wipes everything this app keeps on THIS device and starts like a fresh install.
// Goes: every `dailyTracker:*` localStorage key (profiles, settings, reminders, sync state), every `dailyTracker-*` IndexedDB
// database (photos, sync records and keys, the reminder key), and this device's closed-app reminder registration (best effort).
// Stays: the service worker's caches (they hold the app's own files, no data), and the account's data on the server.
import { h, confirmDialog, choose, toast } from './ui.js';
import { isSignedIn, signOut } from './sync.js';
import { disablePush } from './push.js';

const DBS = ['dailyTracker-files', 'dailyTracker-sync', 'dailyTracker-push'];

function deleteDb(name) {
  return new Promise((resolve) => {
    let req;
    try { req = indexedDB.deleteDatabase(name); } catch { resolve(false); return; }
    // A connection another part of the app still holds delays it; the reload closes it, and the deletion then goes through.
    const t = setTimeout(() => resolve(false), 2000);
    req.onsuccess = () => { clearTimeout(t); resolve(true); };
    req.onerror = () => { clearTimeout(t); resolve(false); };
    req.onblocked = () => { /* wait for the timeout */ };
  });
}

/** Sign out, unregister reminders, delete all app data on this device, then reload into the first screen. */
export async function eraseThisDevice() {
  if (isSignedIn()) { try { await signOut({ remove: false }); } catch { /* the data is wiped below either way */ } }
  try { await Promise.race([disablePush(), new Promise((r) => setTimeout(r, 6000))]); } catch { /* best effort: offline keeps the server copy until it is cleaned up */ }
  let names = [...DBS];
  try { const all = await indexedDB.databases?.(); if (all) names = [...new Set([...names, ...all.map((d) => d.name).filter((n) => /^dailyTracker/.test(n || ''))])]; } catch { /* use the fixed list */ }
  await Promise.all(names.map(deleteDb));
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith('dailyTracker')) localStorage.removeItem(k);
    sessionStorage.clear();
  } catch { /* ignore */ }
  location.hash = '';
  location.reload();
}

/** The two-step confirm (with an Export backup offer first). `exportData` downloads the backup and resolves true when it worked. */
export async function openEraseDevice({ exportData }) {
  const first = await choose('Erase this device?',
    'This deletes everything the app keeps on this phone or browser: all profiles, their tasks, habits, workouts and journal, photos, settings and reminders. Export a backup first if you might want it back.', [
      { value: 'export', label: 'Export a backup first', style: 'primary' },
      { value: 'go', label: 'Continue without a backup', style: 'danger' },
      { value: null, label: 'Cancel', style: 'ghost' },
    ]);
  if (!first) return;
  if (first === 'export') {
    const ok = await exportData();
    if (!ok) return; // no backup was made: stop
  }
  const signed = isSignedIn();
  if (!(await confirmDialog('Are you absolutely sure?',
    `All profiles, photos, settings and reminders on this device are erased and the app starts like a fresh install. This can’t be undone.${signed ? ' You are signed out first; your account and its data stay on the server.' : ''}`,
    { ok: 'Erase this device', danger: true }))) return;
  toast('Erasing…', { force: true });
  await eraseThisDevice();
}
