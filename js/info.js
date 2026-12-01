// The small ⓘ button next to a non-obvious setting: opens a short explanation (#51). Text only, built with h().
import { h, choose } from './ui.js';

/** ⓘ button. `text` may be a string or an array of paragraphs. */
export function infoBtn(title, text) {
  const paras = (Array.isArray(text) ? text : [text]).join('\n\n');
  return h('button.info-btn', {
    type: 'button', 'aria-label': `About: ${title}`, title: 'What’s this?',
    onclick: (e) => { e.preventDefault(); e.stopPropagation(); choose(title, paras, [{ value: null, label: 'Got it', style: 'primary' }]); },
  }, h('span', { 'aria-hidden': 'true' }, 'i'));
}
