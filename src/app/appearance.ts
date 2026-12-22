// SPDX-License-Identifier: MIT
/**
 * How the app looks beside its light or dark theme (File > Settings… >
 * General): the paper look (design system D-63), quiet paper-coloured bars
 * with the sheet in white in front of them, or, for a while, the look before
 * it (D-69). When that one goes, so do this setting and `data-look`.
 *
 * It is an **application-level** display preference kept only in
 * `localStorage` on this device; it never touches document bytes, RSF data,
 * formulas or calculations. It is applied as `data-look` on the document
 * root: the design system's app tokens and `src/styles/paper-look.css` are
 * keyed off it, beside the theme.
 */
import { safeStorageGet, safeStorageRemove, safeStorageSet } from './storage';

const PREVIOUS_LOOK_KEY = 'refrain-csv-html.previousLook';

/** Whether this browser keeps the look from before the paper one. **Default: no.** */
export function getPreviousLook(): boolean {
  return safeStorageGet(PREVIOUS_LOOK_KEY) === '1';
}

/** Apply a look to the document root. Safe to call without a DOM. */
export function applyAppearance(previousLook: boolean = getPreviousLook()): void {
  const root = globalThis.document?.documentElement;
  if (previousLook) {
    root?.removeAttribute('data-look');
  } else {
    root?.setAttribute('data-look', 'paper');
  }
}

/** Persist and apply the look. The default is not stored. */
export function setPreviousLook(previousLook: boolean): void {
  if (previousLook) {
    safeStorageSet(PREVIOUS_LOOK_KEY, '1');
  } else {
    safeStorageRemove(PREVIOUS_LOOK_KEY);
  }
  applyAppearance(previousLook);
}
