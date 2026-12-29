// SPDX-License-Identifier: MIT
import type { DelimiterId } from '../csv/byte-csv-parser';
import type { CellStyle } from '../workbook/cell/style';
import { SparseCellMap } from '../workbook/sparse-cell-map';
import type { SheetFilter } from '../workbook/filter';
import { getRsfCodec } from '../csv/engine';
import { MAX_COMMENT_LENGTH } from '../workbook/cell/comment';
import { DEFAULT_DISPLAY_LANGUAGE } from '../workbook/display-language';
import { DEFAULT_TIMEZONE } from '../workbook/timezone';
import { hasViewSettings, sheetWrapFalse, viewFromJson, viewToJson, type RsfViewSettings } from './view';
import { filterFromJson, filterToJson } from './filter';
import * as place from './sheet-extras';
import * as cellStyle from './cell-style';
import { applyJsonDelta, HistoryDeltaError, type Json } from '../workbook/history-delta';
import { deltaOf, historyWithLooks, RsfHistorySnapshot } from './history';
import { looksFromJson, looksToJson } from './looks';
import { readSkippableFrame, readU32, writeSkippableFrame, writeU32, ZSTD_MAGIC } from './zstd-frame';

/**
 * The Refrain Sheet Format (`.rsf`): a UTF-8 JSON document compressed with
 * Zstandard. See `knowledge/formats/rsf/index.md` for the full specification.
 *
 * A file is two Zstandard frames:
 *
 * ```
 * off  size  field
 * 0    4     skippable-frame magic 0x184D2A5A (little-endian)
 * 4    4     skippable-frame payload size = 12
 * 8    4     identifier "RSF2"
 * 12   4     uncompressed JSON length in bytes (u32, at most MAX_RSF_BODY_BYTES)
 * 16   4     CRC-32 (IEEE) of the uncompressed JSON
 * 20   …     one standard Zstandard frame holding the JSON text
 * ```
 *
 * Standard tools skip the first frame, so `zstd -d book.rsf -o book.json`
 * yields the JSON directly. The reader requires the identifier (so a random
 * `.zst` file or an older binary `.rsf` is rejected rather than guessed at),
 * bounds decompression by the stored length (a decompression bomb cannot
 * exhaust memory), and checks the CRC-32 (accidental corruption only — it is
 * not tamper protection).
 *
 * The JSON is validated strictly on load: known keys must have the documented
 * types and stay within the bounds below; unknown keys are ignored. Cell
 * values are always plain strings — the raw input exactly as typed, a
 * formula being a string that starts with `=` — and are never interpreted as
 * HTML or code.
 */

/** The skippable-frame magic's low nibble (0x184D2A5A). */
const RSF_SKIPPABLE_NIBBLE = 0xa;
/** The container identifier inside the skippable frame. */
const RSF_IDENTIFIER = new Uint8Array([0x52, 0x53, 0x46, 0x32]); // "RSF2"
const HEADER_PAYLOAD_SIZE = 12;
const HEADER_SIZE = 8 + HEADER_PAYLOAD_SIZE;

/** The `format` value every document carries. */
const RSF_FORMAT_NAME = 'refrain-sheet';
/**
 * The JSON document version this release writes, or a later one with what a reader
 * of this one would misread (3 some pictures, 4 defined names). Version 1 differs
 * in one key: how cells look is in `styles`, one object for every cell, not in `looks`.
 */
export const RSF_FORMAT_VERSION = 2;
const READABLE_VERSIONS: readonly unknown[] = [1, RSF_FORMAT_VERSION, ...place.LATER_VERSIONS];

export { RSF_ZOOM_MAX, RSF_ZOOM_MIN } from './view';
export const RSF_COL_WIDTH_MIN = 10; // files of other applications have columns this narrow
export const RSF_COL_WIDTH_MAX = 1200;

