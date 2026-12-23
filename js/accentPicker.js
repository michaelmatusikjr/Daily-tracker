// The accent color choices: the ready-made colors and a free one. Used by Settings and the Guide.
import { h } from './ui.js';
import { getState, update } from './store.js';
import { ACCENTS, setCustomAccentVars } from './theme.js';
import { colorSwatch } from './colorPick.js';

/** The free color previews live and saves only on Done; Cancel restores. */
function customAccent(set) {
  return colorSwatch({
    value: set.accentCustom, checked: set.accent === 'custom', label: 'Custom accent color',
    onPreview: (c) => setCustomAccentVars(c),
    onCommit: (c) => update((s) => { s.settings.accent = 'custom'; s.settings.accentCustom = c; }),
    onRestore: () => { const cur = getState().settings; setCustomAccentVars(cur.accent === 'custom' ? cur.accentCustom : null); },
  });
}

/** `onPick` runs after a ready-made color is saved. */
export function accentPicker(onPick = null) {
  const set = getState().settings;
  return h('div.swatches', { role: 'radiogroup', 'aria-label': 'Accent color' },
    ACCENTS.map((a) => h('button.swatch', {
      type: 'button', role: 'radio', 'aria-checked': String(set.accent === a.id), 'aria-label': a.name, title: a.name,
      style: { '--c': a.color }, onclick: () => { update((s) => { s.settings.accent = a.id; }); onPick?.(); },
    })),
    customAccent(set));
}
