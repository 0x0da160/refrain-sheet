// SPDX-License-Identifier: MIT
/**
 * Pressing the button that opened a popup closes it (design system D-121). A
 * popup closes as soon as a press lands outside it, before the press becomes a
 * click, so the click on its own button would open it again at once.
 */

/** What a popup was opened from: the element, or how to find it when it is drawn again meanwhile. */
export type Opener = Element | string;

function isOn(opener: Opener, target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  return typeof opener === 'string' ? target.closest(opener) !== null : opener.contains(target);
}

/**
 * Call when `press` (a pointerdown, mousedown or touchstart) closed a popup:
 * the click it ends in does nothing when it is on the popup's `opener`.
 */
export function closesOnly(press: Event, ...openers: Array<Opener | undefined>): void {
  const on = (target: EventTarget | null): boolean =>
    openers.some((opener) => opener !== undefined && isOn(opener, target));
  if (!on(press.target)) {
    return;
  }
  const stop = (): void => {
    window.removeEventListener('click', swallow, true);
    window.removeEventListener('pointerdown', stop, true);
    window.removeEventListener('keydown', stop, true);
  };
  const swallow = (event: Event): void => {
    stop();
    if (on(event.target)) {
      event.stopImmediatePropagation();
      event.preventDefault();
    }
  };
  window.addEventListener('click', swallow, true);
  // The press was not a click after all (held, moved away), or a key presses the button: nothing to swallow.
  window.addEventListener('pointerdown', stop, true);
  window.addEventListener('keydown', stop, true);
}
