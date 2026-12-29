// SPDX-License-Identifier: MIT
/**
 * A table takes in what is typed, pasted or filled right below it
 * (`core/workbook/table/growth.ts` says when). It is a step of its own behind
 * the entry, so one Undo has the text without the table and a second one takes
 * back the text.
 *
 * The new rows look like the last one and go on with its formulas, and what
 * counts all rows of the table counts them too: formulas, names, charts, the
 * filter, and the rules for its cells.
 */
import { isWorkbook, type EditorDocument } from '../../core/editor-document';
import { isFormula, shiftFormulaRefs } from '../../core/formula';
import {
  applyCellStylePatch,
  type CellStyle,
  cellStylesEqual,
  type NumberFormat,
} from '../../core/workbook/cell/style';
import { formatPlaces } from '../../core/workbook/conditional/rule';
import { isKeptValue } from '../../core/workbook/entered-input';
import type { CellChange, Operation, StyleChange } from '../../core/workbook/history';
import type { RsfDocument } from '../../core/rsf/document';
import { type ChartSource, mapSources } from '../../core/workbook/sheet/charts';
import { sparklinePlaces } from '../../core/workbook/sparkline/rule';
import { filterWithTable } from '../../core/workbook/table/edit';
import {
  grownRange,
  grownRules,
  growthRewriter,
  readersOfTable,
  type TableGrowth,
  tableGrowth,
} from '../../core/workbook/table/growth';
import { validationPlaces } from '../../core/workbook/validation/rule';
import type { Worksheet } from '../../core/workbook/worksheet';
import type { AppState } from './index';
import { placeRewrites } from './links';
import { nameRewrites } from './name-rewrites';
import { ruleRewrites } from './rule-rewrites';
import type { Tab } from './types';

/**
 * The most formulas that go along with one new row. A table with more, such as
 * a long one with the share of its total in each row, stays as long as it is:
 * every row typed below it would take noticeable time and memory for Undo.
 */
const MAX_FOLLOWING = 20_000;

/** The table that takes in what `changes` enter on the active worksheet, or null. */
export function growthOf(doc: EditorDocument, changes: readonly CellChange[]): TableGrowth | null {
  const sheet = isWorkbook(doc) && doc.activeSheet.kind === 'grid' ? doc.activeSheet : null;
  const takesNone = !sheet || sheet.tables.length === 0 || sheet.locked || sheet.sort !== null;
  return takesNone ? null : tableGrowth(sheet, changes);
}

/** The number format a cell without one gets once the table of `growth` takes it in. */
export function formatInGrowth(
  sheet: Worksheet,
  growth: TableGrowth | null,
  row: number,
  col: number,
): NumberFormat | undefined {
  if (!growth) {
    return undefined;
  }
  const { table, rows } = growth;
  const isIn = row > table.bottom && row <= table.bottom + rows && col >= table.left && col <= table.right;
  const isHeader = table.header && table.bottom === table.top;
  return isIn && !isHeader ? sheet.getStyle(table.bottom, col)?.numberFormat : undefined;
}

/** Have the table over the cells `entered` take them in, when there is one that does. */
export function growTable(state: AppState, tab: Tab, entered: readonly CellChange[]): boolean {
  const { doc } = tab;
  const growth = growthOf(doc, entered);
  if (!growth || !isWorkbook(doc)) {
    return false;
  }
  const formulas = followingFormulas(doc, growth);
  if (!formulas) {
    return false;
  }
  const { table, rows } = growth;
  const sheet = doc.activeSheet;
  const { id: sheetId, tables, filter, rowCount, columnCount } = sheet;
  const now = { ...table, bottom: table.bottom + rows };
  const filterNow = filterWithTable(filter, table, now, rowCount, columnCount);
  const added = newRows(doc, growth);
  const ops: Operation[] = [
    { type: 'tables', before: tables, after: tables.map((own) => (own === table ? now : own)), sheetId },
    { type: 'filter', before: filter, after: filterNow, sheetId },
    ...formulas,
    ...rules(doc, growth),
    ...charts(doc, growth),
    { type: 'styles', changes: added.styles, sheetId },
    { type: 'cells', changes: added.cells, sheetId },
  ];
  return state.pushEntry(tab, { label: 'history.growTable', sheetId, ops });
}

