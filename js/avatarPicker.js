// The picture part of an avatar editor (Name & picture, and the household's picture): photo, Genmoji or image, emoji, color, Scale / rotate.
import { h } from './ui.js';
import { icon } from './icons.js';
import { openCropper, emojiCanvas, srcToCanvas } from './cropper.js';
import { imageSources, hasTransparency, blobFromSrc } from './habitIcon.js';
import { PROFILE_COLORS } from './store.js';
import { avatarEl } from './profiles.js';

const AVATAR_EMOJIS = ['', '😀', '😎', '🦊', '🐼', '🐱', '🐶', '🦁', '🐸', '🌻', '⭐', '🚀', '⚽', '🎧', '🌈', '🍀'];

/** `nameOf` gives the initials for the Aa choice; errors go to `err`. */
export function avatarPicker(initial, { nameOf = () => '', err }) {
  let avatar = { ...initial };
  const preview = h('div.avatar-preview');
  let syncAdjust = () => {};
  const renderPreview = () => { preview.replaceChildren(avatarEl({ name: nameOf(), avatar }, 72, 'Avatar preview')); syncAdjust(); };

  const emojiRow = h('div.emoji-grid.avatar-emojis', { role: 'radiogroup', 'aria-label': 'Avatar emoji' });
  const colorRow = h('div.swatches', { role: 'radiogroup', 'aria-label': 'Avatar color' });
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
  return {
    preview, render: renderPreview, value: () => avatar,
    field: h('div.field', { role: 'group', 'aria-label': 'Picture' }, h('span.field-label', 'Picture'), photoBtns, emojiRow, h('div.icon-adjust-row', imageToggle), imagePanel, colorRow),
  };
}
