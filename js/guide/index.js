// The Guide tab: a few big cards over the app's own data (docs/guide.md).
import { h, isSheetOpen } from '../ui.js';
import { ctx } from '../ctx.js';
import { getExternal, getLoadFailure, getActiveProfile } from '../store.js';
import { fmt, todayKey } from '../dates.js';
import { attachMenu } from '../itemMenu.js';
import { entryById } from '../family.js';
import { SCREENS } from './screens.js';
import { reviewDeck } from './review.js';
import { cards, dayItems, household } from './data.js';
import { pending } from '../thanks.js';
import { linkItem } from './rules.js';
import { arrive } from './motion.js';

const KEY = 'dailyTracker:guide'; // this device only
const ERRAND_MS = 10 * 60000; // away this long: start over

let stack = [{ id: 'home' }];
let how = 'rise', from = null, scrollTop = 0, hiddenAt = 0;

export const guideOn = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
export function setGuide(on) {
  try { if (on) localStorage.setItem(KEY, '1'); else localStorage.removeItem(KEY); } catch { /* private mode */ }
  stack = [{ id: 'home' }]; how = 'rise';
}
/** Someone else's day, and data that couldn't be read, stay with the full app. */
export const guideShows = () => guideOn() && !getExternal() && !getLoadFailure();

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
  if (hiddenAt && Date.now() - hiddenAt > ERRAND_MS && !isSheetOpen()) { stack = [{ id: 'home' }]; how = 'rise'; }
});

function startReview(step = {}) { stack = [{ id: 'home' }, { id: 'review', ...step }]; how = 'rise'; return stack[1]; }

/**
 * A tapped notification about an item. True when the review has it on top; false leaves it to the app's own sheet (it is
 * done, gone, or not due yet).
 */
export function guideTakes(hash) {
  const to = guideShows() ? linkItem(hash, todayKey()) : null;
  if (!to || (to.pid && to.pid !== getActiveProfile()?.id)) return false;
  const { mine, others } = dayItems();
  const thank = pending().find((p) => `fam:${p.id}:${p.k}` === to.key);
  if (!thank && ![...mine, ...others].some((x) => x.key === to.key)) return false;
  startReview({ focus: thank ? `thx:${thank.key}` : to.key });
  ctx.rerender();
  return true;
}
/** A household item can still be on its way when its notification is tapped. */
export function guideWaits() { const step = startReview({ loading: true }); ctx.rerender(); return () => { step.loading = false; if (stack[1] === step) { stack = [{ id: 'home' }]; ctx.rerender(); } }; }
export const guideTakesEntry = (e) => !!entryById(e.id, e.date) && guideTakes(`#open/hhf/${encodeURIComponent(e.id)}/${e.date}`);
export function openReview() { startReview(); ctx.rerender(); }

export function renderGuide() {
  const redraw = (next, box = null) => { how = next; from = box; scrollTop = 0; ctx.rerender(); };
  const go = (step, box = null) => { stack.push({ ...step }); redraw('open', box); };
  const home = () => { stack = [{ id: 'home' }]; redraw('back'); };
  const jump = (step) => { stack = [{ id: 'home' }, step]; redraw('rise'); };
  const act = (p) => (e) => { if (p.to) go(p.to, e.currentTarget.getBoundingClientRect()); else p.run(); };

  const needs = cards().length;
  const draw = (step) => (step.id === 'review' ? { tab: 'Needs you' } : SCREENS[step.id](step, needs, go));
  let view = draw(stack.at(-1));
  while (!view) { stack.pop(); view = draw(stack.at(-1)); how = how || 'back'; }

  const picks = (view.picks || []).filter(Boolean), links = (view.links || []).filter(Boolean);
  const scene = h('div.gd-scene', stack.at(-1).id === 'review' ? reviewDeck(stack.at(-1), { go, home, repaint: () => redraw('rise') }) : [
    h(`section.gd-lead${view.body ? '.gd-stat' : ''}`, view.kicker ? h('p.gd-kicker', view.kicker) : null, h(`h1${view.big ? '.gd-big' : ''}`, view.title), view.say ? h(`p.gd-say${view.warn ? '.warn' : ''}`, view.say) : null, view.body || null),
    picks.length ? h('div.gd-picks', picks.map((p) => {
      const b = h('button.gd-pick', { type: 'button', onclick: act(p) }, p.big ? h('b', p.big) : null, h('span', p.label), p.small ? h(`small${p.warn ? '.warn' : ''}`, p.small) : null);
      if (p.menu) attachMenu(b, p.menu);
      return b;
    })) : null,
    view.list || null,
    links.length ? h('div.gd-links', links.map((l) => h('button', { type: 'button', onclick: act(l) }, l.label))) : null,
  ]);
  const tabs = stack.length > 1 ? h('nav.gd-tabs', { 'aria-label': 'Cards you opened' }, stack.map((s, i) => h('button.gd-tab', {
    type: 'button', 'aria-current': i === stack.length - 1 ? 'page' : null, onclick: () => { if (i < stack.length - 1) { stack = stack.slice(0, i + 1); redraw('back'); } },
  }, (s === stack.at(-1) ? view.tab : s.tab || draw(s)?.tab) || 'Back'))) : null;
  const pill = (label, run) => h('button.gd-pill', { type: 'button', onclick: run }, label);
  const stage = h('div.gd-stage', scene);
  const root = h('div.gd.no-swipe',
    h('header.gd-top', h('button.gd-home', { type: 'button', 'aria-label': 'Start over', onclick: home }, 'Daily'), h('span', fmt(todayKey(), { weekday: 'short', month: 'short', day: 'numeric' }))),
    tabs, stage,
    h('nav.gd-pills', { 'aria-label': 'Quick access' },
      pill('Add', () => jump({ id: 'add' })),
      needs && stack.at(-1).id !== 'review' ? pill(`Needs you ${needs}`, () => jump({ id: 'review' })) : null,
      household().length ? pill('House', () => jump({ id: 'house' })) : null,
      pill('Full app', () => { ctx.ui.date = todayKey(); ctx.go('today'); })));

  // A repaint of the same card (a check-off, a sync) neither replays the motion nor moves the scroll.
  const motion = how, box = from;
  how = null; from = null;
  scene.addEventListener('scroll', () => { if (scene.isConnected) scrollTop = scene.scrollTop; }, { passive: true });
  requestAnimationFrame(() => { if (!scene.isConnected) return; if (tabs) tabs.scrollLeft = tabs.scrollWidth; if (motion) arrive(stage, scene, motion, box); else scene.scrollTop = scrollTop; });
  return root;
}
