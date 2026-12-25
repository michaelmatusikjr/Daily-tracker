import { isSheetOpen } from './ui.js';

let deferredPrompt = null;
const RELOAD_KEY = 'dailyTracker:reloadedFor';

function busy() {
  if (isSheetOpen()) return true;
  // A name typed into the welcome tour counts even after focus moves to its buttons.
  if (String(document.querySelector('.ob-name')?.value || '').trim()) return true;
  const el = document.activeElement;
  if (!el || el === document.body) return false;
  if (el.isContentEditable) return (el.textContent || '').trim() !== '';
  if (el.matches?.('input, textarea')) return String(el.value || '').trim() !== '';
  return false;
}

let pendingReload = null;
/** Never reload while the user is typing or has a sheet open, and at most once per target version per tab (no reload loop). */
export function safeReload(target) {
  try { if (sessionStorage.getItem(RELOAD_KEY) === target) return false; } catch { /* ignore */ }
  const go = () => {
    try { sessionStorage.setItem(RELOAD_KEY, target); } catch { /* ignore */ }
    window.location.reload();
  };
  whenIdle(go);
  return true;
}

function whenIdle(fn) {
  if (!busy()) { fn(); return; }
  if (pendingReload) { pendingReload.fns.push(fn); return; }
  const run = () => { if (!pendingReload || busy()) return; const fns = pendingReload.fns; clearInterval(pendingReload.t); document.removeEventListener('focusout', onOut); pendingReload = null; fns.forEach((f) => f()); };
  const onOut = () => setTimeout(run, 50);
  pendingReload = { fns: [fn], t: setInterval(run, 1000) };
  document.addEventListener('focusout', onOut);
}
const listeners = new Set();

export const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
let installedNow = false; // installed from this tab, which itself stays a browser tab
export const isInstalled = () => installedNow || isStandalone();
export const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const canInstall = () => !!deferredPrompt;
export const onInstallChange = (fn) => listeners.add(fn);

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e;
  listeners.forEach((l) => l());
});
window.addEventListener('appinstalled', () => { installedNow = true; deferredPrompt = null; listeners.forEach((l) => l()); });

export async function promptInstall() {
  if (!deferredPrompt) return null;
  deferredPrompt.prompt();
  const choice = await deferredPrompt.userChoice.catch(() => null);
  deferredPrompt = null;
  if (choice?.outcome === 'accepted') installedNow = true;
  listeners.forEach((l) => l());
  return choice?.outcome || null;
}

function activateUpdate(worker) {
  whenIdle(() => worker.postMessage({ type: 'SKIP_WAITING' }));
}

export function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  let refreshing = false;
  // Only reload when an existing controller is replaced (an update), not on first install.
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (refreshing || !hadController) return;
    refreshing = true;
    safeReload('controller');
  });
  window.addEventListener('load', async () => {
    try {
      const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' });
      if (reg.waiting && navigator.serviceWorker.controller) activateUpdate(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const nw = reg.installing;
        nw?.addEventListener('statechange', () => {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) activateUpdate(nw);
        });
      });
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    } catch (e) {
      console.warn('Service worker registration failed', e);
    }
  });
}
