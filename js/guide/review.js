// Guide review: what needs this person, one card at a time. Setting a card aside only hides it until the next review.
import { h } from '../ui.js';
import { personAvatar } from '../assignUi.js';
import * as F from '../family.js';
import { habitIcon } from '../habitIcon.js';
import { taskBubble } from '../views/widgets.js';
import { hhMark } from '../householdPhoto.js';
import { nudgeFor, canNudge } from '../hhNudge.js';
import { openFamilyHandOff, canFamHandOff } from '../famHandOff.js';
import { askedPart } from '../lendPlan.js';
import { openFamilyDetails } from '../familyDetails.js';
import { openTaskView } from '../taskView.js';
import { openHabitView } from '../habitSheet.js';
import { cards, cardsOf, subOf, whoseOf, canMove } from './data.js';
import * as W from '../watch.js';
import { REPLIES, whenText, writeThanks } from '../thanks.js';
import { ctx } from '../ctx.js';
import { linkItem } from './rules.js';
import { todayKey } from '../dates.js';
import { nudgeTheirs, openTheirs } from './their.js';
import { face } from './face.js';
import { asksWhen, markDone, doneLabel, finishPick, thank, noThanks, putAway } from './act.js';

/** The item's picture, with the face of the one other person it belongs to on its corner. */
function pairPic(x) {
  const them = x.their ? [x.their.aid] : x.own || x.e.mine ? [] : x.e.mode === 'rotate' ? [x.e.turn] : x.e.who, f = them.length === 1 ? face(them[0]) : null;
  return f ? h('span.gd-duo', pic(x), f) : pic(x);
}
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const SWIPE = 90; // px sideways that sets a card aside
const btn = (label, onclick, cls = 'secondary') => h(`button.btn.block.${cls}`, { type: 'button', onclick }, label);

function pic(x) {
  if (x.kind === 'habit') return h('span.emoji-bubble', habitIcon(x.item));
  return !x.own && F.isFamily(x.e) && !x.item.emoji && !x.item.icon ? hhMark() : taskBubble(x.item);
}
function itemCard(x, { go, aside, aid }) {
  const s = subOf(x), mine = x.own || x.e.mine;
  if (x.their) {
    const name = F.personOf(x.their.aid)?.name || 'Someone';
    return { pic: pairPic(x), kicker: whoseOf(x), title: x.title, say: s.text, warn: s.warn, btns: [
      W.available() ? btn('Nudge', () => { aside(); nudgeTheirs(x); }, 'primary') : null, btn(`Open it in ${name}’s day`, () => openTheirs(x, go))] };
  }
  const nudge = !mine && canNudge(x.e), finish = x.own ? { label: doneLabel(x), ...(asksWhen(x) ? { to: { id: 'when', key: x.key } } : { run: () => markDone(x) }) } : finishPick(x, aid);
  return {
    pic: pairPic(x), kicker: whoseOf(x), title: x.title, say: s.text, warn: s.warn,
    btns: [
      nudge ? btn('Nudge', () => { aside(); nudgeFor(x.e); }, 'primary') : null,
      finish ? btn(finish.label, () => (finish.to ? go(finish.to) : finish.run()), nudge ? 'secondary' : 'primary') : null,
      mine && canMove(x) ? btn('Not today', () => go({ id: 'move', key: x.key })) : null,
      !mine && canFamHandOff(x.e) ? btn('Give it to someone else', () => openFamilyHandOff(x.e)) : null,
      h('button.gd-txt', { type: 'button', onclick: () => (!x.own ? openFamilyDetails(x.e) : x.kind === 'task' ? openTaskView(x.id, x.k) : openHabitView(x.id, x.k, { fromNotification: false })) }, 'Look closer'),
    ],
  };
}
/** A request keeps its own buttons, so answering works exactly as on Today. */
function askCard({ li }) {
  const text = (sel) => li.querySelector(sel)?.textContent || '';
  const m = F.model(), { id } = li.dataset, notes = (m?.asks?.get(id)?.task || (m?.fasks?.has(id) ? askedPart(m, m.fasks.get(id))?.fields : F.itemById(id)?.item) || m?.fasks?.get(id)?.task)?.notes;
  return { pic: li.querySelector('.ask-text')?.previousElementSibling, more: notes, kicker: text('.ask-line'), title: text('.ask-title'), say: text('.ask-when'),
    btns: [...li.querySelectorAll('.ask-btns .btn')].map((b) => { b.classList.remove('small'); b.classList.add('block'); return b; }) };
}
/** One tap sends a reply; the app's own thank-you form has room for their own words. */
function thankCard(p) {
  const send = (message) => (e) => { e.currentTarget.closest('.gd-btns').querySelectorAll('button').forEach((b) => { b.disabled = true; }); thank(p, message); };
  return { pic: personAvatar(F.personOf(p.aid) || { name: p.name }, 56), kicker: `${p.name} did it for you`, title: p.title, say: cap(whenText(p.at)), btns: [
    btn(REPLIES[0], send(REPLIES[0]), 'primary'),
    h('div.gd-replies', REPLIES.slice(1).map((r) => btn(r, send(r)))),
    btn('Write a message', () => writeThanks(p, () => ctx.rerender())),
    btn('No need', () => noThanks(p)),
  ] };
}
function noteCard(n) {
  const [, id, k] = linkItem(n.url, todayKey())?.key.match(/^fam:(.+):([\d-]+)$/) || [], e = id && F.entryById(id, k);
  return { pic: n.from ? personAvatar(n.from, 56) : null, kicker: n.from ? `${n.from.name} thanked you` : 'A thank-you note', title: n.text, say: [n.what, whenText(n.at)].filter(Boolean).join(' · '), btns: [
    btn('OK', () => putAway(n), 'primary'),
    e ? h('button.gd-txt', { type: 'button', onclick: () => openFamilyDetails(e) }, 'Look closer') : null,
  ] };
}

