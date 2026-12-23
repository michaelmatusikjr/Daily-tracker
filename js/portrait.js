// Phones stay in portrait: Android is locked; iPhone lets no web app lock, so a cover asks to turn it back.
import { h } from './ui.js';
import { icon } from './icons.js';
import { isStandalone } from './pwa.js';

const TABLET_MIN = 600;

/** The screen's short side tells phone from tablet, whichever way it is held and however small the window is. */
export const isPhone = ({ screenW, screenH, coarse }) => coarse && Math.min(screenW, screenH) < TABLET_MIN;

/** Wider than the short side: an open keyboard can make an upright window wider than tall, never wider than the phone. */
export const isSideways = ({ screenW, screenH, innerW, innerH }) => innerW > innerH && innerW > Math.min(screenW, screenH) + 40;

const read = () => ({
  screenW: screen.width, screenH: screen.height, innerW: window.innerWidth, innerH: window.innerHeight,
  coarse: window.matchMedia('(pointer: coarse)').matches,
});

export function initPortrait() {
  let cover = null;
  const update = () => {
    const now = read();
    const on = isPhone(now) && isSideways(now);
    if (on === !!cover) return;
    if (!on) { cover.remove(); cover = null; return; }
    // The app stays as it is underneath, so an open form or a running workout is there when the phone is turned back.
    cover = h('div.turn-cover', { role: 'alert' }, icon('phone'), h('p', 'Turn your phone upright'));
    document.body.append(cover);
  };
  if (isPhone(read()) && isStandalone()) {
    try { screen.orientation?.lock?.('portrait')?.catch(() => {}); } catch { /* the cover does it */ }
  }
  window.addEventListener('resize', update);
  window.matchMedia('(orientation: landscape)').addEventListener('change', update);
  update();
}
