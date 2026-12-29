// SPDX-License-Identifier: MIT
/**
 * A worksheet's `looks` in `.rsf` (knowledge/formats/rsf/json-document.md):
 * each different cell style once, with the blocks of cells that have it. The
 * cells of a worksheet share a few styles, so this stays short where a style
 * object for every cell (`styles`, as version 1 files hold it) is many times
 * the size of the text of the cells.
 */
import { columnLabel } from '../formula/refs';
import type { CellStyle } from '../workbook/cell/style';
import { SparseCellMap } from '../workbook/sparse-cell-map';
import type { Json } from '../workbook/history-delta';
import { styleToJson } from './cell-style';

type Fail = (reason?: 'too-large') => never;

interface Block {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

/** The runs of cells of one row that hold the same thing. */
interface Runs {
  count: number;
  left: number[];
  right: number[];
  what: number[];
  /** The block each one belongs to (its place in {@link BlockMaker.blocks}). */
  block: number[];
}

const noRuns = (): Runs => ({ count: 0, left: [], right: [], what: [], block: [] });

/**
 * Puts cells into blocks, row by row from the top: a run of cells that hold the
 * same thing joins the run above it when that one spans the same columns.
 */
class BlockMaker {
  /** The blocks by their first cell, row by row, and what each holds. */
  readonly blocks: Block[] = [];
  readonly what: number[] = [];
  private above = noRuns();
  private runs = noRuns();
  private row = -1;

  /** The next row that has cells: `count` columns from the left, and what each holds. */
  add(row: number, cols: readonly number[], what: readonly number[], count: number): void {
    const { runs, above } = this;
    runs.count = 0;
    for (let i = 0; i < count; i++) {
      const last = runs.count - 1;
      if (last >= 0 && runs.right[last] === cols[i] - 1 && runs.what[last] === what[i]) {
        runs.right[last] = cols[i];
        continue;
      }
      runs.left[runs.count] = cols[i];
      runs.right[runs.count] = cols[i];
      runs.what[runs.count] = what[i];
      runs.count += 1;
    }
    const over = this.row === row - 1 ? above.count : 0;
    for (let i = 0, j = 0; j < runs.count; j++) {
      while (i < over && above.left[i] < runs.left[j]) {
        i += 1;
      }
      const joins =
        i < over &&
        above.left[i] === runs.left[j] &&
        above.right[i] === runs.right[j] &&
        above.what[i] === runs.what[j];
      if (joins) {
        runs.block[j] = above.block[i];
        this.blocks[runs.block[j]].bottom = row;
      } else {
        runs.block[j] = this.blocks.length;
        this.blocks.push({ top: row, left: runs.left[j], bottom: row, right: runs.right[j] });
        this.what.push(runs.what[j]);
      }
    }
    this.above = runs;
    this.runs = above;
    this.row = row;
  }
}

function blockText({ top, left, bottom, right }: Block): string {
  const first = `${columnLabel(left)}${top + 1}`;
  return top === bottom && left === right ? first : `${first}:${columnLabel(right)}${bottom + 1}`;
}

/** The `looks` of cells put into blocks, whose styles are `styles`. */
function blocksToJson({ blocks, what }: BlockMaker, styles: readonly Json[]): Json[] {
  const cells = styles.map((): string[] => []);
  blocks.forEach((block, i) => cells[what[i]].push(blockText(block)));
  return styles.map((style, i) => ({ cells: cells[i], style }));
}

/** Gives every different style object a number, in the order they come. */
class StyleNumbers {
  readonly styles: Json[] = [];
  private readonly byText = new Map<string, number>();

