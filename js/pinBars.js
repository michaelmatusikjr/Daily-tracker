// Keeps the tab bar and + button on the bottom edge in the iPhone Home Screen app; iOS can strand them mid-screen
// after the keyboard or an app switch. Not in Safari tabs, whose height changes with the toolbar.

const STUCK_MIN = 40;
const SLACK = 2;

export function pinOffset({ fullH, innerH, navBottom, current = 0, typing = false }) {
  if (typing || !(fullH > 0)) return 0;
  const base = navBottom > 0 ? navBottom - current : innerH;
  const gap = fullH - base;
  return gap > SLACK && gap < fullH * 0.7 ? Math.round(gap) : 0;
}

export function rememberFull(seen, width, innerH, typing) {
  const full = Math.max(seen.get(width) || 0, typing ? 0 : innerH);
  seen.set(width, full);
  return full;
}

const isTyping = () => !!document.activeElement?.matches?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]');

let installed = false;
export function initPinBars({ standalone = window.navigator.standalone === true } = {}) {
  if (installed || !standalone || Math.min(screen.width, screen.height) >= 600) return;
  installed = true;
  const root = document.documentElement;
  const phone = window.matchMedia('(max-width: 899px)');
  const seen = new Map();
  let current = 0, restored = false, raf = 0, want = false;

  const set = (y) => {
    if (y === current) return;
    current = y;
    if (y) root.style.setProperty('--pin-y', y + 'px'); else root.style.removeProperty('--pin-y');
  };
  // WebKit measures the viewport again.
  const restore = () => {
    const app = document.querySelector('.app');
    if (!app) return;
    const y = window.scrollY;
    app.style.display = 'none'; void app.offsetHeight; app.style.display = '';
    window.scrollTo(0, y);
  };
  const run = (mayRestore) => {
    const typing = isTyping();
    if (!phone.matches) { set(0); return; }
    const fullH = rememberFull(seen, window.innerWidth, window.innerHeight, typing);
    if (typing) { set(0); return; }
    const stuck = fullH - window.innerHeight > STUCK_MIN;
    if (!stuck) restored = false;
    else if (mayRestore && !restored) {
      restored = true;  // once per episode: a failed try mustn't flicker
      restore();
      requestAnimationFrame(() => run(false));
      return;
    }
    const nav = document.getElementById('nav');
    const r = nav?.getBoundingClientRect();
    set(pinOffset({ fullH, innerH: window.innerHeight, navBottom: r && r.height > 0 ? r.bottom : 0, current, typing }));
  };
  const soon = (mayRestore = true) => {
    want = want || mayRestore;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => { const w = want; want = false; run(w); });
  };

  window.addEventListener('resize', () => soon());
  window.visualViewport?.addEventListener('resize', () => soon());
  window.addEventListener('scroll', () => soon(false), { passive: true });
  window.addEventListener('pageshow', () => soon());
  phone.addEventListener?.('change', () => soon());
  document.addEventListener('focusout', () => { setTimeout(() => soon(), 200); setTimeout(() => soon(), 700); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    soon(); setTimeout(() => soon(), 300); setTimeout(() => soon(), 1000);
  });
  run(false);
}
