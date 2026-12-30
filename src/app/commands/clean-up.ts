// SPDX-License-Identifier: MIT
/**
 * Data > Clean Up Values: trim spaces, make character widths consistent,
 * change letter case, remove line breaks inside cells, pad numbers with
 * zeros, and replace text within a column. The transforms themselves are
 * pure (`src/core/clean-up.ts`); this is the command side: which cells a
 * tool works on, the count the dialog shows before anything is written, and
 * the one undoable edit that applies the result.
 *
 * The target is the selected range, or, when a single cell or whole columns
 * are selected, the whole columns (down to the last row with data), with the
 * first row left as it is by default because it usually holds the headings.
 * Rows a filter hides and formula cells are never changed. The edit is an
 * ordinary `bulkEdit`, so the write guards (protection, locked sheets,
 * sorted views, validation) apply as for any edit, and on a CSV file a save
 * rewrites only the changed fields. A protected file or a locked worksheet
 * asks to be opened up before the dialog, as Remove Duplicate Rows and Run
 * Steps do, so the edit the person confirms is applied there and then: it is
 * logged as a step and announced, rather than replayed by the guard later.
 */
import { digitsOnlyLength, makeCleaner, type CleanUpOptions, type CleanUpTool } from '../../core/clean-up';
import { stepColumnsOf } from '../../core/csv/steps';
import type { CellRange } from '../../core/clipboard';
import { isCsv, isWorkbook } from '../../core/editor-document';
import { cellLabel, columnLabel, isFormula } from '../../core/formula';
import { PatternTooSlow } from '../../core/pattern';
import { forEachIndexSliced } from '../../core/scheduler';
import type { CellChange } from '../../core/workbook/history';
import { entryAddedSince, logStep } from '../csv-step-log';
import { t } from '../i18n';
import type { AppState, Tab } from '../state';
import { isOneCell } from '../state/merged-cells';
import type { CleanUpPreview, NotifyPort, RangeDialogsPort } from '../ports/ui-port';
import { headingsOf, LARGE_OP_CELLS, offerEditAccess, pct, withBusyIfLarge } from './shared';

/** How many changes the dialog shows before and after. */
const SAMPLE_SIZE = 6;

/** The cells a tool works on. */
interface CleanUpTarget {
  range: CellRange;
  /** True when the range is whole columns: a single selected cell, or selected columns. */
  wholeColumns: boolean;
}

/** One cell the tool looks at: its value, and whether it holds a formula (never changed). */
type CellVisitor = (row: number, col: number, value: string, formula: boolean) => void;

/** Visit the target's cells in reading order, in time slices; false when `stop` ended it early. */
type TargetScan = (
  keepFirstRow: boolean,
  visit: CellVisitor,
  stop: () => boolean,
  onProgress?: (done: number, total: number) => void,
) => Promise<boolean>;

const number = (n: number): string => n.toLocaleString('en-US');

export class CleanUpCommands {
  /** Bumped by every count, so a count the user has already changed the options of stops early. */
  private generation = 0;

  constructor(
    private readonly state: AppState,
    private readonly ui: NotifyPort & RangeDialogsPort,
  ) {}

