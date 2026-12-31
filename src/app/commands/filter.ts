// SPDX-License-Identifier: MIT
import type { NotifyPort, RangeDialogsPort } from '../ports/ui-port';
import { isWorkbook, sortFilterOwnerOf, type EditorDocument } from '../../core/editor-document';
import {
  compileFilter,
  filterDataTop,
  validateFilter,
  maxFilterSpan,
  MAX_FILTER_CONDITIONS,
  MAX_FILTER_VALUES,
  type ColumnFilter,
  type FilterCondition,
  type SheetFilter,
} from '../../core/workbook/filter';
import { cellLabel, columnLabel } from '../../core/formula';
import { forEachIndexSliced } from '../../core/scheduler';
import type { AppState, Tab } from '../state';
import { shownFromNow } from '../state/after-save';
import { filterSourceOf } from '../state/filter-source';
import { t } from '../i18n';
import type { ColumnMenuInput, FilterDialogInput, FilterDialogResult } from '../commands';
import { compareSortValues, validateSort, type SheetSort } from '../../core/workbook/sort';
import { readShown } from './long-read';
import { applyWhileOpen, LARGE_OP_CELLS, showProgress, withBusyIfLarge } from './shared';
import type { SortCommands } from './sort';

/** An inclusive rectangle of document cells. */
interface CellRange {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

/** A column's distinct displayed values (bounded, sorted) and how many rows hold each. */
interface ValueScan {
  values: string[];
  counts: number[];
  valuesTruncated: boolean;
}

/**
 * Rows per time slice of a filter scan. A row costs well under a microsecond,
 * so slices end on the scheduler's time budget rather than on this cap — the
 * scheduler's default cap would yield (and wait out a clamped timer) every
 * few thousand rows, which is most of the time a million-row scan takes.
 */
const FILTER_SLICE_ROWS = 1 << 18;

/** Scans remembered per document (a column menu opened again reuses its list). */
const VALUE_SCAN_CACHE_SIZE = 8;

/** One remembered value scan and everything it depended on. */
interface ScanEntry {
  key: string;
  owner: object;
  filter: SheetFilter | null;
  hidden: Set<number> | null;
  scan: ValueScan;
}

/**
 * Filtering commands (RSF documents and CSV tables alike): the hidden-row
 * query, the filter dialog flow, applying/clearing a filter, and moving a
 * selection off a row a freshly-applied filter just hid. This is the
 * `Commands`-layer dispatch code, distinct from (and a consumer of) the pure
 * filter logic in `src/core/workbook/filter/`.
 */
export class FilterCommands {
  /**
   * Recent value scans per document: reused while the document's revision,
   * its sheet, the filter and the rows that filter hides are all the same.
   */
  private readonly scans = new WeakMap<EditorDocument, ScanEntry[]>();

  constructor(
    private readonly state: AppState,
    private readonly ui: NotifyPort & RangeDialogsPort,
    private readonly sort: SortCommands,
    /** Widens the columns whose heading no longer fits beside a new filter button (the grid measures). */
    private readonly fitFilterHeadings: (tab: Tab) => void = () => {},
  ) {}

  /** The active filter's hidden-row set for a tab (null when unfiltered). */
  hiddenRows(tab: Tab): Set<number> | null {
    return this.state.hiddenRows(tab);
  }

