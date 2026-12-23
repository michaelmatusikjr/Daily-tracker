// Guide motion and tab fit. Cards are in place before anything moves, so a skipped animation loses nothing.
const EASE = 'cubic-bezier(.2,.8,.2,1)';
const still = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return true; } };
const play = (el, frames, o) => { if (el?.animate && !still()) el.animate(frames, { easing: EASE, fill: 'backwards', ...o }); };
const UP = [{ opacity: 0, transform: 'translateY(18px)' }, { opacity: 1, transform: 'none' }];

/** how: "open" (the tapped card grows into the new one), "back" or "rise". */
export function arrive(stage, scene, how, from) {
  const folder = scene.matches('.gd-tabs + .gd-stage .gd-folder');
  const lead = folder ? scene : scene.querySelector('.gd-lead, .gd-card, .gd-done');
  if (how === 'back') { play(scene, [{ opacity: 0, transform: 'translateY(-12px) scale(.98)' }, { opacity: 1, transform: 'none' }], { duration: 280 }); return; }
  const grow = how === 'open' && from && lead && !still();
  if (grow) {
    const base = stage.getBoundingClientRect(), css = getComputedStyle(lead);
    const at = (r, backgroundColor) => ({ left: `${r.left - base.left}px`, top: `${r.top - base.top}px`, width: `${r.width}px`, height: `${r.height}px`, backgroundColor });
    const ghost = Object.assign(document.createElement('div'), { className: 'gd-ghost' });
    ghost.setAttribute('aria-hidden', 'true');
    stage.append(ghost);
    ghost.animate([at(from, css.getPropertyValue('--accent')), at(lead.getBoundingClientRect(), css.backgroundColor)], { duration: 300, easing: EASE, fill: 'both' });
    setTimeout(() => ghost.remove(), 300);
    play(lead, [{ opacity: 0 }, { opacity: 0, offset: .7 }, { opacity: 1 }], { duration: 360, easing: 'linear' });
  } else play(lead, UP, { duration: 320 });
  scene.querySelectorAll('.gd-pick').forEach((c, i) => play(c, UP, { duration: 300, delay: (grow ? 160 : 60) + Math.min(i, 8) * 30 }));
}

/** Shows the last tab. No sliver of an older one, and no wedge where the last one meets the card's round corner. */
export function fitTabs(tabs, stage) {
  const last = tabs.lastChild, box = tabs.getBoundingClientRect();
  tabs.scrollLeft = tabs.scrollWidth;
  const cut = [...tabs.children].map((t) => t.getBoundingClientRect()).find((r) => r.left < box.left - 1 && r.right > box.left - 5);
  if (cut && cut.right - box.left < 32) { last.style.minWidth = `${last.offsetWidth + cut.right - box.left + 4}px`; tabs.scrollLeft = tabs.scrollWidth; }
  stage.classList.toggle('flush', last.getBoundingClientRect().right > box.right - 24);
}
