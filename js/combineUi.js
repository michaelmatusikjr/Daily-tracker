// One profile per account (#151): the Combine card on Today, the guided sheet (1 backup, 2 settings, 3 preview, 4 combine,
// then Undo), the "Combine profiles" rows (profile menu, Settings) and Settings › Storage › "Save the backup from before
// combining". The logic is js/combine.js (SYNC.md › One profile per account).
import { h, openSheet, toast } from './ui.js';
import { icon } from './icons.js';
import { getProfiles, getActiveProfile } from './store.js';
import * as CB from './combine.js';
import { syncState, onSyncChange, isSynced, hasAccount } from './sync.js';
import { avatarEl } from './profiles.js';
import { ctx } from './ctx.js';

const CARD_KEY = 'dailyTracker:combineCard';
const SNOOZE_MS = 7 * 86400000;

/** Profiles a combine would offer by default: the synced ones when signed in (device-only ones unchecked), else all. */
function liveCount() {
  const s = syncState();
  if (s.accountId) return getProfiles().filter((p) => (s.synced || []).includes(p.id)).length;
  return getProfiles().length;
}
/** Show the "Combine profiles" row (menu, Settings) at all: two or more own profiles on this device. */
export const canOfferCombine = () => getProfiles().length >= 2;

/** The one-time card at the top of Today, or null. */
export function combineCard() {
  if (liveCount() < 2) return null;
  let until = 0;
  try { until = Number(localStorage.getItem(CARD_KEY)) || 0; } catch { /* ignore */ }
  if (until > Date.now()) return null;
  const card = h('section.card.combine-card', { 'aria-label': 'Combine your profiles' },
    h('div.combine-card-text',
      h('strong', 'Combine your profiles'),
      h('p.set-desc', 'Profiles are becoming one: your tasks, habits and workouts go into one profile, and each old profile becomes a category so nothing gets mixed.')),
    h('div.set-actions',
      h('button.btn.ghost.small', { type: 'button', onclick: () => { try { localStorage.setItem(CARD_KEY, String(Date.now() + SNOOZE_MS)); } catch { /* ignore */ } card.remove(); } }, 'Later'),
      h('button.btn.primary.small', { type: 'button', id: 'combine-card-go', onclick: () => openCombineSheet() }, 'Combine…')));
  return card;
}

/** "Combine profiles" button for Settings (profile section). */
export function combineRow() {
  if (!canOfferCombine()) return null;
  return h('div.set-actions.pad', h('button.btn.secondary.small', { type: 'button', id: 'prof-combine', onclick: () => openCombineSheet() }, icon('user', { size: 16 }), 'Combine profiles'));
}

