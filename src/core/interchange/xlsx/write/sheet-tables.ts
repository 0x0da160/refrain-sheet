// SPDX-License-Identifier: MIT
/**
 * The tables of a worksheet of the app written into an `.xlsx` file, each a
 * part of its own that lists its columns by name. The names are the texts of
 * its header cells, so a table whose header does not name every column with a
 * text of its own is none the format can have.
 */
import { isFormula, literalToValue, parseRefEx } from '../../../formula';
import { typedValue } from '../../../workbook/cell/number-format';
import type { RsfDocument } from '../../../rsf/document';
import type { SheetTable } from '../../../workbook/sheet/tables';
import { filteredPart, hasData } from '../../../workbook/table/edit';
import type { Worksheet } from '../../../workbook/worksheet';
import { type Area, areaLabel, areasEqual, LAST_ROW, overlaps } from '../area';
import { literalFormulaValue } from '../cell-input';
import { filterArea } from './filter';
import { MAX_COL_INDEX } from '../read/sheet';
import { attrs, escapeXString, SPREADSHEET_NS, tag } from '../xml';

/** Most characters of a column's name, and of a table's. */
const MAX_NAME = 255;

/** A table the format can have, and what its columns are called. */
export interface WrittenTable {
  readonly table: SheetTable;
  readonly names: readonly string[];
}

/** Whether the filter of `sheet` is the one of `table`. */
export function hasFilter({ filter }: Worksheet, table: SheetTable): boolean {
  const [area, own] = [filter && filterArea(filter), filteredPart(table)];
  return area !== null && own !== null && areasEqual(area, own);
}

/**
 * What tells whether the format can have a table of `sheet` where it is. The
 * filter of `known`, which the table was before, does not stand in its way.
 */
export function tableFits(
  sheet: Worksheet,
  doc: RsfDocument,
): (table: SheetTable, known?: SheetTable) => boolean {
  const area = sheet.filter && filterArea(sheet.filter);
  const blocks = sheet.tables.length === 0 ? [] : [...sheet.merges, ...spilledBlocks(sheet, doc)];
  return (table, known) =>
    table.bottom <= LAST_ROW &&
    table.right <= MAX_COL_INDEX &&
    hasData(table) &&
    !blocks.some((block) => overlaps(block, table)) &&
    // A filter of the worksheet itself is never over a table.
    !(area && overlaps(area, table) && !hasFilter(sheet, table) && !(known && hasFilter(sheet, known)));
}

/** Each of `tables`, which are on `sheet`, as the format can have it, or null when it cannot. */
export function writtenTables(
  sheet: Worksheet,
  doc: RsfDocument,
  tables: readonly SheetTable[] = sheet.tables,
): Map<SheetTable, WrittenTable | null> {
  const fits = tableFits(sheet, doc);
  const written = (table: SheetTable): WrittenTable | null => {
    const names = fits(table) ? columnNames(table, sheet, doc) : null;
    return names && { table, names };
  };
  return new Map(tables.map((table) => [table, written(table)]));
}

/** The cells that arrays of more than one cell fill. */
function spilledBlocks(sheet: Worksheet, doc: RsfDocument): Area[] {
  const blocks: Area[] = [];
  const runs = doc.hasSpills(sheet.id) ? sheet.formulas.runs().flat() : [];
  for (const { template, start, end, col } of runs) {
    for (let row = start; template.canSpill && row <= end; row++) {
      const spill = doc.spillAnchorAt(sheet.id, row, col);
      if (spill?.row === row && spill.col === col && (spill.bottom > row || spill.right > col)) {
        blocks.push({ top: row, left: col, bottom: spill.bottom, right: spill.right });
      }
    }
  }
  return blocks;
}

/** The names of the columns, or null when a header cell is blank, too long, a formula, or like another one. */
function columnNames(
  { top, left, right, header }: SheetTable,
  sheet: Worksheet,
  doc: RsfDocument,
): string[] | null {
  const cols = Array.from({ length: right - left + 1 }, (_, i) => left + i);
  if (!header) {
    return cols.map((_, i) => `Column${i + 1}`);
  }
  const names = cols.map((col) => {
    const input = sheet.getValue(top, col);
    if (isFormula(input)) {
      const literal = literalFormulaValue(input);
      return literal?.type === 'string' ? literal.value : '';
    }
    const isText = literalToValue(input).type === 'string';
    return isText ? input : doc.getSheetDisplayValue(sheet.id, top, col);
  });
  const isNamed = names.every((name) => name.trim() !== '' && name.length <= MAX_NAME);
  return isNamed && new Set(names.map((name) => name.toLowerCase())).size === names.length ? names : null;
}

