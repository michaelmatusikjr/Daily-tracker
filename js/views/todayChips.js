// The Today view chips (households only): All, Mine or Household, each with how many are still left today.
import { h } from '../ui.js';
import { icon } from '../icons.js';
import { getActiveProfile } from '../store.js';
import { avatarEl } from '../profiles.js';
import { hhPic } from '../householdPhoto.js';
import { ctx } from '../ctx.js';
import { saveView } from '../todayView.js';

export function viewChips(view, n) {
  const opts = [['all', 'All', icon('layers', { size: 16 })], ['mine', 'Mine', avatarEl(getActiveProfile(), 20)], ['hh', 'Household', hhPic(20)]];
  return h('div.chips.today-view.no-swipe', { role: 'radiogroup', 'aria-label': 'Show' }, opts.map(([v, label, pic]) => h('button.chip', {
    type: 'button', role: 'radio', 'aria-checked': String(v === view), 'aria-label': `${label}, ${n[v]} left`, dataset: { view: v },
    onclick: () => { if (v === view) return; saveView(v); ctx.rerender(); },
  }, pic, h('span.tv-label', label), h('span.tv-n', { 'aria-hidden': 'true' }, String(n[v])))));
}