const MAX_RSF_ROWS = 2_000_000;
const MAX_RSF_COLS = 16_384;
const MAX_RSF_CELLS = 20_000_000;
/** Longest cell input (UTF-16 code units). */
const MAX_RSF_CELL_LENGTH = 1_000_000;
/** The decompression ceiling: the longest JSON text a file may hold. */
export const MAX_RSF_BODY_BYTES = 512 * 1024 * 1024;
export const MAX_RSF_SHEETS = 256;
/** Longest worksheet name, in UTF-8 bytes. */
const MAX_RSF_SHEET_NAME_BYTES = 400;
/** Longest short metadata string (ids, app name/version, timezone, language). */
const MAX_META_LENGTH = 255;

/** Retained snapshots when the file sets no cap of its own. */
export const DEFAULT_HISTORY_SNAPSHOT_LIMIT = 20;
/** The hard ceiling on retained snapshots, even when "unlimited". */
export const MAX_RSF_HISTORY_SNAPSHOTS = 500;

/**
 * What a worksheet's content is: `grid` is an ordinary spreadsheet;
 * `markdown`, `json`, `yaml`, and `text` each hold one source document —
 * see `WorksheetKind` in `worksheet.ts`.
 */
export type RsfWorksheetKind = 'grid' | 'markdown' | 'json' | 'yaml' | 'text';

const WORKSHEET_KINDS: readonly RsfWorksheetKind[] = ['grid', 'markdown', 'json', 'yaml', 'text'];

/** Validated presentational state of one worksheet (the shared keys: `view.ts`). */
export interface RsfDisplaySettings extends RsfViewSettings {
  /** Overridden column widths as [columnIndex, widthPx-at-100%] pairs. */
  colWidths?: Array<[number, number]>;
}

/**
 * One worksheet. `id` is its stable internal identifier (never shown, kept
 * across renames); `name` is the display name cross-sheet formulas write.
 */
export interface RsfWorksheetData extends place.RsfSheetExtras {
  id: string;
  name: string;
  rowCount: number;
  columnCount: number;
  /** Non-empty cells as [row, col, input] triples. A source worksheet holds its text at (0, 0). */
  cells: Array<[number, number, string]>;
  /** Absent means `grid`. */
  kind?: RsfWorksheetKind;
  display?: RsfDisplaySettings;
  /** The worksheet's filter, fully validated against its dimensions. */
  filter?: SheetFilter;
  /** Set on decode when a stored filter failed validation and was dropped (never guessed at). */
  filterDropped?: boolean;
  /** How the cells look; the maps go to the worksheet that is made from this. */
  styles?: SparseCellMap<CellStyle>;
  comments?: Array<[number, number, string]>;
  locked?: boolean;
}

/** A workbook: its metadata plus its worksheets, in order. */
export interface RsfWorkbookData extends place.RsfFileExtras {
  /** Delimiter used as the default for CSV export. */
  delimiter: DelimiterId;
  appName?: string;
  appVersion?: string;
  /** Creation / last-update timestamps (ms since epoch). */
  createdAt?: number;
  updatedAt?: number;
  /** Stable workbook identifier, preserved across saves. */
  docId?: string;
  /** The worksheet to activate on open; falls back to the first. */
  activeSheetId?: string;
  /** IANA timezone name read by `TODAY()`/`NOW()`; `RsfDocument` validates it. */
  timezone?: string;
  /** Display language read by `TEXT()`'s weekday names; `RsfDocument` validates it. */
  displayLanguage?: string;
  sheets: RsfWorksheetData[];
  /** Whether version history is recorded; absent means the default (`true`). */
  historyEnabled?: boolean;
  /** Past snapshots, oldest first. */
  history?: RsfHistorySnapshot[];
  /** The retained-snapshot cap: absent = default, `null` = unlimited, else 1–MAX_RSF_HISTORY_SNAPSHOTS. */
  historyMaxOverride?: number | null;
  /** Whether the JSON/YAML editors auto-format their source on commit (default `false`). */
  autoFormatSource?: boolean;
  /**
   * File-level display settings. Each one, when present, applies to every
   * worksheet that does not set its own (see `settings-cascade.ts`).
   */
  display?: RsfViewSettings;
}

/**
 * Why a file could not be opened. `legacy-format` is an `.rsf`/`.rcsv` file
 * in the binary format earlier releases wrote, which this release no longer
 * reads.
 */
