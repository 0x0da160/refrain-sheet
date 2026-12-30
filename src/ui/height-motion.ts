// SPDX-License-Identifier: MIT
/**
 * How an open dialog or form popover changes height (design system D-76):
 * when a choice shows more or fewer fields, the window eases to its new
 * height instead of jumping, and a dialog keeps its top edge, so what was
 * just pressed stays under the pointer. A window the user has moved, sized or
 * maximized keeps the size they gave it. A popover that grew past the edge of
 * the screen moves back in, so its buttons can always be reached.
 */
import { keepInViewport, visualViewportRect } from './popup';

/** `--duration-base` and `--ease-out`: the Web Animations API cannot read a custom property. */
const DURATION_MS = 200;
const EASING = 'cubic-bezier(0.2, 0, 0, 1)';
/** Smaller changes than this (a line's rounding) are not worth a motion. */
const MIN_CHANGE = 4;
/** The least room kept under a dialog that keeps its top edge. */
const EDGE = 16;

function prefersReducedMotion(): boolean {
  return (
    typeof globalThis.matchMedia === 'function' &&
    globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Follow `surface`, already open, until it leaves the page. `keepTop` is for
 * a window centered in the screen, which would otherwise grow both ways; a
 * surface without it was placed next to what opened it.
 */
export function easeHeightChanges(surface: HTMLElement, keepTop: boolean): void {
  let height = surface.offsetHeight;
  let top = surface.getBoundingClientRect().top;
  let motion: Animation | null = null;
  const placedByUser = (): boolean =>
    surface.dataset.dragResized !== undefined || surface.dataset.maximized !== undefined;

  const changed = (): void => {
    if (!surface.isConnected) {
      stop();
      return;
    }
    // Where it is now: part of the way, when a change is still running.
    const from = motion ? surface.getBoundingClientRect().height : height;
    motion?.cancel();
    if (!keepTop && surface.offsetHeight !== height) {
      keepInViewport(surface);
    }
    const to = surface.offsetHeight;
    height = to;
    if (placedByUser() || from === 0 || Math.abs(to - from) < MIN_CHANGE) {
      return;
    }
    if (keepTop) {
      const view = visualViewportRect();
      const lowest = view.top + view.height - EDGE - to;
      top = Math.round(Math.max(EDGE, Math.min(top, lowest)));
      surface.style.marginBlock = `${top}px auto`;
    }
    if (prefersReducedMotion() || typeof surface.animate !== 'function') {
      return;
    }
    const running = surface.animate([{ height: `${from}px` }, { height: `${to}px` }], {
      duration: DURATION_MS,
      easing: EASING,
    });
    motion = running;
    surface.dataset.easing = 'true';
    running.onfinish = running.oncancel = () => {
      if (motion === running) {
        motion = null;
        delete surface.dataset.easing;
      }
    };
  };
  // Told after the change and before it is painted, so no frame shows the new height early.
  const observer = new MutationObserver(changed);
  observer.observe(surface, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['hidden', 'open', 'class'],
  });
  // A turned phone or a resized window centers it afresh.
  const recenter = (): void => {
    if (!surface.isConnected) {
      stop();
    } else if (!placedByUser()) {
      surface.style.marginBlock = '';
      height = surface.offsetHeight;
      top = surface.getBoundingClientRect().top;
    }
  };
  window.addEventListener('resize', recenter);
  function stop(): void {
    observer.disconnect();
    window.removeEventListener('resize', recenter);
  }
}
