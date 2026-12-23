// Your data as a file: save a backup, bring one in, and reset everything.
import { h, toast, choose, confirmDialog } from './ui.js';
import { getState, replaceState, exportPayload, validateImport, defaultState, getActiveProfile, finalTarget } from './store.js';
import { ctx } from './ctx.js';
import { todayKey } from './dates.js';
import { afterDataRemoved } from './push.js';
import { externalOpen } from './extGuard.js';
import { isSynced, forgetKept } from './sync.js';

export async function exportData() {
  try {
    const payload = exportPayload();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: `toozdaily-backup-${todayKey()}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast('Backup downloaded', { force: true });
    return true;
  } catch {
    toast('Export failed', { force: true });
    return false;
  }
}

/** A single-profile backup that names its profile (profileId / profile.id) and is this profile's own (or of one combined
 * into it): that id, so "Add" finds its items again instead of adding copies (#151 L4). Else null. */
function ownSingle(raw, T) {
  const id = typeof raw?.profileId === 'string' ? raw.profileId : typeof raw?.profile?.id === 'string' ? raw.profile.id : null;
  return id && /^[A-Za-z0-9_-]{1,40}$/.test(id) && (id === T || finalTarget(id) === T) ? id : null;
}

export async function importFile(input) {
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (file.size > 300 * 1024 * 1024) { toast('That file is too large'); return; }
  try {
    const raw = JSON.parse(await file.text());
    const parsed = validateImport(raw);
    if (parsed.kind === 'multi' && parsed.profiles.length > 1) { toast('This backup holds more than one profile and can’t be imported.', { force: true, duration: 6000 }); return; }
    const counts = (d) => `${d.tasks.length} tasks, ${d.habits.length} habits and ${d.workouts.length} workouts`;
    // #151 one profile per account: an import never creates a profile. It is added to the current profile (combined like
    // profiles are: matched by id, so the same backup twice adds nothing) or replaces its data.
    const profile = getActiveProfile();
    const T = profile.id;
    const list = parsed.kind === 'multi'
      ? parsed.profiles.filter((p) => !p.unreadable).map((p) => ({ pid: p.id, meta: { name: p.name, avatar: p.avatar }, data: p.data }))
      : [{ pid: ownSingle(raw, T) || 'import', meta: { name: 'Imported', avatar: profile.avatar }, data: parsed.data }];
    const unreadable = parsed.kind === 'multi' ? parsed.profiles.filter((p) => p.unreadable).map((p) => p.name) : [];
    if (!list.length) { toast('That backup’s data can’t be read.', { force: true }); return; }
    const total = { tasks: [], habits: [], workouts: [] };
    for (const x of list) { total.tasks.push(...x.data.tasks); total.habits.push(...x.data.habits); total.workouts.push(...x.data.workouts); }
    const names = parsed.kind === 'multi' ? ` (${list.map((x) => x.meta.name).join(', ')})` : '';
    const choice = await choose('Import backup', `This backup has ${counts(total)}${names}. Add it to your data (your settings are kept; what’s already here isn’t added twice), or replace your data.${isSynced(T) ? ' Either way it also changes your account.' : ''}${unreadable.length ? ' Part of the backup can’t be read and is left out.' : ''}`, [
      { value: 'add', label: 'Add to my data', style: 'primary' },
      { value: 'replace', label: 'Replace my data', style: 'danger' },
      { value: null, label: 'Cancel', style: 'ghost' },
    ]);
    if (!choice) return;
    const { planCombine } = await import('./combine.js');
    const cur = getState();
    const stripped = (d) => ({ ...d, settings: { ...d.settings, onboarded: true } });
    let next;
    if (choice === 'add') {
      // Backup profiles in the order of the file; T's own pid (or one combined into T) matches T's items by id.
      // (planCombine maps a profile retired into T exactly as the combine did, so its items are found again.)
      next = planCombine({ target: { pid: T, meta: { name: profile.name, avatar: profile.avatar }, data: cur }, sources: list, settingsFrom: T, notifications: !!cur.settings.notifications, id: 'import', at: 0, targetCategory: false }).data;
    } else {
      const [first, ...rest] = list;
      next = rest.length ? planCombine({ target: { ...first, data: stripped(first.data) }, sources: rest, settingsFrom: first.pid, notifications: !!cur.settings.notifications, id: 'import', at: 0 }).data : stripped(first.data);
      next.settings.notifications = !!cur.settings.notifications;
    }
    next.settings.onboarded = true;
    const snapshot = choice === 'replace' ? JSON.parse(JSON.stringify(cur)) : null; // for Undo
    if (!replaceState(next)) { toast('Go back to your own day to import a backup.', { force: true }); return; }
    forgetKept([T]).catch(() => {});
    if (snapshot) {
      toast('Backup imported. Your earlier data was replaced.', { force: true, duration: 12000, action: 'Undo', onAction: () => {
        if (getActiveProfile().id !== T || !replaceState(snapshot)) { toast('Go back to your own day to undo.', { force: true }); return; } // saving syncs the restore when signed in
        toast('Your earlier data is back', { force: true });
      } });
    } else toast('Backup added');
  } catch (e) {
    toast(e instanceof SyntaxError ? 'That file is not valid JSON' : (e.message || 'Import failed'), { duration: 6000 });
  }
}

export async function resetAll() {
  if (externalOpen()) { toast('Go back to your own day to reset your data.', { force: true }); return; } // another person's profile is open
  const where = isSynced(getActiveProfile().id) ? 'on this device and in your account (every signed-in device)' : 'on this device';
  if (!(await confirmDialog('Reset your data?', `This deletes your tasks, habits, workouts and sleep log ${where}.`, { ok: 'Yes, continue', danger: true }))) return;
  if (!(await confirmDialog('Are you absolutely sure?', 'This cannot be undone. Consider exporting a backup first.', { ok: 'Delete everything', danger: true }))) return;
  const fresh = defaultState();
  fresh.settings = { ...getState().settings, onboarded: true, notifications: false, workoutHabit: [] };
  const pid = getActiveProfile().id;
  // A copy kept from an account (signed out): the reset is local only, so it must never be resumed
  // against its preserved shadow (that would tombstone everything in the account).
  if (!isSynced(pid)) await forgetKept([pid]).catch(() => {});
  if (!replaceState(fresh)) { toast('Go back to your own day to reset your data.', { force: true }); return; } // another person's profile is open
  ctx.setDate(todayKey());
  toast('Your data was reset');
  afterDataRemoved(); // turns closed-app reminders off when nothing needs them any more
}
