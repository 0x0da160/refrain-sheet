// SPDX-License-Identifier: MIT
/**
 * The pivot table command layer. It reads the active worksheet of an RSF
 * workbook, or the whole CSV tab, a field at a time through
 * `readSourceColumns` (only the fields the settings name); summarizes it with
 * the pure engine in `src/core/pivot/index.ts`; and lays the summary out as the rows
 * of a sheet, with the formatting that makes it readable. A new summary goes
 * into a new sheet, and a pivot table sheet is rebuilt in place (see
 * `rewrite`). Putting rows into the workbook is the catalog's job, as it is
 * for SQL results. The source is only ever read.
 */
import { isCsv, isWorkbook, type EditorDocument } from '../../core/editor-document';
import { parseDateText } from '../../core/date-text';
import { numericCellValue } from '../../core/stats';
import { numberToText } from '../../core/formula/value';
import {
  buildPivotTable,
  compareLabels,
  copyPivotRequest,
  pivotGroupLabel,
  pivotLinksEqual,
  summaryDigest,
  PIVOT_MAX_SOURCE_ROWS,
  type PivotData,
  type PivotDateGroup,
  type PivotError,
  type PivotGroupField,
  type PivotLink,
  type PivotNode,
  type PivotRequest,
  type PivotTable,
  type PivotValueField,
} from '../../core/pivot';
import { cellStylesEqual, type CellStyle, type NumberFormat } from '../../core/workbook/cell/style';
import { formatCellNumber } from '../../core/workbook/cell/number-format';
import type { CellChange, Operation, StyleChange } from '../../core/workbook/history';
import { t } from '../i18n';
import type { PivotRowKind } from '../ports/ui-port';
import { pivotLinkOn } from '../state/pivot-links';
import type { AppState, Tab } from '../state';
import { readSourceColumns, type SourceColumns } from './source-table';
import { columnLabel } from '../../core/formula';

/** One cell's formatting in a summary sheet. */
interface PivotCellStyle {
  row: number;
  col: number;
  style: CellStyle;
}

/** The rows of a summary, ready to write into a sheet, with their formatting and what the totals covered. */
export interface PivotSheet {
  rows: string[][];
  kinds: PivotRowKind[];
  styles: PivotCellStyle[];
  /** The widest row: the width of the area the summary fills. */
  cols: number;
  /** Rows above the first group (title, note, headers): the rows kept in view while scrolling. */
  headerRows: number;
  /** Columns of group labels, left of the values: the columns kept in view. */
  labelCols: number;
  ignoredValues: number;
  summarizedRows: number;
  sourceRows: number;
}

export type PivotBuildOutcome = { ok: true; sheet: PivotSheet } | { ok: false; error: PivotError };

/** The table a summary reads: an open tab, and its worksheet (`'csv'` for a CSV tab). */
export interface PivotSource {
  tab: Tab;
  sourceId: string;
}

/** The fields of a source for the panel: their names, which hold dates, and how many data rows there are. */
export interface PivotFields {
  names: string[];
  dates: boolean[];
  numbers: boolean[];
  rows: number;
}

/** Most rows the panel's preview shows. */
const PREVIEW_ROWS = 60;
/** Most labels a filter's checklist offers. */
const FILTER_LABEL_CAP = 1_000;
/** Data rows sampled to tell whether a field holds dates or numbers. */
const DATE_SAMPLE_ROWS = 50;
/** Columns whose dates and numbers are looked for; wider tables offer date grouping on these only. */
const DATE_SAMPLE_COLUMNS = 512;
/** A line between the headers and the groups, and above the total: grey, so it reads in light and dark looks. */
const RULE_COLOR = '#8c8c8c';

/** A field's name: its header, or its column letter when the header is blank. */
function fieldName(header: string, index: number): string {
  return header.trim() === '' ? columnLabel(index) : header;
}

/** A row or column field's name, with its date grouping: "date (Month)". */
function groupName(headers: readonly string[], group: PivotGroupField): string {
  const name = fieldName(headers[group.field] ?? '', group.field);
  return group.dateGroup
    ? t('pivot.groupedField', { field: name, group: t(`pivot.dateGroup.${group.dateGroup}`) })
    : name;
}

/** A value's full name: "Sum of amount", with its share when it shows one. */
function valueName(headers: readonly string[], value: PivotValueField): string {
  const name = t('pivot.valueHeader', {
    aggregation: t(`pivot.aggregation.${value.aggregation}`),
    field: fieldName(headers[value.field] ?? '', value.field),
  });
  return value.showAs === 'value'
    ? name
    : t('pivot.valueShare', { value: name, share: t(`pivot.showAs.${value.showAs}`) });
}