  /**
   * Data > Filter… (also the column-header filter buttons
   * and the context menu): open the filter dialog for `targetCol` (default:
   * the active cell's column) and apply the result as one atomic, undoable
   * operation (in a CSV table: on screen only, not undoable, saved unchanged —
   * see `AppState.setFilter`).
   *
   * The filter range is the existing filter's range when one is active;
   * otherwise the selected rectangle (when more than one cell is selected)
   * or the detected contiguous data block around the active cell, with the
   * first row treated as a header by default — the dialog shows this
   * assumption and lets the user change it before applying. The value list
   * holds the values of the rows the *other* columns' criteria leave visible,
   * with how many rows hold each. Value enumeration and hidden-row evaluation
   * run in time slices with honest progress for large ranges; cancellation
   * (dialog, document change while yielding) never applies a partial filter.
   */
  async filterDialog(tab: Tab, targetCol?: number): Promise<boolean> {
    if (!tab.selection) {
      return false;
    }
    let { doc } = tab;
    const existing = doc.filter;

    // The filtered rectangle. An active filter fixes it (clear all filters
    // to choose a new range); otherwise it derives from the selection.
    let top: number;
    let left: number;
    let bottom: number;
    let right: number;
    let headerRow: boolean;
    if (existing) {
      ({ top, left, bottom, right, headerRow } = existing);
    } else {
      headerRow = true;
      const range = await this.defaultRange(tab, doc);
      if (!range) {
        return false;
      }
      ({ top, left, bottom, right } = range);
    }
    const col = Math.max(left, Math.min(right, targetCol ?? tab.selection.col));

    const dataTop = headerRow ? Math.min(top + 1, bottom) : top;
    const scanned = await this.distinctValues(tab, col, dataTop, bottom);
    if (!scanned) {
      return false;
    }
    doc = tab.doc; // a save may have put the saved table in the tab

    const input: FilterDialogInput = {
      col,
      colLetter: columnLabel(col),
      header: headerRow ? doc.getDisplayValue(top, col) : '',
      rangeLabel: `${cellLabel(top, left)}:${cellLabel(bottom, right)}`,
      headerRow,
      hasActiveFilter: existing !== null,
      existing: existing?.columns.find((c) => c.col === col) ?? null,
      otherColumns: existing ? existing.columns.filter((c) => c.col !== col).length : 0,
      values: scanned.values,
      counts: scanned.counts,
      valuesTruncated: scanned.valuesTruncated,
    };
    const isShown = shownFromNow(this.state, tab);
    return applyWhileOpen<FilterDialogResult>(
      (onApply) => this.ui.chooseFilter(input, onApply),
      async (result) => {
        if (!isShown()) {
          return false; // replaced document, or the user switched away: nothing changes
        }
        const { doc } = tab;
        if (result.action === 'clearAll') {
          return this.clearAllFilters(tab);
        }
        // Built from the filter as it is now, not as it was when the panel
        // opened: the panel stays open, so an earlier Apply (or Clear All
        // Filters) may have changed it since.
        const current = doc.filter;
        const range = current ?? { top, left, bottom, right };
        if (col < range.left || col > range.right) {
          return false;
        }
        const keptColumns = (current?.columns ?? []).filter((c) => c.col !== col);
        const newHeaderRow = result.action === 'apply' ? result.headerRow : (current?.headerRow ?? headerRow);
        const newColumn = result.action === 'apply' ? result.column : null;
        // No criteria left anywhere keeps the range (and its filter buttons)
        // with every row shown; Clear All Filters removes the range itself.
        const columns = [...keptColumns, ...(newColumn ? [newColumn] : [])].sort((a, b) => a.col - b.col);
        const filter = validateFilter(
          {
            top: range.top,
            left: range.left,
            bottom: range.bottom,
            right: range.right,
            headerRow: newHeaderRow,
            columns,
          },
          doc.rowCount,
          doc.columnCount,
        );
        if (!filter) {
          // Out-of-bounds criteria (should be prevented by the dialog's own
          // bounds) are refused rather than partially applied.
          await this.ui.showMessage(t('dialog.filter.title'), t('dialog.filter.invalid'));
          return false;
        }
        return this.applyFilter(tab, filter);
      },
    );
  }

