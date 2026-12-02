// The tour viewer shared by What's new (js/whatsNew.js) and the welcome tour (js/onboarding.js): a full-screen dialog with short pages
// (badge, title, one line, optionally more controls) over ONE practice copy of the app (demo.html in a single iframe) where Tooz acts
// the page out for real (js/demos.js). Skip closes everything; swipe or Next goes to the next page; Replay plays the page again on a
// fresh copy. The iframe is covered by a swipe-catcher: the person never operates the copy, horizontal swipes page the viewer, taps do nothing.
//
// openTourViewer({ label, brand, pages, at, lastLabel, rootClass, onClose })
//   pages: [{ badge?, badgeKind?, art?, title, text?, list?, extra? (a node), demo? (a key of DEMOS in js/demos.js) }]
//   onClose({ completed }) runs after the viewer has closed: completed = Next on the last page (false for Skip / Escape).
// Returns { close, root }.
import { h, reducedMotion } from './ui.js';
import { icon } from './icons.js';
import { getState } from './store.js';

/** Where the practice copy lives (relative, so the GitHub Pages sub-path works), with the person's theme and accent so it looks like their app. */
function demoUrl() {
  const u = new URL('demo.html', document.baseURI);
  const s = getState().settings;
  if (s.theme === 'light' || s.theme === 'dark') u.searchParams.set('theme', s.theme);
  if (s.accent) u.searchParams.set('accent', s.accent);
  if (s.accent === 'custom' && s.accentCustom) u.searchParams.set('custom', s.accentCustom);
  return u.href;
}

/**
 * Can the practice copy be shown? Not while an older service worker is active but not controlling this page: its cache would not
 * know demo.html (or would hand back the app). Then the viewer shows the pages' text only.
 */
export async function demoAvailable() {
  try {
    const sw = navigator.serviceWorker;
    if (!sw || typeof sw.getRegistration !== 'function') return true;
    const reg = await Promise.race([sw.getRegistration(), new Promise((r) => setTimeout(() => r(undefined), 1500))]);
    if (reg && reg.active && !sw.controller) return false;
  } catch { /* no service worker support: fine */ }
  return true;
}

