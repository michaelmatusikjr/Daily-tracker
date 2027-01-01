// The Guide tab: a few big cards over the app's own data (docs/guide.md).
import { h, isSheetOpen, closeAllSheets } from '../ui.js';
import { ctx } from '../ctx.js';
import { getExternal, getLoadFailure, getActiveProfile } from '../store.js';
import { fmt, todayKey } from '../dates.js';
import { attachMenu } from '../itemMenu.js';
import { entryById, doersOf, model } from '../family.js';
import { SCREENS } from './screens.js';
import './added.js';
import { reviewDeck } from './review.js';
import { cards, dayItems, unreadNotes } from './data.js';
import { pending } from '../thanks.js';
import { flushNotifications } from '../notifyLog.js';
import { theirStep } from './news.js';
import { openDay, theirName } from './their.js';
import { closeProfile } from '../household.js';
import { linkItem } from './rules.js';
import { syncNow } from '../sync.js';
import { arrive, leave, fitTabs, pressable } from './motion.js';
import { backdrop } from './backdrop.js';
import { guideLook, ringSpot, TONES, PLAIN, cardTone } from './looks.js';
import { icon } from '../icons.js';
import { face } from './face.js';
import { mark } from './mark.js';
import { focusFind } from './find.js';

const KEY = 'dailyTracker:guide'; // this device only
const FLOW = new Set(['until', 'still', 'awayHabits', 'rest', 'who', 'whoDid', 'when', 'left', 'chores', 'move', 'pickHabit']); // steps that ask for something and save nothing yet
const ERRAND_MS = 10 * 60000; // away this long: start over
const FRESH_MS = 3000;

let stack = [{ id: 'home' }];
let coming = null; // the tapped card whose person's day is being opened
let how = 'rise', flood = null, scrollTop = 0, hiddenAt = 0, shownTop = null;

export const guideOn = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
export function setGuide(on) {
  try { if (on) localStorage.setItem(KEY, '1'); else localStorage.removeItem(KEY); } catch { /* private mode */ }
  stack = [{ id: 'home' }]; how = 'rise';
}
/** Data that couldn't be read stays with the full app. */
export const guideShows = () => guideOn() && !getLoadFailure();

const isTheirs = (s) => s.id === 'their';
/** The tabs and the day that is open have to agree: a card above "their" must never act on your own data. */
function matchDay() {
  const ex = getExternal(), at = stack.findIndex(isTheirs);
  if (at >= 0 && stack[at].aid !== ex?.aid) stack = stack.slice(0, at);
  if (!ex || stack.some(isTheirs)) return;
  if (!['house', 'person', 'news', 'upcoming', 'forWhat'].includes(stack.at(-1).id) && !(stack.at(-1).id === 'review' && stack.at(-1).aid)) stack = [{ id: 'home' }];
  const from = coming?.aid === ex.aid ? coming : null;
  stack.push({ id: 'their', aid: ex.aid, tone: from?.tone ?? stack.at(-1).tone }); how = 'open'; coming = null;
  if (from) { flood = from.color; scrollTop = 0; }
}
function goBackToMine() { if (getExternal() && !stack.some(isTheirs)) closeProfile(); }

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
  if (hiddenAt && Date.now() - hiddenAt > ERRAND_MS && !isSheetOpen()) { stack = [{ id: 'home' }]; how = 'rise'; if (document.body.classList.contains('guide-on')) goBackToMine(); }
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
  const thank = pending().find((p) => `fam:${p.id}:${p.k}` === to.key), note = unreadNotes().find((n) => linkItem(n.url, todayKey())?.key === to.key);
  if (!thank && !note && ![...mine, ...others].some((x) => x.key === to.key)) return false;
  const step = startReview({ focus: thank ? `thx:${thank.key}` : note ? `note:${note.tag}` : to.key });
  const [, id, k] = (!thank && !note && /^fam:(.+):(\d{4}-\d{2}-\d{2})$/.exec(to.key)) || [];
  if (id) {
    // The notification can be ahead of this phone.
    Object.assign(step, { tap: { id, k }, loading: true });
    const show = () => { if (step.loading) { step.loading = false; if (stack.at(-1) === step) ctx.rerender(); } };
    syncNow().catch(() => false).then(show);
    setTimeout(show, FRESH_MS);
  }
  ctx.rerender();
  return true;
}
/** A household item can still be on its way when its notification is tapped. */
export function guideWaits() {
  const step = startReview({ loading: true });
  ctx.rerender();
  // False once they moved on, so nothing pops up over that.
  return () => { step.loading = false; if (stack[1] !== step) return false; stack = [{ id: 'home' }]; ctx.rerender(); return true; };
}
const openNews = (step) => { stack = [{ id: 'home' }, step]; how = 'rise'; ctx.rerender(); };
export function guideTakesEntry(e) {
  const hash = `#open/hhf/${encodeURIComponent(e.id)}/${e.date}`;
  if (entryById(e.id, e.date) && guideTakes(hash)) return true;
  const step = { id: 'news', about: 'family', itemId: e.id, k: e.date };
  openNews(step);
  // A thank-you that was just tapped may not be in the history yet.
  flushNotifications().then(() => { if (stack.at(-1) === step) guideTakes(hash); }).catch(() => {});
  return true;
}
export const openOwnNews = (kind, id, k) => openNews({ id: 'news', about: 'own', kind, itemId: id, k });
export function openTheirNews(hash) { const step = theirStep(hash); if (step) openNews(step); return !!step; }
/** An exercise, a habit or the history already among the tabs is gone back to. */
function open(step, tone = stack.at(-1).tone) {
  const history = step.id === 'progress', about = step.ex || step.hb, at = about || history ? stack.findIndex((s) => s.id === step.id && (history || (s.ex || s.hb) === about)) : -1;
  if (at >= 0) { stack = stack.slice(0, at + 1); if (history) Object.assign(stack[at], step, { shown: 0 }); } else stack.push({ ...step });
  stack.at(-1).tone = tone; // the page keeps the color of the card that opened it
}
// Full-app pages that have a card here, for links in shared forms and menus.
const HERE = [[/^settings\/general$/, () => ({ id: 'install' })], [/^exercise\/(.+)$/, (id) => ({ id: 'exercise', ex: decodeURIComponent(id) })], [/^workouts$/, () => ({ id: 'workouts' })],
  [/^habit\/(.+)$/, (id) => ({ id: 'habit', hb: decodeURIComponent(id) })], [/^settings\/habits$/, () => ({ id: 'habits' })],
  [/^settings\/account$/, () => ({ id: 'setAccount' })], [/^settings\/data$/, () => ({ id: 'setStorage' })], [/^settings\/ownserver$/, () => ({ id: 'setOwnServer' })],
  [/^today\/(.+)$/, (k) => (k > todayKey() ? { id: 'day', k } : null)],
  [/^settings\/household(?:\/(.+))?$/, (x) => (!x ? { id: 'setHouse' } : x === 'items' ? { id: 'hhItems' } : x === 'history' ? { id: 'progress', by: 'day', tab: 'Progress' } : { id: 'hhPerson', aid: decodeURIComponent(x) })]];