  /**
   * Data > Filter & Sort from Headers (Ctrl+Shift+L): turn the header
   * row's filter buttons on or off (one undoable step either way).
   *
   * Turning on creates a filter with no criteria over the selected rectangle
   * (when more than one cell is selected) or the detected data block around
   * the active cell, its first row treated as the header. Every row stays
   * visible; each header cell of a column that holds a value gets a button
   * that opens the column menu ({@link columnMenu}) — an empty column gets
   * its button once a value is typed into it (see the grid's cell builder). Turning off removes the filter, showing every row.
   */
  async toggleHeaderFilter(tab: Tab): Promise<boolean> {
    if (tab.doc.filter !== null) {
      return this.clearAllFilters(tab);
    }
    if (!tab.selection) {
      return false;
    }
    const doc = tab.doc;
    const range = await this.defaultRange(tab, doc);
    if (!range) {
      return false;
    }
    const filter = validateFilter({ ...range, headerRow: true, columns: [] }, doc.rowCount, doc.columnCount);
    if (!filter) {
      return false;
    }
    this.state.seedHiddenRows(filter, new Set());
    const applied = this.state.setFilter(tab, filter);
    if (applied) {
      this.fitFilterHeadings(tab);
      this.ui.notify(
        t('notify.headerFilterOn', {
          range: `${cellLabel(filter.top, filter.left)}:${cellLabel(filter.bottom, filter.right)}`,
        }),
        'info',
      );
    }
    return applied;
  }

  /**
   * A header cell's filter button (or Alt+Down on it): open the column menu
   * for `col` beside `anchor` and apply what it resolves to — a one-column
   * sort of the filter's data rows, a new allowed-values list for the column
   * (undoable, like every filter change), clearing the column's criteria,
   * reapplying the filter, or handing over to the full Filter panel for
   * conditions.
   *
   * The value checklist lists the distinct values of the rows the *other*
   * columns' criteria leave visible, so narrowing one column after another
   * only ever offers values that can still appear. Comparison conditions the
   * column already has (set in the Filter panel) are kept as they are.
   */
  async columnMenu(tab: Tab, col: number, anchor: ColumnMenuInput['anchor']): Promise<boolean> {
    const { filter } = tab.doc;
    if (filter === null) {
      return false;
    }
    if (col < filter.left || col > filter.right) {
      return false;
    }
    const scanned = await this.distinctValues(tab, col, filterDataTop(filter), filter.bottom);
    if (!scanned) {
      return false;
    }
    const { doc } = tab; // a save may have put the saved table in the tab
    const existing = filter.columns.find((c) => c.col === col) ?? null;
    const input: ColumnMenuInput = {
      col,
      colLetter: columnLabel(col),
      header: filter.headerRow ? doc.getDisplayValue(filter.top, col) : '',
      anchor,
      values: scanned.values,
      counts: scanned.counts,
      valuesTruncated: scanned.valuesTruncated,
      selected: existing?.values ?? null,
      hasConditions: (existing?.conditions.length ?? 0) > 0,
      hasColumnFilter: existing !== null,
      sorted: sortDirectionOn(doc.sort, filter, col),
    };
    const isShown = shownFromNow(this.state, tab);
    const result = await this.ui.chooseColumnMenu(input);
    if (!result || !isShown()) {
      return false; // dismissed, replaced document, or the user switched away
    }
    const current = tab.doc.filter;
    if (!current || col < current.left || col > current.right) {
      return false; // the filter was removed or changed while the menu was open
    }
    switch (result.action) {
      case 'more':
        return this.filterDialog(tab, col);
      case 'reapply':
        return this.reapplyFilter(tab);
      case 'clearSort':
        return this.sort.clearSort(tab);
      case 'sort':
        return this.sortFromColumnMenu(tab, current, col, result.ascending);
      case 'clearColumn':
      case 'apply':
        return this.applyColumnMenuValues(
          tab,
          current,
          col,
          result.action === 'apply' ? result.values : null,
        );
    }
  }

  /**
   * Data > Reapply Filter: evaluate the active filter's criteria again
   * against the cells as they are now — rows edited since it was applied
   * show or hide accordingly — and extend its range over rows typed directly
   * below it. Re-evaluating alone changes what is shown, not the document,
   * so it is not an undo step; extending the range is.
   */
  async reapplyFilter(tab: Tab): Promise<boolean> {
    const doc = tab.doc;
    const filter = doc.filter;
    if (filter === null) {
      return false;
    }
    const span = maxFilterSpan(filter.headerRow);
    let bottom = filter.bottom;
    while (
      bottom + 1 < doc.rowCount &&
      bottom + 1 - filter.top < span &&
      rowHasDataIn(doc, bottom + 1, filter.left, filter.right)
    ) {
      bottom += 1;
    }
    bottom = aboveSubtotals(doc, { ...filter, top: filter.bottom, bottom });
    const next =
      bottom === filter.bottom
        ? filter
        : validateFilter({ ...filter, bottom }, doc.rowCount, doc.columnCount);
    return this.applyFilter(tab, next ?? filter, 'notify.filterReapplied');
  }