  /**
   * Open `tool`'s dialog for the active selection of `tab`, and apply what
   * the user confirms as one undoable edit. Resolves true when cells changed.
   */
  async open(tab: Tab, tool: CleanUpTool): Promise<boolean> {
    const target = this.targetOf(tab);
    if (!target || !(await offerEditAccess(this.ui, this.state, tab))) {
      return false;
    }
    const doc = tab.doc;
    const sheetId = isWorkbook(doc) ? doc.activeSheetId : null;
    const unchanged = (): boolean => tab.doc === doc && (!isWorkbook(doc) || doc.activeSheetId === sheetId);
    const { range } = target;
    const offerKeepFirstRow = target.wholeColumns && range.top === 0 && range.bottom > 0;
    const hidden = this.state.hiddenRows(tab);
    let hiddenRows = 0;
    for (const row of hidden ?? []) {
      if (row >= range.top && row <= range.bottom) {
        hiddenRows += 1;
      }
    }
    const formulasCount = isWorkbook(doc);
    const scan: TargetScan = (keepFirstRow, visit, stop, onProgress) => {
      const top = keepFirstRow && offerKeepFirstRow ? range.top + 1 : range.top;
      return forEachIndexSliced(
        range.bottom - top + 1,
        (i) => {
          const row = top + i;
          if (hidden?.has(row)) {
            return;
          }
          const end = Math.min(range.right, doc.fieldCount(row) - 1);
          for (let col = range.left; col <= end; col++) {
            const value = doc.getValue(row, col);
            visit(row, col, value, formulasCount && isFormula(value));
          }
        },
        { shouldStop: () => stop() || !unchanged(), onProgress },
      );
    };
    const large = (range.bottom - range.top + 1) * (range.right - range.left + 1) > LARGE_OP_CELLS;

    const defaultDigits =
      tool === 'zeroPad'
        ? await withBusyIfLarge(large, this.ui, t('loading.cleanUp'), () =>
            this.longestDigits(scan, offerKeepFirstRow),
          )
        : 1;
    if (defaultDigits === null || !unchanged()) {
      return false;
    }
    const choice = await this.ui.chooseCleanUp({
      tool,
      counts: 'cells',
      targetLabel: targetLabel(target),
      offerKeepFirstRow,
      hiddenRows,
      defaultDigits,
      preview: (options, keepFirstRow) => this.count(scan, options, keepFirstRow).catch(tooSlowPreview),
    });
    this.generation += 1; // a count still running for the closed dialog stops
    if (!choice || !unchanged()) {
      return false;
    }
    const changes = await withBusyIfLarge(large, this.ui, t('loading.cleanUp'), () =>
      this.changesFor(tab, scan, choice.options, choice.keepFirstRow, large),
    );
    if (!changes || !unchanged()) {
      return false;
    }
    if (changes.length === 0) {
      this.ui.notify(t('notify.cleanUpNothing'), 'info');
      return false;
    }
    const latest = tab.history.latest;
    const applied = this.state.bulkEdit(tab, changes, `history.cleanUp.${tool}`);
    if (applied) {
      const entry = entryAddedSince(tab, latest);
      if (entry && isCsv(doc)) {
        const headerRow = choice.keepFirstRow && offerKeepFirstRow;
        const columns = Array.from({ length: range.right - range.left + 1 }, (_, i) => range.left + i);
        logStep(tab, entry, {
          step: { ...choice.options, columns: stepColumnsOf(columns, headerRow ? headingsOf(doc) : null) },
          headerRow,
          unsavable: !target.wholeColumns ? 'range' : hiddenRows > 0 ? 'filtered' : null,
        });
      }
      this.ui.notify(t('notify.cleanedUp', { n: number(changes.length) }), 'info', tab);
    }
    return applied;
  }

  /**
   * The cells a tool works on: the selected range, or the whole columns of a
   * single selected cell or of selected columns, down to the last row that
   * holds data. Null without a selection.
   */
  private targetOf(tab: Tab): CleanUpTarget | null {
    const selected = this.state.selectedRange(tab);
    if (!selected) {
      return null;
    }
    const single = isOneCell(tab, selected);
    if (!single && tab.selectionKind !== 'col') {
      return { range: selected, wholeColumns: false };
    }
    const doc = tab.doc;
    const rows = isCsv(doc) ? doc.rowCount : doc.activeSheet.usedExtent().rows;
    return {
      range: { top: 0, bottom: Math.max(0, rows - 1), left: selected.left, right: selected.right },
      wholeColumns: true,
    };
  }

  /** The most digits of any value made only of digits (at least 1), or null when the document changed meanwhile. */
  private async longestDigits(scan: TargetScan, keepFirstRow: boolean): Promise<number | null> {
    let longest = 1;
    const done = await scan(
      keepFirstRow,
      (_row, _col, value, formula) => {
        if (!formula) {
          longest = Math.max(longest, digitsOnlyLength(value));
        }
      },
      () => false,
    );
    return done ? longest : null;
  }

