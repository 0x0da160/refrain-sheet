// SPDX-License-Identifier: MIT
/**
 * The number format a cell without one gets from what is entered into it.
 *
 * - A date or a time gets the date format that shows it just as it was
 *   typed, which also makes it a number for formulas (`typedValue`). Text
 *   that no format shows the same way (`2026/1/05`), and a year and a month
 *   with a hyphen (`2026-12`), which is as likely a number of something, stays
 *   text. `entered-input.ts` gives a day without a year (`12/24`) this one.
 * - A formula whose result is a date or a time (`=TODAY()`, `=A1+7`,
 *   `=MAX(A1:A9)`) gets the format of the dates it works on, or a plain one.
 *   What tells is the formula and the formats of the cells it reads, never
 *   its result, so `=IF(A1="","",A1+7)` has its format before A1 is filled.
 */
import { type AstNode, isFormula, parseFormula } from '../formula';
import type { SpillAnchor } from '../formula/spill';
import { formatSerialAsDate } from '../formula/text-format';
import { momentFromText } from '../formula/text-number';
import type { FormulaValue } from '../formula/value';
import { shownParts, typedValue } from './cell-number-format';
import { applyCellStylePatch, type CellStyle, type NumberFormat } from './cell-style';
import type { StyleChange } from './history';
import type { Worksheet } from './worksheet';

const formats = new Map<string, NumberFormat>();

/** The format of a date code; there are few of them, and many cells share one. */
function dateFormat(code: string): NumberFormat {
  let format = formats.get(code);
  if (!format) {
    format = { kind: 'number', decimals: 0, thousands: false, dateFormat: code };
    formats.set(code, format);
  }
  return format;
}

// ----- What is typed -----

/** How dates are written, the likeliest first where two codes show the same (`2026/12/24`). */
const DATE_CODES = [
  'yyyy-mm-dd',
  'yyyy/m/d',
  'yyyy/mm/dd',
  'yyyy年m月d日',
  'yyyy年mm月dd日',
  'yyyy-m-d',
  'ggge年m月d日',
  'd-mmm-yyyy',
  'mmm d, yyyy',
  'mmmm d, yyyy',
  ...['yyyy/m', 'yyyy/mm', 'yyyy年m月', 'yyyy年mm月'],
];
/** How times of day are written; after a date, too. */
export const TIME_CODES = ['h:mm', 'hh:mm', 'h:mm:ss', 'hh:mm:ss', 'h:mm AM/PM', 'h:mm:ss AM/PM'];
/** Times that only stand alone: durations from 24 hours up, and times in kanji. */
const LONE_TIME_CODES = [
  ...TIME_CODES,
  '[h]:mm',
  '[h]:mm:ss',
  'h時m分',
  'h時mm分',
  'h時m分s秒',
  'h時mm分ss秒',
];

/**
 * The first day whose number is the same in every spreadsheet: some count a
 * 29 February 1900 that never was, and would show an earlier one a day off.
 */
const FIRST_SAME_DAY = 61;

/** The code that shows the date, the time or both that `text` names just as it is written, or null. */
function codeShowing(text: string): string | null {
  const serial = momentFromText(text);
  if (serial === null) {
    return null;
  }
  const written = text.toUpperCase();
  const draw = (code: string): string => (formatSerialAsDate(serial, code) ?? '').toUpperCase();
  const shows = (code: string): boolean => draw(code) === written;
  if (serial < FIRST_SAME_DAY) {
    return LONE_TIME_CODES.find(shows) ?? null;
  }
  for (const date of DATE_CODES) {
    const day = draw(date);
    if (day === written) {
      return date;
    }
    if (written.startsWith(`${day} `)) {
      return TIME_CODES.map((time) => `${date} ${time}`).find(shows) ?? null;
    }
  }
  return LONE_TIME_CODES.find(shows) ?? null;
}

/** The format that makes typed text the date or time it names, showing it as typed; null for other text. */
export function formatOfText(text: string): NumberFormat | null {
  const code = codeShowing(text.trim());
  return code === null ? null : dateFormat(code);
}