  /**
   * The cell menu's Filter by This Value (`keep`) and Hide This Value
   * (`exclude`): filter the active cell's column on its displayed value.
   * Keeping replaces the column's criteria with just that value; hiding
   * takes it out of the column's value list, or adds a "does not equal"
   * condition to the column's other conditions. Without a filter, one is
   * made first over the data block around the cell, its first row the header.
   */
  async filterByCell(tab: Tab, mode: 'keep' | 'exclude'): Promise<boolean> {
    const sel = tab.selection;
    if (!sel) {
      return false;
    }
    const doc = tab.doc;
    let filter = doc.filter;
    if (filter === null) {
      const range = await this.defaultRange(tab, doc, true);
      if (!range) {
        return false;
      }
      filter = { ...range, headerRow: true, columns: [] };
    }
    const { row, col } = sel;
    if (col < filter.left || col > filter.right || row < filterDataTop(filter) || row > filter.bottom) {
      this.ui.notify(
        t(row === filter.top ? 'notify.filterByCellHeader' : 'notify.filterByCellOutside'),
        'warn',
      );
      return false;
    }
    const value = doc.getDisplayValue(row, col);
    const before = filter.columns.find((c) => c.col === col) ?? null;
    const column = mode === 'keep' ? keepValueColumn(col, value) : excludeValueColumn(col, value, before);
    const next = validateFilter(
      {
        ...filter,
        columns: [...filter.columns.filter((c) => c.col !== col), column].sort((a, b) => a.col - b.col),
      },
      doc.rowCount,
      doc.columnCount,
    );
    if (!next) {
      await this.ui.showMessage(t('dialog.filter.title'), t('dialog.filter.invalid'));
      return false;
    }
    return this.applyFilter(tab, next);
  }

  /**
   * Sort the filter range by one column from its header menu. A different
   * sort range cannot simply be replaced in place (an active sort's range is
   * fixed), so the old sort is released first.
   */
  private sortFromColumnMenu(
    tab: Tab,
    current: SheetFilter,
    col: number,
    ascending: boolean,
  ): Promise<boolean> {
    const next = validateSort(
      {
        top: current.top,
        left: current.left,
        bottom: current.bottom,
        right: current.right,
        headerRow: current.headerRow,
        keys: [{ col, ascending }],
      },
      tab.doc.rowCount,
      tab.doc.columnCount,
    );
    if (!next) {
      return Promise.resolve(false);
    }
    this.state.setSort(tab, null);
    return this.sort.applySort(tab, next);
  }

  /**
   * Apply the header menu's value checklist to one column (null values clear
   * the column's criteria), keeping the column's existing conditions.
   */
  private async applyColumnMenuValues(
    tab: Tab,
    current: SheetFilter,
    col: number,
    values: string[] | null,
  ): Promise<boolean> {
    const kept = current.columns.filter((c) => c.col !== col);
    const before = current.columns.find((c) => c.col === col) ?? null;
    const conditions = values !== null ? (before?.conditions ?? []) : [];
    const column: ColumnFilter = {
      col,
      join: before?.join ?? 'and',
      conditions,
      values,
      ...(before?.fold ? { fold: true } : {}),
    };
    const columns = conditions.length > 0 || values !== null ? [...kept, column] : kept;
    const next = validateFilter(
      { ...current, columns: columns.sort((a, b) => a.col - b.col) },
      tab.doc.rowCount,
      tab.doc.columnCount,
    );
    if (!next) {
      await this.ui.showMessage(t('dialog.filter.title'), t('dialog.filter.invalid'));
      return false;
    }
    return this.applyFilter(tab, next);
  }