function draggable(card, away) {
  let start = null, dx = 0, dragged = false;
  card.addEventListener('pointerdown', (e) => { if (e.button) return; start = { x: e.clientX, y: e.clientY }; dx = 0; dragged = false; });
  card.addEventListener('pointermove', (e) => {
    if (!start) return;
    dx = e.clientX - start.x;
    if (!dragged) {
      if (Math.abs(dx) < 12 || Math.abs(dx) < Math.abs(e.clientY - start.y)) return;
      dragged = true; card.classList.add('drag');
      try { card.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
    }
    card.style.transform = `translateX(${dx}px) rotate(${dx / 30}deg)`;
  });
  const end = (e) => {
    if (!start) return;
    start = null; card.classList.remove('drag');
    if (!dragged) return;
    if (e.type === 'pointerup' && Math.abs(dx) > SWIPE) away(Math.sign(dx)); else card.style.transform = '';
  };
  card.addEventListener('pointerup', end);
  card.addEventListener('pointercancel', end);
  // The click that ends a drag must not press the button under the finger.
  card.addEventListener('click', (e) => { if (dragged) { e.preventDefault(); e.stopPropagation(); dragged = false; } }, true);
}

/** `step` is this review: what it was opened for (focus) and what was set aside. nav: { go, home, repaint }. */
export function reviewDeck(step, nav) {
  const skipped = (step.skipped ||= new Set());
  const list = step.loading ? [] : (step.aid ? cardsOf(step.aid) : cards(step.focus)).filter((c) => !skipped.has(c.key));
  if (!list.length) {
    step.top = null;
    return h('div.gd-deck', h('div.gd-done', { role: 'status' }, h('p', step.loading ? 'Getting it…' : 'You’ve reviewed everything.'), step.loading ? null : h('button.btn.primary', { type: 'button', onclick: step.aid ? nav.back : nav.home }, step.aid ? `Back to ${F.personOf(step.aid)?.name || 'House'}` : 'Back to start')));
  }
  // A sync can bring a new card: the one being read stays on top, so no button changes under a finger.
  const c = list.find((x) => x.key === step.top) || list[0];
  step.top = c.key;
  let leaving = false;
  const away = (dir) => {
    if (leaving) return;
    leaving = true; skipped.add(c.key);
    card.style.transform = `translateX(${dir * 120}%) rotate(${dir * 8}deg)`; card.style.opacity = '0';
    setTimeout(nav.repaint, 200);
  };
  const v = c.item ? itemCard(c.item, { go: nav.go, aid: step.aid || null, aside: () => skipped.add(c.key) }) : c.ask ? askCard(c.ask) : c.note ? noteCard(c.note) : thankCard(c.thank);
  const card = h('article.gd-card', { dataset: { key: c.key } },
    v.pic ? h('div.gd-pic', { 'aria-hidden': 'true' }, v.pic) : null,
    h('p.gd-kicker', v.kicker), h('h1', v.title), v.say ? h(`p.gd-say${v.warn ? '.warn' : ''}`, v.say) : null, v.more ? h('p.gd-say.gd-more-text', v.more) : null,
    h('div.gd-btns', v.btns, h('button.gd-txt', { type: 'button', onclick: () => away(-1) }, 'Later')));
  card.addEventListener('click', () => { step.tap = null; }, true); // what they do here themselves moves on as usual
  draggable(card, away);
  return h('div.gd-deck', card, h('p.gd-count', list.length > 1 ? `${list.length - 1} more after this. Swipe to set one aside.` : 'Last one.'));
}
