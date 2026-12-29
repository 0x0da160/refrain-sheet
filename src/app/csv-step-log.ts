// SPDX-License-Identifier: MIT
/**
 * The steps done to an open CSV file that could be saved as steps
 * (knowledge/formats/csv-steps.md, "save afterwards"): each Clean Up Values
 * tool, Remove Duplicate Rows and Remove Notes Above Table that changed the
 * file, each tool of Check Import's Fix Cells, and each step of a
 * saved-steps run, in the order they were done. A step leaves the list when
 * its history entry is undone and comes back when it is redone; saving the
 * file keeps the list, also where that clears the history, so steps can
 * still be saved after the file is.
 *
 * Kept per tab for the session only, never written anywhere.
 */
import type { CsvStep } from '../core/csv/steps';
import type { HistoryEntry } from '../core/workbook/history';
import type { Tab } from './state';

/** A step done to the open file. */
export interface LoggedStep {
  /** The step, its columns named as they were in the file at the time (`stepColumnsOf`). */
  step: CsvStep;
  /**
   * Row 1 held the headings: the step left it alone and may name columns by
   * it. Remove Notes Above Table does not use row 1 (`joinSteps`).
   */
  headerRow: boolean;
  /**
   * Why the step cannot be saved as it was done, or null: it ran on a
   * selected range, which means nothing in another file, on the rows a
   * filter showed, which another file would not repeat, or only on the
   * cells Fix Cells fixed, when on the whole column it would change others.
   */
  unsavable: 'range' | 'filtered' | 'fixedCells' | null;
}

/** The most steps kept per tab; the oldest go first. */
const MAX_LOGGED = 200;

const logs = new WeakMap<Tab, Array<{ entry: HistoryEntry; logged: LoggedStep }>>();

/** Note `logged`, done to `tab` by the history entry `entry`. */
export function logStep(tab: Tab, entry: HistoryEntry, logged: LoggedStep): void {
  let log = logs.get(tab);
  if (!log) {
    log = [];
    logs.set(tab, log);
  }
  log.push({ entry, logged });
  if (log.length > MAX_LOGGED) {
    log.splice(0, log.length - MAX_LOGGED);
  }
}

/** The steps done to `tab` and not undone, oldest first. */
export function loggedSteps(tab: Tab): LoggedStep[] {
  return (logs.get(tab) ?? [])
    .filter(({ entry }) => !tab.history.isUndone(entry))
    .map(({ logged }) => logged);
}

/**
 * The history entry the command that just ran added, or null when it added
 * none: `before` is `tab.history.latest` taken before the command ran.
 */
export function entryAddedSince(tab: Tab, before: HistoryEntry | null): HistoryEntry | null {
  const latest = tab.history.latest;
  return latest !== null && latest !== before ? latest : null;
}