  /**
   * The range a new filter covers: the selected rectangle when more than one
   * cell is selected (unless `aroundCell`), otherwise the contiguous block of
   * data rows around the active cell (bounded by {@link maxFilterSpan}),
   * spanning every sheet column. Null (after telling the user) when there is
   * no data there.
   */
  private async defaultRange(tab: Tab, doc: EditorDocument, aroundCell = false): Promise<CellRange | null> {
    const active = tab.selection;
    if (!active) {
      return null;
    }
    let top: number;
    let left: number;
    let bottom: number;
    let right: number;
    // A range made here gets a header row (see toggleHeaderFilter and filterDialog).
    const span = maxFilterSpan(true);
    const sel = this.state.selectedRange(tab);
    if (!aroundCell && sel && (sel.bottom > sel.top || sel.right > sel.left)) {
      ({ top, left, bottom, right } = sel);
    } else {
      // Detect the contiguous block of data rows around the active cell
      // (bounded), spanning every sheet column.
      const rowHasData = (r: number): boolean => rowHasDataIn(doc, r, 0, doc.columnCount - 1);
      top = active.row;
      bottom = active.row;
      while (top > 0 && bottom - top + 1 < span && rowHasData(top - 1)) {
        top -= 1;
      }
      while (bottom < doc.rowCount - 1 && bottom - top + 1 < span && rowHasData(bottom + 1)) {
        bottom += 1;
      }
      left = 0;
      right = doc.columnCount - 1;
      if (!rowHasData(top)) {
        await this.ui.showMessage(t('dialog.filter.title'), t('dialog.filter.noData'));
        return null;
      }
      bottom = aboveSubtotals(doc, { top, left, bottom, right });
    }
    // Enforce the documented range bound up front so a within-bounds
    // filter always persists and restores identically.
    bottom = Math.min(bottom, top + span - 1);
    return { top, left, bottom, right };
  }

  /**
   * Bounded distinct displayed values of column `col` over rows
   * `dataTop..bottom` with how many rows hold each, in ascending sort order
   * (so numbers list numerically). With an active filter, only the rows the
   * *other* columns' criteria leave visible count — read straight off the
   * hidden-row snapshot when the column itself has no criteria. Sliced with
   * progress for large ranges, and read again when the table is edited or
   * saved meanwhile; a list read before is reused while the document and its
   * filter are unchanged. Null when the document is replaced while yielding.
   */
  private distinctValues(tab: Tab, col: number, dataTop: number, bottom: number): Promise<ValueScan | null> {
    return readShown(this.state, tab, (doc, isChanged) =>
      this.scanValues(tab, doc, { col, dataTop, bottom }, isChanged),
    );
  }

  private scanValues(
    tab: Tab,
    doc: EditorDocument,
    { col, dataTop, bottom }: { col: number; dataTop: number; bottom: number },
    isChanged: () => boolean,
  ): ValueScan | Promise<ValueScan | null> {
    const filter = doc.filter;
    const owner = sortFilterOwnerOf(doc);
    const hidden = this.state.hiddenRows(tab);
    const key = `${doc.revisionCounter}:${col}:${dataTop}:${bottom}`;
    const cached = this.scans
      .get(doc)
      ?.find(
        (entry) =>
          entry.key === key && entry.owner === owner && entry.filter === filter && entry.hidden === hidden,
      );
    if (cached) {
      return cached.scan;
    }
    const visible = this.otherColumnsTest(tab, doc, col);
    const scanRows = bottom - dataTop + 1;
    const counts = new Map<string, number>();
    let valuesTruncated = false;
    const collectRow = (i: number): void => {
      const row = dataTop + i;
      if (visible && !visible(row)) {
        return;
      }
      const value = doc.getDisplayValue(row, col);
      const seen = counts.get(value);
      if (seen !== undefined) {
        counts.set(value, seen + 1);
      } else if (counts.size >= MAX_FILTER_VALUES) {
        valuesTruncated = true; // the list stays bounded; the dialog says so
      } else {
        counts.set(value, 1);
      }
    };
    const listValues = (): ValueScan => {
      const values = [...counts.keys()].sort(compareSortValues);
      const scan: ValueScan = { values, counts: values.map((v) => counts.get(v) ?? 0), valuesTruncated };
      const list = this.scans.get(doc) ?? [];
      list.unshift({ key, owner, filter, hidden, scan });
      list.length = Math.min(list.length, VALUE_SCAN_CACHE_SIZE);
      this.scans.set(doc, list);
      return scan;
    };
    if (scanRows > LARGE_OP_CELLS) {
      return this.forEachRow(scanRows, 'loading.filterValues', collectRow, isChanged).then((isRead) =>
        isRead ? listValues() : null,
      );
    }
    for (let i = 0; i < scanRows; i++) {
      collectRow(i);
    }
    return listValues();
  }