/** How a value's cells show their numbers: shares as percentages, counts as whole numbers, the rest with the places their source had. */
function valueFormat(value: PivotValueField, sourceDecimals: number): NumberFormat {
  if (value.showAs !== 'value') {
    return { kind: 'percent', decimals: 1, thousands: false };
  }
  switch (value.aggregation) {
    case 'count':
    case 'countDistinct':
      return { kind: 'number', decimals: 0, thousands: true };
    case 'average':
    case 'median':
      return { kind: 'number', decimals: Math.max(2, sourceDecimals), thousands: true };
    default:
      return { kind: 'number', decimals: sourceDecimals, thousands: true };
  }
}

/** The note under the title: which fields filter the rows, and the limit, or null when neither applies. */
function noteOf(headers: readonly string[], request: PivotRequest): string | null {
  const parts: string[] = [];
  const filtered = request.filters.filter((filter) => filter.exclude.length > 0);
  if (filtered.length > 0) {
    parts.push(
      t('pivot.note.filtered', {
        fields: filtered.map((filter) => groupName(headers, filter)).join(t('pivot.listSeparator')),
      }),
    );
  }
  if (request.limit !== null && request.rows.length > 0) {
    parts.push(t('pivot.note.limit', { field: groupName(headers, request.rows[0]), count: request.limit }));
  }
  return parts.length > 0 ? parts.join(' ') : null;
}

/**
 * The sheet rows of a summary: a title row naming what is summarized ("Sum of
 * amount"), a note when filters or the limit leave rows out, the header rows
 * (the row fields' names, then the column groups and the values), one row per
 * group, nested groups with a subtotal row after them, and a total row. A
 * cell with nothing to show is blank. Each group's label is written on the
 * first row it covers.
 */
function layoutSheet(headers: readonly string[], table: PivotTable, request: PivotRequest): PivotSheet {
  const label = (value: string | null): string => value ?? t('pivot.blank');
  const cell = (value: number | null): string => (value === null ? '' : numberToText(value));
  const total = t('pivot.total');
  const levels = request.rows.length;
  const labelCols = Math.max(1, levels);
  const values = request.values;
  const columnCount = table.columnLabels.length;
  const hasColumn = request.column !== null;
  // The column slots shown: each column group, then the total; just the total with no column field.
  const slots = hasColumn
    ? [...table.columnLabels.map((_, c) => c), ...(request.totals ? [columnCount] : [])]
    : [columnCount];
  const width = labelCols + slots.length * values.length;
  const formats = values.map((value, v) => valueFormat(value, table.decimals[v]));

  const rows: string[][] = [];
  const kinds: PivotRowKind[] = [];
  const push = (row: string[], kind: PivotRowKind): void => {
    rows.push(row);
    kinds.push(kind);
  };

  const valueNames = values.map((value) => valueName(headers, value));
  const titleValues = valueNames.join(t('pivot.listSeparator'));
  push(
    [
      request.column
        ? t('pivot.titleByColumn', { values: titleValues, column: groupName(headers, request.column) })
        : titleValues,
    ],
    'title',
  );
  const note = noteOf(headers, request);
  if (note !== null) {
    push([note], 'note');
  }
  const rowNames = levels === 0 ? [''] : request.rows.map((group) => groupName(headers, group));
  const slotLabel = (slot: number): string =>
    slot === columnCount ? total : label(table.columnLabels[slot]);
  if (hasColumn && values.length > 1) {
    push(
      [
        ...new Array<string>(labelCols).fill(''),
        ...slots.flatMap((slot) => [slotLabel(slot), ...new Array<string>(values.length - 1).fill('')]),
      ],
      'header',
    );
    push([...rowNames, ...slots.flatMap(() => valueNames)], 'header');
  } else if (hasColumn) {
    push([...rowNames, ...slots.map(slotLabel)], 'header');
  } else {
    // One value is named by its field (the title says how it is summarized); several by their full names.
    const single =
      values.length === 1 ? [fieldName(headers[values[0].field] ?? '', values[0].field)] : valueNames;
    push([...rowNames, ...single], 'header');
  }
  const headerRows = rows.length;

  const valueCells = (node: PivotNode): string[] =>
    slots.flatMap((slot) => values.map((_, v) => cell(node.values[v][slot])));
  const pending: (string | null)[] = new Array<string | null>(labelCols).fill(null);
  const labelCells = (): string[] => {
    const out = pending.map((text) => text ?? '');
    pending.fill(null);
    return out;
  };
  const walk = (node: PivotNode): void => {
    for (const child of node.children) {
      pending[child.depth] = label(child.label);
      if (child.depth === levels - 1) {
        push([...labelCells(), ...valueCells(child)], 'body');
        continue;
      }
      walk(child);
      if (request.subtotals) {
        const line = new Array<string>(labelCols).fill('');
        line[child.depth] = t('pivot.subtotal', { label: label(child.label) });
        push([...line, ...valueCells(child)], 'subtotal');
      }
    }
  };
  walk(table.root);
  if (levels === 0 || request.totals) {
    const line = new Array<string>(labelCols).fill('');
    line[0] = total;
    push([...line, ...valueCells(table.root)], 'total');
  }

  // Formatting: bold title, headers, subtotals and total; a rule under the headers and above the total;
  // each value's number format; value headers on the right, over their numbers.
  const styles: PivotCellStyle[] = [];
  rows.forEach((_, r) => {
    const kind = kinds[r];
    for (let c = 0; c < width; c++) {
      const style: CellStyle = {};
      if (kind === 'title') {
        if (c > 0) break;
        style.bold = true;
      } else if (kind === 'note') {
        if (c > 0) break;
        style.italic = true;
      } else if (kind === 'header') {
        style.bold = true;
        if (r === headerRows - 1) style.borderBottom = RULE_COLOR;
        if (c >= labelCols) style.horizontalAlign = 'right';
      } else {
        if (kind !== 'body') style.bold = true;
        if (kind === 'total') style.borderTop = RULE_COLOR;
        if (c >= labelCols) style.numberFormat = formats[(c - labelCols) % values.length];
      }
      styles.push({ row: r, col: c, style });
    }
  });

  return {
    rows,
    kinds,
    styles,
    cols: rows.reduce((widest, line) => Math.max(widest, line.length), 0),
    headerRows,
    labelCols,
    ignoredValues: table.ignoredValues,
    summarizedRows: table.summarizedRows,
    sourceRows: table.sourceRows,
  };
}