  /** What `options` would change, writing nothing; null when a newer count or a closed dialog replaced it. */
  private async count(
    scan: TargetScan,
    options: CleanUpOptions,
    keepFirstRow: boolean,
  ): Promise<CleanUpPreview | null> {
    const generation = ++this.generation;
    const cleaner = makeCleaner(options);
    if (!cleaner.ok) {
      return { ok: false, error: cleaner.error, detail: cleaner.detail };
    }
    // Every tool but Replace leaves an empty value empty, so those skip the work.
    const emptyMayChange = options.tool === 'replace';
    let cells = 0;
    let changes = 0;
    let formulas = 0;
    let notDigits = 0;
    const sample: Array<{ cell: string; before: string; after: string }> = [];
    const done = await scan(
      keepFirstRow,
      (row, col, value, formula) => {
        if (formula) {
          formulas += 1;
          return;
        }
        cells += 1;
        if (value === '' && !emptyMayChange) {
          return;
        }
        if (options.tool === 'zeroPad' && digitsOnlyLength(value) === 0) {
          notDigits += 1;
          return;
        }
        const after = cleaner.clean(value);
        if (after !== value) {
          changes += 1;
          if (sample.length < SAMPLE_SIZE) {
            sample.push({ cell: cellLabel(row, col), before: value, after });
          }
        }
      },
      () => generation !== this.generation,
    );
    if (!done || generation !== this.generation) {
      return null;
    }
    return { ok: true, cells, changes, formulas, notDigits, sample };
  }

  /**
   * The edits `options` make, built from the values as they are now; null
   * when the document changed while a large target was being read.
   */
  private async changesFor(
    tab: Tab,
    scan: TargetScan,
    options: CleanUpOptions,
    keepFirstRow: boolean,
    large: boolean,
  ): Promise<CellChange[] | null> {
    const cleaner = makeCleaner(options);
    if (!cleaner.ok) {
      return [];
    }
    const doc = tab.doc;
    const label = t('loading.cleanUp');
    const changes: CellChange[] = [];
    const done = await scan(
      keepFirstRow,
      (row, col, value, formula) => {
        if (formula) {
          return;
        }
        const after = cleaner.clean(value);
        if (after === value) {
          return;
        }
        if (isCsv(doc)) {
          // A CSV change names the original value as null, so undoing it restores the original bytes.
          changes.push({
            row,
            col,
            before: doc.isEdited(row, col) ? value : null,
            after: after === doc.getOriginalValue(row, col) ? null : after,
          });
        } else {
          changes.push({ row, col, before: value, after });
        }
      },
      () => false,
      large
        ? (done, total) => this.ui.setBusy(`${label} (${pct(done, total)}%)`, pct(done, total))
        : undefined,
    );
    return done ? changes : null;
  }
}

/** What the dialog shows when a pattern takes too long on some value. */
function tooSlowPreview(err: unknown): CleanUpPreview {
  if (err instanceof PatternTooSlow) {
    return { ok: false, error: 'patternTooSlow', detail: '' };
  }
  throw err;
}

/** The target in words: "Column B (1,201 rows)", "Columns B–D (1,201 rows)", or "Range B2:D40". */
function targetLabel({ range, wholeColumns }: CleanUpTarget): string {
  if (wholeColumns) {
    const rows = number(range.bottom - range.top + 1);
    return range.left === range.right
      ? t('cleanUp.target.column', { col: columnLabel(range.left), rows })
      : t('cleanUp.target.columns', { from: columnLabel(range.left), to: columnLabel(range.right), rows });
  }
  const from = cellLabel(range.top, range.left);
  const to = cellLabel(range.bottom, range.right);
  return t('cleanUp.target.range', { range: from === to ? from : `${from}:${to}` });
}
