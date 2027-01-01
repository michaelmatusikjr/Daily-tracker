// Guide: what the others at home finished today and yesterday, each with its card (who, when, Say thank you, Mark incomplete).
import * as F from '../family.js';
import { addDays, todayKey } from '../dates.js';
import { clockAt, dayHead, home, openerOf, taskHistory, whoText } from '../taskHistory.js';
import { taskBubble } from '../taskPicField.js';
import { recordList } from './list.js';
import { theirStep } from './news.js';
import { profileOf } from './their.js';

const BACK = 30; // days late a task can be and still be found under the day it was done
const link = (to) => ({ label: 'Completed tasks', small: 'See details, say thank you', icon: 'check', ...to });
export const completedLink = () => link({ to: { id: 'completed', tab: 'Completed' } });
/** From someone's day: closes it, since a thank-you comes from you and not from them. */
export const theirCompleted = (aid) => link({ run: ({ jump }) => jump({ id: 'completed', aid, tab: 'Completed' }) });

function opener(x, go) {
  if (!x.open) return null;
  const { id, k } = x.open, pid = x.own && profileOf(x.own);
  if (x.hh) return () => go({ id: 'news', about: 'family', itemId: F.entryById(id, k) ? id : F.latestOf(id), k, tab: x.title });
  if (pid && x.own !== F.model().me) return () => go(theirStep(`#open/hh/${[x.own, pid, 'task', id, k].map(encodeURIComponent).join('/')}`, false));
  return openerOf(x);
}
function row(x, go, today, me) {
  const pic = taskBubble(x.item);
  pic.setAttribute('aria-hidden', 'true');
  return { group: dayHead(x.day, today), pic, label: x.title || 'A task', small: whoText(x), value: clockAt(x.at) || 'Done', who: x.by.find((a) => a !== me), run: opener(x, go) };
}
export const COMPLETED = {
  completed(step, go) {
    const m = home(), today = todayKey(), since = addDays(today, -1);
    if (!m) return null;
    const { aid = null } = step, H = taskHistory(addDays(today, -BACK), today), name = aid && F.personOf(aid)?.name;
    const rows = H.rows.filter((x) => !x.week && !x.gone && x.day >= since && x.by.some((a) => (aid ? a === aid : a !== m.me))).sort((a, b) => b.day.localeCompare(a.day) || b.at - a.at);
    return {
      tab: 'Completed', who: aid, title: name ? `What ${name} finished` : 'Completed tasks',
      say: rows.length ? 'Tap one to see its details or say thank you.' : H.loading ? 'Getting everyone’s tasks…' : 'Nothing finished today or yesterday.',
      list: rows.length ? recordList(step, rows.map((x) => row(x, go, today, m.me)), 12) : null,
    };
  },
};
