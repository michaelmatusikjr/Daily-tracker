// Stats › Tasks: every assigned time, by task or by day, and one task's own history.
import { h, openSheet } from '../ui.js';
import { icon } from '../icons.js';
import { ctx } from '../ctx.js';
import { getState, subscribe } from '../store.js';
import { todayKey, rangeLabel } from '../dates.js';
import { taskBubble } from '../taskPicField.js';
import { personAvatar } from '../assignUi.js';
import * as F from '../family.js';
import { onFamilyChange } from '../household.js';
import { PERIODS, periodRange } from '../pulseLogic.js';
import { STATES, WEEK_STATES, byTask, counts, isTheirs, tally, weekCounts } from '../taskLog.js';
import { aboutText, dayHead, dayName, faceOf, firstOf, home, nameOf, openerOf, people, stateText, taskHistory, weekName, weekRow, whoText } from '../taskHistory.js';
import { openRangePicker, periodMenu } from './widgets.js';

const LABEL = { all: 'All', missed: 'Missed', late: 'Late', done: 'Done', short: 'Short', hit: 'Hit' };
const STRIP = 14, PAGE = 60;

// ---------- the period, one for the whole page ----------
export function period() {
  const r = periodRange(ctx.ui.statsPeriod, getState(), todayKey(), ctx.ui.statsCustom || {});
  if (r.id === 'all') r.from = firstOf();
  ctx.ui.statsPeriod = r.id;
  return { ...r, name: r.id === 'custom' ? rangeLabel(r.from, r.to) : PERIODS.find((p) => p.value === r.id).label };
}
export function periodButton(redraw, idp = 'st-per') {
  const r = period();
  return periodMenu(PERIODS, r.id, (v) => {
    if (v !== 'custom') { ctx.ui.statsPeriod = v; redraw(); return; }
    const c = r.id === 'custom' ? r : {};
    openRangePicker({ from: c.from, to: c.to, earliest: firstOf(), onDone: (from, to) => { ctx.ui.statsCustom = { from, to }; ctx.ui.statsPeriod = 'custom'; redraw(); } });
  }, idp, r.id === 'custom' ? r.name : null);
}

// ---------- pieces ----------
const chips = (label, list, on, pick, idp) => h('div.st-chips.no-swipe', { role: 'group', 'aria-label': label }, list.map(([id, text]) => h('button.chip-btn', { type: 'button', id: `${idp}-${id || 'all'}`, 'aria-pressed': String(id === on), onclick: () => { if (id !== on) pick(id); } }, text)));
const face = (aid) => { const p = aid && F.personOf(aid); return p ? personAvatar(p, 18) : null; };
const mark = (st) => h('i', { dataset: { st } });
/** The last times, oldest first: one box a time, or one a week for a times-a-week task. */
export function strip(g) {
  if (g.weekly) return h('span.tl-strip.weeks', { 'aria-hidden': 'true' }, g.weeks.slice(0, 5).reverse().map((w) => h('i', { dataset: { st: w.st } }, `${w.n}/${w.times}`)));
  return h('span.tl-strip', { 'aria-hidden': 'true' }, g.rows.slice(0, STRIP).reverse().map((r) => mark(r.st)));
}
export const doneOf = (g) => (g.weekly ? (g.w.all ? `${g.w.hit} of ${g.w.all} week${g.w.all === 1 ? '' : 's'}` : 'No full week yet') : `${g.rows.filter((r) => r.by.length).length} of ${g.c.all} done`);
export const missedOf = (g) => (g.weekly ? (g.w.short ? `${g.w.short} short` : null) : [g.c.missed && `${g.c.missed} missed`, g.rows.some((r) => r.st === 'open') && `${g.rows.filter((r) => r.st === 'open').length} late`].filter(Boolean).join(', ') || null);

