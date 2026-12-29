// SPDX-License-Identifier: MIT
/**
 * The two parts of an `.xlsx` file that grow with its cells, read by the Rust
 * core: a worksheet and the shared strings.
 *
 * The core decompresses a part, checks it and takes its ordinary cells apart
 * a chunk at a time (`wasm/src/xlsx_read.rs`), so the whole of a part is
 * never in memory. A cell it does not know for certain comes as its XML and
 * is read here by {@link readCell}; a part it does not (or a damaged one) is
 * not read at all, and the caller reads it with
 * `src/core/interchange/xlsx/read/sheet.ts` instead. Both ways give the same worksheet.
 */
import { openXlsxSheet, openXlsxStrings, type ZipData } from '../../../csv/engine';
import { ERROR_CODES, type ErrorCode, type FormulaValue } from '../../../formula/value';
import { sliceTimer } from '../../../scheduler';
import { needsQuoting } from '../cell-input';
import type { SheetBuilder } from './build';
import {
  type RawFormula,
  type RawSheet,
  readCell,
  readElements,
  readRoot,
  readRow,
  type SheetPartError,
} from '../read/sheet';
import { readRichString, type SharedString } from '../read/strings';
import { type XmlNode, XmlScanner } from '../xml';

// ----- The layout of a chunk (`wasm/src/xlsx_read.rs` says the same) -----

const enum Status {
  Chunk = 0,
  Start = 1,
  Done = 2,
  Leave = 3,
}

const enum Kind {
  Blank = 0,
  Number = 1,
  Shared = 2,
  Text = 3,
  Boolean = 4,
  Formula = 5,
  SharedFormula = 6,
  Raw = 7,
}

const enum Stored {
  None = 0,
  Number = 1,
  Text = 2,
  True = 3,
  False = 4,
  Error = 5,
}

const ROW_STRIDE = 3;
const CELL_STRIDE = 4;
const COLUMN_MASK = 0x3fff;
const FILLED = 1 << 24;
const WIDE = 1 << 31;
const RAW = 1 << 30;
const LENGTH_MASK = RAW - 1;

/** The texts of a chunk, cut out in the order they were put in. */
class Texts {
  private ascii = 0;
  private wide = 0;

  constructor(
    private readonly asciiText: string,
    private readonly wideText: string,
  ) {}

  next(length: number): string {
    const count = length & LENGTH_MASK;
    if ((length & WIDE) !== 0) {
      this.wide += count;
      return this.wideText.slice(this.wide - count, this.wide);
    }
    this.ascii += count;
    return this.asciiText.slice(this.ascii - count, this.ascii);
  }
}

const EMPTY: FormulaValue = { type: 'empty' };
const TRUE: FormulaValue = { type: 'boolean', value: true };
const FALSE: FormulaValue = { type: 'boolean', value: false };

function errorValue(text: string): FormulaValue {
  return (ERROR_CODES as readonly string[]).includes(text)
    ? { type: 'error', code: text as ErrorCode }
    : { type: 'string', value: text };
}

/** Reads the cells of one worksheet into its builder. */
class CellReader {
  /** The row reached; -1 before the first. */
  private row = -1;

  constructor(
    private readonly strings: readonly SharedString[],
    private readonly date1904: boolean,
    private readonly builder: SheetBuilder,
  ) {}

  /** Take in one chunk; false when a cell in it is damaged. */
  read(rows: Uint32Array, cells: Uint32Array, numbers: Float64Array, texts: Texts): boolean {
    let nextRow = 0;
    let number = 0;
    const count = cells.length / CELL_STRIDE;
    for (let i = 0; i <= count; i++) {
      while (nextRow < rows.length && rows[nextRow + 1] === i) {
        this.startRow(rows[nextRow], rows[nextRow + 2], texts);
        nextRow += ROW_STRIDE;
      }
      if (i === count) {
        break;
      }
      const at = i * CELL_STRIDE;
      const word = cells[at];
      const kind: Kind = (word >>> 16) & 0xf;
      const col = word & COLUMN_MASK;
      if (kind === Kind.Number) {
        this.builder.literal(this.row, col, cells[at + 1], texts.next(cells[at + 2]), numbers[number]);
        number += 1;
      } else if (kind === Kind.Formula || kind === Kind.SharedFormula) {
        const src = kind === Kind.Formula ? texts.next(cells[at + 2]) : '';
        const stored: Stored = (word >>> 20) & 0xf;
        const value = storedValue(stored, cells[at + 3], numbers[number], texts);
        number += stored === Stored.Number ? 1 : 0;
        this.formula(col, cells[at + 1], src, cells[at + 2], (word & FILLED) !== 0, value);
      } else if (!this.value(kind, col, cells[at + 1], cells[at + 2], texts)) {
        return false;
      }
    }
    return true;
  }

  private startRow(row: number, tagLength: number, texts: Texts): void {
    this.row = row;
    const plain = {
      row,
      height: null,
      custom: false,
      hidden: false,
      format: null,
      level: 0,
      collapsed: false,
    };
    if (tagLength === 0) {
      this.builder.row(plain);
      return;
    }
    const scan = new XmlScanner(texts.next(tagLength));
    scan.next();
    this.builder.row(readRow(scan, row));
  }