export type RsfDecodeError =
  | 'bad-magic'
  | 'legacy-format'
  | 'bad-version'
  | 'bad-shape'
  | 'checksum'
  | 'unsupported-compression'
  | 'too-large';

export type RsfWorkbookDecodeResult =
  { ok: true; data: RsfWorkbookData } | { ok: false; error: RsfDecodeError };

class DecodeFailure extends Error {
  constructor(readonly reason: RsfDecodeError) {
    super(reason);
  }
}

function fail(reason: RsfDecodeError = 'bad-shape'): never {
  throw new DecodeFailure(reason);
}

// ----- A1 references -----

/** Column index (0-based) → letters: 0 → "A", 26 → "AA". */
function columnLetters(col: number): string {
  let n = col + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function lettersToColumn(letters: string): number {
  let n = 0;
  for (let i = 0; i < letters.length; i++) {
    n = n * 26 + (letters.charCodeAt(i) - 64);
  }
  return n - 1;
}

function a1(row: number, col: number): string {
  return `${columnLetters(col)}${row + 1}`;
}

const A1_PATTERN = /^([A-Z]{1,4})([1-9][0-9]{0,7})$/;
const COLUMN_PATTERN = /^[A-Z]{1,4}$/;

/** Parse an A1 key inside a `rows` × `cols` grid, or fail. */
function parseA1(key: string, rows: number, cols: number): [number, number] {
  const match = A1_PATTERN.exec(key);
  if (!match) {
    fail();
  }
  const col = lettersToColumn(match[1]);
  const row = Number(match[2]) - 1;
  if (row >= rows || col >= cols) {
    fail();
  }
  return [row, col];
}

// ----- Encoding -----

function isoTime(ms: number): string {
  return new Date(ms).toISOString();
}

function sheetToJson(sheet: RsfWorksheetData): { [key: string]: Json } {
  const kind = sheet.kind ?? 'grid';
  const out: { [key: string]: Json } = { id: sheet.id, name: sheet.name, kind };
  if (sheet.locked) out.locked = true;
  Object.assign(out, place.sheetExtrasToJson(sheet));
  if (kind === 'grid') {
    out.rows = sheet.rowCount;
    out.cols = sheet.columnCount;
    // Dense rows, trailing empty cells and rows trimmed.
    const rows: string[][] = [];
    for (const [row, col, input] of sheet.cells) {
      if (input === '' || row >= sheet.rowCount || col >= sheet.columnCount) {
        continue;
      }
      while (rows.length <= row) {
        rows.push([]);
      }
      const line = rows[row];
      while (line.length < col) {
        line.push('');
      }
      line[col] = input;
    }
    out.cells = rows;
  } else {
    const text = sheet.cells.find(([row, col]) => row === 0 && col === 0)?.[2] ?? '';
    out.lines = text.split('\n');
  }
  const display = sheet.display;
  if (display && (hasViewSettings(display, sheetWrapFalse(kind)) || (display.colWidths?.length ?? 0) > 0)) {
    const view: { [key: string]: Json } = {};
    viewToJson(display, sheetWrapFalse(kind), view);
    const widths: { [key: string]: Json } = {};
    let any = false;
    for (const [col, width] of [...(display.colWidths ?? [])].sort((a, b) => a[0] - b[0])) {
      if (Number.isInteger(col) && col >= 0 && col < sheet.columnCount && width > 0) {
        widths[columnLetters(col)] = Math.max(
          RSF_COL_WIDTH_MIN,
          Math.min(RSF_COL_WIDTH_MAX, Math.round(width)),
        );
        any = true;
      }
    }
    if (any) {
      view.colWidths = widths;
    }
    out.view = view;
  }
  if (sheet.filter) {
    out.filter = filterToJson(sheet.filter);
  }
  if (sheet.styles) {
    const lines = kind === 'grid' ? (out.cells as string[][]) : [];
    const looks = looksToJson(sheet.styles, (row, col) => lines[row]?.[col] ?? '', sheet);
    if (looks.length > 0) out.looks = looks;
  }
  if (sheet.comments && sheet.comments.length > 0) {
    const comments: { [key: string]: Json } = {};
    for (const [row, col, text] of sheet.comments) {
      comments[a1(row, col)] = text.slice(0, MAX_COMMENT_LENGTH);
    }
    out.comments = comments;
  }
  return out;
}

type JsonTree = { [key: string]: Json };

/** The settings of the workbook, as they stand before its sheets in the file. */
function settingsToJson(data: RsfWorkbookData): JsonTree {
  const out: { [key: string]: Json } = {};
  if (data.appName !== undefined || data.appVersion !== undefined) {
    out.app = { name: data.appName ?? '', version: data.appVersion ?? '' };
  }
  if (data.docId) out.id = data.docId;
  if (data.createdAt !== undefined && Number.isFinite(data.createdAt)) out.created = isoTime(data.createdAt);
  if (data.updatedAt !== undefined && Number.isFinite(data.updatedAt)) out.updated = isoTime(data.updatedAt);
  out.delimiter = data.delimiter;
  // The defaults (UTC, English) are left out.
  if (data.timezone && data.timezone !== DEFAULT_TIMEZONE) out.timezone = data.timezone;
  if (data.displayLanguage && data.displayLanguage !== DEFAULT_DISPLAY_LANGUAGE) {
    out.language = data.displayLanguage;
  }
  if (data.activeSheetId) out.activeSheet = data.activeSheetId;
  if (data.autoFormatSource) out.autoFormatSource = true;
  const fileView = data.display;
  if (hasViewSettings(fileView, 'keep')) {
    const view: { [key: string]: Json } = {};
    viewToJson(fileView!, 'keep', view);
    out.view = view;
  }
  return out;
}

/** What the workbook holds: its folders, pictures and sheets. By far most of the file. */
export function rsfSheets(data: RsfWorkbookData): JsonTree {
  return {
    ...place.fileExtrasToJson(data),
    sheets: data.sheets.slice(0, MAX_RSF_SHEETS).map(sheetToJson),
  };
}

/**
 * The workbook's JSON tree, without the `format`/`version` header or history:
 * what a version keeps. `sheets` is given when it has been worked out before.
 */
export function rsfContent(data: RsfWorkbookData, sheets = rsfSheets(data)): JsonTree {
  return { ...settingsToJson(data), ...sheets };
}

/**
 * The history section. Snapshots are stored as a chain of deltas (see
 * `history-delta.ts`): the newest is the change from the document's own
 * content (`content`) back to that snapshot, and each older one the change
 * from the snapshot after it — so a save that edits a few cells adds a few
 * bytes, not a second copy of the workbook.
 */
function historyToJson(data: RsfWorkbookData, content: Json): Json | undefined {
  const snapshots = data.history ?? [];
  const enabled = data.historyEnabled !== false;
  if (enabled && snapshots.length === 0 && data.historyMaxOverride === undefined) {
    return undefined; // all defaults: leave the section out
  }
  const out: JsonTree = { enabled };
  if (data.historyMaxOverride !== undefined) {
    out.limit = data.historyMaxOverride;
  }
  out.deltas = snapshots.map((snapshot, i) => ({
    at: isoTime(snapshot.timestamp),
    delta:
      i === snapshots.length - 1
        ? deltaOf(content, snapshot.workbook())
        : snapshot.deltaFrom(snapshots[i + 1]),
  }));
  return out;
}

/** The document's full JSON text, as stored (before compression): compact, no whitespace. */
export function rsfJsonText(data: RsfWorkbookData, sheets?: JsonTree): string {
  const content = rsfContent(data, sheets);
  const tree: JsonTree = {
    format: RSF_FORMAT_NAME,
    version: place.laterVersion(data) ?? RSF_FORMAT_VERSION,
    ...content,
  };
  const history = historyToJson(data, content);
  if (history !== undefined) {
    tree.history = history;
  }
  return JSON.stringify(tree);
}

/**
 * Encode a workbook as a `.rsf` file (JSON text, Zstandard-compressed). `sheets`
 * is given when a version of the same content has just been kept ({@link rsfSheets}).
 */
export function encodeRsfWorkbook(data: RsfWorkbookData, sheets?: JsonTree): Uint8Array {
  return packRsfJsonText(rsfJsonText(data, sheets));
}

/**
 * Wrap JSON text in the `.rsf` container (header frame + Zstandard frame).
 * The text is not validated here — {@link decodeRsfWorkbook} validates on
 * load; tests use this to build files a real writer would never produce.
 */
export function packRsfJsonText(text: string): Uint8Array {
  const body = new TextEncoder().encode(text);
  if (body.length > MAX_RSF_BODY_BYTES) {
    throw new RangeError('rsf: the document is larger than the format allows');
  }
  const codec = getRsfCodec();
  const payload = new Uint8Array(HEADER_PAYLOAD_SIZE);
  payload.set(RSF_IDENTIFIER, 0);
  writeU32(payload, 4, body.length);
  writeU32(payload, 8, codec.crc32(body));
  const header = writeSkippableFrame(RSF_SKIPPABLE_NIBBLE, payload);
  const frame = codec.compress(body);
  const out = new Uint8Array(header.length + frame.length);
  out.set(header, 0);
  out.set(frame, header.length);
  return out;
}

// ----- Decoding -----

type JsonObject = { [key: string]: unknown };

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optString(obj: JsonObject, key: string, max = MAX_META_LENGTH): string | undefined {
  const value = obj[key];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string' || value.length > max) {
    fail();
  }
  return value;
}

