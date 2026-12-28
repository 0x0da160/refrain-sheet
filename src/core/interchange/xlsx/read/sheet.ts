// SPDX-License-Identifier: MIT
/**
 * A worksheet part of an `.xlsx` file: its cells handed one by one to the
 * caller (a sheet can hold millions, so no list of them is built here), its
 * row and column settings, and every other element as a tree for the module
 * that understands it.
 */
import { MAX_SERIAL, partsToSerial } from '../../../formula/date';
import { ERROR_CODES, type ErrorCode, type FormulaValue } from '../../../formula/value';
import { sliceTimer } from '../../../scheduler';
import { type RichPart, readRichString, type RichString } from './strings';
import { boolAttr, decodeXString, numAttr, readNode, type XmlNode, XmlScanner } from '../xml';

/** The grid limits of the format: rows 1–1,048,576 and columns A–XFD. */
export const MAX_ROW_INDEX = 1_048_575;
export const MAX_COL_INDEX = 16_383;

/** A cell's `<f>`. */
export interface RawFormula {
  text: string;
  /** `array` covers `ref`; `shared` is the first of a group or refers to it; `dataTable` is a what-if table. */
  kind: 'normal' | 'array' | 'shared' | 'dataTable';
  ref: string | null;
  sharedIndex: string | null;
}

export interface RawCell {
  row: number;
  col: number;
  /** The index of its cell format. */
  format: number;
  /** The value, or the formula's stored result; empty when there is none. */
  value: FormulaValue;
  /** The text's parts, when some have a font of their own. */
  parts: readonly RichPart[] | null;
  formula: RawFormula | null;
  /** The file gives a value (for a formula, its stored result), if only an empty text. */
  hasValue: boolean;
  /** The value is written as an ISO 8601 date, which is one whatever the cell's format. */
  isoDate: boolean;
  /** What the cell holds beside its value (`rich-values.ts`): the file's `vm`, or 0 for nothing. */
  valueMetadata: number;
}

export interface RawRow {
  row: number;
  /** Points, or null when the row has none of its own. */
  height: number | null;
  custom: boolean;
  hidden: boolean;
  /** The format of the cells the row does not list, or null. */
  format: number | null;
  /** How many groups it is in, and whether one next to it is folded (`outline.ts`). */
  level: number;
  collapsed: boolean;
}

export interface RawSheet {
  /** Every element beside the cells, by name (`sheetViews`, `mergeCells`, …). */
  readonly parts: ReadonlyMap<string, readonly XmlNode[]>;
}

export interface SheetHandler {
  /** Called before the first row, with the elements that come before the cells (`cols`, `sheetViews`, …). */
  start(parts: RawSheet['parts']): void;
  row(row: RawRow): void;
  cell(cell: RawCell): void;
  /** The file holds more than can be kept: reading stops. */
  readonly full: boolean;
}

/** `corrupt-entry`: a cell cannot be placed, or the part is cut short. `too-large`: the handler had enough. */
export type SheetPartError = 'corrupt-entry' | 'too-large';

/** Elements that can repeat (one per range or feature); any other is kept once. */
const MAX_REPEATED = 100_000;

/**
 * Read a worksheet part. An error when a cell cannot be placed or its shared
 * string does not exist: the file is damaged, and guessing would put values
 * in the wrong cells.
 */
export async function readSheetPart(
  xml: string,
  strings: readonly RichString[],
  date1904: boolean,
  handler: SheetHandler,
): Promise<RawSheet | SheetPartError> {
  const scan = new XmlScanner(xml);
  const pause = sliceTimer();
  const parts = new Map<string, XmlNode[]>();
  if (!readRoot(scan)) {
    return 'corrupt-entry';
  }
  while (await readElements(scan, parts, pause)) {
    handler.start(parts);
    const error = scan.empty ? null : await readSheetData(scan, strings, date1904, handler, pause);
    if (error) {
      return error;
    }
  }
  return scan.truncated ? 'corrupt-entry' : { parts };
}

/** Step past the opening tag of `<worksheet>`; false when there is none. */
export function readRoot(scan: XmlScanner): boolean {
  while (scan.next()) {
    if (!scan.closing) {
      return true;
    }
  }
  return false;
}

