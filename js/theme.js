// Theme / accent application and theme-color meta syncing.
export const ACCENTS = [
  { id: 'indigo', name: 'Indigo', color: '#5b5bd6' },
  { id: 'teal', name: 'Teal', color: '#0f9488' },
  { id: 'rose', name: 'Rose', color: '#e11d63' },
  { id: 'amber', name: 'Amber', color: '#d97706' },
  { id: 'green', name: 'Green', color: '#16a34a' },
  { id: 'blue', name: 'Blue', color: '#2563eb' },
  { id: 'violet', name: 'Violet', color: '#7c3aed' },
  { id: 'cyan', name: 'Cyan', color: '#0e7490' },
  { id: 'graphite', name: 'Graphite', color: '#475569' },
];

// ---- Custom accent: light and dark shades that keep text readable (contrast ≥ 4.5 on white, ≥ 7 on #1c2028) ----
const hex2rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const rgb2hex = (r) => '#' + r.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
const lum = (rgb) => { const [r, g, b] = rgb.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a, b) => { const la = lum(hex2rgb(a)), lb = lum(hex2rgb(b)); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); };
function rgb2hsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const hh = mx === r ? ((g - b) / d + (g < b ? 6 : 0)) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [hh * 60, s, l];
}
function hsl2hex(hh, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((hh / 60) % 2) - 1)), m = l - c / 2;
  const [r, g, b] = hh < 60 ? [c, x, 0] : hh < 120 ? [x, c, 0] : hh < 180 ? [0, c, x] : hh < 240 ? [0, x, c] : hh < 300 ? [x, 0, c] : [c, 0, x];
  return rgb2hex([(r + m) * 255, (g + m) * 255, (b + m) * 255]);
}
export function deriveAccent(hex) {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) hex = '#7c3aed';
  const [hh, s0, l0] = rgb2hsl(hex2rgb(hex));
  const s = Math.min(s0, 0.95);
  let l = Math.min(l0, 0.9), light = hsl2hex(hh, s, l);
  for (let i = 0; i < 60 && contrast(light, '#ffffff') < 4.5; i++) { l -= 0.01; light = hsl2hex(hh, s, Math.max(0.05, l)); }
  let ld = Math.max(l0, 0.4), dark = hsl2hex(hh, s, ld);
  for (let i = 0; i < 60 && contrast(dark, '#1c2028') < 7 && ld < 0.97; i++) { ld += 0.01; dark = hsl2hex(hh, s, ld); }
  return { l: light, d: dark };
}
/** Put the custom accent's two shades on <html>, or take them off for the ready-made accents. */
export function setCustomAccentVars(hex) {
  const root = document.documentElement;
  if (!hex) { root.style.removeProperty('--accent-l'); root.style.removeProperty('--accent-d'); return; }
  const a = deriveAccent(hex);
  root.style.setProperty('--accent-l', a.l); root.style.setProperty('--accent-d', a.d);
}

const darkMq = window.matchMedia('(prefers-color-scheme: dark)');

let look = null, page = '', theme = 'system';
function setMode() {
  const root = document.documentElement, mode = look ? (look.dark ? 'dark' : 'light') : theme;
  if (mode === 'system') root.removeAttribute('data-theme'); else root.dataset.theme = mode;
  if (look) root.dataset.look = look.id; else root.removeAttribute('data-look');
}
/** The Guide's look covers all that is on screen; null brings the app's theme back. `color`: status bar and behind the page. */
export function showLook(next, color = '') {
  if (next === look && color === page) return;
  look = next; page = color; setMode();
  document.body.style.background = page;
  syncThemeColor();
}

export function applyTheme(settings) {
  const root = document.documentElement;
  theme = settings.theme; setMode();
  root.dataset.accent = settings.accent;
  setCustomAccentVars(settings.accent === 'custom' ? settings.accentCustom : null);
  syncThemeColor();
}

export function syncThemeColor() {
  const bg = page || getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#f6f7fb';
  document.querySelectorAll('meta[name="theme-color"]').forEach((m, i) => {
    if (i === 0) { m.setAttribute('content', bg); m.removeAttribute('media'); } else m.remove();
  });
}

darkMq.addEventListener?.('change', syncThemeColor);
