// Guide: an item's own picture on its card, where the eye finds it before the words. An empty circle for a task without one.
import { h } from '../ui.js';
import { taskEmoji } from '../taskEmoji.js';
import { habitIcon, hasImageIcon } from '../habitIcon.js';

/** x: { kind, item }. The emoji is drawn by CSS, so the card's text stays the item's name. */
export function mark({ kind, item }) {
  const emoji = (kind === 'habit' ? item.emoji : taskEmoji(item)) || (kind === 'habit' ? '✅' : '');
  if (hasImageIcon(item)) return h('i.gd-mark', { 'aria-hidden': 'true' }, habitIcon({ icon: item.icon, emoji: emoji || '✅', name: item.title || item.name }));
  return h(`i.gd-mark${emoji ? '' : '.none'}`, { 'aria-hidden': 'true', dataset: { mark: emoji } });
}
