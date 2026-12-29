// SPDX-License-Identifier: MIT
/**
 * The cells a pivot table fills, and what each row and column of them is
 * about: what `GETPIVOTDATA` finds a value by. A pivot table read from an
 * `.xlsx` file is plain cells here, so its worksheet keeps such a block with
 * them (the optional `.rsf` key `pivotBlocks`), which moves with inserted,
 * deleted and moved rows and columns. The app's own pivot table sheets have
 * one made for them (`summary-block.ts`).
 */
import type { CellRange } from '../clipboard';
import { toNumber } from '../formula/text-number';
import { coerceToText, type FormulaValue, textValue } from '../formula/value';
import { movePrintArea, shiftPrintAreaForDelete, shiftPrintAreaForInsert } from '../workbook/print-area';
import { byPlace, type CellBlock, sameRange, within, withoutOverlaps } from '../workbook/range-index';

/** An item of a field: a text or a number, or both, as a month has a name and a place in the year. '' is a blank. */
export type PivotItem = string | number | readonly [text: string, number: number];

/** What the values in a row or a column of the block are about. */
export interface PivotLine {
  /** An item of each field of that side down to one: fewer than all of them for a subtotal, none for the total. */
  readonly items: readonly PivotItem[];
  /** Which of the block's values it has, where the values stand side by side on that side. */
  readonly value?: number;
}

/** What a field or a value goes by: the name in the cells, and that of the column it is made from. */
export type PivotNames = readonly string[];

export interface PivotBlock extends CellBlock {
  readonly values: readonly PivotNames[];
  readonly rowFields: readonly PivotNames[];
  readonly columnFields: readonly PivotNames[];
  /** One for each row of the block, and for each column; null where there are no values. */
  readonly rows: ReadonlyArray<PivotLine | null>;
  readonly columns: ReadonlyArray<PivotLine | null>;
}

export type PivotBlocks = readonly PivotBlock[];

/** Most pivot tables of one worksheet that are kept. */
export const MAX_PIVOT_BLOCKS = 1_000;

/** Whether two lists are the same: a change makes a new block. */
export const pivotBlocksEqual = (a: PivotBlocks, b: PivotBlocks): boolean =>
  a === b ||
  (a.length === b.length &&
    a.every((block, i) => {
      const { rows, columns } = b[i];
      return block === b[i] || (sameRange(block, b[i]) && block.rows === rows && block.columns === columns);
    }));

/** The blocks of `blocks` that a worksheet of `rowCount` × `colCount` can have, each cut to it. */
export function tidyPivotBlocks(
  blocks: Iterable<PivotBlock>,
  rowCount: number,
  colCount: number,
): PivotBlock[] {
  const kept: PivotBlock[] = [];
  for (const block of blocks) {
    const { top, left, rows, columns } = block;
    const [bottom, right] = [Math.min(block.bottom, rowCount - 1), Math.min(block.right, colCount - 1)];
    if (top <= bottom && left <= right) {
      const isWhole = bottom === block.bottom && right === block.right;
      kept.push(
        isWhole
          ? block
          : {
              ...{ ...block, bottom, right },
              rows: rows.slice(0, bottom - top + 1),
              columns: columns.slice(0, right - left + 1),
            },
      );
    }
  }
  return withoutOverlaps(kept.sort(byPlace)).slice(0, MAX_PIVOT_BLOCKS);
}

// ----- Rows and columns that come, go and move -----

type Axis = 'row' | 'col';
type Lines = PivotBlock['rows'];

/** `block` with other cells and other lines along `axis`. */
const reshaped = (block: PivotBlock, area: CellRange, axis: Axis, lines: Lines): PivotBlock => ({
  ...{ ...block, ...area },
  [axis === 'row' ? 'rows' : 'columns']: lines,
});

const linesOf = (block: PivotBlock, axis: Axis): { start: number; lines: Lines } =>
  axis === 'row' ? { start: block.top, lines: block.rows } : { start: block.left, lines: block.columns };

const areaOf = ({ top, left, bottom, right }: PivotBlock): CellRange => ({ top, left, bottom, right });

function afterInsert(block: PivotBlock, axis: Axis, index: number, count: number): PivotBlock {
  const area = shiftPrintAreaForInsert(areaOf(block), axis, index, count)!;
  const { start, lines } = linesOf(block, axis);
  const at = index - start;
  const added = at > 0 && at < lines.length ? new Array<null>(count).fill(null) : [];
  const isMoved = !sameRange(area, block);
  return isMoved
    ? reshaped(
        block,
        area,
        axis,
        added.length > 0 ? [...lines.slice(0, at), ...added, ...lines.slice(at)] : lines,
      )
    : block;
}

function afterDelete(block: PivotBlock, axis: Axis, index: number, count: number): PivotBlock | null {
  const area = shiftPrintAreaForDelete(areaOf(block), axis, index, count);
  if (!area || sameRange(area, block)) {
    return area && block;
  }
  const { start, lines } = linesOf(block, axis);
  const [from, to] = [index, index + count].map((line) => Math.max(0, line - start));
  return reshaped(block, area, axis, [...lines.slice(0, from), ...lines.slice(to)]);
}