/** Google's page reloads the app: back to that person. */
export function openHousePerson(aid) {
  stack = [{ id: 'home' }, { id: 'settings' }, { id: 'setHouse' }, { id: 'hhPeople' }, { id: 'hhPerson', aid }]; how = 'rise'; ctx.rerender();
}
export function guideGo(route) {
  for (const [re, step] of HERE) {
    const m = re.exec(route), to = m && step(m[1]);
    if (!to || (getExternal() && /^(exercise|workouts)/.test(route))) continue;
    closeAllSheets(); open(to); how = 'open'; scrollTop = 0; ctx.rerender();
    return true;
  }
  return false;
}
export function openReview(focus = null) { startReview({ focus }); ctx.rerender(); }
export const reviewHas = (tag) => cards().some((c) => c.key === `note:${tag}`);
export function openLeft() { stack = [{ id: 'home' }, { id: 'left' }]; how = 'rise'; ctx.rerender(); }
export function openMine() { stack = [{ id: 'home' }, { id: 'mine' }]; how = 'rise'; ctx.rerender(); }
export const hasRequests = () => cards().some((c) => c.ask);
export async function openGuideNotice() {
  if (hasRequests()) { openReview(); return; }
  const here = guideWaits();
  await Promise.race([syncNow().catch(() => false), new Promise((r) => setTimeout(r, 6000))]); // the notice can arrive before the request
  if (!here()) return;
  if (hasRequests()) openReview(); else import('../notifyLog.js').then((mod) => mod.openNotifications()).catch(() => {});
}

