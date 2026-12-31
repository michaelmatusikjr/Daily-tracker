// What household items were called, on this device only: a deleted one's check-offs keep their name.
import { hget, hput, readView, serial } from './core.js';

let kept = null; // { hid, items: { id: { kind, title, rec, emoji, color } } }
let sig = '';

/** The names of every item on it or ever checked off, `items` first. Stored again only when one changed. */
export async function rememberNames(hid, items, done) {
  if (!kept) { const was = await hget('people', 'names').catch(() => null); kept ||= was?.items ? was : { hid, items: {} }; sig = JSON.stringify(kept); }
  const out = {};
  if (kept.hid === hid) for (const [id, x] of Object.entries(kept.items)) if (done.has(id)) out[id] = x;
  for (const [id, it] of items) out[id] = { kind: it.kind, title: it.fields.title || it.fields.name || '', ...((it.fields.recur?.type || 'none') !== 'none' ? { rec: 1 } : {}), ...(it.fields.emoji ? { emoji: it.fields.emoji } : {}), ...(it.fields.color ? { color: it.fields.color } : {}) };
  kept = { hid, items: out };
  const next = JSON.stringify(kept);
  if (next !== sig) { sig = next; const mine = kept; serial(() => (readView()?.id === hid ? hput('people', 'names', mine) : null)).catch(() => { sig = ''; }); }
  return new Map(Object.entries(out));
}
export function forgetNames() { kept = null; sig = ''; }