function optBoolean(obj: JsonObject, key: string): boolean | undefined {
  const value = obj[key];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'boolean') {
    fail();
  }
  return value;
}

function optTime(obj: JsonObject, key: string): number | undefined {
  const value = optString(obj, key);
  if (value === undefined) {
    return undefined;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) && ms > 0 ? ms : undefined;
}

function intIn(value: unknown, min: number, max: number, overflow: RsfDecodeError = 'bad-shape'): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min) {
    fail();
  }
  if (value > max) {
    fail(overflow);
  }
  return value;
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    fail();
  }
  return value as T;
}

/** Workbook-wide running totals, so many worksheets cannot add up past a bound. */
interface Totals {
  cells: number;
  styles: number;
  comments: number;
}

function sheetFromJson(value: unknown, totals: Totals): RsfWorksheetData {
  if (!isObject(value)) {
    fail();
  }
  const id = optString(value, 'id');
  const name = optString(value, 'name', MAX_RSF_SHEET_NAME_BYTES);
  if (!id || name === undefined || new TextEncoder().encode(name).length > MAX_RSF_SHEET_NAME_BYTES) {
    fail();
  }
  const kind: RsfWorksheetKind = value.kind === undefined ? 'grid' : oneOf(value.kind, WORKSHEET_KINDS);
  const sheet: RsfWorksheetData = { id, name, rowCount: 1, columnCount: 1, cells: [] };
  if (kind !== 'grid') {
    sheet.kind = kind;
    const lines = value.lines ?? [];
    if (!Array.isArray(lines) || !lines.every((line) => typeof line === 'string')) {
      fail();
    }
    const text = (lines as string[]).join('\n');
    if (text.length > MAX_RSF_CELL_LENGTH) {
      fail('too-large');
    }
    if (text !== '') {
      sheet.cells.push([0, 0, text]);
      totals.cells += 1;
    }
  } else {
    const rows = intIn(value.rows, 1, MAX_RSF_ROWS, 'too-large');
    const cols = intIn(value.cols, 1, MAX_RSF_COLS, 'too-large');
    if (rows * cols > MAX_RSF_CELLS) {
      fail('too-large');
    }
    sheet.rowCount = rows;
    sheet.columnCount = cols;
    const cells = value.cells ?? [];
    if (!Array.isArray(cells) || cells.length > rows) {
      fail();
    }
    for (let r = 0; r < cells.length; r++) {
      const line: unknown = cells[r];
      if (!Array.isArray(line) || line.length > cols) {
        fail();
      }
      for (let c = 0; c < line.length; c++) {
        const input: unknown = line[c];
        if (typeof input !== 'string') {
          fail();
        }
        if (input === '') {
          continue;
        }
        if (input.length > MAX_RSF_CELL_LENGTH) {
          fail('too-large');
        }
        sheet.cells.push([r, c, input]);
      }
    }
    totals.cells += sheet.cells.length;
  }
  if (totals.cells > MAX_RSF_CELLS) {
    fail('too-large');
  }
  if (optBoolean(value, 'locked')) sheet.locked = true;
  Object.assign(sheet, place.sheetExtrasFromJson(value, sheet, fail));
  if (value.view !== undefined) {
    const view = value.view;
    if (!isObject(view)) {
      fail();
    }
    const display: RsfDisplaySettings = viewFromJson(view, sheetWrapFalse(sheet.kind ?? 'grid'), fail);
    if (view.colWidths !== undefined) {
      if (!isObject(view.colWidths)) {
        fail();
      }
      const widths: Array<[number, number]> = [];
      for (const [letters, width] of Object.entries(view.colWidths)) {
        if (!COLUMN_PATTERN.test(letters) || typeof width !== 'number' || !Number.isFinite(width)) {
          fail();
        }
        const col = lettersToColumn(letters);
        if (col < sheet.columnCount) {
          widths.push([col, Math.max(RSF_COL_WIDTH_MIN, Math.min(RSF_COL_WIDTH_MAX, Math.round(width)))]);
        }
      }
      if (widths.length > 0) {
        display.colWidths = widths;
      }
    }
    if (hasViewSettings(display, sheetWrapFalse(sheet.kind ?? 'grid')) || display.colWidths) {
      sheet.display = display;
    }
  }
  if (value.filter !== undefined && value.filter !== null) {
    // An invalid filter is dropped (never guessed at) and the caller warns.
    const filter = filterFromJson(value.filter, sheet.rowCount, sheet.columnCount);
    if (filter) {
      sheet.filter = filter;
    } else {
      sheet.filterDropped = true;
    }
  }
  readStyles(value, sheet, totals);
  if (value.comments !== undefined) {
    if (!isObject(value.comments)) {
      fail();
    }
    const comments: Array<[number, number, string]> = [];
    for (const [key, text] of Object.entries(value.comments)) {
      const [row, col] = parseA1(key, sheet.rowCount, sheet.columnCount);
      if (typeof text !== 'string') {
        fail();
      }
      if (text.length > MAX_COMMENT_LENGTH) {
        fail('too-large');
      }
      comments.push([row, col, text]);
    }
    totals.comments += comments.length;
    if (totals.comments > MAX_RSF_CELLS) {
      fail('too-large');
    }
    if (comments.length > 0) {
      sheet.comments = comments;
    }
  }
  return sheet;
}

