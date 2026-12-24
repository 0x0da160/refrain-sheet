// SPDX-License-Identifier: MIT
/**
 * The part of the UI port (`./ui-port.ts`, which re-exports it) the
 * Conditional Formatting panel uses: what it is given, the live list of the
 * sheet's rules, and what it resolves to.
 */
import type { ConditionalFormatRule } from '../../core/workbook/conditional-format';

/**
 * Everything the conditional-formatting dialog needs to edit the selected
 * range's rule — mirrors `DataValidationDialogInput`.
 */
export interface ConditionalFormatDialogInput {
  /** Human-readable A1 range the rule would apply to, e.g. "A1:A20". */
  rangeLabel: string;
  /** The rule already covering this exact range, or null when creating one. */
  existing: ConditionalFormatRule | null;
  /** Every rule on the sheet, listed in the panel to see and remove; left out, no list shows. */
  rules?: ConditionalFormatRuleList;
}

/** One rule on the sheet, as the conditional-formatting panel lists it. */
export interface ConditionalFormatRuleEntry {
  /** Its range, e.g. "B2:B8". */
  rangeLabel: string;
  rule: ConditionalFormatRule;
  /** Whether it covers exactly the range the panel edits. */
  current: boolean;
}

/** The sheet's rules, read live while the panel is open. */
export interface ConditionalFormatRuleList {
  /** The rules, oldest first (a later rule wins where ranges overlap). */
  entries(): ConditionalFormatRuleEntry[];
  /** Remove the rule at `index` of `entries()`. */
  remove(index: number): void;
  /** Call `listener` after the rules may have changed; returns the function that stops it. */
  onChange(listener: () => void): () => void;
}

/** What the conditional-formatting dialog resolved to (null = cancelled, nothing changes). */
export type ConditionalFormatDialogResult =
  { action: 'apply'; rule: ConditionalFormatRule } | { action: 'clear' };