  /**
   * Which data rows the active filter's criteria on columns other than `col`
   * leave visible, or null when every row counts (no filter, or no criteria
   * elsewhere).
   */
  private otherColumnsTest(tab: Tab, doc: EditorDocument, col: number): ((row: number) => boolean) | null {
    const filter = doc.filter;
    if (filter === null) {
      return null;
    }
    const others = filter.columns.filter((c) => c.col !== col);
    if (others.length === 0) {
      return null;
    }
    if (others.length === filter.columns.length) {
      // This column has no criteria: the rows the others leave visible are
      // exactly the rows on screen.
      const hidden = this.state.hiddenRows(tab);
      return hidden ? (row) => !hidden.has(row) : null;
    }
    return compileFilter({ ...filter, columns: others }, filterSourceOf(doc));
  }

  /**
   * Evaluate `filter` (time-sliced with progress for large ranges) and apply
   * it as one atomic, undoable history entry — or, when `filter` is the
   * active filter itself (Reapply), refresh what it hides without one.
   * Evaluated again when the table is edited or saved meanwhile. Aborts —
   * changing nothing — if the document is replaced while yielding.
   */
  private async applyFilter(tab: Tab, filter: SheetFilter, notifyKey = 'notify.filtered'): Promise<boolean> {
    const dataTop = filterDataTop(filter);
    const rows = filter.bottom - dataTop + 1;
    const hidden = await readShown(this.state, tab, async (now, isChanged) => {
      const found = new Set<number>();
      const matches = compileFilter(filter, filterSourceOf(now));
      const evaluateRow = (i: number): void => {
        const row = dataTop + i;
        if (!matches(row)) {
          found.add(row);
        }
      };
      return (await this.forEachRow(rows, 'loading.filtering', evaluateRow, isChanged)) ? found : null;
    });
    if (!hidden) {
      return false;
    }
    const { doc } = tab;
    // Seed the snapshot before the atomic apply so the grid never recomputes.
    this.state.seedHiddenRows(filter, hidden);
    let applied: boolean;
    const hadFilter = doc.filter !== null;
    if (doc.filter === filter) {
      if (isWorkbook(doc)) {
        doc.filterReapplied();
      }
      this.state.emit('doc'); // reapplied in place: same filter, fresh snapshot
      applied = true;
    } else {
      applied = this.state.setFilter(tab, filter);
    }
    if (applied && !hadFilter) {
      this.fitFilterHeadings(tab);
    }
    if (applied) {
      await this.resort(tab);
      this.moveSelectionOffHiddenRow(tab);
      this.ui.notify(t(notifyKey, { shown: rows - hidden.size, total: rows }), 'info');
    }
    return applied;
  }

  /** Calls `visit` for each of `rows` rows, in time slices with progress when there are many. False when stopped. */
  private forEachRow(
    rows: number,
    labelKey: string,
    visit: (i: number) => void,
    shouldStop: () => boolean,
  ): Promise<boolean> {
    const label = t(labelKey);
    const isLarge = rows > LARGE_OP_CELLS;
    return withBusyIfLarge(isLarge, this.ui, label, () =>
      forEachIndexSliced(rows, visit, {
        maxSlice: FILTER_SLICE_ROWS,
        onProgress: isLarge ? (done, total) => showProgress(this.ui, label, done, total) : undefined,
        shouldStop,
      }),
    );
  }

  /** Data > Clear All Filters: every row becomes visible again (undoable). */
  clearAllFilters(tab: Tab): boolean {
    const applied = this.state.setFilter(tab, null);
    if (applied) {
      this.ui.notify(t('notify.filterCleared'), 'info');
    }
    return applied;
  }