/** How the cells of a worksheet look: `looks`, or the `styles` of a version 1 file (never both). */
function readStyles(value: JsonObject, sheet: RsfWorksheetData, totals: Totals): void {
  const styleOf = (raw: unknown): CellStyle => cellStyle.styleFromJson(raw, MAX_RSF_CELL_LENGTH, fail);
  if (value.looks !== undefined) {
    if (value.styles !== undefined) {
      fail();
    }
    const { styles, count } = looksFromJson(value.looks, sheet, styleOf, MAX_RSF_CELLS - totals.styles, fail);
    totals.styles += count;
    if (count > 0) sheet.styles = styles;
    return;
  }
  if (value.styles === undefined) {
    return;
  }
  if (!isObject(value.styles)) {
    fail();
  }
  const cells = Object.entries(value.styles);
  totals.styles += cells.length;
  if (totals.styles > MAX_RSF_CELLS) {
    fail('too-large');
  }
  if (cells.length > 0) {
    sheet.styles = new SparseCellMap();
    for (const [key, raw] of cells) {
      const [row, col] = parseA1(key, sheet.rowCount, sheet.columnCount);
      sheet.styles.put(row, col, styleOf(raw));
    }
  }
}

/** Validate a workbook tree (the document itself, or a history snapshot's). */
function workbookFromJson(value: unknown): RsfWorkbookData {
  if (!isObject(value)) {
    fail();
  }
  const delimiter = value.delimiter === undefined ? ',' : oneOf(value.delimiter, [',', ';', '\t'] as const);
  const rawSheets = value.sheets;
  if (!Array.isArray(rawSheets) || rawSheets.length === 0) {
    fail();
  }
  if (rawSheets.length > MAX_RSF_SHEETS) {
    fail('too-large');
  }
  const totals: Totals = { cells: 0, styles: 0, comments: 0 };
  const sheets = rawSheets.map((sheet) => sheetFromJson(sheet, totals));
  const ids = new Set<string>();
  for (const sheet of sheets) {
    // Worksheet identifiers must be unique: duplicates would make the active
    // worksheet and every cross-sheet reference ambiguous.
    if (ids.has(sheet.id)) {
      fail();
    }
    ids.add(sheet.id);
  }
  const data: RsfWorkbookData = { delimiter, sheets, ...place.fileExtrasFromJson(value, sheets, fail) };
  if (value.app !== undefined) {
    if (!isObject(value.app)) {
      fail();
    }
    const appName = optString(value.app, 'name');
    const appVersion = optString(value.app, 'version');
    if (appName) data.appName = appName;
    if (appVersion) data.appVersion = appVersion;
  }
  const docId = optString(value, 'id');
  if (docId) data.docId = docId;
  const createdAt = optTime(value, 'created');
  if (createdAt !== undefined) data.createdAt = createdAt;
  const updatedAt = optTime(value, 'updated');
  if (updatedAt !== undefined) data.updatedAt = updatedAt;
  const timezone = optString(value, 'timezone');
  if (timezone) data.timezone = timezone;
  const language = optString(value, 'language');
  if (language) data.displayLanguage = language;
  if (optBoolean(value, 'autoFormatSource')) data.autoFormatSource = true;
  if (value.view !== undefined) {
    const view = value.view;
    if (!isObject(view)) {
      fail();
    }
    const display = viewFromJson(view, 'keep', fail);
    if (hasViewSettings(display, 'keep')) {
      data.display = display;
    }
  }
  // An active-worksheet id that names no worksheet falls back to the first.
  const active = optString(value, 'activeSheet');
  data.activeSheetId = active !== undefined && ids.has(active) ? active : sheets[0].id;
  return data;
}

