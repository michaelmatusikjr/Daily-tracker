// Account UI: avatar, the account menu, Name & picture, first-open intro and photo processing.
import { h, openSheet, toast } from './ui.js';
import { icon } from './icons.js';
import { avatarPicker } from './avatarPicker.js';
import { getActiveProfile, updateProfile, PROFILE_COLORS } from './store.js';
import { ctx } from './ctx.js';
import { hasAccount, syncState, syncTrouble, setDisplayName, displayNamePending, accountsAvailable } from './sync.js';
import { profileMenuSection, ownRowAction, openPerson } from './householdUi.js';
import * as HH from './household.js';
import { handlesShown } from './google.js';
import { openNotifications } from './notifyLog.js';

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

// ---------------- Account menu (account = profile, 1.42.0) ----------------
export function openProfileMenu() {
  const active = getActiveProfile();
  const s = syncState();
  const signedIn = hasAccount();
  const shown = signedIn ? (s.displayName || active.name) : active.name;
  const st = signedIn ? syncTrouble() : null;
  const action = (ic, label, onclick, cls = '') => h(`button.menu-item${cls}`, { type: 'button', onclick }, icon(ic, { size: 20 }), h('span', label));
  const own = signedIn ? ownRowAction(() => sheet.close()) : null; // #172.10: the account row returns to your own view
  const who = signedIn ? openPerson() : null;
  const head = h(own ? 'button.acct-menu-head.hh-prof-me.profile-item' : 'div.acct-menu-head', own ? { type: 'button', onclick: own.onclick, 'data-aid': own.aid, 'aria-current': own.current ? 'true' : null, 'aria-label': own.current ? 'My day' : 'Back to my day' } : {}, avatarEl(active, 44),
    h('span.profile-text', h('span.profile-name', { id: 'menu-name' }, shown),
      signedIn && handlesShown() && s.username && s.displayName && s.displayName !== s.username ? h('span.device-only-label', `@${s.username}`) : null,
      signedIn ? (st ? h('span.device-only-label', st.text) : null) : h('span.device-only-label', icon('phone', { size: 13 }), h('span.device-only-text', 'On this device only'))),
    own && own.current ? icon('check', { size: 20, cls: 'profile-check' }) : null);
  // Review 19: the avatar's phone badge opens this sheet, so the sheet says what it means and how to fix it.
  const backup = signedIn ? null : h('div.acct-backup', { id: 'acct-backup' },
    h('p.muted.small', 'Your habits, tasks and workouts are saved only on this phone. If you lose the phone or clear Safari’s data, they’re gone.'),
    h('button.btn.primary.block', { type: 'button', id: 'acct-backup-btn', onclick: () => { sheet.close(); ctx.go(accountsAvailable() ? 'settings/account' : 'settings/data'); } },
      icon('upload', { size: 18 }), accountsAvailable() ? 'Back up or sign in' : 'Back up'));
  const content = [
    head,
    backup,
    ...profileMenuSection(() => sheet.close()),
    h('div.menu-items',
      action('bell', who ? `${who.name}’s notifications` : 'Notifications', () => { sheet.close(); if (who) openNotifications({ aid: who.aid, name: who.name }); else openNotifications(); }),
      action('settings', who ? `${who.name}’s settings` : 'Settings', () => { sheet.close(); ctx.go('settings'); })),
  ];
  const sheet = openSheet({ title: 'Account', content });
}

// ---------------- Name & picture (the one profile's name and avatar are the account's) ----------------
export function openProfileEditor(profile, { intro = false, onDone = null } = {}) {
  profile = profile || getActiveProfile();
  const signed = hasAccount();
  const name = h('input.input', { type: 'text', id: 'display-name-input', value: intro ? '' : signed ? (syncState().displayName || profile.name) : profile.name, placeholder: intro ? 'Your name' : 'Name', autofocus: true, autocomplete: 'given-name', 'aria-label': 'Name' });
  const err = h('p.form-error', { role: 'alert' });
  const pic = avatarPicker(profile.avatar, { nameOf: () => name.value || profile?.name || '', err });
  const preview = pic.preview;
  name.addEventListener('input', pic.render);

  const save = async () => {
    const typed = Array.from(name.value.trim()).length > 40 ? '' : name.value.trim();
    if (Array.from(name.value.trim()).length > 40) { err.textContent = 'A name can be up to 40 characters.'; name.focus(); return; }
    const n = typed || (intro ? 'Me' : signed ? profile.name : '');
    if (!n) { err.textContent = 'Please enter a name.'; name.focus(); return; }
    const was = signed ? (syncState().displayName || '') : '';
    const prefilled = syncState().displayName || profile.name;
    const changedName = signed && !intro && typed !== prefilled; // only a name the person actually changed goes to the server (L1)
    const sendName = signed && (intro || changedName);
    let nameErr = null, wasPending = false;
    if (sendName) {
      try { await setDisplayName(typed); wasPending = displayNamePending(); } catch (e) { nameErr = e; }
    }
    // A name the server refused isn't applied: the picture is saved, the field returns to the old name.
    const keep = nameErr ? (was || profile.name) : n; // (setDisplayName keeps an offline change itself: an error here is a refusal)
    if (!updateProfile(profile.id, { name: keep, avatar: pic.value() })) { err.textContent = 'Couldn’t save – this device’s storage is full. Try a smaller photo or remove old data.'; return; }
    if (nameErr) {
      name.value = was || profile.name;
      err.textContent = `The name wasn’t changed: ${nameErr.message || 'try again'}`;
      return;
    }
    sheet.close();
    if (!intro) toast(wasPending ? 'Saved. The account’s name will update when you’re back online.' : signed && typed ? `Your name is now ${typed}` : 'Saved', { force: true });
    onDone?.();
  };
  const content = h('form.form', { onsubmit: (e) => { e.preventDefault(); save(); }, novalidate: true },
    intro ? h('p.set-desc', 'What should we call you?') : null,
    h('div.profile-edit-top', preview, h('div.field', h('label.field-label', 'Name'), name)),
    pic.field,
    signed ? h('p.field-hint', handlesShown() ? 'Household members see this name.' : `Household members see this name${syncState().username ? `, with @${syncState().username} under it` : ''}. You still sign in with your username. Leave it empty to show your username.`) : null,
    err);
  const footer = [
    intro ? h('button.btn.ghost', { type: 'button', onclick: () => { updateProfile(profile.id, { name: profile.name || 'Me' }); sheet.close(); onDone?.(); } }, 'Skip') : h('span'),
    h('button.btn.primary', { type: 'button', id: 'display-name-save', onclick: save }, intro ? 'Continue' : 'Save'),
  ];
  const sheet = openSheet({ title: intro ? 'Who’s this?' : 'Name & picture', content, footer, onClose: () => { if (intro && getActiveProfile()?.introPending) updateProfile(profile.id, { name: profile.name || 'Me' }); } });
}