function row(x, title = true) {
  const run = openerOf(x), who = home() || x.week ? whoText(x) : null;
  const kids = [title ? h('span.hh-tpic', { 'aria-hidden': 'true' }, taskBubble(x.item)) : null,
    h('span.tl-main', h('span.tl-title', title ? x.title || (x.gone ? 'Deleted item' : 'A task') : dayName(x.k)), who || x.gone ? h('span.tl-who', home() ? face(faceOf(x)) : null, [who, x.gone && x.title ? 'Deleted' : null].filter(Boolean).join(' · ')) : null),
    h('span.tl-st', { dataset: { st: x.st } }, stateText(x)), run ? icon('chevronRight', { size: 16 }) : null];
  const attrs = { dataset: { id: x.id, k: x.k, st: x.st } };
  return run ? h('button.tl-row', { type: 'button', ...attrs, onclick: run }, kids) : h('div.tl-row', attrs, kids);
}
function weekLine(w0) {
  const w = weekRow(w0), run = openerOf(w), tone = { hit: 'done', short: 'missed' }[w.st] || w.st;
  const kids = [h('span.tl-main', h('span.tl-title', weekName(w)), h('span.tl-who', w.days.length ? w.days.map((d) => h('span.tl-day', home() ? face(d.by[0]) : null, dayName(d.k).split(',')[0])) : 'Nobody did it', w.who && home() ? ` · ${nameOf(w.who)}` : null, w.st === 'part' ? ' · part of a week' : null)),
    h('span.tl-st', { dataset: { st: tone } }, `${w.n} of ${w.times}`), run ? icon('chevronRight', { size: 16 }) : null];
  const attrs = { dataset: { week: w.from, st: w.st } };
  return run ? h('button.tl-row', { type: 'button', ...attrs, onclick: run }, kids) : h('div.tl-row', attrs, kids);
}
/** A long list, a page at a time. `name`: a redraw of the same list keeps what was opened. */
const opened = { name: '', n: PAGE };
function paged(name, list, draw, wrap) {
  if (opened.name !== name) Object.assign(opened, { name, n: PAGE });
  let shown = opened.n;
  const box = h('div');
  const fill = () => {
    const left = list.length - shown;
    box.replaceChildren(...[wrap(list.slice(0, shown).map(draw)), left > 0 ? h('button.btn.secondary.st-more', { type: 'button', onclick: () => { opened.n = shown += PAGE; fill(); } }, `Show ${Math.min(left, PAGE)} more`) : null].flat().filter(Boolean));
  };
  fill();
  return box;
}
const card = (kids) => h('section.card.tl-card', kids);
const nothing = (text) => h('section.card', h('p.muted.small', { id: 'tl-empty' }, text));
const stateChips = (c, on, pick, idp, order = Object.keys(c)) => chips('Show', order.map((id) => [id, `${LABEL[id]} ${c[id]}`]), on, pick, idp);

/** How it went in a few words, from `tally`. */
export const tallyLine = (n) => h('b.tl-n', 'times' in n ? `${n.times} time${n.times === 1 ? '' : 's'}` : [`${n.done} ${n.weeks ? 'hit' : 'done'} · `, h(n.missed ? 'em' : 'span', `${n.missed} ${n.weeks ? 'short' : 'missed'}`)]);
/** Everyone, then a line for each person; a tap shows only theirs. */
const whoRows = (g, ppl, who, pick) => h('section.card.tl-card.tl-ppl', { role: 'group', 'aria-label': 'Whose' }, [null, ...ppl.map((p) => p.aid)].map((aid) => {
  const n = tally(g, aid);
  return h('button.tl-row', { type: 'button', id: `tls-who-${aid || 'all'}`, 'aria-pressed': String(aid === who), onclick: () => pick(aid) }, aid ? face(aid) : icon('user', { size: 18 }), h('span.tl-main', h('span.tl-title', aid ? nameOf(aid) : 'Everyone')), tallyLine(n));
}));