/** The workbook content a history delta chain starts from: the document without its header or history. */
function historyBase(tree: JsonObject): Json {
  const base: JsonObject = { ...tree };
  delete base.format;
  delete base.version;
  delete base.history;
  return base as Json;
}

function historyFromJson(tree: JsonObject, data: RsfWorkbookData): void {
  const value = tree.history;
  if (value === undefined) {
    return;
  }
  if (!isObject(value)) {
    fail();
  }
  if (optBoolean(value, 'enabled') === false) {
    data.historyEnabled = false;
  }
  if (value.limit !== undefined) {
    data.historyMaxOverride = value.limit === null ? null : intIn(value.limit, 1, MAX_RSF_HISTORY_SNAPSHOTS);
  }
  if (value.snapshots !== undefined && value.deltas !== undefined) {
    fail(); // one or the other, never both
  }
  const entries = value.deltas ?? value.snapshots ?? [];
  if (!Array.isArray(entries)) {
    fail();
  }
  if (entries.length > MAX_RSF_HISTORY_SNAPSHOTS) {
    fail('too-large');
  }
  const history = entries.map((entry: unknown): { at: number; entry: JsonObject } => {
    const at = isObject(entry) ? optTime(entry, 'at') : undefined;
    return at === undefined ? fail() : { at, entry: entry as JsonObject };
  });
  data.history =
    value.deltas !== undefined
      ? historyOfDeltas(history, historyBase(tree))
      : // Full copies (files written before deltas).
        history.map(({ at, entry: { workbook } }) =>
          isObject(workbook) ? new RsfHistorySnapshot(at, workbook as Json) : fail(),
        );
  if (data.history.length === 0) {
    delete data.history;
  } else if (tree.version === 1) {
    data.history = applying(() => historyWithLooks(data.history!));
  }
}

