// The Guide's looks. Colors and shapes: css/guide-looks.css. Motion: motion.js. `dark` picks the dark theme's details under it.
const KEY = 'dailyTracker:guideLook'; // this device only

export const LOOKS = [
  { id: 'fields', name: 'Color fields', about: 'Bold bands' },
  { id: 'bento', name: 'Bento', about: 'Rounded tiles' },
  { id: 'editorial', name: 'Editorial', about: 'A magazine page' },
  { id: 'talk', name: 'Conversation', about: 'It asks, you reply' },
  { id: 'orbit', name: 'Orbit', about: 'Choices in a circle', dark: true },
];
/** The first look is the default, also for a saved one that no longer exists. */
export const pickLook = (id) => LOOKS.find((l) => l.id === id) || LOOKS[0];
export const guideLook = () => { try { return pickLook(localStorage.getItem(KEY)); } catch { return LOOKS[0]; } };
export function setGuideLook(id) { try { localStorage.setItem(KEY, pickLook(id).id); } catch { /* private mode */ } }

/** Where n choices sit on the circle: the first on top, then clockwise. */
export const ringSpot = (i, n) => { const a = (n === 2 ? Math.PI : -Math.PI / 2) + (i * 2 * Math.PI) / n; return { x: Math.cos(a), y: Math.sin(a) }; };

/** Color fields: a page has one of these behind it, and its cards take the other six in turn, from the one after it. */
export const TONES = ['#ff6a3d', '#ffc53d', '#9fd8a8', '#8fc4ff', '#c9a7ff', '#ffa8c5', '#f6efe4'];
export const PLAIN = 6; // cream, until a card is tapped
export const cardTone = (page, i) => (page + 1 + (i % 6)) % 7;
