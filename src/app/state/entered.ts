// SPDX-License-Identifier: MIT
/**
 * What cells take from text that is typed or pasted, and the number formats
 * that cells copied, filled or moved in the app bring along
 * (`core/workbook/entered-input.ts` has the rules for the text).
 */
import type { CellRange } from '../../core/clipboard';
import { type EditorDocument, isWorkbook } from '../../core/editor-document';
import { isFormula } from '../../core/formula';
import { applyCellStylePatch, type CellStyle, type NumberFormat } from '../../core/workbook/cell/style';
import type { YearPlace } from '../../core/workbook/entered-day';
import { findValidation } from '../../core/workbook/validation/rule';
import { isTableHeader } from '../../core/workbook/entered-format';
import type { DayInYear } from '../../core/workbook/date-years';
import {
  daysWithoutYear,
  editedText,
  type EnteredInput,
  enteredInput,
  numberOfText,
} from '../../core/workbook/entered-input';
import type { CellChange, Operation, StyleChange } from '../../core/workbook/history';
import type { RsfDocument } from '../../core/rsf/document';
import type { SheetLinks } from '../../core/workbook/sheet/links';
import { getLocale } from '../i18n';
import { formatInGrowth, growthOf } from './table-growth';
import type { Selection } from './types';

/** Changes of cells, with those of their looks. */
interface EnteredCells {
  changes: CellChange[];
  styles: StyleChange[];
}

/** Whether the active worksheet has cells whose text can be a number, rather than one long text. */
const hasCells = (doc: EditorDocument): doc is RsfDocument =>
  isWorkbook(doc) && doc.activeSheet.kind === 'grid';

/**
 * What a cell takes from `text`, or null when that is the text itself. `below`
 * is the number format it gets from the table that grows with it.
 */
function taken(
  doc: RsfDocument,
  row: number,
  col: number,
  text: string,
  { typed, isNew, year, below }: { typed: boolean; isNew: boolean; year?: number; below?: NumberFormat },
): EnteredInput | null {
  if (text === '' || isFormula(text)) {
    return null;
  }
  const own = isNew ? undefined : (doc.getStyle(row, col)?.numberFormat ?? below);
  const listed = isNew ? null : choiceAt(doc, row, col, text, typed);
  if (listed) {
    return own ? { input: listed.input } : listed;
  }
  const days = { year: thisYear(), chosen: year, yearPlace: yearPlace() };
  const entered = enteredInput(text, own, { typed, ...days });
  return entered && (isNew || !isColumnName(doc, row, col)) ? entered : null;
}

const thisYear = (): number => new Date().getFullYear();

/**
 * Where the year stands in a day of numbers, for the person at the app: first
 * in Japanese; in English, where the region of the browser puts it. In a
 * region that writes the day before the month, `03/04/26` stays text, for it
 * would be a day of March elsewhere in the app.
 */
const yearPlace = (): YearPlace | undefined =>
  getLocale() === 'ja' ? 'first' : (placeInRegion ??= { is: yearPlaceInRegion() }).is;

/** Found out once: pasting asks for every cell. */
let placeInRegion: { is: YearPlace | undefined } | undefined;

function yearPlaceInRegion(): YearPlace | undefined {
  const [{ type }] = new Intl.DateTimeFormat().formatToParts(new Date());
  return type === 'year' ? 'first' : type === 'month' ? 'last' : undefined;
}

/** The name of a table's column is a text. */
const isColumnName = (doc: RsfDocument, row: number, col: number): boolean =>
  isTableHeader(doc.activeSheet, { row, col });

/**
 * What the cell gets when `text` is one of the values its validation rule
 * lists, or null: a value written out in the rule as it is written, and one
 * that comes from cells as it is there.
 */
function choiceAt(
  doc: RsfDocument,
  row: number,
  col: number,
  text: string,
  typed = true,
): EnteredInput | null {
  const own = findValidation(doc.validations, row, col);
  const kind = own?.rule.kind;
  if (!own || (kind !== 'list' && !(typed && kind === 'source'))) {
    return null;
  }
  return doc.validationChoices(own, row, col).find((choice) => choice.text === text)?.entered ?? null;
}

/**
 * The days that `text`, typed into a cell, can name when it has no year, and
 * the year it gets when none is chosen: null when it stays a text then, as
 * the text a cell already holds does, and 29 February in most years.
 */
export function yearChoices(
  doc: EditorDocument,
  row: number,
  col: number,
  text: string,
): { days: DayInYear[]; taken: number | null } {
  const year = thisYear();
  const isDate =
    hasCells(doc) && !isFormula(text) && !isColumnName(doc, row, col) && !choiceAt(doc, row, col, text);
  const days = isDate ? daysWithoutYear(text, doc.getStyle(row, col)?.numberFormat, year) : [];
  const isTaken = days.some((day) => day.year === year) && text !== textToEdit(doc, row, col);
  return { days, taken: isTaken ? year : null };
}

/** What an editor of a cell starts with: its input, or the percentage in a cell of percentages. */
export function textToEdit(doc: EditorDocument, row: number, col: number): string {
  const input = doc.getValue(row, col);
  return hasCells(doc) ? editedText(input, doc.getStyle(row, col)) : input;
}

