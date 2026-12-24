// SPDX-License-Identifier: MIT
/**
 * How a floating surface appears (design system D-64): a menu or a small
 * window opened with the pointer grows from where the pointer pressed, a
 * dialog fades in. The timing and the look are in the design
 * system's `components/motion.css`.
 *
 * What a person opens over and over must not make them wait, so nothing
 * moves when the keyboard opened it, and callers leave out a submenu and a
 * menu reached from one already open. A surface can be pressed while it
 * appears, and closing is immediate.
 */

/** Where the pointer last pressed, or null when a key was the last input. */
let pressedAt: { x: number; y: number } | null = null;

/** Notes the last input, so an opening knows what caused it. Call once at start-up. */
export function installOpeningMotion(): void {
  document.addEventListener(
    'pointerdown',
    (event) => {
      pressedAt = { x: event.clientX, y: event.clientY };
    },
    { capture: true, passive: true },
  );
  document.addEventListener(
    'keydown',
    () => {
      pressedAt = null;
    },
    { capture: true, passive: true },
  );
}

/** Plays `surface`'s opening once. Call it when the surface is in its final place. */
export function playOpening(surface: HTMLElement, motion: 'grow' | 'fade' = 'grow'): void {
  if (!pressedAt) {
    return;
  }
  if (motion === 'grow') {
    const box = surface.getBoundingClientRect();
    const within = (value: number, size: number): number => Math.round(Math.max(0, Math.min(value, size)));
    surface.style.transformOrigin = `${within(pressedAt.x - box.left, box.width)}px ${within(pressedAt.y - box.top, box.height)}px`;
  }
  surface.dataset.opening = motion;
  const ended = (event: AnimationEvent): void => {
    if (event.target === surface) {
      surface.removeEventListener('animationend', ended);
      endOpening(surface);
    }
  };
  surface.addEventListener('animationend', ended);
}

/** Ends an opening at once, so measuring the surface sees its full size. */
export function endOpening(surface: HTMLElement): void {
  if (surface.dataset.opening !== undefined) {
    delete surface.dataset.opening;
    surface.style.transformOrigin = '';
  }
}
