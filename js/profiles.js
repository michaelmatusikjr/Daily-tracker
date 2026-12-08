// Profile UI: avatar, profile menu, profile editor, first-open intro and photo processing.
import { h, openSheet, toast, confirmDialog, segmented } from './ui.js';
import { icon } from './icons.js';
import { openCropper, emojiCanvas, srcToCanvas } from './cropper.js';
import { imageSources, hasTransparency, blobFromSrc } from './habitIcon.js';
import { getProfiles, getActiveProfile, switchProfile, addProfile, updateProfile, deleteProfile, PROFILE_COLORS } from './store.js';
import { ctx } from './ctx.js';
import { afterDataRemoved } from './push.js';
import { deleteProfileFiles } from './attachments.js';
import { pruneWeatherCache } from './weather.js';
import { isDeviceOnly, isSynced, canSyncProfiles, hasAccount, accountNameClash, syncProfiles, profileDeleted, forgetKept } from './sync.js';
import { openAccountSheet } from './account.js';
import { profileMenuSection } from './householdUi.js';
import { canOfferCombine, openCombineSheet } from './combineUi.js';
import * as HH from './household.js';

const AVATAR_EMOJIS = ['', '😀', '😎', '🦊', '🐼', '🐱', '🐶', '🦁', '🐸', '🌻', '⭐', '🚀', '⚽', '🎧', '🌈', '🍀'];

export function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const chars = (s) => [...s];
  return (parts.length > 1 ? chars(parts[0])[0] + chars(parts[parts.length - 1])[0] : chars(parts[0]).slice(0, 2).join('')).toUpperCase();
}

/** Round avatar: photo, emoji or initials on a colour. Decorative unless a label is given. */
export function avatarEl(profile, size = 40, label = null) {
  const a = profile?.avatar || {};
  const attrs = { style: { width: size + 'px', height: size + 'px', fontSize: Math.round(size * 0.42) + 'px' } };
  if (label) { attrs.role = 'img'; attrs['aria-label'] = label; } else attrs['aria-hidden'] = 'true';
  if (a.type === 'photo') return h('span.avatar.photo', attrs, h('img', { src: a.data, alt: '', width: size, height: size, decoding: 'async' }));
  attrs.style.background = a.color || PROFILE_COLORS[0];
  return h('span.avatar', attrs, a.emoji ? h('span.avatar-emoji', a.emoji) : h('span.avatar-initials', initials(profile?.name)));
}

/** Center-crop + resize an image file to a ~192px JPEG data URL. Honours EXIF orientation. */
export async function processPhoto(file, size = 192) {
  if (!file) throw new Error('No file chosen.');
  if (!/^image\//.test(file.type)) throw new Error('That file isn’t an image.');
  if (file.size > 25 * 1024 * 1024) throw new Error('That image is too large (max 25 MB).');
  let src, w, hgt, cleanup = () => {};
  try {
    src = await createImageBitmap(file, { imageOrientation: 'from-image' });
    w = src.width; hgt = src.height;
    cleanup = () => src.close?.();
  } catch {
    // Fallback: <img> applies EXIF orientation itself in current browsers.
    const url = URL.createObjectURL(file);
    try {
      src = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('decode'));
        img.src = url;
      });
    } catch {
      URL.revokeObjectURL(url);
      throw new Error('That image couldn’t be read.');
    }
    w = src.naturalWidth; hgt = src.naturalHeight;
    cleanup = () => URL.revokeObjectURL(url);
  }
  try {
    if (!w || !hgt) throw new Error('That image couldn’t be read.');
    const side = Math.min(w, hgt);
    const canvas = document.createElement('canvas');
    canvas.width = size; canvas.height = size;
    const c = canvas.getContext('2d');
    c.fillStyle = '#fff';
    c.fillRect(0, 0, size, size);
    c.imageSmoothingQuality = 'high';
    c.drawImage(src, (w - side) / 2, (hgt - side) / 2, side, side, 0, 0, size, size);
    let data = canvas.toDataURL('image/jpeg', 0.8);
    if (data.length > 140000) data = canvas.toDataURL('image/jpeg', 0.6);
    if (!data.startsWith('data:image/jpeg')) throw new Error('That image couldn’t be converted.');
    return data;
  } finally { cleanup(); }
}

