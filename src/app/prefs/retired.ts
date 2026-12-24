// SPDX-License-Identifier: MIT
/**
 * Preferences of features the app no longer has. Removed from this browser's
 * storage when the app starts, so nothing of them is left behind.
 */
import { safeStorageRemove } from '../storage';

const RETIRED_KEYS = [
  // Density (compact, standard, comfortable), up to 0.11.0.
  'refrain-csv-html.density',
  // The pixel puppy and kitten, up to 0.11.0.
  'refrain-csv-html.pets',
  // "Try the new look" of 0.11.0: that look is the default now, and saving
  // Settings stored "off" there for everyone who had not tried it.
  'refrain-csv-html.paperLook',
  // "Use the previous look" of 0.12.0 to 0.12.2.
  'refrain-csv-html.previousLook',
] as const;

/** Forget every retired preference. Never throws. */
export function forgetRetiredPreferences(): void {
  RETIRED_KEYS.forEach(safeStorageRemove);
}