/** The formulas that read all rows of the table, on every worksheet; null when they are too many. */
function followingFormulas(doc: RsfDocument, growth: TableGrowth): Operation[] | null {
  const target = doc.activeSheet;
  const { top, bottom, left, right } = growth.table;
  const ops: Operation[] = [];
  let count = 0;
  for (const sheet of doc.sheets) {
    const follow = growthRewriter(growth, target.name, sheet.name);
    const followFixed = growthRewriter(growth, target.name, sheet.name, true);
    const changes: CellChange[] = [];
    for (const { row, col } of readersOfTable(growth, target, sheet)) {
      const isOwn = sheet === target && row >= top && row <= bottom && col >= left && col <= right;
      const before = sheet.getValue(row, col);
      const after = (isOwn ? followFixed : follow)(before);
      if (after !== before && (count += 1) > MAX_FOLLOWING) {
        return null;
      }
      if (after !== before) changes.push({ row, col, before, after });
    }
    if (changes.length > 0) {
      ops.push({ type: 'cells', changes, sheetId: sheet.id, following: true });
    }
  }
  return ops;
}

/** The names, the links and the rules that go along with the table. */
function rules(doc: RsfDocument, growth: TableGrowth): Operation[] {
  const target = doc.activeSheet;
  const follow = (formula: string, home: string): string =>
    growthRewriter(growth, target.name, home)(formula);
  const others = doc.sheets.filter((sheet) => sheet !== target);
  const { id: sheetId, name, conditionalFormats, validations, sparklines } = target;
  const own = (formula: string): string => follow(formula, name);
  return [
    ...nameRewrites(doc, growthRewriter(growth, target.name, '', true)),
    ...placeRewrites(doc, follow),
    ...ruleRewrites(others, follow),
    {
      type: 'conditionalFormats',
      before: conditionalFormats,
      after: grownRules(growth, formatPlaces.withFormulas(conditionalFormats, own)),
      sheetId,
    },
    {
      type: 'validations',
      before: validations,
      after: grownRules(growth, validationPlaces.withFormulas(validations, own)),
      sheetId,
    },
    {
      type: 'sparklines',
      before: sparklines,
      after: sparklinePlaces.withFormulas(sparklines, own),
      sheetId,
    },
  ];
}

/** The charts that show all rows of the table, on every worksheet. */
function charts(doc: RsfDocument, growth: TableGrowth): Operation[] {
  const target = doc.activeSheetId;
  const grown = (source: ChartSource): ChartSource =>
    source.sheetId === target ? grownRange(growth, source) : source;
  return doc.sheets.flatMap(({ id: sheetId, objects }): Operation[] => {
    const after = objects.map((own) => {
      const chart = own.chart && mapSources(own.chart, grown);
      return chart === own.chart ? own : { ...own, chart };
    });
    return after.every((own, i) => own === objects[i])
      ? []
      : [{ type: 'objects', before: objects, after, sheetId }];
  });
}

/** What the new rows hold beside what was entered: the look of the last one, and the formulas of filled columns. */
function newRows(doc: RsfDocument, growth: TableGrowth): { styles: StyleChange[]; cells: CellChange[] } {
  const { table, rows } = growth;
  const { top, bottom, left, right, header } = table;
  const sheet = doc.activeSheet;
  const styles: StyleChange[] = [];
  const cells: CellChange[] = [];
  if (header && top === bottom) {
    return { styles, cells };
  }
  const follow = growthRewriter(growth, sheet.name, sheet.name, true);
  for (let col = left; col <= right; col++) {
    const look = sheet.getStyle(bottom, col);
    const formula = columnFormula(doc, growth, col);
    for (let by = 1; by <= rows; by++) {
      const row = bottom + by;
      const before = sheet.getStyle(row, col);
      const after = lookBelow(look, before);
      if (!cellStylesEqual(before, after)) styles.push({ row, col, before, after });
      if (formula !== null && sheet.getValue(row, col) === '') {
        cells.push({ row, col, before: '', after: follow(shiftFormulaRefs(formula, by, 0)) });
      }
    }
  }
  return { styles, cells };
}

/** The look of a cell below one with `look`: that, unless the cell has more of its own than a number format. */
function lookBelow(look: CellStyle | null, own: CellStyle | null): CellStyle | null {
  const isPlain = own === null || Object.keys(own).every((key) => key === 'numberFormat');
  return isPlain && look
    ? applyCellStylePatch(look, {
        runs: null,
        ...(own?.numberFormat ? { numberFormat: own.numberFormat } : {}),
      })
    : own;
}

/** The formula in the last row of a column when all of the column, or its last cells, are that formula filled down. */
function columnFormula(doc: RsfDocument, { table }: TableGrowth, col: number): string | null {
  const { bottom, top, header } = table;
  const sheet = doc.activeSheet;
  const input = sheet.getValue(bottom, col);
  if (!isFormula(input) || isKeptValue(input)) {
    return null;
  }
  const spill = doc.spillAnchorAt(sheet.id, bottom, col);
  if (spill && (spill.bottom > bottom || spill.right > col)) {
    return null;
  }
  const isOnly = bottom === (header ? top + 1 : top);
  const isFilled = isOnly || shiftFormulaRefs(sheet.getValue(bottom - 1, col), 1, 0) === input;
  return isFilled ? input : null;
}
