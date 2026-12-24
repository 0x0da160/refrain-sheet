// SPDX-License-Identifier: MIT
/**
 * The part of the UI port (`./ui-port.ts`, which re-exports it) the pivot
 * table panel uses: what it is given, what its actions produce, and the
 * preview it shows while the settings change.
 */
import type { PivotDateGroup, PivotRequest } from '../../core/pivot';

/** What a row of a pivot table summary is, for its formatting and the panel's preview. */
export type PivotRowKind = 'title' | 'note' | 'header' | 'body' | 'subtotal' | 'total';

/**
 * The pivot table panel: the table's fields, the actions that build a summary
 * sheet or rebuild one, and what the panel shows while the settings change
 * (a preview of the summary, and each field's labels for a filter).
 */
export interface PivotDialogInput {
  /** Field names of the table the panel reads, left to right; a blank header reads as its column letter. */
  columns: string[];
  /** Per field: whether it holds dates, so it can be grouped by year, quarter, month or day. */
  dateFields: boolean[];
  /** Per field: whether it holds numbers, so a new summary starts by adding one up. */
  numberFields: boolean[];
  /** The data rows of the table the panel reads (below its header row). */
  sourceRows: number;
  /** The settings of the pivot table sheet the panel opened on, or null for a new summary. */
  initial: PivotRequest | null;
  /** Put a summary of the table in a new sheet. */
  create: (request: PivotRequest) => PivotCreateOutcome;
  /** Rebuild the pivot table sheet the panel opened on, in place; null when it did not open on one. */
  update: ((request: PivotRequest) => PivotCreateOutcome) | null;
  /** The summary's first rows as the sheet would show them, or why it cannot be made. Nothing is written. */
  preview: (request: PivotRequest) => PivotPreviewOutcome;
  /** The labels of one field (grouped by `dateGroup`) for a filter's checklist, in label order. */
  filterLabels: (
    field: number,
    dateGroup: PivotDateGroup | null,
  ) => { labels: (string | null)[]; truncated: boolean };
}

/**
 * A preview of a pivot table: its first rows as display text with each row's
 * kind, how many label columns lead each row, the summary's full size, and how
 * many source rows it covers.
 */
export type PivotPreviewOutcome =
  | {
      ok: true;
      rows: string[][];
      kinds: PivotRowKind[];
      labelCols: number;
      totalRows: number;
      totalCols: number;
      summarizedRows: number;
      sourceRows: number;
      ignored: number;
    }
  | { ok: false; error: { code: string; params: Record<string, number> } };

/**
 * What a pivot table action produced: the sheet's name and how many values the
 * totals left out, or the reason it could not be built (`code` names a
 * `pivot.error.*` message). An update sets `mode`: 'updated', or 'unchanged'
 * when the sheet already showed this summary.
 */
export type PivotCreateOutcome =
  | { ok: true; sheetName: string; ignored: number; mode?: 'updated' | 'unchanged' }
  | { ok: false; error: { code: string; params: Record<string, number> } };
