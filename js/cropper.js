// Reusable image/icon editor: a sheet with a live preview (round or rounded-square mask), drag to
// position, pinch / mouse wheel / slider to zoom, two-finger twist or the Angle slider to rotate freely
// (any angle, not just 90° steps; a 90° button too), and Save / Cancel.
// The source can be a photo (File/Blob) or a canvas (an emoji drawn by emojiCanvas(), so emoji and Genmoji
// can be scaled, rotated and positioned just like a photo). Resolves with a square data URL: an opaque JPEG,
// or a transparent PNG when `transparent` is set (or null when cancelled). Used for profile photos and
// habit icons. No brightness or other adjustments.
import { resetZoom } from './noZoom.js';
import { h, openSheet } from './ui.js';
import { icon } from './icons.js';

const MAX_SOURCE = 2048; // longest side kept while editing (keeps big photos fast)
const MAX_ZOOM = 5;
const RAD = Math.PI / 180;

/** An emoji drawn centred on a transparent square canvas (a source for the editor; fills ~78% so there's room to scale up). */
export function emojiCanvas(emoji, px = 512) {
  const c = document.createElement('canvas');
  c.width = c.height = px;
  const x = c.getContext('2d');
  x.font = `${Math.round(px * 0.7)}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(emoji, px / 2, px * 0.54);
  return c;
}

/** An image data URL / blob URL → canvas (so a stored icon can be edited again). */
export async function srcToCanvas(src) {
  const res = await fetch(src);
  return decodeToCanvas(await res.blob());
}

/** Decode an image File/Blob (EXIF orientation applied) into a canvas of at most MAX_SOURCE px. */
async function decodeToCanvas(blob) {
  if (!blob || !/^image\//.test(blob.type || '')) throw new Error('That file isn’t an image.');
  if (blob.size > 25 * 1024 * 1024) throw new Error('That image is too large (max 25 MB).');
  let src, w, hgt, done = () => {};
  try {
    src = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    w = src.width; hgt = src.height; done = () => src.close?.();
  } catch {
    const url = URL.createObjectURL(blob);
    try {
      src = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(new Error('decode')); i.src = url; });
    } catch { URL.revokeObjectURL(url); throw new Error('That image couldn’t be read.'); }
    w = src.naturalWidth; hgt = src.naturalHeight; done = () => URL.revokeObjectURL(url);
  }
  try {
    if (!w || !hgt) throw new Error('That image couldn’t be read.');
    const k = Math.min(1, MAX_SOURCE / Math.max(w, hgt));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(hgt * k));
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return c;
  } finally { done(); }
}

const rotated = (c) => {
  const r = document.createElement('canvas');
  r.width = c.height; r.height = c.width;
  const x = r.getContext('2d');
  x.translate(r.width, 0); x.rotate(Math.PI / 2); // 90° clockwise
  x.drawImage(c, 0, 0);
  return r;
};

/**
 * Open the editor for `file` (an image File/Blob, or a canvas).
 * options: { size = 192 output px, quality = .8, title, shape = 'round' | 'square', maxBytes,
 *            transparent = false (PNG with transparency instead of a JPEG), background = null (fill colour behind the image),
 *            minZoom = 1 (0.4 when transparent, so the image can be made smaller than the frame) }
 * Returns Promise<string | null>. Rejects (before opening) when the file can't be read.
 */
export async function openCropper(file, { size = 192, quality = 0.8, title = 'Adjust photo', shape = 'round', maxBytes = null, transparent = false, background = null, minZoom = null } = {}) {
  let base = file instanceof HTMLCanvasElement ? file : await decodeToCanvas(file);
  const minZ = minZoom ?? (transparent ? 0.4 : 1);
  return new Promise((resolve) => {
    let finished = false;
    const finish = (v) => { if (finished) return; finished = true; resolve(v); };
    // View state: (cx, cy) = centre of the crop in image pixels; z = zoom (1 = the image just covers the frame);
    // rot = rotation in degrees (the image is turned clockwise by it).
    let cx = base.width / 2, cy = base.height / 2, z = 1, rot = 0;

    const canvas = h('canvas.cropper-canvas', { 'aria-hidden': 'true' });
    const mask = h(`div.cropper-mask.${shape === 'square' ? 'square' : 'round'}`, { 'aria-hidden': 'true' });
    const stage = h(`div.cropper-stage${transparent ? '.transparent' : ''}`, { tabindex: '0', role: 'img', 'aria-label': 'Preview. Drag to move; pinch to zoom and twist two fingers to rotate, or use the sliders.', 'data-shape': shape }, canvas, mask);
    const zoom = h('input.cropper-zoom', { type: 'range', min: String(minZ), max: String(MAX_ZOOM), step: '0.01', value: '1', 'aria-label': 'Zoom' });
    const angle = h('input.cropper-angle-input', { type: 'range', min: '-180', max: '180', step: '1', value: '0', 'aria-label': 'Rotate (degrees)' });
    const angleVal = h('span.cropper-angle-val', { 'aria-hidden': 'true' }, '0°');
    const rotate = h('button.btn.secondary.small.cropper-rotate', { type: 'button', 'aria-label': 'Rotate 90 degrees' }, icon('rotate', { size: 16 }), '90°');
    const err = h('p.form-error', { role: 'alert' });

    const view = () => stage.clientWidth || 280;
    const scale = () => (view() / Math.min(base.width, base.height)) * z;
    const clamp = () => {
      if (!background && !transparent && rot === 0 && z >= 1) {
        // An opaque photo that isn't turned always covers the frame.
        const half = view() / 2 / scale();
        cx = Math.min(base.width - half, Math.max(half, cx));
        cy = Math.min(base.height - half, Math.max(half, cy));
      } else {
        // Otherwise the centre just has to stay on the image.
        cx = Math.min(base.width, Math.max(0, cx));
        cy = Math.min(base.height, Math.max(0, cy));
      }
    };
    const normRot = (r) => { r = ((r + 180) % 360 + 360) % 360 - 180; return Math.round(r * 10) / 10; };
    /** Paint the image into a canvas of `px` pixels showing the current frame. */
    const paint = (cv, px) => {
      const c = cv.getContext('2d');
      c.clearRect(0, 0, px, px);
      if (!transparent) { c.fillStyle = background || '#fff'; c.fillRect(0, 0, px, px); }
      c.imageSmoothingQuality = 'high';
      c.save();
      c.translate(px / 2, px / 2); c.rotate(rot * RAD);
      const s = scale() * (px / view());
      c.scale(s, s); c.translate(-cx, -cy);
      c.drawImage(base, 0, 0);
      c.restore();
    };
    const draw = () => {
      const V = view();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== Math.round(V * dpr)) { canvas.width = canvas.height = Math.round(V * dpr); }
      clamp();
      paint(canvas, canvas.width);
      zoom.value = String(z);
      angle.value = String(rot);
      angleVal.textContent = `${Math.round(rot)}°`;
    };
    // Zoom about the centre of the frame.
    const setZoom = (nz) => { z = Math.min(MAX_ZOOM, Math.max(minZ, nz)); draw(); };
    const setRot = (r) => { rot = normRot(r); draw(); };
    /** Move the picture by a screen-space delta (pixels), whatever its rotation. */
    const pan = (dx, dy) => {
      const s = scale(), cs = Math.cos(rot * RAD), sn = Math.sin(rot * RAD);
      cx -= (dx * cs + dy * sn) / s; cy -= (-dx * sn + dy * cs) / s;
    };

    // Pointer gestures: one pointer drags; two pinch (scale) and twist (rotate) and move together.
    const ptrs = new Map();
    let pinch = null;
    const two = () => { const [a, b] = [...ptrs.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, ang: Math.atan2(b.y - a.y, b.x - a.x) / RAD, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 }; };
    stage.addEventListener('pointerdown', (e) => {
      try { stage.setPointerCapture?.(e.pointerId); } catch { /* synthetic or already released pointer */ }
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (ptrs.size === 2) pinch = { ...two(), z, rot };
    });
    stage.addEventListener('pointermove', (e) => {
      const p = ptrs.get(e.pointerId);
      if (!p) return;
      if (ptrs.size === 1) {
        pan(e.clientX - p.x, e.clientY - p.y);
        p.x = e.clientX; p.y = e.clientY;
        draw();
      } else if (ptrs.size === 2 && pinch) {
        p.x = e.clientX; p.y = e.clientY;
        const n = two();
        pan(n.mx - pinch.mx, n.my - pinch.my);
        pinch.mx = n.mx; pinch.my = n.my;
        rot = normRot(pinch.rot + (n.ang - pinch.ang));
        setZoom(pinch.z * (n.d / pinch.d));
      }
    });
    const up = (e) => { ptrs.delete(e.pointerId); pinch = null; };
    stage.addEventListener('pointerup', up);
    stage.addEventListener('pointercancel', up);
    stage.addEventListener('wheel', (e) => { e.preventDefault(); if (e.shiftKey) setRot(rot - e.deltaY * 0.1); else setZoom(z * Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
    stage.addEventListener('keydown', (e) => {
      const step = 12;
      const d = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
      if (d) { e.preventDefault(); pan(d[0], d[1]); draw(); }
    });
    zoom.addEventListener('input', () => setZoom(Number(zoom.value)));
    angle.addEventListener('input', () => setRot(Number(angle.value)));
    rotate.addEventListener('click', () => {
      base = rotated(base);
      cx = base.width / 2; cy = base.height / 2; // re-centre after a turn
      draw();
    });

    /** The current crop as a square data URL: a JPEG, or a PNG with transparency (shrunk until it fits maxBytes). */
    const render = () => {
      clamp();
      const bytes = (d) => Math.floor((d.length - d.indexOf(',') - 1) * 3 / 4);
      const make = (px) => { const out = document.createElement('canvas'); out.width = out.height = px; paint(out, px); return out; };
      if (transparent) {
        for (const px of [size, Math.round(size * 0.83), Math.round(size * 0.67), Math.round(size * 0.5), Math.round(size * 0.33)]) {
          const data = make(px).toDataURL('image/png');
          if (!data.startsWith('data:image/png')) throw new Error('That image couldn’t be converted.');
          if (!maxBytes || bytes(data) <= maxBytes) return data;
        }
        throw new Error('That image is too detailed to use as an icon.');
      }
      const out = make(size);
      let q = quality;
      let data = out.toDataURL('image/jpeg', q);
      while (maxBytes && bytes(data) > maxBytes && q > 0.4) { q -= 0.1; data = out.toDataURL('image/jpeg', q); }
      if (!data.startsWith('data:image/jpeg')) throw new Error('That image couldn’t be converted.');
      return data;
    };
    const save = () => {
      try { const data = render(); finish(data); sheet.close(); } catch (e) { err.textContent = e.message || 'That image couldn’t be used.'; }
    };

    const content = h('div.cropper',
      stage,
      h('div.cropper-controls',
        h('span.cropper-zoom-icon', { 'aria-hidden': 'true' }, '−'), zoom, h('span.cropper-zoom-icon', { 'aria-hidden': 'true' }, '+'),
        rotate),
      h('div.cropper-angle', h('span.cropper-zoom-icon', { 'aria-hidden': 'true' }, icon('rotate', { size: 14 })), angle, angleVal),
      h('p.field-hint', 'Drag to position. Pinch to zoom and twist two fingers to rotate (or use the sliders).'),
      err);
    const footer = [
      h('button.btn.ghost.cropper-cancel', { type: 'button', onclick: () => sheet.close() }, 'Cancel'),
      h('button.btn.primary.cropper-save', { type: 'button', onclick: save }, 'Save'),
    ];
    const sheet = openSheet({ title, content, footer, cls: 'cropper-sheet', onClose: () => { finish(null); resetZoom(); } });
    requestAnimationFrame(() => { draw(); requestAnimationFrame(draw); });
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => draw()).observe(stage);
  });
}
