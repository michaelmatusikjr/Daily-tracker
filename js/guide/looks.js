// The Guide's five looks. Each is a class on .gd: its colors and shapes are in css/guide-looks.css, its motion in motion.js.
const KEY = 'dailyTracker:guideLook'; // this device only

export const LOOKS = [
  { id: 'fields', name: 'Color fields', about: 'Bold bands' },
  { id: 'bento', name: 'Bento', about: 'Rounded tiles' },
  { id: 'editorial', name: 'Editorial', about: 'A magazine page' },
  { id: 'talk', name: 'Conversation', about: 'It asks, you reply' },
  { id: 'orbit', name: 'Orbit', about: 'Choices in a circle' },
];
/** The first look is the default, also for a saved one that no longer exists. */
export const pickLook = (id) => LOOKS.find((l) => l.id === id) || LOOKS[0];
export const guideLook = () => { try { return pickLook(localStorage.getItem(KEY)); } catch { return LOOKS[0]; } };
export function setGuideLook(id) { try { localStorage.setItem(KEY, pickLook(id).id); } catch { /* private mode */ } }

/** Where n choices sit on the circle: the first on top, then clockwise. */
export const ringSpot = (i, n) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; return { x: Math.cos(a), y: Math.sin(a) }; };
