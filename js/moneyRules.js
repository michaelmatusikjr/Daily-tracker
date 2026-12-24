// Money for helping: what help pays and who owes whom, in whole cents.
export const MAX_CENTS = 100000;
export const okCents = (v) => Number.isInteger(v) && v > 0 && v <= MAX_CENTS;

export function parseMoney(text) {
  const m = /^\$?\s*(\d{1,3}(?:,\d{3})+|\d+)?(?:\.(\d{1,2}))?$/.exec(String(text ?? '').trim());
  if (!m || (!m[1] && !m[2])) return null;
  const c = Number((m[1] || '0').replace(/,/g, '')) * 100 + Number((m[2] || '0').padEnd(2, '0'));
  return okCents(c) ? c : null;
}
export function fmtMoney(cents) {
  const a = Math.abs(cents), d = String(Math.floor(a / 100)).replace(/\B(?=(\d{3})+$)/g, ',');
  return `${cents < 0 ? '-' : ''}$${d}${a % 100 ? `.${String(a % 100).padStart(2, '0')}` : ''}`;
}

// Every phone must get the same split: leftover cents go by remainder, then id.
export function splitCents(total, counts) {
  const all = [...counts].filter(([, n]) => n > 0), sum = all.reduce((s, [, n]) => s + n, 0);
  if (!sum || total <= 0) return new Map();
  const rows = all.map(([aid, n]) => ({ aid, cents: Math.floor((total * n) / sum), rem: (total * n) % sum }));
  let left = total - rows.reduce((s, r) => s + r.cents, 0);
  rows.sort((a, b) => b.rem - a.rem || (a.aid < b.aid ? -1 : 1));
  for (const r of rows) if (left > 0) { r.cents++; left--; }
  return new Map(rows.filter((r) => r.cents > 0).map((r) => [r.aid, r.cents]));
}

// done: [{ by, price?, handed? }], one per completion (docs/sync/households-money.md).
export function settle({ who, times = 1, value = null, done }) {
  const own = done.filter((d) => d.by === who).length;
  const help = done.filter((d) => d.by !== who);
  const agreed = help.filter((d) => okCents(d.price)), extra = help.filter((d) => !okCents(d.price) && !d.handed);
  const due = new Map(), add = (to, c) => due.set(to, (due.get(to) || 0) + c);
  for (const d of agreed) add(d.by, d.price);
  const open = Math.max(0, times - own - (help.length - extra.length));
  if (okCents(value) && open && extra.length) {
    const counts = new Map();
    for (const d of extra) counts.set(d.by, (counts.get(d.by) || 0) + 1);
    for (const [to, c] of splitCents(value * Math.min(open, extra.length), counts)) add(to, c);
  }
  return [...due].map(([to, cents]) => ({ from: who, to, cents })).sort((a, b) => (a.to < b.to ? -1 : 1));
}

export const helpHidden = ({ viewer, who, canTick, times, done, ended }) =>
  (viewer !== who ? !canTick : !(ended && done.filter((d) => d.by === who || okCents(d.price) || d.handed).length < times));

// A payment's `from` is who paid.
export function balances(debts, payments = []) {
  const net = new Map();
  const add = (from, to, cents) => {
    if (from === to || !Number.isInteger(cents)) return;
    const flip = from > to, k = flip ? `${to} ${from}` : `${from} ${to}`;
    net.set(k, (net.get(k) || 0) + (flip ? -cents : cents));
  };
  for (const d of debts) add(d.from, d.to, d.cents);
  for (const p of payments) add(p.to, p.from, p.cents);
  return [...net].filter(([, c]) => c).map(([k, c]) => {
    const [a, b] = k.split(' ');
    return c > 0 ? { from: a, to: b, cents: c } : { from: b, to: a, cents: -c };
  });
}