  /**
   * Recompute an active sort after the filter changed, so rows the new filter
   * shows take their sorted place too (a sort only orders the rows visible
   * when it was computed). Quiet: the sort itself did not change.
   */
  private async resort(tab: Tab): Promise<void> {
    const doc = tab.doc;
    if (doc.sort === null) {
      return;
    }
    const sort = { ...doc.sort, keys: doc.sort.keys.map((k) => ({ ...k })) };
    this.state.setSort(tab, null);
    await this.sort.applySort(tab, sort, false);
  }

  /**
   * After a filter (re)application, move a selection whose active cell ended
   * up on a hidden row to the nearest visible row, so keyboard navigation
   * and editing always continue from something the user can see.
   */
  private moveSelectionOffHiddenRow(tab: Tab): void {
    const sel = tab.selection;
    const hidden = this.state.hiddenRows(tab);
    if (!sel || !hidden || !hidden.has(sel.row)) {
      return;
    }
    let row = sel.row;
    while (row < tab.doc.rowCount && hidden.has(row)) {
      row += 1;
    }
    if (row >= tab.doc.rowCount) {
      row = sel.row;
      while (row >= 0 && hidden.has(row)) {
        row -= 1;
      }
    }
    if (row >= 0 && row < tab.doc.rowCount) {
      this.state.setSelection(tab, { row, col: sel.col }, null);
    }
  }
}

/**
 * The last row of `range` that is not one of the subtotals under its data,
 * which would otherwise be filtered with it.
 */
function aboveSubtotals(doc: EditorDocument, { top, left, bottom, right }: CellRange): number {
  const isSubtotal = (row: number): boolean => {
    for (let col = left; col <= right; col++) {
      if (isWorkbook(doc) && doc.activeSheet.formulas.runAt(row, col)?.template.subtotal) {
        return true;
      }
    }
    return false;
  };
  let last = bottom;
  while (last > top && isSubtotal(last)) {
    last -= 1;
  }
  return last;
}

/** True when any cell of `row` in columns `left..right` holds a value. */
function rowHasDataIn(doc: EditorDocument, row: number, left: number, right: number): boolean {
  for (let c = left; c <= right; c++) {
    if (doc.getValue(row, c) !== '') {
      return true;
    }
  }
  return false;
}

/** A column criterion that keeps only rows showing `value`. */
function keepValueColumn(col: number, value: string): ColumnFilter {
  return { col, join: 'and', conditions: [], values: [value] };
}

/**
 * A column criterion that also hides rows showing `value`: the value leaves
 * the column's value list when it has one, otherwise a "does not equal"
 * (for a blank: "is not blank") joins its conditions. Conditions combined
 * with OR cannot take one more AND clause, so they give way to it.
 */
function excludeValueColumn(col: number, value: string, before: ColumnFilter | null): ColumnFilter {
  if (before?.values) {
    return { ...before, values: before.values.filter((v) => v !== value) };
  }
  const fold = before?.fold ? { fold: true } : {};
  const exclusion: FilterCondition =
    value.trim() === ''
      ? { kind: 'text', op: 'notBlank', value: '' }
      : { kind: 'text', op: 'notEquals', value };
  const kept = before && (before.join === 'and' || before.conditions.length <= 1) ? before.conditions : [];
  if (kept.length >= MAX_FILTER_CONDITIONS) {
    return { col, join: 'and', conditions: [exclusion], values: null };
  }
  return { col, join: 'and', conditions: [...kept, exclusion], values: null, ...fold };
}

/** How `col` is sorted when the active sort is exactly one key on it over the filter's rows, else null. */
function sortDirectionOn(sort: SheetSort | null, filter: SheetFilter, col: number): 'asc' | 'desc' | null {
  if (
    sort === null ||
    sort.keys.length !== 1 ||
    sort.keys[0].col !== col ||
    sort.top !== filter.top ||
    sort.bottom !== filter.bottom
  ) {
    return null;
  }
  return sort.keys[0].ascending ? 'asc' : 'desc';
}
