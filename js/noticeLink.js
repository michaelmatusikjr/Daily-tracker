// This phone's tie for household notices (#189): sent each start and twice a day; Settings › Reminders shows a refused one.
import * as S from './sync.js';
import { h, toast } from './ui.js';
import { icon } from './icons.js';
import { pushEnabled, accountToken, enablePush, disablePush } from './push.js';

const KEY = 'dailyTracker:watchDevice';
const ERR = 'dailyTracker:watchDeviceErr';
const I = () => S.hhInternals;
let sentThisRun = false, lastArgs = null;
const pushState = () => { try { return JSON.parse(localStorage.getItem('dailyTracker:push') || 'null'); } catch { return null; } };
const readErr = () => { try { return JSON.parse(localStorage.getItem(ERR) || 'null'); } catch { return null; } };

// ---------- this phone ----------
export async function link(aid, { force = false } = {}) {
  lastArgs = aid;
  const st = pushState();
  if (!aid || !st?.deviceId || !st?.token || !pushEnabled() || !accountToken()) return false;
  const mark = `${aid}:${st.deviceId}:${Math.floor(Date.now() / 43200000)}`;
  if (!force && sentThisRun && localStorage.getItem(KEY) === mark) return true;
  try {
    await I().authed('POST', '/api/household/device', { deviceId: st.deviceId, token: st.token });
    localStorage.setItem(KEY, mark); localStorage.removeItem(ERR);
    sentThisRun = true;
    return true;
  } catch (e) {
    localStorage.removeItem(KEY);
    if (e?.status) localStorage.setItem(ERR, JSON.stringify({ code: e.code || (e.status === 403 ? 'UNKNOWN_DEVICE' : 'ERROR'), at: Date.now() }));
    return false;
  }
}

export function linkWarningRow(rerender) {
  const e = readErr();
  if (!e || !pushEnabled() || !accountToken()) return null;
  const full = e.code === 'DEVICE_LIMIT';
  let busy = false;
  const fix = async () => {
    if (busy) return;
    busy = true;
    try {
      const aid = lastArgs || I().readState().accountId;
      let ok = await link(aid, { force: true });
      if (!ok && readErr()?.code === 'UNKNOWN_DEVICE') { // the server no longer has this phone: set it up again
        await disablePush();
        const r = await enablePush();
        if (!r.ok) { toast(r.message, { duration: 8000, force: true }); return; }
        ok = await link(aid, { force: true });
      }
      toast(ok ? 'Fixed. This phone gets household notices again.' : 'Still not working. Check your connection and try again.', { force: true });
    } finally { busy = false; rerender?.(); }
  };
  return h('div.set-row.col.notice-link-warn', { role: 'status' },
    h('span.set-label', 'This phone isn’t getting household notices'),
    h('span.set-desc', full
      ? 'Your account already has the most devices set up for notices. Turn notifications off on one you don’t use any more, then try again.'
      : 'Notices like “done” and “past due” for tasks you follow can’t reach this phone right now.'),
    h('div.set-actions', h('button.btn.primary.small', { type: 'button', id: 'notice-link-fix', onclick: fix }, icon('bell', { size: 16 }), full ? 'Try again' : 'Fix it')));
}

// ---------- owners ----------
let devCount = null, devAt = 0, devBusy = false;
/** Owners: each person's count of devices that can get notices (every 10 minutes at most). */
export function noticeDevices(onLoad) {
  if (!devBusy && Date.now() - devAt > 600000) {
    devBusy = true; devAt = Date.now();
    I().authed('GET', '/api/household/notices')
      .then((r) => { devCount = new Map((r.people || []).map((p) => [p.accountId, p.devices])); onLoad?.(); })
      .catch(() => {})
      .finally(() => { devBusy = false; });
  }
  return devCount;
}
export const noDeviceNote = (counts, aid) => (counts?.get(aid) === 0 ? h('span.set-desc.hh-warn.hh-nodevice', 'No phone set up for notices yet') : null);
