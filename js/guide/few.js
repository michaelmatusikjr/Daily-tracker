// Guide: at most six cards of a list; the rest is behind More, a step of its own. Null when that part of the list is gone.
export function few(step, all) {
  const from = step.from || 0, left = all.length - from;
  if (from && left <= 0) return null;
  return left <= 6 ? all.slice(from) : [...all.slice(from, from + 5), { label: 'More', small: `${left - 5} left`, to: { ...step, from: from + 5 } }];
}
