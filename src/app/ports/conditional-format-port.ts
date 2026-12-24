// SPDX-License-Identifier: MIT
/**
 * The part of the UI port (`./ui-port.ts`, which re-exports it) the
 * Conditional Formatting panel uses: what it is given, the live list of the
 * sheet's rules, and what it resolves to.
 */
import type { ConditionalFormatRule } from '../../core/workbook/conditional/rule';

/** What the conditional-formatting panel needs to edit the rules of the selected range. */
export interface ConditionalFormatDialogInput {
  /** Human-readable A1 range a new rule would apply to, e.g. "A1:A20". */
  rangeLabel: string;
  /** The strongest rule that covers this exact range, or null when there is none. */
  existing: ConditionalFormatRule | null;
  /** Whether that rule keeps the ones applied before it from counting. */
  stop?: boolean;
  /** Every rule on the sheet, listed in the panel to see and change; left out, no list shows. */
  rules?: ConditionalFormatRuleList;
}

/** One rule on the sheet, as the conditional-formatting panel lists it. */
export interface ConditionalFormatRuleEntry {
  /** Its ranges, e.g. "B2:B8, D2:D8". */
  rangeLabel: string;
  rule: ConditionalFormatRule;
  stop?: boolean;
  /** Whether it covers exactly the range the panel was opened for. */
  current: boolean;
}

/** The sheet's rules, read live while the panel is open. */
export interface ConditionalFormatRuleList {
  /** The rules, oldest first: a later rule counts before the earlier ones. */
  entries(): ConditionalFormatRuleEntry[];
  /** Remove the rule at `index` of `entries()`. */
  remove(index: number): void;
  /** Swap the rule at `index` with the one after it (`1`) or before it (`-1`). */
  move(index: number, by: 1 | -1): void;
  /** Call `listener` after the rules may have changed; returns the function that stops it. */
  onChange(listener: () => void): () => void;
}

/** What the conditional-formatting dialog resolved to (null = cancelled, nothing changes). */
export type ConditionalFormatDialogResult =
  | {
      action: 'apply';
      rule: ConditionalFormatRule;
      stop?: boolean;
      /**
       * The rule of `entries()` it takes the place of, or `new` to stand
       * beside them; left out, the one that covers the panel's range, if any.
       */
      to?: number | 'new';
    }
  | { action: 'clear'; of?: number };
