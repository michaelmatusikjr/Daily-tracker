// Unsaved new-item forms.
// On this device only, per account; a form restores its draft the next time it opens.
import { h, toast, closeAllSheets } from './ui.js';
import { getActiveProfile, getProfiles, getExternal } from './store.js';

const KEY = 'dailyTracker:drafts';
const keyOf = (kind) => `${getActiveProfile()?.id || ''}|${getExternal()?.aid || ''}|${kind}`;
function readAll() {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) || '{}');
    const ids = new Set(getProfiles().map((p) => p.id));
    return Object.fromEntries(Object.entries(all && typeof all === 'object' ? all : {}).filter(([k, v]) => ids.has(k.split('|')[0]) && v && typeof v === 'object'));
  } catch { return {}; }
}
function put(key, v) {
  try {
    const all = readAll();
    if (v) all[key] = v; else delete all[key];
    if (Object.keys(all).length) localStorage.setItem(KEY, JSON.stringify(all)); else localStorage.removeItem(KEY);
  } catch { /* storage full: this draft isn't kept */ }
}
let told = null;
/** The one listener for something new that was saved: (kind, id, more). */
export const onAdded = (fn) => { told = fn; };
export const tellAdded = (kind, id, more) => { if (id) told?.(kind, id, more); };

export const loadDraft = (kind) => readAll()[keyOf(kind)] || null;

/**
 * Keeps `read()` (null: nothing typed yet) while the form in `panel` is open and when it closes. Call `closed()` when it
 * closes and `done(id)` once it is saved, which calls `saved`. `restored`: the form opened with the draft, so emptying it drops the draft; a form
 * that didn't never drops one it hasn't replaced.
 */
export function keepDraft(kind, panel, read, { restored = false, saved } = {}) {
  const key = keyOf(kind); // fixed now: a switch of accounts closes the form after the switch
  let live = true, ours = restored;
  const save = () => {
    if (!live) return;
    let v = null;
    try { v = read(); } catch { return; }
    if (!v && !ours) return;
    if (v) ours = true;
    put(key, v);
  };
  const soon = () => setTimeout(save, 0); // after the form's own handlers
  const hidden = () => { if (document.visibilityState === 'hidden') save(); };
  for (const t of ['input', 'change', 'click']) panel.addEventListener(t, soon);
  document.addEventListener('visibilitychange', hidden);
  const stop = () => { live = false; document.removeEventListener('visibilitychange', hidden); };
  return {
    closed: () => { save(); stop(); },
    done: (id) => { stop(); if (ours) put(key, null); saved?.(); tellAdded(kind, id); },
    /** Empties the form, with Undo. */
    fresh: (close, reopen) => {
      const v = read();
      stop(); put(key, null); close(); reopen();
      toast('Started fresh.', { force: true, action: 'Undo', onAction: () => { closeAllSheets(); put(key, v); reopen(); } });
    },
  };
}
export const draftBar = (onFresh) => h('div.draft-bar', { role: 'status' }, h('span', 'Picked up where you left off'), h('button.link-btn', { type: 'button', id: 'draft-fresh', onclick: onFresh }, 'Start fresh'));
