// SPDX-License-Identifier: MIT
import { getLocale } from './i18n';

/**
 * The currency a new currency format starts with: yen with no decimals in
 * Japanese, dollars with two decimals otherwise. Used by the currency key
 * (Ctrl+Shift+4) and as the Number Format panel's default symbol.
 */
export function localCurrency(): { symbol: string; decimals: number } {
  return getLocale() === 'ja' ? { symbol: '¥', decimals: 0 } : { symbol: '$', decimals: 2 };
}