/**
 * Gather the elements beside the cells into `parts`. True when the scanner
 * has come to the cells (`<sheetData>`), false at the end of the document or
 * where it stops being XML.
 */
export async function readElements(
  scan: XmlScanner,
  parts: Map<string, XmlNode[]>,
  pause: ReturnType<typeof sliceTimer>,
): Promise<boolean> {
  while (scan.next()) {
    if (scan.closing) {
      continue;
    }
    if (scan.name === 'sheetData') {
      return true;
    }
    await pause();
    const { name } = scan;
    const node = readNode(scan);
    if (!node) {
      return false;
    }
    const list = parts.get(name) ?? [];
    if (list.length < MAX_REPEATED) {
      list.push(node);
    }
    parts.set(name, list);
  }
  return false;
}

async function readSheetData(
  scan: XmlScanner,
  strings: readonly RichString[],
  date1904: boolean,
  handler: SheetHandler,
  pause: ReturnType<typeof sliceTimer>,
): Promise<SheetPartError | null> {
  let row = -1;
  let col = -1;
  while (scan.next()) {
    if (scan.closing) {
      if (scan.name === 'sheetData') {
        return null;
      }
      continue;
    }
    if (scan.name === 'row') {
      await pause();
      const at = scan.attr('r');
      row = at === null ? row + 1 : Number(at) - 1;
      col = -1;
      if (!Number.isInteger(row) || row < 0 || row > MAX_ROW_INDEX) {
        return 'corrupt-entry';
      }
      handler.row(readRow(scan, row));
    } else if (scan.name === 'c') {
      col = columnAfter(col, scan.attr('r'));
      if (row < 0 || col > MAX_COL_INDEX) {
        return 'corrupt-entry';
      }
      const cell = readCell(scan, row, col, strings, date1904);
      if (!cell) {
        return 'corrupt-entry';
      }
      handler.cell(cell);
      if (handler.full) {
        return 'too-large';
      }
    } else {
      scan.skipElement();
    }
  }
  return 'corrupt-entry'; // the part ends inside its cells
}

/** The row whose tag `scan` is at. */
export function readRow(scan: XmlScanner, row: number): RawRow {
  const height = numAttr(scan.attr('ht'));
  return {
    row,
    height,
    custom: boolAttr(scan.attr('customHeight')),
    hidden: boolAttr(scan.attr('hidden')) || height === 0,
    format: boolAttr(scan.attr('customFormat')) ? numAttr(scan.attr('s')) : null,
    level: numAttr(scan.attr('outlineLevel')) ?? 0,
    collapsed: boolAttr(scan.attr('collapsed')),
  };
}

/** The column of a cell the file places at `ref`; one it places nowhere stands next to the one before it, at `col`. */
export function columnAfter(col: number, ref: string | null): number {
  const own = ref === null ? -1 : columnOfRef(ref);
  return own < 0 ? col + 1 : own;
}

/** The column of `AB12`, -1 when `ref` is not a cell reference, and past every column for `ABCD12`. */
function columnOfRef(ref: string): number {
  let col = 0;
  let i = 0;
  for (; i < ref.length; i++) {
    const code = ref.charCodeAt(i) & ~32;
    if (code < 65 || code > 90) {
      break;
    }
    col = col * 26 + code - 64;
  }
  if (i === 0 || i === ref.length) {
    return -1;
  }
  for (let j = i; j < ref.length; j++) {
    const code = ref.charCodeAt(j);
    if (code < 48 || code > 57) {
      return -1;
    }
  }
  return i > 3 ? Infinity : col - 1;
}

const EMPTY: FormulaValue = { type: 'empty' };