  /** The number of a style, or -1 for one that says nothing. */
  of(style: { [key: string]: Json }): number {
    const text = JSON.stringify(style);
    if (text === '{}') {
      return -1;
    }
    let number = this.byText.get(text);
    if (number === undefined) {
      number = this.styles.length;
      this.byText.set(text, number);
      this.styles.push(style);
    }
    return number;
  }
}

/** Numbers from small to large: as they are when they are, since the cells of a file mostly come in order. */
function ascending(numbers: number[]): number[] {
  return numbers.every((n, i) => i === 0 || numbers[i - 1] < n) ? numbers : numbers.sort((a, b) => a - b);
}

/** The cells of a row from the left, whatever order they were styled in: the same looks are always written the same way. */
function fromTheLeft(cells: ReadonlyMap<number, CellStyle>): Iterable<[number, CellStyle]> {
  let last = -1;
  for (const col of cells.keys()) {
    if (col < last) {
      return [...cells].sort((a, b) => a[0] - b[0]);
    }
    last = col;
  }
  return cells;
}

/** Whether a part of the style is written only with the text that it is of. */
const dependsOnText = (style: CellStyle): boolean => style.runs !== undefined || style.reading !== undefined;

/** A worksheet's `looks`; `input` is the text of a cell, which parts of a text with a look of their own have to spell. */
export function looksToJson(
  styles: SparseCellMap<CellStyle>,
  input: (row: number, col: number) => string,
  { rowCount, columnCount }: { rowCount: number; columnCount: number },
): Json[] {
  const numbers = new StyleNumbers();
  const known = new Map<CellStyle, number>();
  const maker = new BlockMaker();
  const cols: number[] = [];
  const what: number[] = [];
  const numberOf = (style: CellStyle, row: number, col: number): number => {
    let number = known.get(style);
    if (number === undefined) {
      const isOfText = dependsOnText(style);
      number = numbers.of(styleToJson(style, isOfText ? input(row, col) : ''));
      if (!isOfText) known.set(style, number);
    }
    return number;
  };
  for (const row of ascending(styles.rowNumbers())) {
    if (row >= rowCount) {
      break;
    }
    let count = 0;
    let last: CellStyle | null = null;
    let number = -1;
    for (const [col, style] of fromTheLeft(styles.row(row)!)) {
      if (col >= columnCount) {
        break;
      }
      if (style !== last || dependsOnText(style)) {
        number = numberOf(style, row, col);
        last = style;
      }
      if (number >= 0) {
        cols[count] = col;
        what[count] = number;
        count += 1;
      }
    }
    maker.add(row, cols, what, count);
  }
  return blocksToJson(maker, numbers.styles);
}

/** Reads `A1` or `A1:C5`, spelled as {@link blockText} does, inside a grid of `rows` × `cols`. */
function blockOf(text: unknown, rows: number, cols: number, fail: Fail): Block {
  if (typeof text !== 'string') {
    return fail();
  }
  let at = 0;
  const number = (first: number, last: number, base: number, limit: number): number => {
    const start = at;
    let n = 0;
    for (; at < text.length; at++) {
      const digit = text.charCodeAt(at) - first;
      if (digit < 0 || digit > last - first) break;
      n = n * base + digit + (base === 26 ? 1 : 0);
      if (n > limit) return fail();
    }
    // Rows and columns count from 1, and no number starts with a zero.
    return at > start && n > 0 && text.charCodeAt(start) !== 48 ? n - 1 : fail();
  };
  const cell = (): [number, number] => {
    const col = number(65, 90, 26, cols);
    return [number(48, 57, 10, rows), col];
  };
  const [top, left] = cell();
  if (at === text.length) {
    return { top, left, bottom: top, right: left };
  }
  if (text.charCodeAt(at++) !== 58) {
    return fail();
  }
  const [bottom, right] = cell();
  const inOrder = at === text.length && top <= bottom && left <= right;
  return inOrder && (top !== bottom || left !== right) ? { top, left, bottom, right } : fail();
}

/**
 * Reads a worksheet's `looks`: the style of each cell, and how many cells have
 * one. A cell in two blocks is not something the writer makes, and fails.
 */
export function looksFromJson(
  value: unknown,
  { rowCount, columnCount }: { rowCount: number; columnCount: number },
  styleOf: (value: unknown) => CellStyle,
  maxCells: number,
  fail: Fail,
): { styles: SparseCellMap<CellStyle>; count: number } {
  if (!Array.isArray(value)) {
    return fail();
  }
  const blocks: Array<Block & { style: CellStyle }> = [];
  let count = 0;
  for (const look of value as unknown[]) {
    const { cells, style: raw } = (typeof look === 'object' && look !== null ? look : fail()) as {
      cells?: unknown;
      style?: unknown;
    };
    if (!Array.isArray(cells)) {
      return fail();
    }
    const style = styleOf(raw);
    for (const text of cells as unknown[]) {
      const block = blockOf(text, rowCount, columnCount, fail);
      count += (block.bottom - block.top + 1) * (block.right - block.left + 1);
      if (count > maxCells) {
        return fail('too-large');
      }
      blocks.push({ ...block, style });
    }
  }
  return { styles: new SparseCellMap(rowsOf(blocks, fail)), count };
}

/** The styles of every cell of `blocks`, by row and column. */
function rowsOf(
  blocks: Array<Block & { style: CellStyle }>,
  fail: Fail,
): Map<number, Map<number, CellStyle>> {
  blocks.sort((a, b) => a.top - b.top || a.left - b.left);
  const rows = new Map<number, Map<number, CellStyle>>();
  let open: typeof blocks = [];
  let next = 0;
  for (let row = 0; next < blocks.length || open.length > 0;) {
    if (open.length === 0) {
      row = blocks[next].top;
    }
    while (next < blocks.length && blocks[next].top === row) {
      open.push(blocks[next++]);
    }
    open.sort((a, b) => a.left - b.left);
    // The rows up to where a block ends or the next one begins are alike.
    let end = next < blocks.length ? blocks[next].top - 1 : Infinity;
    const cells = new Map<number, CellStyle>();
    let right = -1;
    for (const block of open) {
      if (block.left <= right) {
        return fail();
      }
      right = block.right;
      end = Math.min(end, block.bottom);
      for (let col = block.left; col <= right; col++) {
        cells.set(col, block.style);
      }
    }
    rows.set(row, cells);
    for (row += 1; row <= end; row++) {
      rows.set(row, new Map(cells));
    }
    open = open.filter((block) => block.bottom >= row);
  }
  return rows;
}

const CELL_PATTERN = /^([A-Z]{1,3})([1-9][0-9]{0,6})$/;

/** Column letters → index (0-based): "A" → 0, "AA" → 26. */
function columnOf(letters: string): number {
  let n = 0;
  for (let i = 0; i < letters.length; i++) {
    n = n * 26 + (letters.charCodeAt(i) - 64);
  }
  return n - 1;
}

/**
 * The `looks` that say the same as the `styles` of a version 1 file (a style
 * object for every cell), or null when a key there is not a cell.
 */
function looksOfCells(styles: { [key: string]: Json }): Json[] | null {
  const numbers = new StyleNumbers();
  const cells: Array<{ row: number; col: number; number: number }> = [];
  for (const [key, style] of Object.entries(styles)) {
    const match = CELL_PATTERN.exec(key);
    if (!match || typeof style !== 'object' || style === null || Array.isArray(style)) {
      return null;
    }
    const number = numbers.of(style);
    if (number >= 0) {
      cells.push({ row: Number(match[2]) - 1, col: columnOf(match[1]), number });
    }
  }
  cells.sort((a, b) => a.row - b.row || a.col - b.col);
  const maker = new BlockMaker();
  const cols: number[] = [];
  const what: number[] = [];
  let count = 0;
  cells.forEach(({ row, col, number }, i) => {
    cols[count] = col;
    what[count] = number;
    count += 1;
    if (i + 1 === cells.length || cells[i + 1].row !== row) {
      maker.add(row, cols, what, count);
      count = 0;
    }
  });
  return blocksToJson(maker, numbers.styles);
}

/**
 * The tree of a workbook of a version 1 file with `looks` in the place of
 * `styles`. `known` keeps what was worked out: the versions of a file share the
 * styles that did not change between them.
 */
export function withLooks(workbook: Json, known: WeakMap<object, Json>): Json {
  if (typeof workbook !== 'object' || workbook === null || Array.isArray(workbook)) {
    return workbook;
  }
  const { sheets } = workbook;
  if (!Array.isArray(sheets)) {
    return workbook;
  }
  return {
    ...workbook,
    sheets: sheets.map((sheet) => {
      if (typeof sheet !== 'object' || sheet === null || Array.isArray(sheet)) {
        return sheet;
      }
      const { styles, ...rest } = sheet;
      if (typeof styles !== 'object' || styles === null || Array.isArray(styles)) {
        return sheet;
      }
      const looks = known.get(styles) ?? looksOfCells(styles);
      if (!looks) {
        return sheet;
      }
      known.set(styles, looks);
      return { ...rest, looks };
    }),
  };
}