// ----- What a formula comes to -----

/** The formats of the cells a formula reads. */
interface FormatReader {
  /** The format of the cell a reference in the formula names. */
  ofCell(ref: Extract<AstNode, { kind: 'ref' }>): NumberFormat | undefined;
  /** The format of the first number in a range, or undefined when it has none near its start. */
  ofRange(range: Extract<AstNode, { kind: 'range' | 'colrange' }>): NumberFormat | undefined;
}

const DAY = dateFormat('yyyy-mm-dd');
const MOMENT = dateFormat('yyyy-mm-dd hh:mm');
const TIME = dateFormat('h:mm');
const TIME_WITH_SECONDS = dateFormat('h:mm:ss');
const HOURS = dateFormat('[h]:mm');
const HOURS_WITH_SECONDS = dateFormat('[h]:mm:ss');

type FormatOf = (args: readonly AstNode[], read: FormatReader) => NumberFormat | null;

/** Of the first argument that has one: `MAX(A1:A9)`, `MIN(A1,TODAY())`. */
const ofFirst: FormatOf = (args, read) => {
  for (const arg of args) {
    const format = formatOf(arg, read);
    if (format) {
      return format;
    }
  }
  return null;
};

/** Of one argument, or of another where that one is left out. */
const ofArgument =
  (at: number, otherwise = at): FormatOf =>
  (args, read) =>
    args.length > 0 ? formatOf(args[at] ?? args[otherwise] ?? args[0], read) : null;

/** A sum of times is a duration, which does not start again after 24 hours; a sum of dates is no date. */
const asDuration =
  (of: FormatOf): FormatOf =>
  (args, read) => {
    const format = of(args, read);
    if (!format || shownParts(format).date) {
      return null;
    }
    return /s/i.test(format.code ?? format.dateFormat ?? '') ? HOURS_WITH_SECONDS : HOURS;
  };

/** Of the day a function counts from (`EDATE(A1,1)`), or a plain one. */
const ofStart: FormatOf = (args, read) => {
  const format = ofArgument(0)(args, read);
  const shows = shownParts(format ?? undefined);
  return format && shows.date && !shows.time ? format : DAY;
};

/** Of the results a function picks from, when all of them are dates; text (`""`) stays out of it. */
const ofResults =
  (pick: (args: readonly AstNode[]) => readonly AstNode[]): FormatOf =>
  (args, read) => {
    const results = pick(args).filter(({ kind }) => kind !== 'string' && kind !== 'blank');
    const formats = results.map((result) => formatOf(result, read));
    return formats.includes(null) ? null : (formats[0] ?? null);
  };

/** `SUBTOTAL(9, …)` is a sum; 1, 4 and 5 are the average, the highest and the lowest. */
const ofSubtotal: FormatOf = ([which, ...ranges], read) => {
  const number = which?.kind === 'number' ? which.value % 100 : 0;
  return number === 9
    ? asDuration(ofFirst)(ranges, read)
    : [1, 4, 5].includes(number)
      ? ofFirst(ranges, read)
      : null;
};

const FORMAT_OF: ReadonlyMap<string, FormatOf> = new Map(
  Object.entries({
    ...{ TODAY: () => DAY, DATE: () => DAY, DATEVALUE: () => DAY, NOW: () => MOMENT },
    ...{ EDATE: ofStart, EOMONTH: ofStart, WORKDAY: ofStart, 'WORKDAY.INTL': ofStart },
    TIME: ([, , seconds]) =>
      seconds === undefined || (seconds.kind === 'number' && seconds.value === 0) ? TIME : TIME_WITH_SECONDS,
    TIMEVALUE: () => TIME,
    ...{ MAX: ofFirst, MIN: ofFirst, AVERAGE: ofFirst, MEDIAN: ofFirst },
    ...{ LARGE: ofArgument(0), SMALL: ofArgument(0), MAXIFS: ofArgument(0), MINIFS: ofArgument(0) },
    ...{ AVERAGEIFS: ofArgument(0), AVERAGEIF: ofArgument(2, 0) },
    SUM: asDuration(ofFirst),
    SUMIF: asDuration(ofArgument(2, 0)),
    SUMIFS: asDuration(ofArgument(0)),
    IF: ofResults((args) => args.slice(1)),
    IFS: ofResults((args) => args.filter((_, i) => i % 2 === 1)),
    CHOOSE: ofResults((args) => args.slice(1)),
    IFERROR: ofResults((args) => args),
    IFNA: ofResults((args) => args),
    SUBTOTAL: ofSubtotal,
  } satisfies Record<string, FormatOf>),
);