/** The cell whose tag `scan` is at, or null when it is damaged. */
export function readCell(
  scan: XmlScanner,
  row: number,
  col: number,
  strings: readonly RichString[],
  date1904: boolean,
): RawCell | null {
  const type = scan.attr('t') ?? 'n';
  const format = scan.attr('s');
  const cell: RawCell = {
    row,
    col,
    format: format === null ? 0 : Number(format) || 0,
    value: EMPTY,
    parts: null,
    formula: null,
    hasValue: false,
    isoDate: false,
    valueMetadata: numAttr(scan.attr('vm')) ?? 0,
  };
  if (scan.empty) {
    return cell;
  }
  let raw: string | null = null;
  let inline: RichString | null = null;
  while (scan.next()) {
    if (scan.closing) {
      if (scan.name === 'c') {
        break;
      }
    } else if (scan.name === 'v') {
      raw = '';
      if (!scan.empty) {
        scan.next();
        raw = scan.text();
      }
    } else if (scan.name === 'f') {
      const formula = readFormula(scan);
      // An empty one marks the cells an array of a newer kind fills.
      cell.formula = formula.kind === 'normal' && formula.text === '' ? null : formula;
    } else if (scan.name === 'is') {
      inline = readRichString(scan);
    } else {
      scan.skipElement();
    }
  }
  if (type === 's' && (raw ?? '').trim() === '') {
    return cell; // of a string, but none is named
  }
  if (type === 's') {
    const string = strings[/^\s*\d+\s*$/.test(raw!) ? Number(raw) : -1];
    if (!string) {
      return null;
    }
    inline = string;
  }
  cell.hasValue = inline !== null || (raw !== null && (raw !== '' || type === 'str'));
  if (inline && (type === 's' || type === 'inlineStr')) {
    cell.value = textValueOf(inline.text);
    cell.parts = inline.parts;
    return cell;
  }
  const value = raw === null ? EMPTY : scalarValue(type, raw, date1904);
  if (!value) {
    return null;
  }
  cell.value = value;
  cell.isoDate = type === 'd' && value.type === 'number';
  return cell;
}

const textValueOf = (text: string): FormulaValue => (text === '' ? EMPTY : { type: 'string', value: text });

/** `<v>`'s text by the cell's type, or null for a type the format does not define. */
export function scalarValue(type: string, raw: string, date1904: boolean): FormulaValue | null {
  const text = raw.trim();
  switch (type) {
    case 'n': {
      const n = Number(text);
      return text === '' ? EMPTY : Number.isFinite(n) ? { type: 'number', value: n } : textValueOf(raw);
    }
    case 'b':
      return text === '1' || text === 'true'
        ? { type: 'boolean', value: true }
        : text === '0' || text === 'false'
          ? { type: 'boolean', value: false }
          : EMPTY;
    case 'e':
      return (ERROR_CODES as readonly string[]).includes(text)
        ? { type: 'error', code: text as ErrorCode }
        : textValueOf(text);
    case 'str':
      return textValueOf(decodeXString(raw));
    case 'd': {
      const serial = isoSerial(text, date1904);
      return serial === null ? textValueOf(raw) : { type: 'number', value: serial };
    }
    case 'inlineStr':
      return textValueOf(decodeXString(raw));
    default:
      return null;
  }
}

/** Days between the two date systems a workbook can count in. */
const DAYS_1904 = 1462;

const ISO_DATE = /^(\d{4})-(\d\d)-(\d\d)(?:T(.*))?$/;
const ISO_TIME = /^(\d\d):(\d\d)(?::(\d\d(?:\.\d+)?))?Z?$/;

/** An ISO 8601 date, time or both as a serial in the workbook's date system, or null. */
function isoSerial(text: string, date1904: boolean): number | null {
  const date = ISO_DATE.exec(text);
  const time = ISO_TIME.exec(date ? (date[4] ?? '00:00') : text.replace(/^T/, ''));
  if (!time) {
    return null;
  }
  const day = date ? partsToSerial(Number(date[1]), Number(date[2]), Number(date[3])) : 0;
  if (day === null) {
    return null;
  }
  const fraction = (Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3] ?? 0)) / 86_400;
  return day + fraction - (date && date1904 ? DAYS_1904 : 0);
}

function readFormula(scan: XmlScanner): RawFormula {
  const type = scan.attr('t');
  const formula: RawFormula = {
    text: '',
    kind: type === 'array' || type === 'shared' || type === 'dataTable' ? type : 'normal',
    ref: scan.attr('ref'),
    sharedIndex: scan.attr('si'),
  };
  if (!scan.empty) {
    scan.next();
    formula.text = decodeXString(scan.text()).trim();
  }
  return formula;
}

/**
 * A stored date serial in the app's date system. A workbook that counts from
 * 1904 is 1,462 days behind; the caller applies this to date cells only.
 */
export function serialFrom1904(value: number): number {
  const shifted = value + DAYS_1904;
  return shifted <= MAX_SERIAL ? shifted : value;
}
