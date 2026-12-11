// No zoom except in the photo viewer (iPhone Safari ignores the viewport setting).

const INTERACTIVE = 'button, a, input, textarea, select, label, summary, [role="button"], [contenteditable], .has-menu, li, .task, .habit-row';
const inViewer = (t) => !!(t && t.closest && t.closest('.photo-viewer'));
const targetOf = (e) => (e.target && e.target.nodeType === 1 ? e.target : e.target?.parentElement);

let installed = false;
export function initNoZoom() {
  if (installed) return;
  installed = true;
  const block = (e) => { if (!inViewer(targetOf(e))) e.preventDefault(); };
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((n) => document.addEventListener(n, block, { passive: false }));
  document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) block(e); }, { passive: false });
  document.addEventListener('wheel', (e) => { if (e.ctrlKey) block(e); }, { passive: false });
  // Safety net: snap back a zoom left behind, unless the photo viewer is open.
  const vv = window.visualViewport;
  if (vv) {
    let cooling = false;
    vv.addEventListener('resize', () => {
      if (cooling || vv.scale <= 1.02 || document.body.classList.contains('viewer-open') || document.querySelector('.photo-viewer')) return;
      cooling = true; resetZoom(); setTimeout(() => { cooling = false; }, 600);
    });
  }
  // Blank areas only: a button's second tap is a real action.
  let lastEnd = 0;
  document.addEventListener('touchend', (e) => {
    const now = Date.now();
    const quick = now - lastEnd < 350;
    lastEnd = now;
    const t = targetOf(e);
    if (quick && e.touches.length === 0 && !inViewer(t) && !(t && t.closest && t.closest(INTERACTIVE))) e.preventDefault();
  }, { passive: false });
}

let origViewport = null;
export function resetZoom() {
  const meta = document.querySelector('meta[name="viewport"]');
  if (!meta) return;
  if (origViewport === null) origViewport = meta.getAttribute('content');
  const orig = origViewport;
  meta.setAttribute('content', orig + ', maximum-scale=1, minimum-scale=1');
  setTimeout(() => meta.setAttribute('content', orig), 250);
}

export function resetZoomIfStuck() {
  const vv = window.visualViewport;
  if (vv && vv.scale > 1.02 && !document.body.classList.contains('viewer-open') && !document.querySelector('.photo-viewer')) resetZoom();
}