/** The format of a date and a time added up: both where one shows the day alone and the other the time. */
function joined(date: NumberFormat, time: NumberFormat): NumberFormat {
  const whole = shownParts(date).time || date.code !== undefined || time.code !== undefined;
  return whole ? date : dateFormat(`${date.dateFormat} ${time.dateFormat?.replace(/^\[h+\]/i, 'h')}`);
}

function formatOfSum(left: NumberFormat | null, right: NumberFormat | null): NumberFormat | null {
  if (!left || !right) {
    return left ?? right;
  }
  const [a, b] = [shownParts(left).date, shownParts(right).date];
  return a === b ? left : a ? joined(left, right) : joined(right, left);
}

/** Two dates apart are a number of days, and two times apart a time. */
function formatOfDifference(left: NumberFormat | null, right: NumberFormat | null): NumberFormat | null {
  if (!left || !right) {
    return left;
  }
  const [a, b] = [shownParts(left).date, shownParts(right).date];
  return b ? null : a ? joined(left, right) : left;
}

/** The format of what a part of a formula comes to; null for a plain number, a text, or several cells. */
function formatOf(node: AstNode, read: FormatReader): NumberFormat | null {
  switch (node.kind) {
    case 'ref':
      return dated(read.ofCell(node));
    case 'range':
    case 'colrange':
      return dated(read.ofRange(node));
    case 'unary':
      return node.op === '+' ? formatOf(node.operand, read) : null;
    case 'binary': {
      if (node.op !== '+' && node.op !== '-') {
        return null;
      }
      const [left, right] = [formatOf(node.left, read), formatOf(node.right, read)];
      return node.op === '+' ? formatOfSum(left, right) : formatOfDifference(left, right);
    }
    case 'call':
      return FORMAT_OF.get(node.name)?.(node.args, read) ?? null;
    default:
      return null;
  }
}

/** `format` when it is one of dates or times. */
function dated(format: NumberFormat | undefined): NumberFormat | null {
  const { date, time } = shownParts(format);
  return format && (date || time) ? format : null;
}

/** The format of a formula's result when that is a date or a time by the formula alone, or null. */
function formatOfFormula(ast: AstNode, read: FormatReader): NumberFormat | null {
  // A range by itself fills several cells.
  return ast.kind === 'range' || ast.kind === 'colrange' ? null : formatOf(ast, read);
}

// ----- What is entered into cells -----

/** What {@link enteredFormats} asks of the workbook the cells are in. */
interface EnteredIn {
  sheetByName(name: string): Worksheet | null;
  evaluateInSheet(sheet: Worksheet, row: number, col: number): FormulaValue;
  spillAnchorAt(sheetId: string | undefined, row: number, col: number): SpillAnchor | null;
}

type Cell = Readonly<{ row: number; col: number }>;

/** How many cells of a range are looked at for the first number in it. */
const MAX_LOOKED_AT = 64;

const formatOn = (sheet: Worksheet, { row, col }: Cell): NumberFormat | undefined =>
  sheet.getStyle(row, col)?.numberFormat;

/** Whether a cell names a column of a table, which is always text. */
export const isTableHeader = (sheet: Worksheet, { row, col }: Cell): boolean =>
  sheet.tables.some(({ header, top, left, right }) => header && row === top && col >= left && col <= right);

