// After a sign-in: download, the recovery key step, and adding this device's profiles to the account.
import { addProfile, deleteProfile, getActiveProfile, getProfiles, profileHasContent, readProfileForSync, readProfileState, removePlaceholderProfile, replaceState, switchProfile } from '../store.js';
import { avatarEl } from '../profiles.js';
import { busy } from '../acctUi.js';
import { choose, h, openSheet, toast } from '../ui.js';
import { ctx } from '../ctx.js';
import { exportFiles, reassignProfileFiles } from '../attachments.js';
import { icon } from '../icons.js';
import * as S from '../sync.js';
import { offerPasskey, set_lastPasskeyPrf, shouldOfferPasskey } from './shared.js';
import { createdHook, firstFlow, joinPending, recoveryKeyStep, set_createdHook, set_firstFlow, set_stopFirstWait, stopFirstWait } from './flows.js';

export function afterSignIn({ created, error = null }) {
  // The account must be downloaded completely before this device's profiles can be added to it.
  if (!created && !S.syncState().pulled) { openDownloadFailed(error, () => afterSignIn({ created })); return; }
  const first = firstFlow;
  set_firstFlow(null);
  const hook = createdHook;
  set_createdHook(null);
  const removed = first ? removePlaceholderProfile() : false;
  const before = async () => {
    if (!created) return;
    set_lastPasskeyPrf(false);
    if (S.passkeysSupported()) await offerPasskey();
    if (await S.checkServer()) await recoveryKeyStep();
  };
  const after = async () => { if (!created && (await shouldOfferPasskey())) await offerPasskey(); };
  before().catch(() => {}).then(() => joinPending().catch(() => {})).then(() => {
    if (first && !removed && getProfiles().length <= 1) { after().catch(() => {}).finally(() => { first.onDone({ offerPicker: true }); }); return; } // empty account: tour first
    let advanced = false; // runs once, whether the picker was finished or dismissed
    const then = async () => {
      if (advanced) return;
      advanced = true;
      try { await after(); } catch { /* the offer is optional */ }
      if (first) first.onDone({ offerPicker: false });
      else { ctx.rerender?.(); hook?.(); }
    };
    // The account already has its profile on this device: show it, tidy the device's own profiles (nothing hidden is left).
    if (!created && getProfiles().some((p) => S.isSynced(p.id))) { reconcileDeviceProfiles().catch(reconcileFailed).then(then); return; }
    const candidates = getProfiles().filter((p) => !S.isSynced(p.id) && readProfileForSync(p.id));
    if (!candidates.length) { then(); return; }
    openPicker(candidates, { preselect: created, onDone: then });
  });
}

export const reconcileFailed = () => toast('Couldn’t add this device’s data yet; it’s safe and you’ll be asked again.', { force: true, duration: 7000 });
/**
 * After a sign-in whose account has a profile (one profile per account): switch to it. A device profile without content is
 * dropped silently; one with content gets a choice: add it to the account's profile (default) or remove it from this device.
 */
let reconciling = null;
export function reconcileDeviceProfiles() {
  if (!reconciling) reconciling = reconcileNow().finally(() => { reconciling = null; });
  return reconciling;
}
async function reconcileNow() {
  const mine = getProfiles().find((p) => S.isSynced(p.id));
  if (!mine) return;
  if (getActiveProfile().id !== mine.id) switchProfile(mine.id);
  const keep = [];
  for (const p of getProfiles().filter((x) => x.id !== mine.id && !S.isSynced(x.id))) {
    if (!readProfileState(p.id)) continue; // unreadable: left alone (never deleted without asking)
    if (!profileHasContent(p.id)) deleteProfile(p.id);
    else keep.push(p);
  }
  if (keep.length) await new Promise((resolve) => openMergePicker(mine, keep, resolve));
}