/** Does what applies deltas of the file: one that does not fit fails it. */
function applying<T>(work: () => T): T {
  try {
    return work();
  } catch (err) {
    if (err instanceof HistoryDeltaError) fail();
    throw err;
  }
}

/**
 * The versions told by deltas, of which only the newest is rebuilt here: a save
 * compares with it. A delta further back that does not fit fails its version
 * when that is opened, not the file.
 */
function historyOfDeltas(
  entries: Array<{ at: number; entry: JsonObject }>,
  base: Json,
): RsfHistorySnapshot[] {
  const history: RsfHistorySnapshot[] = [];
  for (const { at, entry } of [...entries].reverse()) {
    const next = history[history.length - 1];
    if (next) {
      history.push(RsfHistorySnapshot.from(at, next, entry.delta as Json));
      continue;
    }
    const workbook = applying(() => applyJsonDelta(base, entry.delta));
    history.push(isObject(workbook) ? new RsfHistorySnapshot(at, workbook) : fail());
  }
  return history.reverse();
}

function parseJsonText(body: Uint8Array): unknown {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(body);
  } catch {
    fail();
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    fail();
  }
}

function startsWith(bytes: Uint8Array, prefix: readonly number[]): boolean {
  return prefix.every((b, i) => bytes[i] === b);
}

