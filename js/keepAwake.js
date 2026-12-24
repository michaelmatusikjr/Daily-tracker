// Screen wake lock.
// iOS drops the lock whenever the app leaves the front, and one new request on the way back isn't enough: it can be refused
// (after iOS reloaded the app it needs a tap first), hang, be granted without holding, or come before the old lock's `release` event.
const CHECK_MS = 3000; // asks again while nothing is held
const SETTLE_MS = 1500; // a second, fresh lock once the app is fully back
const HUNG_MS = 5000;
const CLEAR_MS = 1000;
const TAPS = ['touchend', 'click', 'keydown'];

/** Holds a screen wake lock while the app is in front, until the returned function is called. */
export function keepAwake({ doc = document, win = window, nav = navigator } = {}) {
  let lock = null, stopped = false, run = 0, askedAt = 0, fresh = false, settleId = 0;
  const release = (l) => { try { Promise.resolve(l?.release()).catch(() => {}); } catch { /* already gone */ } };
  const letGo = () => { const l = lock; lock = null; askedAt = 0; run++; release(l); };
  const ask = async () => {
    if (stopped || doc.visibilityState !== 'visible' || !nav.wakeLock) return;
    if (lock && !lock.released) return;
    if (askedAt && Date.now() - askedAt < HUNG_MS) return;
    const my = ++run;
    askedAt = Date.now();
    let got = null;
    try { got = await nav.wakeLock.request('screen'); } catch { /* refused: the next check or tap asks again */ }
    if (my !== run) { release(got); return; } // overtaken by a newer request, or stopped
    askedAt = 0;
    lock = got;
    got?.addEventListener('release', () => { if (lock === got) lock = null; });
  };
  /**
   * An iPhone can keep the screen on after the last lock is released, when locks were let go and taken again in quick
   * succession (as on the tap that ends a workout). One more lock, taken and released calmly, makes it look again.
   */
  const clearIdle = () => setTimeout(async () => {
    if (doc.visibilityState !== 'visible' || !nav.wakeLock) return;
    try { const l = await nav.wakeLock.request('screen'); setTimeout(() => release(l), CLEAR_MS); } catch { /* refused: nothing to clear with */ }
  }, CLEAR_MS);
  const renew = () => { letGo(); ask(); };
  const back = () => {
    clearTimeout(settleId);
    if (doc.visibilityState !== 'visible') { letGo(); return; }
    fresh = true;
    renew();
    settleId = setTimeout(renew, SETTLE_MS);
  };
  const onTap = () => { if (fresh) { fresh = false; renew(); } else ask(); };

  doc.addEventListener('visibilitychange', back);
  win.addEventListener('pageshow', back);
  TAPS.forEach((t) => doc.addEventListener(t, onTap, true));
  const checkId = setInterval(ask, CHECK_MS);
  ask();
  return () => {
    stopped = true;
    clearInterval(checkId);
    clearTimeout(settleId);
    doc.removeEventListener('visibilitychange', back);
    win.removeEventListener('pageshow', back);
    TAPS.forEach((t) => doc.removeEventListener(t, onTap, true));
    letGo();
    clearIdle();
  };
}