/** Someone else finished the tapped item meanwhile. */
function matchTap() {
  const { tap, loading } = stack.at(-1), e = tap && !loading && entryById(tap.id, tap.k);
  if (e?.done && doersOf(e).some((d) => d.by !== model()?.me)) stack[stack.length - 1] = { id: 'news', about: 'family', itemId: tap.id, k: tap.k };
}
export function renderGuide() {
  matchDay();
  matchTap();
  const look = guideLook().id;
  const fields = look === 'fields';
  const redraw = (next, color = fields ? TONES[page] : null) => { goBackToMine(); how = next; flood = color; scrollTop = 0; ctx.rerender(); };
  const go = (step, tone, color) => { open(step, tone); redraw('open', color || null); };
  const home = () => { stack = [{ id: 'home' }]; redraw('back'); };
  /** The start of the day that is open: yours, or someone else's. */
  const start = () => { const at = stack.findIndex(isTheirs); return at < 0 ? [{ id: 'home' }] : stack.slice(0, at + 1); };
  const today = () => { stack = start(); redraw('back'); };
  const jump = (step) => { stack = step ? [{ id: 'home' }, step] : [{ id: 'home' }]; redraw('rise'); };
  /** Drops the questions under way and goes back to the card they started from. */
  const quit = () => {
    if (!FLOW.has(stack.at(-1).id) || stack.at(-1).plan?.saving) return;
    while (FLOW.has(stack.at(-1).id)) stack.pop();
    redraw('back');
  };
  const act = (p) => (e) => {
    const button = e.currentTarget, tone = button.dataset.tone ? Number(button.dataset.tone) : undefined;
    const next = (step) => { const here = stack.at(-1); leave(root, look, button).then((color) => { if (stack.at(-1) === here) go(step, tone, color); }); };
    // matchDay puts their card on top once their day is open.
    const visit = async (aid) => {
      const here = stack.at(-1), color = await leave(root, look, button);
      if (stack.at(-1) !== here) return;
      coming = { aid, tone, color: color || null };
      if (!await openDay(aid)) { coming = null; redraw('rise'); }
    };
    if (p.day) visit(p.day); else if (p.to) next(p.to); else p.run({ el: button, go: next, jump, today, quit, repaint: () => redraw('rise') });
  };

  const draw = (step) => (step.id === 'review' ? { tab: step.aid ? 'Needs attention' : 'Needs you' } : SCREENS[step.id](step, (to) => go(to)));
  let view = draw(stack.at(-1));
  while (!view) { stack.pop(); view = draw(stack.at(-1)); how = how || 'back'; }

  const whose = theirName(), kicker = [whose && `${whose}’s day`, view.kicker].filter(Boolean).join(' · ');
  const page = stack.at(-1).tone ?? PLAIN;
  let picks = (view.picks || []).filter(Boolean);
  const links = (view.links || []).filter(Boolean);
  const ring = look === 'orbit' && stack.length === 1;
  if (ring && !picks.some((p) => p.mid)) picks = picks.map((p) => (p.core ? { ...p, mid: true } : p)); // the ball in the middle
  /** Pictures line up only when every card has one. */
  const marked = (all) => all.every((p) => p.icon || p.pic || p.who);
  const deck = (all) => h(`div.gd-picks${ring ? '.gd-ring' : ''}${marked(all) ? '.gd-marked' : ''}`, all.map(card));
  const card = (p, i, all) => {
    const mid = all.findIndex((x) => x.mid), at = !ring ? null : p.mid ? { x: 0, y: 0 } : mid < 0 ? ringSpot(i, all.length) : ringSpot(i - (i > mid), all.length - 1);
    const tone = fields ? cardTone(page, i) : null;
    const b = h(`button.gd-pick${p.mid ? '.gd-mid' : ''}${p.mid && p.core ? '.gd-ball' : ''}`, { type: 'button', 'aria-pressed': p.on === undefined ? null : String(p.on), onclick: act(p), dataset: fields ? { tone } : {}, style: at ? { '--x': at.x, '--y': at.y } : fields ? { '--pick': TONES[tone] } : null }, p.icon && marked(all) ? icon(p.icon) : p.pic && !p.who ? mark(p.pic) : null, p.big ? h('b', p.big) : null, h('span', p.label), p.small ? h(`small${p.warn ? '.warn' : ''}`, p.small) : null, face(p.who));
    if (p.menu) attachMenu(b, p.menu);
    return b;
  };
  /** A way to somewhere else, not one of the things the card asks about. */
  const tool = (l, i) => {
    const tone = fields ? cardTone(page, picks.length + i) : null;
    return h(`button.gd-tool${l.danger ? '.danger' : ''}`, { type: 'button', onclick: act(l), dataset: fields ? { tone } : {}, style: fields ? { '--tool': TONES[tone] } : null }, icon(l.icon || 'arrowRight'), h('span', l.label, l.small ? h('small', l.small) : null));
  };
  const kind = stack.at(-1).id === 'review' ? '' : view.big || view.list ? '.one' : '.split';
  const scene = h(`div.gd-scene${kind}`, stack.at(-1).id === 'review' ? reviewDeck(stack.at(-1), { go, home, back: () => { stack.pop(); redraw('back'); }, repaint: () => redraw('rise') }) : [
    h(`section.gd-lead${view.body ? '.gd-stat' : ''}`, face(view.who || (whose && getExternal().aid)), kicker ? h('p.gd-kicker', kicker) : null, h(`h1${view.big ? '.gd-big' : ''}`, view.title), view.say ? h(`p.gd-say${view.warn ? '.warn' : ''}`, view.say) : null, view.note ? h('p.gd-say', view.note) : null, view.body || null),
    h('div.gd-rest', picks.length ? deck(picks) : null,
    (view.groups || []).map((g) => [h('h2.gd-group', g.title), deck(g.picks)]),
    view.list || null,
    view.next ? h('button.btn.gd-next', { type: 'button', onclick: act(view.next) }, view.next.label) : null,
    links.length ? h('div.gd-tools', links.map(tool)) : null),
  ]);
  const on = stack.at(-1).k && view.bar ? stack.at(-1).k : todayKey();
  const tabs = view.bar ? h('div.gd-past', h('b', view.bar), h('button', { type: 'button', onclick: today }, 'Back to today')) : stack.length > 1 ? h('nav.gd-tabs', { 'aria-label': 'Cards you opened' }, stack.map((s, i) => h('button.gd-tab', {
    type: 'button', 'aria-current': i === stack.length - 1 ? 'page' : null, onclick: () => { if (i < stack.length - 1) { stack = stack.slice(0, i + 1); redraw('back'); } },
  }, (s === stack.at(-1) ? view.tab : s.tab || draw(s)?.tab) || 'Back'))) : null;
  const pill = (label, run) => h('button.gd-pill', { type: 'button', onclick: run }, label);
  const pills = FLOW.has(stack.at(-1).id) ? [pill('Cancel', quit)] : stack.length > 1 ? []
    : [pill('Full app', () => { ctx.ui.date = todayKey(); ctx.go('today'); }), pill('Settings', () => jump({ id: 'settings' }))];
  const stage = h('div.gd-stage', scene), dated = fmt(on, { weekday: 'short', month: 'short', day: 'numeric' });
  const dateBtn = h('button.gd-date', { type: 'button', 'aria-label': `${dated}. Choose a day`, onclick: () => { if (stack.at(-1).id !== 'pastDays') { stack = start(); open({ id: 'pastDays' }); redraw('rise'); } } }, h('span', dated), icon('chevronDown'));
  const needs = whose ? 0 : cards().length; // in someone else's day the items aren't yours
  const badge = needs > 0 && h('button.gd-needs', { type: 'button', 'aria-label': `${needs} thing${needs === 1 ? '' : 's'} need${needs === 1 ? 's' : ''} you`, onclick: () => jump({ id: 'review' }) }, h('b', needs > 99 ? '99+' : String(needs)));
  if (tabs && !view.bar) requestAnimationFrame(() => fitTabs(tabs));
  const glass = FLOW.has(stack.at(-1).id) ? null : h('button.gd-glass', { type: 'button', 'aria-label': 'Find something', onclick: () => { if (stack.at(-1).id !== 'find') jump({ id: 'find' }); focusFind(); } }, icon('search'));
  const root = h(`div.gd.no-swipe.gd-${look}${stack.length === 1 ? '.gd-first' : ''}${fields && page !== PLAIN ? '.toned' : ''}`, { dataset: { at: stack.map((s) => [s.id, s.hb || s.ex || s.itemId || s.key || s.aid || '', s.k || ''].join(' ')).join('/') }, style: { '--t': `${-(performance.now() / 1000).toFixed(2)}s`, ...(fields ? { '--bg': TONES[page], '--first': TONES[cardTone(page, 0)] } : {}) } },
    h('header.gd-top', h('button.gd-home', { type: 'button', 'aria-label': 'Start over', onclick: home }, 'ToozDaily'), badge || null, dateBtn, glass),
    tabs, stage,
    pills.length ? h('nav.gd-pills', { 'aria-label': 'Quick access' }, pills) : null);

  const opening = backdrop(root, look, stack.length === 1);

  // A repaint of the same card (a check-off, a sync) neither replays the motion nor moves the scroll.
  const top = stack.at(-1).top || null, dealt = how === null && top !== shownTop;
  const motion = how || (dealt ? 'rise' : null), color = how === 'open' || flood !== TONES[page] ? flood : null;
  shownTop = top;
  if (dealt) scrollTop = 0;
  how = null; flood = null;
  pressable(scene);
  scene.addEventListener('scroll', (e) => { if (scene.isConnected && e.target.matches('.gd-scene, .gd-rest')) scrollTop = e.target.scrollTop; }, { passive: true, capture: true });
  requestAnimationFrame(() => { if (!scene.isConnected || opening?.(scene)) return; if (motion) arrive(root, scene, look, motion, color); else for (const el of [scene, scene.querySelector('.gd-rest')]) if (el) el.scrollTop = scrollTop; });
  return root;
}
