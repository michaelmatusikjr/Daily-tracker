// Guide tab rules, pure: the order of the day's items and what counts as needing this person.

/** Late first, then left over from earlier days, then by time, then any time. */
export function orderItems(items) {
  const rank = (x) => (x.late ? 0 : x.from ? 1 : x.time ? 2 : 3);
  return items.map((x, i) => ({ x, i })).sort((a, b) => rank(a.x) - rank(b.x)
    || (a.x.from && b.x.from ? a.x.k.localeCompare(b.x.k) : 0)
    || (a.x.time || '').localeCompare(b.x.time || '') || a.i - b.i).map(({ x }) => x);
}

/**
 * The review's cards: requests, my late and left-over items, late items of others that I can act on, thanks to send, thanks received.
 * `focus` is the item a tapped notification was about: it comes first, even when nothing else would bring it up.
 */
export function reviewCards({ asks = [], mine = [], others = [], thanks = [], notes = [], focus = null }) {
  const out = [
    ...asks.map((ask) => ({ key: `ask:${ask.id}`, ask })),
    ...mine.filter((x) => x.late || x.from).map((item) => ({ key: item.key, item })),
    ...others.filter((x) => x.late && x.act).map((item) => ({ key: item.key, item })),
    ...thanks.map((thank) => ({ key: `thx:${thank.key}`, thank })),
    ...notes.map((note) => ({ key: `note:${note.tag}`, note })),
  ];
  if (!focus) return out;
  const at = out.findIndex((c) => c.key === focus);
  if (at >= 0) return [out[at], ...out.filter((_, i) => i !== at)];
  const item = [...mine, ...others].find((x) => x.key === focus);
  return item ? [{ key: focus, item }, ...out] : out;
}

/**
 * Thank-you notes in the notification history, newest first; titles are "<name>: <message>". A tag is the same on all of
 * a person's devices.
 */
export function thankNotes(nlog, people, read, since) {
  const tags = new Set(read);
  return Object.values(nlog || {}).filter((e) => /^thanks:/.test(e.tag) && e.at >= since && !tags.has(e.tag) && tags.add(e.tag)).sort((a, b) => b.at - a.at).map((e) => {
    const from = people.filter((p) => e.title.startsWith(`${p.name}: `)).sort((a, b) => b.name.length - a.name.length)[0] || null;
    return { tag: e.tag, at: e.at, url: e.url, from, text: from ? e.title.slice(from.name.length + 2) : e.title, what: e.body };
  });
}

/** Whether person `aid` still has to do entry `e` that day. */
export const stillOn = (e, aid) => (e.mode === 'rotate' ? e.turn === aid && !e.done
  : e.who.includes(aid) && (e.mode === 'everyone' ? !e.doneBy.includes(aid) : !e.done));

/** A tapped reminder's link → the item it is about, or null. Links: docs/sync/households-stage4.md. */
export function linkItem(hash, today) {
  const p = String(hash).split('/').map((x) => { try { return decodeURIComponent(x); } catch { return ''; } });
  const day = (d) => (d === 'today' ? today : /^\d{4}-\d{2}-\d{2}$/.test(d || '') ? d : null);
  if ((p[1] === 'task' || p[1] === 'habit') && p.length === 5 && day(p[4])) return { pid: p[2], key: `${p[1]}:${p[3]}:${day(p[4])}` };
  if (p[1] === 'hhf' && p.length === 4 && day(p[3])) return { key: `fam:${p[2]}:${day(p[3])}` };
  return null;
}
/** At most six cards of a list: the rest is behind More, a step of its own. Null when that part of the list is gone. */
export function few(step, all) {
  const from = step.from || 0, left = all.length - from;
  if (from && left <= 0) return null;
  return left <= 6 ? all.slice(from) : [...all.slice(from, from + 5), { label: 'More', small: `${left - 5} left`, to: { ...step, from: from + 5 } }];
}