function afterMove(
  block: PivotBlock,
  axis: Axis,
  from: number,
  count: number,
  to: number,
): PivotBlock | null {
  const { start, lines } = linesOf(block, axis);
  const [low, high] = [from - start, from - start + count];
  if (low >= 0 && high <= lines.length && to >= start && to <= start + lines.length) {
    // Among its own lines.
    const moved = lines.slice(low, high);
    const rest = [...lines.slice(0, low), ...lines.slice(high)];
    const at = to - start > low ? to - start - count : to - start;
    return {
      ...block,
      [axis === 'row' ? 'rows' : 'columns']: [...rest.slice(0, at), ...moved, ...rest.slice(at)],
    };
  }
  if (low <= 0 && high >= lines.length) {
    return reshaped(block, movePrintArea(areaOf(block), axis, from, count, to)!, axis, lines);
  }
  const left = afterDelete(block, axis, from, count);
  return left && afterInsert(left, axis, to > from ? to - count : to, count);
}

/** `blocks` after `change` of each; the same list when nothing changed. */
function changed(blocks: PivotBlocks, change: (block: PivotBlock) => PivotBlock | null): PivotBlocks {
  const now = blocks.map(change);
  return now.every((block, i) => block === blocks[i])
    ? blocks
    : now.filter((block) => block !== null).sort(byPlace);
}

export const shiftPivotBlocksForInsert = (
  blocks: PivotBlocks,
  axis: Axis,
  index: number,
  count: number,
): PivotBlocks => changed(blocks, (block) => afterInsert(block, axis, index, count));

export const shiftPivotBlocksForDelete = (
  blocks: PivotBlocks,
  axis: Axis,
  index: number,
  count: number,
): PivotBlocks => changed(blocks, (block) => afterDelete(block, axis, index, count));

export const movePivotBlocks = (
  blocks: PivotBlocks,
  axis: Axis,
  from: number,
  count: number,
  to: number,
): PivotBlocks => changed(blocks, (block) => afterMove(block, axis, from, count, to));

/** `blocks` after the cells of `source` were moved to `target`: whole blocks go along, in place of those there. */
export function pivotBlocksAfterRangeMove(
  blocks: PivotBlocks,
  source: CellRange,
  target: CellRange,
): PivotBlocks {
  const [down, across] = [target.top - source.top, target.left - source.left];
  return changed(blocks, (block) => {
    const { top, left, bottom, right } = block;
    return within(block, source)
      ? { ...block, top: top + down, left: left + across, bottom: bottom + down, right: right + across }
      : within(block, target)
        ? null
        : block;
  });
}

// ----- Looking a value up -----

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

const fieldNamed = (fields: readonly PivotNames[], wanted: string): number =>
  fields.findIndex((names) => names.some((name) => same(name, wanted)));

/** What an application shows for a blank item. */
const BLANKS: ReadonlySet<string> = new Set(['', '(blank)', '(空白)']);

/** Whether `asked` stands for an item: by its text, or as the number or the date it is. */
function isItem(asked: FormulaValue, item: PivotItem): boolean {
  const text = coerceToText(asked) ?? '';
  const [shown, number] =
    typeof item === 'object' ? item : [String(item), typeof item === 'number' ? item : null];
  if (shown === '' ? BLANKS.has(text) : same(shown, text)) {
    return true;
  }
  const askedNumber = asked.type === 'boolean' || text === '' ? null : toNumber(asked);
  return askedNumber !== null && askedNumber === (number ?? toNumber(textValue(shown)));
}

/** An item asked for: the field, by its name, and what the item is. */
export type AskedItem = readonly [field: string, item: FormulaValue];

/** Which item is asked for of each of `fields` down to one; null when some above it are not, or one is twice. */
function itemsOf(fields: readonly PivotNames[], asked: readonly AskedItem[]): FormulaValue[] | null {
  const items = new Map<number, FormulaValue>();
  let count = 0;
  for (const [field, item] of asked) {
    const at = fieldNamed(fields, field);
    if (at >= 0) {
      items.set(at, item);
      count += 1;
    }
  }
  const inOrder = Array.from({ length: count }, (_item, i) => items.get(i));
  return inOrder.every((item) => item !== undefined) ? inOrder : null;
}

/**
 * The cell of `block`, from its first one, that holds the value called
 * `value` for all of `asked`; null when the pivot table does not show it.
 */
export function pivotCell(
  block: PivotBlock,
  value: string,
  asked: readonly AskedItem[],
): { row: number; col: number } | null {
  const index = fieldNamed(block.values, value);
  const rowItems = itemsOf(block.rowFields, asked);
  const colItems = itemsOf(block.columnFields, asked);
  if (index < 0 || !rowItems || !colItems || rowItems.length + colItems.length !== asked.length) {
    return null;
  }
  const find = (lines: Lines, items: readonly FormulaValue[]): number =>
    lines.findIndex(
      (line) =>
        line !== null &&
        line.items.length === items.length &&
        (line.value ?? index) === index &&
        line.items.every((item, i) => isItem(items[i], item)),
    );
  const row = find(block.rows, rowItems);
  const col = find(block.columns, colItems);
  return row >= 0 && col >= 0 && (block.values.length === 1 || saysValue(block, row, col))
    ? { row, col }
    : null;
}

/** Whether it is known which value a cell holds. */
const saysValue = ({ rows, columns }: PivotBlock, row: number, col: number): boolean =>
  rows[row]?.value !== undefined || columns[col]?.value !== undefined;