/** A summary as the sheet will show it: each value cell in its number format. */
function displayRows(sheet: PivotSheet, maxRows: number): string[][] {
  const formats = new Map<string, NumberFormat>();
  for (const { row, col, style } of sheet.styles) {
    if (row < maxRows && style.numberFormat) formats.set(`${row},${col}`, style.numberFormat);
  }
  return sheet.rows.slice(0, maxRows).map((line, r) =>
    line.map((text, c) => {
      const format = formats.get(`${r},${c}`);
      return format && text !== '' ? formatCellNumber(Number(text), format) : text;
    }),
  );
}

/** The fields read for one source at one revision, kept while the panel is open so its preview stays quick. */
interface ColumnCache {
  doc: EditorDocument;
  revision: number;
  sourceId: string;
  reader: SourceColumns;
  columns: Map<string, string[]>;
}

/** The pivot table commands: what the panel reads, and the summaries it builds. */
export class PivotCommands {
  private cache: ColumnCache | null = null;

  /** The table a summary of `tab` reads by default: its active worksheet, or the whole CSV tab. */
  sourceOf(tab: Tab): string {
    return isWorkbook(tab.doc) ? tab.doc.activeSheetId : 'csv';
  }

  /**
   * What the panel opens on. On a pivot table sheet that is the table the sheet
   * reads, with the sheet and the link it was made with, so the panel reopens
   * with those settings. Anywhere else it is the active table, with no sheet.
   */
  panelOf(
    state: AppState,
    tab: Tab,
  ): { source: PivotSource; pivot: { sheetId: string; link: PivotLink } | null } {
    const sheetId = isWorkbook(tab.doc) ? tab.doc.activeSheetId : null;
    const link = sheetId === null ? null : pivotLinkOn(tab, sheetId);
    const source = link ? this.linkedSource(state, link) : null;
    if (sheetId !== null && link && source) {
      return { source, pivot: { sheetId, link } };
    }
    return { source: { tab, sourceId: this.sourceOf(tab) }, pivot: null };
  }

  /** The table a link reads, if that table is still open and still has its worksheet. */
  linkedSource(state: AppState, link: PivotLink): PivotSource | null {
    const tab = state.tabs.find((candidate) => candidate.id === link.sourceTabId);
    const source = tab ? { tab, sourceId: link.sourceId } : null;
    return source && this.isOpen(state, source) ? source : null;
  }