/** Add a device profile's data to the account's profile (the import "Add" planner: nothing is lost, nothing is added twice). */
async function mergeIntoMine(mine, p) {
  const { planCombine } = await import('./combine.js');
  if (getActiveProfile().id !== mine.id) switchProfile(mine.id);
  const cur = readProfileState(mine.id), dev = readProfileState(p.id);
  if (!cur || !dev) return false;
  const next = planCombine({ target: { pid: mine.id, meta: { name: mine.name, avatar: mine.avatar }, data: cur }, sources: [{ pid: p.id, meta: { name: p.name, avatar: p.avatar }, data: dev }], settingsFrom: mine.id, notifications: !!cur.settings.notifications, id: 'import', at: 0, targetCategory: false, sourceCategory: false }).data;
  next.settings.onboarded = true;
  if (!replaceState(next)) return false;
  await reassignProfileFiles(p.id, mine.id).catch(() => {});
  return deleteProfile(p.id);
}

/** Remove a device profile (offering a backup file first); an Undo toast puts it back while the page is open. */
async function removeDeviceProfile(mine, p, again) {
  const dev = readProfileState(p.id);
  if (!dev) return false;
  const pick = await choose(`Remove ${p.name} from this device?`, 'Its data isn’t in your account. Removing it deletes it, and its photos, from this device. The backup file includes the photos.', [
    { value: 'export', label: 'Save a backup file first', style: 'primary' },
    { value: 'go', label: 'Remove', style: 'danger' },
    { value: null, label: 'Cancel', style: 'ghost' },
  ]);
  if (!pick) return false;
  if (pick === 'export') {
    const payload = { app: 'daily-tracker', data: dev };
    try {
      const ids = [...new Set((dev.tasks || []).flatMap((t) => (t.attachments || []).map((a) => a.id)))];
      if (ids.length) payload.attachments = await exportFiles(ids);
    } catch { /* photos that can't be read are left out of the file */ }
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
    const a = h('a', { href: url, download: `daily-tracker-${p.name.replace(/[^\w-]+/g, '-')}.json` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  const snap = { name: p.name, avatar: p.avatar, data: JSON.parse(JSON.stringify(dev)), oldId: p.id };
  if (!deleteProfile(p.id)) return false;
  toast(`Removed ${snap.name} from this device`, { force: true, duration: 15000, action: 'Undo', onAction: async () => {
    const id = addProfile({ name: snap.name, avatar: snap.avatar, data: snap.data });
    if (!id) return;
    await reassignProfileFiles(snap.oldId, id).catch(() => {});
    switchProfile(mine.id);
    again?.();
  } });
  return true;
}

/** Signed in, but the account didn't download completely: say why, offer Retry. */
function openDownloadFailed(error, onPulled) {
  const msg = h('p.set-desc', `Signed in, but your account couldn’t be downloaded to this device: ${error || 'the download didn’t finish'}. This device’s own data can be added to the account once it has downloaded. It keeps trying automatically.`);
  const err = h('p.form-error', { role: 'alert' });
  const btn = h('button.btn.primary', { type: 'button' }, icon('refresh', { size: 16 }), 'Retry');
  let done = false;
  const proceed = () => { if (done) return; done = true; off(); sheet.close(); onPulled(); };
  const off = S.onSyncChange(() => { if (S.syncState().pulled) proceed(); });
  btn.onclick = async () => {
    const r = await busy(btn, 'Downloading…', err, () => S.retryFirstSync());
    if (r?.pulled) proceed();
    else if (r) err.textContent = `Still couldn’t download: ${r.error}`;
  };
  const sheet = openSheet({
    title: 'Download didn’t finish', cls: 'acct',
    content: [msg, err],
    footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Later'), btn],
    onClose: () => {
      off();
      if (done) return;
      if (firstFlow) {
        // First screen still up ("Later"): keep waiting for the automatic retry, then carry on from there.
        stopFirstWait?.();
        const wait = S.onSyncChange(() => { if (S.syncState().pulled) { wait(); set_stopFirstWait(null); onPulled(); } });
        set_stopFirstWait(wait);
        return;
      }
      done = true; ctx.rerender?.();
    },
  });
}

/** The choice for a device profile with content when the account already has its own profile. */
function openMergePicker(mine, rows0, onDone) {
  const rows = rows0.map((p) => {
    const group = 'merge-' + p.id;
    const opt = (value, label, checked) => h('label.check-row.picker-opt', h('input', { type: 'radio', name: group, value, checked }), h('span', label));
    const opts = h('div.picker-opts', { role: 'radiogroup', 'aria-label': `What to do with ${p.name}` }, opt('add', 'Add to my account', true), opt('remove', 'Remove from this device', false));
    return { p, li: h('li.picker-row', h('div.picker-head', avatarEl(p, 32), h('span.picker-name', p.name)), opts), choice: () => opts.querySelector('input:checked')?.value || 'add' };
  });
  const err = h('p.form-error', { role: 'alert' });
  const btn = h('button.btn.primary', { type: 'button' }, 'Done');
  let finished = false;
  btn.onclick = async () => {
    err.textContent = '';
    for (const r of rows) {
      if (r.choice() === 'add') {
        if (!(await mergeIntoMine(mine, r.p))) { err.textContent = 'Couldn’t add that data – this device’s storage may be full. Try again.'; return; }
      }
    }
    finished = true;
    sheet.close();
    const removes = rows.filter((r) => r.choice() === 'remove');
    for (const r of removes) await removeDeviceProfile(mine, r.p, () => reconcileDeviceProfiles().catch(reconcileFailed));
    if (rows.some((r) => r.choice() === 'add')) toast('Added to your account', { force: true });
    onDone?.();
  };
  const sheet = openSheet({
    title: 'Sync this device’s data?', cls: 'acct',
    content: [
      h('p.set-desc', 'This device has data that isn’t in your account. Add it to your account (nothing is lost, and nothing is added twice), or remove it from this device. “Decide later” keeps it safe on this device and asks again next time.'),
      h('ul.picker-list', { role: 'list' }, rows.map((r) => r.li)),
      err,
    ],
    footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Decide later'), btn],
    // Closed: "Decide later". Nothing is merged or removed; the account's data stays active and the sheet comes back at the next start.
    onClose: () => { if (finished) return; finished = true; onDone?.(); },
  });
}

/** For this device's data: Sync to account / Keep on this device only (default). */
export function openPicker(candidates, { preselect, onDone }) {
  // Only reached when the account has no profile yet (otherwise openMergePicker).
  const mode = 'none';
  const rows = candidates.map((p, i) => {
    const group = 'pick-' + p.id;
    const opt = (value, label, checked) => h('label.check-row.picker-opt', h('input', { type: 'radio', name: group, value, checked }), h('span', label));
    const first = !!preselect && (preselect === true ? i === 0 : preselect === p.id);
    const opts = h('div.picker-opts', { role: 'radiogroup', 'aria-label': `What to do with ${p.name}` },
      mode === 'none' ? opt('sync', 'Sync to account', first) : null,
      opt('keep', 'Keep on this device only', !first || mode !== 'none'));
    const li = h('li.picker-row', h('div.picker-head', avatarEl(p, 32), h('span.picker-name', p.name)), opts);
    const choice = () => opts.querySelector('input:checked')?.value || 'keep';
    return { p, choice, li, opts };
  });
  const err = h('p.form-error', { role: 'alert' });
  const btn = h('button.btn.primary', { type: 'button' }, 'Done');
  let finished = false;
  btn.onclick = async () => {
    err.textContent = '';
    const chosen = rows.filter((r) => r.choice() === 'sync');
    if (chosen.length > 1) { err.textContent = 'An account holds one person’s data: choose Sync for just one.'; return; }
    if (chosen.length && !S.canSyncProfiles()) { err.textContent = 'Your account hasn’t finished downloading yet. Try again once it has synced.'; return; }
    if (chosen.length && !(await S.syncProfiles(chosen.map((r) => r.p.id)))) { err.textContent = 'Couldn’t add your data – try again once your account has synced.'; return; }
    finished = true;
    sheet.close();
    if (chosen.length) toast('Your data will sync to your account', { force: true });
    onDone?.();
  };
  const sheet = openSheet({
    title: 'Sync this device’s data?', cls: 'acct',
    content: [
      h('p.set-desc', 'Your account’s data is on this device now. Choose whether to add what this device already had to the account, or keep it on this device only (you can sync it later in Settings › Account).'),
      h('ul.picker-list', { role: 'list' }, rows.map((r) => r.li)),
      err,
    ],
    footer: [h('button.btn.ghost', { type: 'button', onclick: () => sheet.close() }, 'Not now'), btn],
    onClose: () => { if (!finished) onDone?.(); },
  });
}

/** Add a passkey from Settings. When the data key isn't on hand, a secret unlocks it so the passkey can unlock too. */
