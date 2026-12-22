// SPDX-License-Identifier: MIT
/**
 * The new look (File > Settings… > General): paper-coloured bars with the
 * sheet in white in front of them (design system D-63, "paper").
 *
 * It ships beside the current look while people try it: off by default in the
 * first release, the default in the next, and the only one after that, when
 * this file, the setting and `data-look` go. Until then the choice is an
 * **application-level** display preference stored only in `localStorage` on
 * this device; it never touches document bytes, RSF data, formulas or
 * calculations. It is applied as `data-look="paper"` on the document root:
 * the design system's app tokens and `src/styles/paper-look.css` are keyed
 * off it, beside the theme and the density, which both work with either look.
 */
import { safeStorageGet, safeStorageSet } from './storage';

const STORAGE_KEY = 'refrain-csv-html.paperLook';

/** Whether this browser uses the new look. **Default: off.** */
export function getPaperLook(): boolean {
  return safeStorageGet(STORAGE_KEY) === '1';
}

/** Apply the look to the document root. Safe to call without a DOM. */
export function applyPaperLook(on: boolean = getPaperLook()): void {
  const root = globalThis.document?.documentElement;
  if (on) {
    root?.setAttribute('data-look', 'paper');
  } else {
    root?.removeAttribute('data-look');
  }
}

/** Persist and apply the choice. */
export function setPaperLook(on: boolean): void {
  safeStorageSet(STORAGE_KEY, on ? '1' : '0');
  applyPaperLook(on);
}