  /**
   * The source's field names (a blank header reads as its column letter),
   * which fields hold dates and which hold numbers (judged on the first rows:
   * four in five of the filled cells), and its data rows.
   */
  fieldsOf(source: PivotSource): PivotFields {
    const data = this.dataOf(source);
    const names = data.headers.map((header, index) => fieldName(header, index));
    const sample = Math.min(DATE_SAMPLE_ROWS, data.rowCount);
    const sampled = readSourceColumns(source.tab, source.sourceId, sample);
    const filled = names.map((_, field) =>
      field < DATE_SAMPLE_COLUMNS ? sampled.column(field, false).filter((text) => text.trim() !== '') : [],
    );
    const mostly = (texts: string[], test: (text: string) => boolean): boolean =>
      texts.length > 0 && texts.filter(test).length * 5 >= texts.length * 4;
    const dates = filled.map((texts) => mostly(texts, (text) => parseDateText(text) !== null));
    const numbers = filled.map(
      (texts, field) => !dates[field] && mostly(texts, (text) => numericCellValue(text) !== null),
    );
    return { names, dates, numbers, rows: data.rowCount };
  }

  /**
   * The labels of one field, grouped by `dateGroup`, in label order, for a
   * filter's checklist: at most {@link FILTER_LABEL_CAP}, with `truncated` set
   * when there are more.
   */
  filterLabels(
    source: PivotSource,
    field: number,
    dateGroup: PivotDateGroup | null,
  ): { labels: (string | null)[]; truncated: boolean } {
    const data = this.dataOf(source);
    if (field < 0 || field >= data.headers.length) {
      return { labels: [], truncated: false };
    }
    const seen = new Set<string | null>();
    let truncated = false;
    for (const text of data.column(field, false)) {
      seen.add(pivotGroupLabel(text, dateGroup));
      if (seen.size > FILTER_LABEL_CAP) {
        truncated = true;
        break;
      }
    }
    const labels = [...seen].sort(compareLabels).slice(0, FILTER_LABEL_CAP);
    return { labels, truncated };
  }

  /**
   * Summarize `source` by `request`. Only the fields the request names are
   * read: group fields as shown, value fields as plain numbers (a formatted
   * amount is its number). At most one row past the engine's cap is counted,
   * so an oversized sheet is reported rather than summarized from a cut-off
   * read. A source that is no longer open is reported, not read.
   */
  build(state: AppState, source: PivotSource, request: PivotRequest): PivotBuildOutcome {
    if (!this.isOpen(state, source)) {
      return { ok: false, error: { code: 'sourceMissing', params: {} } };
    }
    const data = this.dataOf(source);
    const outcome = buildPivotTable(data, request);
    if (!outcome.ok) {
      return outcome;
    }
    return { ok: true, sheet: layoutSheet(data.headers, outcome.table, request) };
  }

  /** The first rows of a summary as the sheet will show them, for the panel's preview. */
  preview(
    state: AppState,
    source: PivotSource,
    request: PivotRequest,
  ): { ok: true; sheet: PivotSheet; rows: string[][] } | { ok: false; error: PivotError } {
    const outcome = this.build(state, source, request);
    return outcome.ok
      ? { ok: true, sheet: outcome.sheet, rows: displayRows(outcome.sheet, PREVIEW_ROWS) }
      : outcome;
  }

  /** Drop the fields kept for the panel, once it closes. */
  forget(): void {
    this.cache = null;
  }

  /** The link a summary of `source` by `request` is made with, sized to the summary. */
  linkFor(source: PivotSource, request: PivotRequest, sheet: PivotSheet): PivotLink {
    return {
      sourceTabId: source.tab.id,
      sourceId: source.sourceId,
      request: copyPivotRequest(request),
      rows: sheet.rows.length,
      cols: sheet.cols,
      digest: summaryDigest(sheet.rows.length, sheet.cols, (row, col) => sheet.rows[row][col] ?? ''),
    };
  }