// ---------------- Profile menu ----------------
export function openProfileMenu() {
  const profiles = getProfiles();
  const active = getActiveProfile();
  // Another person's profile (households) can be open instead of the own active one: then no own profile is "current".
  const other = HH.getOpenProfile();
  const list = h('ul.profile-list', { role: 'list' }, profiles.map((p) => h(`li${isDeviceOnly(p.id) ? '.device-only' : ''}`,
    h(`button.profile-item${p.id === active.id && !other ? '.active' : ''}`, {
      type: 'button', 'aria-current': p.id === active.id && !other ? 'true' : null,
      'aria-label': `${p.id === active.id && !other ? `${p.name} (current profile)` : `Switch to ${p.name}`}${isDeviceOnly(p.id) ? ', on this device only' : ''}`,
      onclick: () => {
        if (p.id === active.id && !other) { sheet.close(); return; }
        sheet.close();
        if (other) HH.closeProfile(); // back to the own profile first (the household context ends with it)
        if (p.id !== active.id) switchProfile(p.id);
      },
    }, avatarEl(p, 44),
    h('span.profile-text', h('span.profile-name', p.name),
      // Not in the account (also before anyone signed in): a small line under the name. Part of the row, so tapping it switches too.
      isDeviceOnly(p.id) ? h('span.device-only-label', icon('phone', { size: 13 }), h('span.device-only-text', 'On this device only')) : null),
    p.id === active.id && !other ? icon('check', { size: 20, cls: 'profile-check' }) : null))));
  const action = (ic, label, onclick, cls = '') => h(`button.menu-item${cls}`, { type: 'button', onclick }, icon(ic, { size: 20 }), h('span', label));
  const content = [
    list,
    ...profileMenuSection(() => sheet.close()),
    h('div.menu-items',
      // #151: no "Add profile" any more (one profile per account); several profiles are offered to be combined.
      !other && canOfferCombine() ? action('user', 'Combine profiles', () => { sheet.close(); openCombineSheet(); }) : null,
      other ? null : action('edit', `Edit ${active.name}`, () => { sheet.close(); openProfileEditor(active); }),
      action('check', 'Completed tasks', () => { sheet.close(); ctx.go('completed'); }),
      action('settings', 'Settings', () => { sheet.close(); ctx.go('settings'); }),
      profiles.length > 1 && !other ? action('trash', `Delete ${active.name}`, async () => {
        sheet.close();
        await confirmDeleteProfile(active);
      }, '.danger') : null),
    h('p.field-hint.menu-note', profiles.length < 2 ? 'Your tasks, habits and workouts are in one profile. Use categories to keep them apart.' : hasAccount() ? 'Profiles keep separate data. They aren’t locked or private from each other. Combine them into one: each becomes a category.' : 'Profiles keep separate data on this device. They aren’t locked or private from each other. Combine them into one: each becomes a category.'),
  ];
  const sheet = openSheet({ title: 'Profiles', content });
}

/** Two confirms (it can't be recovered); only this profile's data is removed. Used by the profile menu and Settings › Profiles. */
export async function confirmDeleteProfile(p) {
  if (getProfiles().length < 2) { toast('Keep at least one profile', { force: true }); return; }
  const synced = isSynced(p.id);
  const where = synced ? 'from your account and every signed-in device' : 'from this device';
  if (!(await confirmDialog(`Delete ${p.name}?`, `All of ${p.name}’s tasks, habits, workouts, journal and settings will be removed ${where}.`, { ok: 'Continue', danger: true }))) return;
  if (!(await confirmDialog('Are you absolutely sure?', `This cannot be undone and is not recoverable${synced ? `: ${p.name} is deleted from your account and every device` : ''}. Export a backup first if you might need it.`, { ok: `Delete ${p.name}`, danger: true }))) return;
  performDeleteProfile(p);
}

/** Delete a profile now (confirmation is the caller's job): the account too if it syncs, its photos, reminders and kept copy. */
export function performDeleteProfile(p) {
  const synced = isSynced(p.id);
  if (!deleteProfile(p.id)) return false;
  if (synced) profileDeleted(p.id); // an explicit delete: removed from the account too
  else forgetKept([p.id]).catch(() => {}); // a copy kept from an account: nothing left to resume
  toast(`Deleted ${p.name}. Switched to ${getActiveProfile().name}`); deleteProfileFiles(p.id); pruneWeatherCache(); afterDataRemoved();
  return true;
}