  /** A formula and its stored result (undefined: none). A shared one has no text but the number of its group. */
  private formula(
    col: number,
    format: number,
    src: string,
    shared: number,
    filled: boolean,
    value: FormulaValue | undefined,
  ): void {
    const formula: RawFormula =
      src === ''
        ? { text: '', kind: 'shared', ref: null, sharedIndex: String(shared) }
        : { text: src.slice(1), kind: 'normal', ref: null, sharedIndex: null };
    const cell = this.cell(col, format, value ?? EMPTY, formula, value !== undefined);
    if (src === '') {
      this.builder.cell(cell);
    } else {
      this.builder.formulaCell(cell, src, filled);
    }
  }

  /** A cell of any other kind; false when it is damaged. */
  private value(kind: Kind, col: number, format: number, data: number, texts: Texts): boolean {
    const { builder, row } = this;
    switch (kind) {
      case Kind.Shared: {
        const string = this.strings[data];
        if (!string) {
          return false;
        }
        string.plain ??= isPlain(string);
        if (string.plain) {
          builder.literal(row, col, format, string.text, null);
        } else {
          const value: FormulaValue = string.text === '' ? EMPTY : { type: 'string', value: string.text };
          const { parts, reading } = string;
          builder.cell({ ...this.cell(col, format, value, null, true), parts, reading });
        }
        return true;
      }
      case Kind.Text: {
        const text = texts.next(data);
        if (needsQuoting(text)) {
          builder.cell(this.cell(col, format, { type: 'string', value: text }, null, true));
        } else {
          builder.literal(row, col, format, text, null);
        }
        return true;
      }
      case Kind.Raw: {
        const scan = new XmlScanner(texts.next(data));
        scan.next();
        const cell = readCell(scan, row, col, this.strings, this.date1904);
        if (cell) {
          builder.cell(cell);
        }
        return cell !== null;
      }
      case Kind.Boolean:
        builder.cell(this.cell(col, format, data === 1 ? TRUE : FALSE, null, true));
        return true;
      default:
        builder.cell(this.cell(col, format, EMPTY, null, false));
        return true;
    }
  }

  private cell(
    col: number,
    format: number,
    value: FormulaValue,
    formula: RawFormula | null,
    hasValue: boolean,
  ): Parameters<SheetBuilder['cell']>[0] {
    return {
      row: this.row,
      col,
      format,
      value,
      parts: null,
      reading: null,
      formula,
      hasValue,
      isoDate: false,
      valueMetadata: 0,
    };
  }
}

/** Whether the app keeps the string as nothing but its text. */
const isPlain = ({ text, parts, reading }: SharedString): boolean =>
  text !== '' && parts === null && reading === null && !needsQuoting(text);

function storedValue(stored: Stored, length: number, number: number, texts: Texts): FormulaValue | undefined {
  switch (stored) {
    case Stored.None:
      return undefined;
    case Stored.Number:
      return { type: 'number', value: number };
    case Stored.Text: {
      const text = texts.next(length);
      return text === '' ? EMPTY : { type: 'string', value: text };
    }
    case Stored.True:
      return TRUE;
    case Stored.False:
      return FALSE;
    case Stored.Error:
      return errorValue(texts.next(length));
  }
}

/**
 * Read a worksheet part into `builder`. `leave` when this is a part for
 * {@link readSheetPart}, with a new builder.
 */
export async function scanSheetPart(
  data: ZipData,
  strings: readonly SharedString[],
  date1904: boolean,
  builder: SheetBuilder,
): Promise<RawSheet | 'leave' | SheetPartError> {
  const reader = openXlsxSheet(data);
  if (!reader) {
    return 'leave';
  }
  try {
    const pause = sliceTimer();
    const parts = new Map<string, XmlNode[]>();
    const cells = new CellReader(strings, date1904, builder);
    for (;;) {
      const status: Status = reader.step();
      if (status === Status.Leave) {
        return 'leave';
      }
      if (status === Status.Start) {
        const scan = new XmlScanner(reader.takeAround());
        if (!readRoot(scan) || (await readElements(scan, parts, pause)) || scan.truncated) {
          return 'leave';
        }
        builder.start(parts);
        continue;
      }
      const texts = new Texts(reader.takeAscii(), reader.takeWide());
      if (!cells.read(reader.rows(), reader.cells(), reader.numbers(), texts)) {
        return 'corrupt-entry';
      }
      if (builder.full) {
        return 'too-large';
      }
      if (status === Status.Done) {
        const scan = new XmlScanner(reader.takeAround());
        return (await readElements(scan, parts, pause)) || scan.truncated ? 'leave' : { parts };
      }
      await pause();
    }
  } finally {
    reader.free();
  }
}

/** Every string of the shared strings part, in order, or null when it is one for {@link readSharedStrings}. */
export async function scanSharedStrings(data: ZipData): Promise<SharedString[] | null> {
  const reader = openXlsxStrings(data);
  if (!reader) {
    return null;
  }
  try {
    const pause = sliceTimer();
    const strings: SharedString[] = [];
    for (;;) {
      const status: Status = reader.step();
      if (status === Status.Leave) {
        return null;
      }
      const texts = new Texts(reader.takeAscii(), reader.takeWide());
      for (const length of reader.lengths()) {
        const text = texts.next(length);
        if ((length & RAW) === 0) {
          strings.push({ text, parts: null, reading: null, plain: null });
        } else {
          const scan = new XmlScanner(text);
          scan.next();
          strings.push({ ...readRichString(scan), plain: null });
        }
      }
      if (status === Status.Done) {
        return strings;
      }
      await pause();
    }
  } finally {
    reader.free();
  }
}