  /**
   * Rebuild a pivot table sheet in place, as one undoable step. The sheet grows
   * first, with blank rows and columns at its end, if the summary needs more
   * room. Then the cells of the previous summary are cleared, the new one is
   * written with its formatting, and the sheet's link becomes `link`. Cells
   * outside both summaries are not touched. Returns 'unchanged' when nothing
   * would differ, and 'refused' when the write is not allowed (a read-only
   * file, a locked sheet, or a sheet that is gone). 'changed' when the previous
   * summary is no longer the one the link fingerprints (it was moved or
   * edited), so nothing is written.
   */
  rewrite(
    state: AppState,
    tab: Tab,
    sheetId: string,
    previous: PivotLink,
    sheet: PivotSheet,
    link: PivotLink,
  ): 'applied' | 'unchanged' | 'refused' | 'changed' {
    const doc = tab.doc;
    const target = isWorkbook(doc) && state.tabs.includes(tab) ? doc.sheetById(sheetId) : null;
    if (!target) {
      return 'refused';
    }
    // The old summary is cleared below, so it must still be the one the link describes.
    if (summaryDigest(previous.rows, previous.cols, (r, c) => target.getValue(r, c)) !== previous.digest) {
      return 'changed';
    }
    const ops: Operation[] = [];
    const extraRows = sheet.rows.length - target.rowCount;
    if (extraRows > 0) {
      ops.push({
        type: 'rows',
        action: 'insert',
        index: target.rowCount,
        count: extraRows,
        data: [],
        sheetId,
      });
    }
    const extraCols = link.cols - target.columnCount;
    if (extraCols > 0) {
      ops.push({
        type: 'cols',
        action: 'insert',
        index: target.columnCount,
        count: extraCols,
        data: [],
        sheetId,
      });
    }
    const styleOf = new Map<string, CellStyle>();
    for (const { row, col, style } of sheet.styles) styleOf.set(`${row},${col}`, style);
    const changes: CellChange[] = [];
    const styleChanges: StyleChange[] = [];
    for (let r = 0; r < Math.max(previous.rows, sheet.rows.length); r++) {
      for (let c = 0; c < Math.max(previous.cols, link.cols); c++) {
        const inNew = r < sheet.rows.length && c < link.cols;
        if (!inNew && !(r < previous.rows && c < previous.cols)) {
          continue;
        }
        const after = inNew ? (sheet.rows[r][c] ?? '') : '';
        const before = target.getValue(r, c);
        if (before !== after) {
          changes.push({ row: r, col: c, before, after });
        }
        const styleBefore = target.getStyle(r, c);
        const styleAfter = (inNew ? styleOf.get(`${r},${c}`) : undefined) ?? null;
        if (!cellStylesEqual(styleBefore, styleAfter)) {
          styleChanges.push({ row: r, col: c, before: styleBefore, after: styleAfter });
        }
      }
    }
    if (changes.length > 0) {
      ops.push({ type: 'cells', changes, sheetId });
    }
    if (styleChanges.length > 0) {
      ops.push({ type: 'styles', changes: styleChanges, sheetId });
    }
    if (ops.length === 0 && pivotLinksEqual(previous, link)) {
      return 'unchanged';
    }
    ops.push({ type: 'pivot', sheetId, before: previous, after: link });
    return state.pushEntry(tab, { label: 'history.updatePivotTable', ops, sheetId }) ? 'applied' : 'refused';
  }

  /**
   * The source read a field at a time. A field read once is kept, with the
   * document's revision, so the next preview over the same data reads nothing
   * again; any edit to the document starts afresh.
   */
  private dataOf(source: PivotSource): PivotData & { headers: string[] } {
    const doc = source.tab.doc;
    const revision = doc.revisionCounter;
    const cache = this.cache;
    const fresh =
      cache !== null &&
      cache.doc === doc &&
      cache.revision === revision &&
      cache.sourceId === source.sourceId;
    const current = fresh
      ? cache
      : {
          doc,
          revision,
          sourceId: source.sourceId,
          reader: readSourceColumns(source.tab, source.sourceId, PIVOT_MAX_SOURCE_ROWS + 1),
          columns: new Map<string, string[]>(),
        };
    this.cache = current;
    const { reader, columns } = current;
    return {
      headers: reader.headers,
      rowCount: reader.rowCount,
      column: (field, plain) => remember(columns, field, plain, () => reader.column(field, plain)),
    };
  }

  /** Whether a source is still open: its tab is in the app, with its worksheet, or its CSV document. */
  private isOpen(state: AppState, { tab, sourceId }: PivotSource): boolean {
    if (!state.tabs.includes(tab)) {
      return false;
    }
    if (sourceId === 'csv') {
      return isCsv(tab.doc);
    }
    return isWorkbook(tab.doc) && tab.doc.sheetById(sourceId) !== null;
  }
}

/** A field's texts from `columns`, read with `read` the first time. */
function remember(
  columns: Map<string, string[]>,
  field: number,
  plain: boolean,
  read: () => string[],
): string[] {
  const key = `${field}:${plain ? 'p' : 'd'}`;
  let texts = columns.get(key);
  if (!texts) {
    texts = read();
    columns.set(key, texts);
  }
  return texts;
}