// ---------- the tab ----------
export function tasksTab(aid) {
  const r = period(), by = ctx.ui.statsBy || 'task', H = taskHistory(r.from, r.to, aid), set = (k) => (v) => { ctx.ui[k] = v; ctx.rerender(); };
  const out = [chips('Order', [['day', 'By day'], ['task', 'By task']], by, set('statsBy'), 'tl-by')];
  if (by === 'task') {
    const groups = byTask(H.rows, H.weeks);
    out.push(groups.length ? h('section.card.tl-card', { id: 'tl-tasks' }, groups.map((g) => h('button.tl-row.tl-task', { type: 'button', dataset: { key: g.key }, onclick: () => openTaskLog(g.key, { aid }) },
      h('span.hh-tpic', { 'aria-hidden': 'true' }, taskBubble(g.once ? { title: '', emoji: '📌' } : g.item)), h('span.tl-main', h('span.tl-title', g.title), strip(g)),
      h('span.tl-sum', h('b', doneOf(g)), missedOf(g) ? h('em', missedOf(g)) : null), icon('chevronRight', { size: 16 })))) : nothing('No tasks were due in this period.'));
  } else {
    const c = counts(H.rows), on = ctx.ui.statsShow || 'all', rows = H.rows.filter(STATES[on]);
    out.push(stateChips(c, on, set('statsShow'), 'tl-show'));
    out.push(rows.length ? paged(`day ${r.from} ${r.to} ${on} ${aid}`, rows, (x) => x, (shown) => {
      const days = new Map();
      for (const x of shown) days.set(x.k, [...(days.get(x.k) || []), x]);
      return [...days].map(([k, l]) => h('section.tl-dayset', { dataset: { day: k } }, h('h2.section-title', dayHead(k)), card(l.map((x) => row(x)))));
    }) : nothing('Nothing here in this period.'));
  }
  if (H.loading) out.push(h('p.muted.small.hh-note', { id: 'tl-loading' }, 'Getting everyone’s own tasks…'));
  if (H.missing.length) out.push(h('p.muted.small.hh-note', `${H.missing.join(' and ')}: only household tasks for now. Their own show once their phone has synced.`));
  return out;
}

// ---------- one task, every time ----------
export function openTaskLog(key, { aid = null } = {}) {
  let who = aid, show = 'all';
  const body = h('div.tl-sheet');
  const draw = () => {
    const r = period(), H = taskHistory(r.from, r.to), g = byTask(H.rows.filter((x) => key === 'once' || x.key === key), H.weeks.filter((w) => w.key === key)).find((x) => x.key === key || (key !== 'once' && x.once));
    const on = (id) => (v) => { if (id === 'who') who = v; else show = v; draw(); };
    const seen = (x) => isTheirs(x, who), all = g ? [...g.rows, ...g.weeks] : [];
    const ppl = people().filter((p) => p.aid === who || all.some((x) => isTheirs(x, p.aid)));
    const top = h('div.tl-top', h('p.muted.small', g && key !== 'once' ? aboutText(g) : ''), periodButton(() => { draw(); ctx.rerender(); }, 'tls-per'));
    const whoChips = ppl.length > 1 ? whoRows(g, ppl, who, on('who')) : null;
    if (!g) { body.replaceChildren(top, nothing('Nothing in this period.')); return; }
    if (g.weekly) {
      const weeks = g.weeks.filter(seen), c = weekCounts(weeks);
      if (!WEEK_STATES[show]) show = 'all';
      body.replaceChildren(...[top, h('h3.tl-hit', { id: 'tls-hit' }, c.all ? `Hit ${c.hit} of ${c.all} week${c.all === 1 ? '' : 's'}` : 'No full week yet'), stateChips(c, show, on('show'), 'tls-show'), whoChips,
        weeks.some(WEEK_STATES[show]) ? paged(`${key} ${show} ${who}`, weeks.filter(WEEK_STATES[show]), weekLine, card) : nothing('Nothing here in this period.')].filter(Boolean));
      return;
    }
    const rows = g.rows.filter(seen);
    body.replaceChildren(...[top, h('h3.tl-hit', 'Every time'), stateChips(counts(rows), show, on('show'), 'tls-show'), whoChips,
      rows.some(STATES[show]) ? paged(`${key} ${show} ${who}`, rows.filter(STATES[show]), (x) => row(x, key === 'once'), card) : nothing('Nothing here in this period.')].filter(Boolean));
  };
  draw();
  const offs = [subscribe(() => draw()), onFamilyChange(() => draw())];
  const name = key === 'once' ? 'One-time tasks' : null, r = period(), found = name ? null : taskHistory(r.from, r.to).rows.find((x) => x.key === key)?.title || F.itemById(F.latestOf(key))?.item.title;
  return openSheet({ title: name || found || 'Task history', content: body, cls: 'tl-sheet-wrap', onClose: () => offs.forEach((off) => off()) });
}
