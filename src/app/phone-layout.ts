// SPDX-License-Identifier: MIT

/**
 * True on a phone held upright: the width and orientation the phone layout CSS
 * (`@media (max-width: 43.75em) and (orientation: portrait)`) uses. A default
 * that differs only on a phone reads this, so the UI and the commands agree.
 */
export function isPhonePortrait(): boolean {
  return (
    typeof globalThis.matchMedia === 'function' &&
    globalThis.matchMedia('(max-width: 43.75em) and (orientation: portrait)').matches
  );
}

/**
 * True at a phone's width in either orientation: the width the phone layout
 * CSS (`@media (max-width: 43.75em)`) uses, where the bottom action bar
 * replaces the menu bar (design system D-56).
 */
export function isPhoneWidth(): boolean {
  return typeof globalThis.matchMedia === 'function' && globalThis.matchMedia('(max-width: 43.75em)').matches;
}

/**
 * True where touch is the primary input (`(pointer: coarse)`, as the CSS for
 * finger-sized handles asks): a phone or tablet, not a laptop that also has
 * a touch screen.
 */
export function isCoarsePointer(): boolean {
  return typeof globalThis.matchMedia === 'function' && globalThis.matchMedia('(pointer: coarse)').matches;
}

/**
 * True on a touch screen up to a tablet's width (64em, 1024px at the default
 * font size: an iPad Pro held upright) held upright, the phone included.
 * Side panels dock at the bottom there by default and beside the sheet when
 * the screen is turned sideways (design system D-56). A desktop window,
 * however tall, keeps the side dock.
 */
export function isTouchPortrait(): boolean {
  return (
    typeof globalThis.matchMedia === 'function' &&
    globalThis.matchMedia('(max-width: 64em) and (orientation: portrait) and (any-pointer: coarse)').matches
  );
}