/** What a table can be called: like a defined name, and not like a cell. */
const NAME = /^[\p{L}_\\][\p{L}\p{N}_.\\]*$/u;
const LIKE_CELL = /^(?:r\d*(?:c\d*)?|c\d*)$/i;

/** Gives the tables of a file names, no two the same. */
export class TableNames {
  private readonly taken: Set<string>;

  constructor(taken: Iterable<string> = []) {
    this.taken = new Set([...taken].map((name) => name.toLowerCase()));
  }

  /** `wanted`, or one like it when it is taken; a name of its own when the format does not allow that one. */
  next(wanted = ''): string {
    const isName =
      wanted.length <= MAX_NAME && NAME.test(wanted) && !LIKE_CELL.test(wanted) && !parseRefEx(wanted);
    let name = isName ? wanted : 'Table1';
    for (let n = 2; this.taken.has(name.toLowerCase()); n++) {
      name = isName ? `${wanted.slice(0, MAX_NAME - 10)}_${n}` : `Table${n}`;
    }
    this.taken.add(name.toLowerCase());
    return name;
  }
}

/** What the part of a table says beside the table. */
export interface TablePartOptions {
  /** Its number among the tables of the file, and its name, both no other's. */
  id: number;
  name: string;
  /** The name of its style; null for none. */
  style: string | null;
  /** The element of its filter, or ''. */
  filter?: string;
  /** The formula of a cell as the file has it; null when it has only its result. */
  formulaAt(row: number, col: number): string | null;
  /** The namespace of worksheets in the file. */
  namespace?: string;
}

const flag = (on: boolean): string => (on ? '1' : '0');

/** A text in an attribute, with line breaks as the format writes them there. */
export const inAttribute = (text: string): string => escapeXString(text).replace(/\r?\n/g, '_x000a_');

/** What a table says of the cell of a column in its totals row: the attributes and the element of its formula. */
export function columnTotal(
  sheet: Worksheet,
  row: number,
  col: number,
  formulaAt: TablePartOptions['formulaAt'],
): { label?: string; fn?: string; formula: string } {
  const input = sheet.getValue(row, col);
  if (isFormula(input)) {
    const formula = formulaAt(row, col);
    return formula === null
      ? { formula: '' }
      : { fn: 'custom', formula: tag('totalsRowFormula', {}, escapeXString(formula)) };
  }
  const isLabel = typedValue(input, () => sheet.getStyle(row, col)?.numberFormat).type === 'string';
  return { ...(isLabel ? { label: input } : {}), formula: '' };
}

/** What a table says of its look: the name of its style, and which parts it has. */
export const tableStyleInfo = (table: SheetTable, style: string | null): string =>
  tag('tableStyleInfo', {
    name: style,
    showFirstColumn: flag(table.firstColumn),
    showLastColumn: flag(table.lastColumn),
    showRowStripes: flag(table.rowBands),
    showColumnStripes: flag(table.columnBands),
  });

/** The part of a table on `sheet`, without an XML declaration. */
export function tableXml(
  { table, names }: WrittenTable,
  sheet: Worksheet,
  options: TablePartOptions,
): string {
  const { left, bottom, header, totals } = table;
  const { id, name, style, filter = '', namespace = SPREADSHEET_NS } = options;
  const columns = names.map((column, i) => {
    const start = `<tableColumn id="${i + 1}" name="${inAttribute(column)}"`;
    if (!totals) {
      return `${start}/>`;
    }
    const total = columnTotal(sheet, bottom, left + i, options.formulaAt);
    const label = total.label === undefined ? '' : ` totalsRowLabel="${inAttribute(total.label)}"`;
    const fn = total.fn === undefined ? '' : ` totalsRowFunction="${total.fn}"`;
    return total.formula === ''
      ? `${start}${label}/>`
      : `${start}${label}${fn}>${total.formula}</tableColumn>`;
  });
  const own = attrs({
    ...{ xmlns: namespace, id, name, displayName: name, ref: areaLabel(table) },
    headerRowCount: header ? undefined : '0',
    totalsRowCount: totals ? 1 : undefined,
    totalsRowShown: totals ? undefined : '0',
  });
  return (
    `<table${own}>${filter}` +
    tag('tableColumns', { count: names.length }, columns.join('')) +
    tableStyleInfo(table, style) +
    '</table>'
  );
}