/** The formats a formula on `sheet` reads when its references are `shift` rows further down than written. */
function readerFor(
  book: EnteredIn,
  sheet: Worksheet,
  shift: number,
  formatAt: (on: Worksheet, cell: Cell) => NumberFormat | undefined,
): FormatReader {
  const on = (name: string | undefined): Worksheet | null =>
    name === undefined ? sheet : book.sheetByName(name);
  const rowOf = ({ row, absRow }: { row: number; absRow?: true }): number => (absRow ? row : row + shift);
  return {
    ofCell: (ref) => {
      const target = on(ref.sheet);
      return target ? formatAt(target, { row: rowOf(ref), col: ref.col }) : undefined;
    },
    ofRange: (range) => {
      const target = on(range.sheet);
      const [rows, cols] =
        range.kind === 'range'
          ? [
              [rowOf(range.from), rowOf(range.to)],
              [range.from.col, range.to.col],
            ]
          : [
              [0, MAX_LOOKED_AT],
              [range.fromCol, range.toCol],
            ];
      const [left, right] = [Math.min(...cols), Math.max(...cols)];
      const width = right - left + 1;
      for (let i = 0; target && i < MAX_LOOKED_AT; i++) {
        const cell = { row: Math.min(...rows) + Math.floor(i / width), col: left + (i % width) };
        if (cell.row > Math.max(...rows)) {
          return undefined;
        }
        const format = formatAt(target, cell);
        if (book.evaluateInSheet(target, cell.row, cell.col).type === 'number' || dated(format)) {
          return format;
        }
      }
      return undefined;
    },
  };
}

/**
 * The style changes that give the cells just entered on `sheet` the formats
 * of the dates and times in them. A cell keeps the number format it has,
 * unless that is one of dates and cannot show what was typed (a time under
 * `yyyy-mm-dd`).
 */
export function enteredFormats(book: EnteredIn, sheet: Worksheet, cells: readonly Cell[]): StyleChange[] {
  const found = new Map<number, NumberFormat>();
  const keyOf = ({ row, col }: Cell): number => row * sheet.columnCount + col;
  const formulas: Cell[] = [];
  for (const cell of cells) {
    const input = sheet.getValue(cell.row, cell.col);
    if (isFormula(input)) {
      formulas.push(cell);
      continue;
    }
    const own = formatOn(sheet, cell);
    const isText = typedValue(input, () => own).type === 'string';
    const format = isText && (!own || dated(own)) && !isTableHeader(sheet, cell) ? formatOfText(input) : null;
    if (format) {
      found.set(keyOf(cell), format);
    }
  }
  const formatAt = (on: Worksheet, cell: Cell): NumberFormat | undefined =>
    (on === sheet ? found.get(keyOf(cell)) : undefined) ?? formatOn(on, cell);
  for (const cell of formulas) {
    if (formatOn(sheet, cell) || isTableHeader(sheet, cell)) {
      continue;
    }
    const { row, col } = cell;
    const run = sheet.formulas.runAt(row, col);
    const parsed = run ? run.template.parsed : parseFormula(sheet.getValue(row, col));
    const reader = readerFor(book, sheet, run ? row - run.baseRow : 0, formatAt);
    const format = parsed.ok ? formatOfFormula(parsed.ast, reader) : null;
    if (format && !fillsOthers(book, sheet, cell)) {
      found.set(keyOf(cell), format);
    }
  }
  /** The styles of nothing but a format, which most cells get. */
  const plain = new Map<NumberFormat, CellStyle | null>();
  const changes: StyleChange[] = [];
  for (const { row, col } of cells) {
    const numberFormat = found.get(keyOf({ row, col }));
    if (numberFormat) {
      const before = sheet.getStyle(row, col);
      const known = before === null ? plain.get(numberFormat) : undefined;
      const after = known ?? applyCellStylePatch(before, { numberFormat });
      if (before === null) {
        plain.set(numberFormat, after);
      }
      changes.push({ row, col, before, after });
    }
  }
  return changes;
}

/** Whether the formula of a cell fills others too. They have no format, and it alone would look different. */
function fillsOthers(book: EnteredIn, sheet: Worksheet, { row, col }: Cell): boolean {
  const anchor = book.spillAnchorAt(sheet.id, row, col);
  return anchor !== null && (anchor.bottom > row || anchor.right > col);
}