/** The input a cell gets when `text` is typed into it, with the `year` chosen for it, and its look when that changes. */
export function typedInput(
  doc: EditorDocument,
  row: number,
  col: number,
  text: string,
  year?: number,
): { input: string; look: { before: CellStyle | null; after: CellStyle | null } | null } {
  if (!hasCells(doc)) {
    return { input: text, look: null };
  }
  // An editor that is closed with the text it opened with changes nothing.
  if (year === undefined && text === textToEdit(doc, row, col)) {
    return { input: doc.getValue(row, col), look: null };
  }
  const before = doc.getStyle(row, col);
  const entered = [{ row, col, before: doc.getValue(row, col), after: text }];
  const below = before?.numberFormat
    ? undefined
    : formatInGrowth(doc.activeSheet, growthOf(doc, entered), row, col);
  const read = taken(doc, row, col, text, { typed: true, isNew: false, year, below });
  const { input = text, numberFormat = below } = read ?? {};
  const after = numberFormat ? applyCellStylePatch(before, { numberFormat, runs: null }) : null;
  return { input, look: after && { before, after } };
}

/**
 * `changes` that hold text from outside of the app, as the cells take it.
 * `areNew` says that the cells are inserted with it, and have no look yet.
 */
export function pastedCells(doc: RsfDocument, changes: CellChange[], areNew = false): EnteredCells {
  const cells: EnteredCells = { changes: [], styles: [] };
  if (!hasCells(doc)) {
    return { ...cells, changes };
  }
  const growth = areNew ? null : growthOf(doc, changes);
  for (const change of changes) {
    const { row, col, before, after } = change;
    const below = formatInGrowth(doc.activeSheet, growth, row, col);
    const { input, numberFormat } = taken(doc, row, col, after ?? '', {
      ...{ typed: false, isNew: areNew },
      below,
    }) ?? { input: after };
    if (input !== before) {
      cells.changes.push(input === after ? change : { row, col, before, after: input });
    }
    if (numberFormat) {
      cells.styles.push(withFormat(areNew ? null : doc.getStyle(row, col), row, col, numberFormat));
    }
  }
  return cells;
}

/** The texts in `cells` as the numbers they stand for; what a formula works out stays. */
export function textsAsNumbers(doc: RsfDocument, cells: readonly Selection[]): EnteredCells {
  const made: EnteredCells = { changes: [], styles: [] };
  const [year, place] = [thisYear(), yearPlace()];
  for (const { row, col } of cells) {
    const before = doc.getValue(row, col);
    const look = doc.getStyle(row, col);
    const number = numberOfText(before, look?.numberFormat, year, place);
    if (!number) {
      continue;
    }
    // A cell of text (`@`) would take the number for text again.
    const numberFormat = number.numberFormat ?? (look?.numberFormat?.code === '@' ? null : undefined);
    if (number.input !== before) {
      made.changes.push({ row, col, before, after: number.input });
    }
    if (numberFormat !== undefined) {
      made.styles.push({ row, col, before: look, after: applyCellStylePatch(look, { numberFormat }) });
    }
  }
  return made;
}

const withFormat = (
  before: CellStyle | null,
  row: number,
  col: number,
  numberFormat: NumberFormat,
): StyleChange => ({ row, col, before, after: applyCellStylePatch(before, { numberFormat }) });

/** Looks by the rows and columns of the cells that were copied. */
export type CellLooks = ReadonlyArray<ReadonlyArray<CellStyle | null>>;

/** The most recently copied cells: their raw inputs, where they were and, for a copy made in this app, their links. */
export interface CopiedCells {
  matrix: string[][];
  origin: Selection | null;
  /** Counted from the first copied cell; none for text from elsewhere, which says nothing of links. */
  links?: SheetLinks | null;
  /** The cells' looks, whose number formats go with the inputs; none for text from elsewhere. */
  looks?: CellLooks;
}

/** The number format of the copied cell that goes into a cell, where a block is repeated from `top` and `left` on. */
export const formatIn =
  (looks: CellLooks, { top, left }: Pick<CellRange, 'top' | 'left'>) =>
  (row: number, col: number): NumberFormat | undefined => {
    const from = looks[(row - top) % looks.length];
    return from[(col - left) % from.length]?.numberFormat;
  };

/**
 * The number formats that go with inputs copied from other cells: a cell
 * without one takes that of the cell its input is from, for `0.12` says
 * little without the format that shows 12%.
 */
export function broughtFormats(
  doc: RsfDocument,
  changes: readonly CellChange[],
  formatOf: (row: number, col: number) => NumberFormat | undefined,
  areNew = false,
): StyleChange[] {
  return changes.flatMap(({ row, col, after }) => {
    const format = after ? formatOf(row, col) : undefined;
    const before = format && !areNew ? doc.getStyle(row, col) : null;
    return format && !before?.numberFormat ? [withFormat(before, row, col, format)] : [];
  });
}

/** The operation that gives cells `styles`; none for no styles. */
export const styleOps = (styles: StyleChange[], sheetId?: string): Operation[] =>
  styles.length === 0 ? [] : [{ type: 'styles', changes: styles, sheetId }];
