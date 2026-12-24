// Guide: a person's picture (or the household's) on a card. Each look gives it a size and a shape in css/guide-looks.css.
import { h } from '../ui.js';
import * as F from '../family.js';
import { personAvatar } from '../assignUi.js';
import { hhPic } from '../householdPhoto.js';

/** who: an account id, 'hh' for the household, or { name, avatar }. Null when that person isn't known. */
export function face(who) {
  const p = who && who !== 'hh' ? (typeof who === 'string' ? F.personOf(who) : who) : null;
  if (!p && who !== 'hh') return null;
  // Only a picture here: a tap belongs to the card, so without the photo's own "view it larger".
  const pic = (p ? personAvatar(p) : hhPic(28)).cloneNode(true);
  pic.classList.remove('avatar-zoom');
  for (const a of ['role', 'tabindex', 'aria-label']) pic.removeAttribute(a);
  for (const a of ['width', 'height', 'fontSize']) pic.style[a] = '';
  return h('i.gd-face', { 'aria-hidden': 'true' }, pic);
}