/** Settings › Storage: the copy from before combining (30 days). */
export function snapshotRow() {
  const slot = h('div.combine-snap');
  CB.latestSnapshot().then((snap) => {
    if (!snap) return;
    const d = new Date(snap.at);
    slot.replaceChildren(h('div.set-row.col',
      h('span.set-desc', `Your profiles were combined on ${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}. The copy from before is kept on this device for 30 days.`),
      h('div.set-actions', h('button.btn.secondary.small', { type: 'button', id: 'combine-snap-save', onclick: () => saveSnapshot(snap) }, icon('download', { size: 16 }), 'Save the backup from before combining'))));
  }).catch(() => {});
  return slot;
}
function saveSnapshot(snap) {
  const blob = new Blob([JSON.stringify(CB.snapshotBackup(snap), null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const d = new Date(snap.at);
  const pad = (n) => String(n).padStart(2, '0');
  const a = h('a', { href: url, download: `daily-tracker-before-combining-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.json` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  toast('Backup downloaded', { force: true });
}

// ---------- the sheet ----------
export function openCombineSheet(preset = null) {
  const check0 = CB.combineCheck();
  const profiles = check0.profiles;
  const anySynced = profiles.some((p) => p.synced);
  // Checked by default: every profile (signed out), every synced one (signed in). Kept copies can't be combined signed out.
  const chosen = new Set(preset?.include || profiles.filter((p) => (anySynced ? p.synced : !p.kept)).map((p) => p.id));
  let settingsFrom = preset?.settingsFrom || (chosen.has(getActiveProfile()?.id) ? getActiveProfile().id : [...chosen][0]);
  let step = 1, backedUp = false, busy = false;
  const body = h('div.combine-body');
  const foot = h('div.combine-foot.sheet-actions');
  const err = h('p.form-error', { role: 'alert' });
  const stepLine = () => h('p.muted.small.combine-step', `Step ${step} of 4`);
  const btn = (label, cls, onclick, attrs = {}) => h(`button.btn.${cls}`, { type: 'button', onclick, ...attrs }, label);

  function render() {
    err.textContent = '';
    if (step === 1) {
      const save = btn(backedUp ? 'Saved' : 'Save a backup', backedUp ? 'secondary' : 'primary', async () => {
        save.disabled = true;
        const { exportData } = await import('./views/settings.js');
        const ok = await exportData(true);
        save.disabled = false;
        if (ok) { backedUp = true; render(); } else err.textContent = 'The backup couldn’t be saved. Try again.';
      }, { id: 'combine-backup' });
      body.replaceChildren(stepLine(), h('h3.combine-h', 'First, a backup'),
        h('p.set-desc', 'Your profiles become one. Before anything changes, save a backup file of everything on this device (all profiles and photos). Keep it until you’re happy with the result.'),
        h('div.set-actions', save), err);
      foot.replaceChildren(btn('Cancel', 'ghost', () => sheet.close()), btn('Next', 'primary', () => { step = 2; render(); }, { id: 'combine-next', disabled: !backedUp || null }));
      return;
    }
    if (step === 2) {
      const rows = profiles.map((p) => {
        const box = h('input', { type: 'checkbox', checked: chosen.has(p.id), disabled: (!p.readable || (p.kept && !anySynced)) || null, 'data-pid': p.id,
          onchange: () => { if (box.checked) chosen.add(p.id); else chosen.delete(p.id); if (!chosen.has(settingsFrom)) settingsFrom = [...chosen][0]; render(); } });
        const radio = h('input', { type: 'radio', name: 'combine-settings', value: p.id, checked: p.id === settingsFrom, disabled: !chosen.has(p.id) || null, 'aria-label': `Keep the settings of ${p.name}`, onchange: () => { settingsFrom = p.id; } });
        const notes = [];
        if (anySynced && !p.synced) notes.push('On this device only. Combining adds it to your account, so household owners can see it too. Left out, it stays as it is.');
        if (p.kept && !anySynced) notes.push('Kept from your account: sign in to combine it.');
        if (!p.readable) notes.push('Can’t be read on this device.');
        return h('li.combine-row', h('label.check-row', box, avatarEl(p, 28), h('span', p.name)),
          h('label.combine-keep', radio, h('span.small', 'Keep its settings')),
          notes.length ? h('p.field-hint', notes.join(' ')) : null);
      });
      body.replaceChildren(stepLine(), h('h3.combine-h', 'Which profiles, and whose settings?'),
        h('ul.combine-list', { role: 'list' }, rows),
        h('p.set-desc', 'Tasks and habits without a category get one named after their profile (Work, Home …). The combined profile gets the name, picture and settings of the one you keep the settings of; you can change them afterwards.'), err);
      const ok = chosen.size >= 2;
      foot.replaceChildren(btn('Back', 'ghost', () => { step = 1; render(); }), btn('Next', 'primary', () => { step = 3; render(); }, { id: 'combine-next', disabled: !ok || null }));
      return;
    }
    if (step === 3) {
      const include = profiles.map((p) => p.id).filter((id) => chosen.has(id));
      let plan;
      try { plan = CB.previewCombine({ include, settingsFrom }); } catch (e) { err.textContent = 'Couldn’t prepare the preview: ' + (e?.message || e); body.replaceChildren(err); return; }
      const sm = plan.summary;
      const keep = profiles.find((p) => p.id === settingsFrom);
      const lines = sm.profiles.map((x) => h('li', h('strong', x.name), ` · ${x.tasks} task${x.tasks === 1 ? '' : 's'}, ${x.habits} habit${x.habits === 1 ? '' : 's'}, ${x.workouts} workout${x.workouts === 1 ? '' : 's'}, ${x.journal} journal day${x.journal === 1 ? '' : 's'}`,
        x.category ? h('span.muted', ` → category “${x.category}”`) : null));
      const extra = [];
      if (sm.journalShared) extra.push(`${sm.journalShared} journal day${sm.journalShared === 1 ? ' is' : 's are'} in more than one profile: their notes are put together.`);
      if (sm.sleepShared) extra.push(`${sm.sleepShared} night${sm.sleepShared === 1 ? '' : 's'} of sleep ${sm.sleepShared === 1 ? 'was' : 'were'} logged in two profiles: ${keep?.name}’s is kept, the other one is added to that day’s journal.`);
      if (sm.renamed.length) extra.push(`Exercises renamed: ${sm.renamed.map((r) => r.to).join(', ')}.`);
      if (sm.linksDropped.length) extra.push(`${sm.linksDropped.join(', ')}’s workout → habit link isn’t kept.`);
      if (sm.settingsDropped.length) extra.push(`Settings from ${sm.settingsDropped.join(' and ')} aren’t kept (theme, weather cities, swipe actions …).`);
      if (anySynced && profiles.some((p) => chosen.has(p.id) && !p.synced) && syncState().hh) extra.push('The owners of your household will see everything in the combined profile.');
      const check = CB.combineCheck(include);
      body.replaceChildren(stepLine(), h('h3.combine-h', `Everything goes into ${keep?.name}`),
        h('ul.combine-preview', { role: 'list' }, lines),
        extra.length ? h('ul.combine-notes', { role: 'list' }, extra.map((t) => h('li', t))) : null,
        check.ok ? null : h('p.form-error', check.reason), err);
      foot.replaceChildren(btn('Back', 'ghost', () => { step = 2; render(); }), btn('Next', 'primary', () => { step = 4; render(); }, { id: 'combine-next', disabled: !check.ok || null }));
      return;
    }
    if (step === 4) {
      const include = profiles.map((p) => p.id).filter((id) => chosen.has(id));
      const keep = profiles.find((p) => p.id === settingsFrom);
      const go = btn('Combine', 'primary', async () => {
        if (busy) return;
        busy = true; go.disabled = true; go.textContent = 'Combining…';
        const res = await CB.startCombine({ include, settingsFrom });
        busy = false;
        if (!res.ok) { go.disabled = false; go.textContent = 'Combine'; err.textContent = res.reason || 'That didn’t work.'; if (res.changed) { step = 3; render(); err.textContent = res.reason; } return; }
        step = 5; render();
        const name = getActiveProfile()?.name || '';
        toast(`Combined into ${name}`, { action: 'Undo', onAction: () => doUndo(), duration: 10000, force: true });
      }, { id: 'combine-go' });
      body.replaceChildren(stepLine(), h('h3.combine-h', 'Ready?'),
        h('p.set-desc', `${include.length} profiles become one: ${keep?.name}. You can undo this for 10 minutes.`), err);
      foot.replaceChildren(btn('Back', 'ghost', () => { step = 3; render(); }), go);
      return;
    }
    // Done
    const name = getActiveProfile()?.name || '';
    const undo = btn('Undo', 'secondary', () => doUndo(), { id: 'combine-undo' });
    body.replaceChildren(h('h3.combine-h', `Combined into ${name}.`),
      h('p.set-desc', 'Each old profile’s tasks and habits now have a category named after it. Your backup file and Settings › Your data › “Save the backup from before combining” (30 days) keep the old profiles.'), err);
    foot.replaceChildren(undo, btn('Done', 'primary', () => sheet.close(), { id: 'combine-done' }));
  }
  async function doUndo() {
    const res = await CB.undoCombine();
    if (!res.ok) { toast(res.reason || 'Undo isn’t possible any more.', { force: true }); return; }
    toast('Profiles restored', { force: true });
    try { sheet.close(); } catch { /* already closed */ }
    ctx.rerender?.();
  }
  render();
  const sheet = openSheet({ title: 'Combine profiles', cls: 'combine-sheet', content: body, footer: [foot] });
  if (hasAccount()) import('./sync.js').then((S) => S.syncNow()).catch(() => {}); // the preconditions need a fresh sync
  return sheet;
}

// Notes from sync (profiles combined on another device) → a toast once.
let wired = false;
export function initCombineUi() {
  if (wired) return;
  wired = true;
  const show = () => {
    const s = syncState();
    const notes = s.combineNotes || [];
    if (!notes.length) return;
    import('./sync.js').then((S) => S.clearCombineNotes()).catch(() => {});
    for (const n of notes) {
      if (n.into) toast(`Your profiles were combined into ${n.name || 'one profile'}`, { force: true, duration: 6000 });
      else if (n.workout) toast(`A workout in progress from ${n.from || 'a combined profile'} wasn’t moved: ${n.name || 'this profile'} already has one running.`, { force: true, duration: 7000 });
      else if (n.kept) toast(`${n.name || 'A profile'} was combined with other profiles on another device, so it wasn’t deleted`, { force: true, duration: 7000 });
    }
  };
  onSyncChange(show);
  show();
}
void isSynced;