// ---------------- Profile editor ----------------
/** Create (profile = null) or edit a profile. intro: the first-open "who's this?" sheet. */
export function openProfileEditor(profile, { intro = false, onDone = null } = {}) {
  const isNew = !profile;
  const used = new Set(getProfiles().map((p) => p.avatar?.color));
  let avatar = profile ? { ...profile.avatar } : { type: 'emoji', emoji: '', color: PROFILE_COLORS.find((c) => !used.has(c)) || PROFILE_COLORS[0] };
  const name = h('input.input', { type: 'text', maxlength: 40, value: profile && !intro ? profile.name : '', placeholder: intro ? 'Your name' : 'Name', autofocus: true, autocomplete: 'given-name', 'aria-label': 'Name' });
  const preview = h('div.avatar-preview');
  const err = h('p.form-error', { role: 'alert' });
  let syncAdjust = () => {};
  const renderPreview = () => { preview.replaceChildren(avatarEl({ name: name.value || profile?.name || '', avatar }, 72, 'Avatar preview')); syncAdjust(); };
  name.addEventListener('input', renderPreview);

  const emojiRow = h('div.emoji-grid.avatar-emojis', { role: 'radiogroup', 'aria-label': 'Avatar emoji' });
  const colorRow = h('div.swatches', { role: 'radiogroup', 'aria-label': 'Avatar colour' });
  const renderChoices = () => {
    emojiRow.replaceChildren(...AVATAR_EMOJIS.map((e) => h('button.emoji-btn', {
      type: 'button', role: 'radio', 'aria-checked': String(avatar.type === 'emoji' && (avatar.emoji || '') === e), 'aria-label': e || 'Initials',
      onclick: () => { avatar = { type: 'emoji', emoji: e, color: avatar.color || PROFILE_COLORS[0] }; renderChoices(); renderPreview(); },
    }, e || h('span.initials-chip', 'Aa'))));
    colorRow.replaceChildren(...PROFILE_COLORS.map((c) => h('button.swatch', {
      type: 'button', role: 'radio', 'aria-checked': String(avatar.type !== 'photo' && avatar.color === c), 'aria-label': c, style: { '--c': c },
      onclick: () => { avatar = { type: 'emoji', emoji: avatar.type === 'emoji' ? avatar.emoji : '', color: c }; renderChoices(); renderPreview(); },
    })));
  };
  renderChoices(); renderPreview();

  // A photo or Genmoji becomes the avatar through the editor (drag, pinch to scale, two-finger rotate; a transparent Genmoji
  // sits on the avatar colour). The same sources as habit icons: photo, pasted image / Genmoji, or an emoji.
  const photoStatus = h('p.field-hint.icon-status', { role: 'status', 'aria-live': 'polite' });
  const edit = async (src, label) => {
    err.textContent = '';
    try {
      const blob = typeof src === 'string' ? await blobFromSrc(src) : src;
      const sticker = await hasTransparency(blob);
      const data = await openCropper(blob, { size: 192, quality: 0.8, title: 'Adjust photo', shape: 'round', maxBytes: 100000, ...(sticker ? { background: avatar.color || PROFILE_COLORS[0], minZoom: 0.4 } : {}) });
      if (!data) return; // cancelled: keep the current avatar
      avatar = { type: 'photo', data };
      photoStatus.textContent = `${label} set as the avatar.`;
      renderChoices(); renderPreview();
    } catch (e) { err.textContent = e.message || 'That image couldn’t be used.'; }
  };
  /** Scale / rotate / position the current emoji or photo. */
  const adjust = async () => {
    err.textContent = '';
    try {
      const isPhoto = avatar.type === 'photo';
      if (!isPhoto && !avatar.emoji) return;
      const color = avatar.color || PROFILE_COLORS[0];
      const data = await openCropper(isPhoto ? await srcToCanvas(avatar.data) : emojiCanvas(avatar.emoji), { size: 192, quality: 0.8, title: 'Adjust avatar', shape: 'round', maxBytes: 100000, background: isPhoto ? '#ffffff' : color, minZoom: 0.4 });
      if (!data) return;
      avatar = { type: 'photo', data };
      photoStatus.textContent = 'Avatar adjusted.';
      renderChoices(); renderPreview();
    } catch (e) { err.textContent = e.message || 'That image couldn’t be used.'; }
  };
  const { pasteBox, fileInput: file } = imageSources({
    onImage: (src, label) => edit(src, label),
    onEmoji: (v) => { avatar = { type: 'emoji', emoji: v, color: avatar.color || PROFILE_COLORS[0] }; photoStatus.textContent = `${v} set as the avatar.`; renderChoices(); renderPreview(); },
    onMessage: (m) => { photoStatus.textContent = m; },
  });
  file.setAttribute('aria-label', 'Choose a photo');
  const imagePanel = h('div.avatar-image-panel', { hidden: true }, pasteBox, photoStatus);
  const imageToggle = h('button.link-btn', { type: 'button', 'aria-expanded': 'false', onclick: () => { imagePanel.hidden = !imagePanel.hidden; imageToggle.setAttribute('aria-expanded', String(!imagePanel.hidden)); if (!imagePanel.hidden) pasteBox.focus(); } }, 'Use image / Genmoji');
  const adjustBtn = h('button.btn.secondary.small.avatar-adjust', { type: 'button', onclick: adjust }, icon('rotate', { size: 16 }), 'Scale / rotate');
  const photoBtns = h('div.set-actions',
    h('button.btn.secondary.small', { type: 'button', onclick: () => file.click() }, icon('upload', { size: 16 }), 'Choose photo'),
    adjustBtn, file);
  syncAdjust = () => { adjustBtn.hidden = !(avatar.type === 'photo' || avatar.emoji); };
  syncAdjust();

  // Signed in: a new profile goes to the account (default) or stays on this device.
  let saveTo = 'account';
  const saveToRow = isNew && canSyncProfiles() ? h('div.field', { role: 'group', 'aria-label': 'Save to' }, h('span.field-label', 'Save to'),
    segmented([{ value: 'device', label: 'This device only' }, { value: 'account', label: 'Account' }], saveTo, (v) => { saveTo = v; }, { label: 'Save to', small: true })) : null;
  const save = () => {
    const n = name.value.trim() || (intro ? 'Me' : '');
    if (!n) { err.textContent = 'Please enter a name.'; name.focus(); return; }
    // Names are unique in an account (case and spaces ignored).
    const toAccount = isNew ? !!saveToRow && saveTo === 'account' : isSynced(profile.id);
    const clash = toAccount && accountNameClash(n, profile?.id);
    if (clash) { err.textContent = `Another profile in your account is called “${clash.name}”. Choose a different name.`; name.focus(); return; }
    let ok;
    if (isNew) ok = addProfile({ name: n, avatar });
    else ok = updateProfile(profile.id, { name: n, avatar });
    if (!ok) { err.textContent = 'Couldn’t save – this device’s storage is full. Try a smaller photo or remove old data.'; return; }
    if (isNew && toAccount) syncProfiles([ok]);
    sheet.close();
    if (isNew) toast(`Added ${n}. Switched to ${n}`);
    onDone?.();
  };
  const content = h('form.form', { onsubmit: (e) => { e.preventDefault(); save(); }, novalidate: true },
    intro ? h('p.set-desc', 'Daily Tracker now supports several people on one device. What should we call you?') : null,
    h('div.profile-edit-top', preview, h('div.field', h('label.field-label', 'Name'), name)),
    h('div.field', { role: 'group', 'aria-label': 'Avatar' }, h('span.field-label', 'Avatar'), photoBtns, emojiRow, h('div.icon-adjust-row', imageToggle), imagePanel, colorRow),
    saveToRow,
    err);
  const footer = [
    intro ? h('button.btn.ghost', { type: 'button', onclick: () => { updateProfile(profile.id, { name: profile.name || 'Me' }); sheet.close(); onDone?.(); } }, 'Skip') : h('span'),
    h('button.btn.primary', { type: 'button', onclick: save }, isNew ? 'Add profile' : intro ? 'Continue' : 'Save'),
  ];
  const sheet = openSheet({ title: intro ? 'Who’s this?' : isNew ? 'Add profile' : 'Edit profile', content, footer, onClose: () => { if (intro && getActiveProfile()?.introPending) updateProfile(profile.id, { name: profile.name || 'Me' }); } });
}