export function openTourViewer({ label, brand, pages, at = 0, lastLabel = 'Done', rootClass = '', onClose = null }) {
  const prevFocus = document.activeElement;
  const track = h('div.ob-track.wn-track', { tabindex: '-1' });
  const dots = h('div.ob-dots', { role: 'tablist', 'aria-label': 'Tour steps' });
  pages.forEach((c, i) => {
    track.append(h(`section.ob-slide.wn-card${c.demo ? '' : '.wn-nodemo'}`, { 'aria-roledescription': 'slide', 'aria-label': `${i + 1} of ${pages.length}` },
      c.badge ? h('span.wn-badge', { class: 'k-' + (c.badgeKind || 'feature') }, c.badge) : null,
      c.art || null,
      h('h2.ob-title', c.title),
      c.text ? h('p.ob-text', c.text) : null,
      c.list ? h('ul.wn-fixes', c.list.map((f) => h('li', f))) : null,
      c.extra || null));
    dots.append(h('button.ob-dot', { type: 'button', role: 'tab', 'aria-label': `Go to ${c.title}`, onclick: () => goTo(i) }));
  });
  const frame = h('iframe.wn-frame', { title: 'A practice copy of the app', tabindex: '-1', 'aria-hidden': 'true' });
  const catcher = h('div.wn-catcher', { 'aria-hidden': 'true' });
  const stage = h('div.wn-stage', frame, catcher);
  const count = h('span.wn-count', { 'aria-live': 'polite' });
  const next = h('button.btn.primary.ob-next', { type: 'button', onclick: () => (current() < pages.length - 1 ? goTo(current() + 1) : close(true)) }, 'Next');
  const replay = h('button.btn.ghost.small.wn-replay', { type: 'button', onclick: () => run(current()) }, icon('refresh', { size: 16 }), 'Replay');
  const skip = h('button.btn.ghost.ob-skip', { type: 'button', onclick: () => close(false) }, 'Skip');
  const root = h(`div.onboarding.wn-viewer${rootClass ? '.' + rootClass : ''}`, { role: 'dialog', 'aria-modal': 'true', 'aria-label': label },
    h('div.ob-panel',
      h('div.ob-top', h('span.ob-brand', icon(brand.icon || 'sparkles', { size: 16 }), brand.text), count, skip),
      track, stage,
      h('div.ob-foot', dots, replay, next)));
  const current = () => Math.min(pages.length - 1, Math.max(0, Math.round(track.scrollLeft / Math.max(1, track.clientWidth))));
  const goTo = (i) => track.scrollTo({ left: Math.max(0, Math.min(pages.length - 1, i)) * track.clientWidth, behavior: reducedMotion() ? 'auto' : 'smooth' });

  // ---- the practice copy: reloaded and played again on every page ----
  let token = 0, shown = -1, closed = false, defs = null, canDemo = null;
  const stopDemo = () => { try { frame.contentWindow?.__demo?.stop?.(); } catch { /* the copy is gone or still loading */ } };
  const loadFrame = () => new Promise((resolve) => {
    const done = () => { frame.removeEventListener('load', done); resolve(); };
    frame.addEventListener('load', done);
    if (frame.getAttribute('src') && frame.contentWindow) { try { frame.contentWindow.location.replace(demoUrl()); return; } catch { /* fall through */ } }
    frame.src = demoUrl();
  });
  async function run(i) {
    const mine = ++token;
    stopDemo();
    shown = i;
    const pg = pages[i];
    if (pg.demo && canDemo === null) canDemo = await demoAvailable();
    if (mine !== token || closed) return;
    const stageOn = !!pg.demo && canDemo !== false;
    root.classList.toggle('wn-nostage', !stageOn);
    root.dataset.demo = stageOn ? 'loading' : 'none';
    replay.hidden = !stageOn;
    if (!stageOn) return;
    try {
      defs = defs || (await import('./demos.js')).DEMOS;
      const def = defs[pg.demo];
      if (!def) return;
      await loadFrame();
      if (mine !== token || closed) return;
      const api = frame.contentWindow.__demo;
      await api.ready;
      if (mine !== token || closed) return;
      // A field Tooz types into takes the keyboard focus with it: give it back to the viewer.
      frame.contentWindow.addEventListener('focusin', () => setTimeout(() => { if (!closed && document.activeElement === frame) (lastFocus && root.contains(lastFocus) ? lastFocus : next).focus({ preventScroll: true }); }, 0));
      await def.setup?.(api);
      if (mine !== token || closed) return;
      root.dataset.demo = 'playing';
      await api.play(def.steps(api));
      if (mine === token) root.dataset.demo = 'done';
    } catch (e) {
      if (mine === token) root.dataset.demo = 'error';
      try { console.warn('Tour demo:', e); } catch { /* ignore */ }
    }
  }

  function sync() {
    const c = current();
    [...dots.children].forEach((d, i) => d.setAttribute('aria-selected', String(i === c)));
    next.textContent = c === pages.length - 1 ? lastLabel : 'Next';
    count.textContent = `${c + 1} of ${pages.length}`;
    [...track.children].forEach((s, i) => s.classList.toggle('active', i === c)); // snips restart their animation when shown
  }
  // A page change starts that page's demo once the track has settled (a smooth scroll fires many events).
  let settle = 0;
  track.addEventListener('scroll', () => {
    requestAnimationFrame(sync);
    clearTimeout(settle);
    settle = setTimeout(() => { if (!closed && current() !== shown) run(current()); }, 140);
  }, { passive: true });

  // ---- swipe-catcher: horizontal swipes page the viewer, taps do nothing ----
  let sx = null, sy = 0;
  catcher.addEventListener('pointerdown', (e) => { sx = e.clientX; sy = e.clientY; });
  catcher.addEventListener('pointerup', (e) => {
    if (sx === null) return;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    sx = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.3) goTo(current() + (dx < 0 ? 1 : -1));
  });
  catcher.addEventListener('pointercancel', () => { sx = null; });
  catcher.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); });

  let lastFocus = null;
  root.addEventListener('focusin', (e) => { lastFocus = e.target; });
  function onKey(e) {
    if (e.key === 'Tab') {
      const f = [...root.querySelectorAll('button, input')].filter((x) => x.offsetParent !== null && !x.closest('.wn-stage'));
      const first = f[0], last = f[f.length - 1];
      if (!root.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      return;
    }
    if (e.key === 'Escape') close(false);
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
    if (e.key === 'ArrowRight' && !typing) goTo(current() + 1);
    if (e.key === 'ArrowLeft' && !typing) goTo(current() - 1);
  }
  document.addEventListener('keydown', onKey);
  const behind = [...document.querySelectorAll('body > .app, body > .fab, body > .skip-link, body > #toasts')];
  behind.forEach((el) => el.setAttribute('inert', ''));
  function close(completed = false) {
    if (closed) return;
    closed = true; token++;
    clearTimeout(settle);
    stopDemo();
    behind.forEach((el) => el.removeAttribute('inert'));
    document.removeEventListener('keydown', onKey);
    root.classList.remove('show');
    setTimeout(() => root.remove(), 250);
    if (prevFocus && document.contains(prevFocus)) prevFocus.focus?.();
    onClose?.({ completed });
  }
  document.body.append(root);
  requestAnimationFrame(() => {
    root.classList.add('show');
    const start = Math.max(0, Math.min(pages.length - 1, at));
    track.scrollLeft = start * track.clientWidth;
    sync();
    next.focus();
    run(start);
  });
  return { close, root };
}
