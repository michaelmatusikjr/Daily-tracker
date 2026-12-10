// The thank-you card's three illustrations (2.2.1, user's picks from mockups/thanks-art.html: B1 sealed note, B2 trophy, C3 hero
// shield; Filled style). Small SVG drawings, no emoji. Colours come only from theme variables through the `.ta-*` classes in
// css/styles.css (the accent for the shapes, a soft accent tint behind them, the surface colour for "paper", the text colour for
// outlines), so they follow light / dark mode and the chosen accent. Decorative (aria-hidden): the tile's label says what it is.
import { s } from './ui.js';

const svg = (...kids) => s('svg', { class: 'thanks-art', viewBox: '0 0 48 48', width: 52, height: 52, 'aria-hidden': 'true', focusable: 'false' },
  s('circle', { class: 'ta-bg', cx: 24, cy: 24, r: 22 }), ...kids);

/** "Thank you!": an envelope sealed with a heart. */
function sealedNote() {
  return svg(
    s('path', { class: 'ta-paper ta-line', d: 'M10 16h28v20H10Z' }),
    s('path', { class: 'ta-line ta-nofill', d: 'M10 16l14 11 14-11' }),
    s('path', { class: 'ta-fill ta-line', d: 'M24 31.5c-3.2-2.1-5-3.9-5-5.9a2.5 2.5 0 0 1 5-1 2.5 2.5 0 0 1 5 1c0 2-1.8 3.8-5 5.9Z' }),
  );
}
/** "You're the best": a trophy with a star. */
function trophy() {
  return svg(
    s('path', { class: 'ta-paper ta-line', d: 'M16 11h16v7a8 8 0 0 1-16 0Z' }),
    s('path', { class: 'ta-line ta-nofill', d: 'M16 14h-4a4 4 0 0 0 4 6M32 14h4a4 4 0 0 1-4 6' }),
    s('path', { class: 'ta-fill ta-line', d: 'M21 26h6l1 6h-8Z' }),
    s('path', { class: 'ta-fill ta-line', d: 'M16 32h16v5H16Z' }),
    s('path', { class: 'ta-fill', d: 'm24 13.2 1.2 2.4 2.6.4-1.9 1.8.5 2.6-2.4-1.2-2.4 1.2.5-2.6-1.9-1.8 2.6-.4Z' }),
  );
}
/** "Lifesaver!": a hero's shield with a lightning bolt. */
function heroShield() {
  return svg(
    s('path', { class: 'ta-paper ta-line', d: 'M24 8l13 4.5V23c0 8-5.6 13.6-13 17-7.4-3.4-13-9-13-17V12.5Z' }),
    s('path', { class: 'ta-fill ta-line', d: 'M26.5 13 18 26h5.5l-2 9L30 22h-5.5Z' }),
  );
}

/** The quick replies' drawings, in the order of REPLIES (js/thanks.js). */
export const REPLY_ART = [sealedNote, trophy, heroShield];