/** The binary container earlier releases wrote ("RSF1", and "RCSV" before it). */
function isLegacyContainer(bytes: Uint8Array): boolean {
  return startsWith(bytes, [0x52, 0x53, 0x46, 0x31]) || startsWith(bytes, [0x52, 0x43, 0x53, 0x56]);
}

/** The container half of decoding: the verified JSON bytes, or a {@link DecodeFailure}. */
function unpackBody(bytes: Uint8Array): Uint8Array {
  if (isLegacyContainer(bytes)) {
    fail('legacy-format');
  }
  const header = readSkippableFrame(bytes, RSF_SKIPPABLE_NIBBLE);
  if (
    !header ||
    header.payload.length !== HEADER_PAYLOAD_SIZE ||
    !startsWith(header.payload, [...RSF_IDENTIFIER])
  ) {
    fail('bad-magic');
  }
  const length = readU32(header.payload, 4);
  const crc = readU32(header.payload, 8);
  if (length > MAX_RSF_BODY_BYTES) {
    fail('too-large');
  }
  const frame = bytes.subarray(HEADER_SIZE);
  if (frame.length < 4 || readU32(frame, 0) !== ZSTD_MAGIC) {
    fail();
  }
  const codec = getRsfCodec();
  const body = codec.decompress(frame, length);
  if (body === 'needs-wasm') {
    fail('unsupported-compression');
  }
  if (body === null) {
    fail();
  }
  if (codec.crc32(body) !== crc) {
    fail('checksum');
  }
  return body;
}

/** The JSON text inside a `.rsf` file, or null when the container is invalid. */
export function unpackRsfJsonText(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder().decode(unpackBody(bytes));
  } catch (err) {
    if (err instanceof DecodeFailure) {
      return null;
    }
    throw err;
  }
}

/** Decode and strictly validate `.rsf` bytes. Never executes anything. */
export function decodeRsfWorkbook(bytes: Uint8Array): RsfWorkbookDecodeResult {
  try {
    const tree = parseJsonText(unpackBody(bytes));
    if (!isObject(tree) || tree.format !== RSF_FORMAT_NAME) {
      fail();
    }
    if (!READABLE_VERSIONS.includes(tree.version)) {
      fail('bad-version');
    }
    const data = workbookFromJson(tree);
    historyFromJson(tree, data);
    return { ok: true, data };
  } catch (err) {
    if (err instanceof DecodeFailure) {
      return { ok: false, error: err.reason };
    }
    throw err;
  }
}

/** Decode one version-history snapshot into a workbook (see {@link RsfHistorySnapshot}). */
export function decodeRsfHistorySnapshot(snapshot: RsfHistorySnapshot): RsfWorkbookDecodeResult {
  try {
    return { ok: true, data: workbookFromJson(applying(() => snapshot.workbook())) };
  } catch (err) {
    if (err instanceof DecodeFailure) {
      return { ok: false, error: err.reason };
    }
    throw err;
  }
}
