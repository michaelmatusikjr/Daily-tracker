// Guide review: what needs this person, one card at a time. Setting a card aside only hides it until the next review.
import { h } from '../ui.js';
import { personAvatar } from '../assignUi.js';
import * as F from '../family.js';
import { habitIcon } from '../habitIcon.js';
import { taskBubble } from '../views/widgets.js';
import { hhMark } from '../householdPhoto.js';
import { nudgeFor, canNudge } from '../hhNudge.js';
import { openFamilyHandOff, canFamHandOff } from '../famHandOff.js';
import { openFamilyDetails } from '../familyDetails.js';
import { openTaskView } from '../taskView.js';
import { openHabitView } from '../habitSheet.js';
import { cards, subOf, whoseOf, canMove } from './data.js';
import { markDone, doneLabel, thank, noThanks } from './act.js';

const SWIPE = 90; // px sideways that sets a card aside
const btn = (label, onclick, cls = 'secondary') => h(`button.btn.block.${cls}`, { type: 'button', onclick }, label);

function pic(x) {
  if (x.kind === 'habit') return h('span.emoji-bubble', habitIcon(x.item));
  return !x.own && F.isFamily(x.e) && !x.item.emoji && !x.item.icon ? hhMark() : taskBubble(x.item);
}
function itemCard(x, { go, aside }) {
  const s = subOf(x), mine = x.own || x.e.mine;
  const nudge = !mine && canNudge(x.e);
  return {
    pic: pic(x), kicker: whoseOf(x), title: x.title, say: s.text, warn: s.warn,
    btns: [
      nudge ? btn('Nudge', () => { aside(); nudgeFor(x.e); }, 'primary') : null,
      mine || F.canTick(x.e) ? btn(doneLabel(x), () => markDone(x), nudge ? 'secondary' : 'primary') : null,
      mine && canMove(x) ? btn('Not today', () => go({ id: 'move', key: x.key })) : null,
      !mine && canFamHandOff(x.e) ? btn('Give it to someone else', () => openFamilyHandOff(x.e)) : null,
      h('button.gd-txt', { type: 'button', onclick: () => (!x.own ? openFamilyDetails(x.e) : x.kind === 'task' ? openTaskView(x.id, x.k) : openHabitView(x.id, x.k, { fromNotification: false })) }, 'Look closer'),
    ],
  };
}
/** A request keeps its own buttons, so answering works exactly as on Today. */
function askCard({ li }) {
  const text = (sel) => li.querySelector(sel)?.textContent || '';
  return { pic: li.querySelector('.ask-text')?.previousElementSibling, kicker: text('.ask-line'), title: text('.ask-title'), say: text('.ask-when'),
    btns: [...li.querySelectorAll('.ask-btns .btn')].map((b) => { b.classList.remove('small'); b.classList.add('block'); return b; }) };
}
const thankCard = (p) => ({ pic: personAvatar(F.personOf(p.aid) || { name: p.name }, 56), kicker: `${p.name} did it for you`, title: p.title, btns: [btn('Say thank you', () => thank(p), 'primary'), btn('No need', () => noThanks(p))] });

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
  const list = step.loading ? [] : cards(step.focus).filter((c) => !skipped.has(c.key));
  if (!list.length) {
    return h('div.gd-deck', h('div.gd-done', { role: 'status' }, h('p', step.loading ? 'Getting it…' : 'You’ve reviewed everything.'), step.loading ? null : h('button.btn.primary', { type: 'button', onclick: nav.home }, 'Back to start')));
  }
  const c = list[0];
  let leaving = false;
  const away = (dir) => {
    if (leaving) return;
    leaving = true; skipped.add(c.key);
    card.style.transform = `translateX(${dir * 120}%) rotate(${dir * 8}deg)`; card.style.opacity = '0';
    setTimeout(nav.repaint, 200);
  };
  const v = c.item ? itemCard(c.item, { go: nav.go, aside: () => skipped.add(c.key) }) : c.ask ? askCard(c.ask) : thankCard(c.thank);
  const card = h('article.gd-card', { dataset: { key: c.key } },
    v.pic ? h('div.gd-pic', { 'aria-hidden': 'true' }, v.pic) : null,
    h('p.gd-kicker', v.kicker), h('h1', v.title), v.say ? h(`p.gd-say${v.warn ? '.warn' : ''}`, v.say) : null,
    h('div.gd-btns', v.btns, h('button.gd-txt', { type: 'button', onclick: () => away(-1) }, 'Later')));
  draggable(card, away);
  return h('div.gd-deck', card, h('p.gd-count', list.length > 1 ? `${list.length - 1} more after this. Swipe to set one aside.` : 'Last one.'));
}
