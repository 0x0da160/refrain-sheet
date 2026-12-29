// SPDX-License-Identifier: MIT
/** Keys that move the focus or act on it, which no on-screen keyboard has. */
const FOCUS_KEYS = /^(Tab|Escape|Home|End|Arrow|Page|F\d)/;

/**
 * Marks the page (`data-touched` on the root) from a touch until the pointer
 * or a keyboard is used again. The design system's `base.css` shows no focus
 * ring on a button meanwhile.
 */
export function installTouchFocus(doc: Document = document): void {
  const mark = (touched: boolean): void => {
    doc.documentElement.toggleAttribute('data-touched', touched);
  };
  const early = { capture: true, passive: true };
  doc.addEventListener('pointerdown', (event) => mark(event.pointerType === 'touch'), early);
  doc.addEventListener(
    'keydown',
    (event) => {
      if (FOCUS_KEYS.test(event.key)) {
        mark(false);
      }
    },
    early,
  );
}
