// SPDX-License-Identifier: MIT
/**
 * The pivot table's value summaries (`index.ts` groups the rows; this module
 * summarizes a value field over those groups): sum, average, minimum, maximum
 * and count as running totals; median and distinct count from each group's
 * sorted values; and a value as a share of a total. Pure, like the engine.
 */
import type { PivotAggregation, PivotShowAs, PivotValueField } from './index';
import { numericCellValue } from '../stats';

/** Keeps 15 significant digits, the precision a spreadsheet shows numbers with. */
function roundDigits(n: number): number {
  return Number(n.toPrecision(15));
}

/** The number if it is finite (an overflowed sum has nothing to show); NaN stands for "nothing to show". */
function finiteOrNaN(n: number): number {
  return Number.isFinite(n) ? n : NaN;
}

/** Most decimal places remembered for a value field's display. */
const MAX_DISPLAY_DECIMALS = 6;

/** The decimal places `text` (a number) is written with: "12.50" has 2, "1e3" and "12" have 0. */
function fractionDigits(text: string): number {
  const dot = text.indexOf('.');
  if (dot < 0) {
    return 0;
  }
  let end = text.length;
  while (end > dot + 1 && text.charCodeAt(end - 1) === 32) {
    end -= 1;
  }
  for (let i = dot + 1; i < end; i++) {
    const unit = text.charCodeAt(i);
    if (unit < 48 || unit > 57) {
      return 0;
    }
  }
  return Math.min(MAX_DISPLAY_DECIMALS, end - dot - 1);
}

/** The row groups as a tree: node 0 is the root (every row); each other node is a group at one level. */
export interface RowTree {
  parent: Int32Array;
  depth: Int32Array;
  /** The node's label id in its level's {@link Grouping}. */
  code: Int32Array;
  /** Each row's deepest group (the root with no row fields). */
  leafOf: Int32Array;
  size: number;
}

/** Where each summarized row adds up: its groups up to the root, in its column group and in the total. */
export interface Layout {
  tree: RowTree;
  /** Each row's column group in display order, or null with no column field. */
  columnOf: Int32Array | null;
  /** Column slots per node: the column groups, then the total. */
  slots: number;
  include: Uint8Array;
  count: number;
}

/** A value field's summary of every node in every slot (`node * slots + slot`): NaN where there is nothing to show. */
export interface ValueSummary {
  results: Float64Array;
  ignored: number;
  decimals: number;
}

/**
 * Sum, average, minimum, maximum and count: running totals per node and slot,
 * each row added to its group at every level, in its column and in the total.
 */
function summarizeDirect(texts: readonly string[], aggregation: PivotAggregation, at: Layout): ValueSummary {
  const { tree, columnOf, slots, include, count } = at;
  const size = tree.size * slots;
  const totalSlot = slots - 1;
  const rows = new Float64Array(size);
  const filled = new Float64Array(size);
  const numbers = new Float64Array(size);
  const sums = new Float64Array(size);
  const mins = new Float64Array(size).fill(Infinity);
  const maxes = new Float64Array(size).fill(-Infinity);
  const { parent, leafOf } = tree;
  let ignored = 0;
  let decimals = 0;
  for (let i = 0; i < count; i++) {
    if (include[i] === 0) continue;
    const text = texts[i] ?? '';
    // 0: blank, 1: text, 2: a number
    let kind = 0;
    let x = 0;
    if (text !== '') {
      const n = numericCellValue(text);
      if (n !== null) {
        kind = 2;
        x = n;
        if (decimals < MAX_DISPLAY_DECIMALS) decimals = Math.max(decimals, fractionDigits(text));
      } else if (text.trim() !== '') {
        kind = 1;
        ignored += 1;
      }
    }
    const slot = columnOf ? columnOf[i] : -1;
    for (let node = leafOf[i]; node >= 0; node = parent[node]) {
      const base = node * slots;
      for (let pass = 0; pass < 2; pass++) {
        const at = pass === 0 ? base + totalSlot : slot >= 0 ? base + slot : -1;
        if (at < 0) break;
        rows[at] += 1;
        if (kind === 0) continue;
        filled[at] += 1;
        if (kind === 1) continue;
        numbers[at] += 1;
        sums[at] += x;
        if (x < mins[at]) mins[at] = x;
        if (x > maxes[at]) maxes[at] = x;
      }
    }
  }
  const results = new Float64Array(size);
  for (let at = 0; at < size; at++) {
    if (aggregation === 'count') {
      results[at] = rows[at] === 0 ? NaN : filled[at];
      continue;
    }
    if (numbers[at] === 0) {
      results[at] = NaN;
      continue;
    }
    switch (aggregation) {
      case 'sum':
        results[at] = finiteOrNaN(roundDigits(sums[at]));
        break;
      case 'average':
        results[at] = finiteOrNaN(roundDigits(sums[at] / numbers[at]));
        break;
      case 'min':
        results[at] = mins[at];
        break;
      default:
        results[at] = maxes[at];
    }
  }
  return { results, ignored: aggregation === 'count' ? 0 : ignored, decimals };
}

/**
 * Each summarized row's value for a median (its number) or a distinct count
 * (the id of its text), NaN when it has none, with the non-numbers a median
 * leaves out and the decimal places its numbers were written with.
 */
function sortedInputs(
  texts: readonly string[],
  median: boolean,
  at: Layout,
): { values: Float64Array; ignored: number; decimals: number } {
  const values = new Float64Array(at.count).fill(NaN);
  const textIds = new Map<string, number>();
  let ignored = 0;
  let decimals = 0;
  for (let i = 0; i < at.count; i++) {
    if (at.include[i] === 0) continue;
    const text = texts[i] ?? '';
    if (text === '' || text.trim() === '') continue;
    if (!median) {
      let id = textIds.get(text);
      if (id === undefined) {
        id = textIds.size;
        textIds.set(text, id);
      }
      values[i] = id;
      continue;
    }
    const n = numericCellValue(text);
    if (n === null) {
      ignored += 1;
      continue;
    }
    values[i] = n;
    if (decimals < MAX_DISPLAY_DECIMALS) decimals = Math.max(decimals, fractionDigits(text));
  }
  return { values, ignored, decimals };
}

/** Each row's place (`node * slots + slot`) at one level, in its column or in the total; -1 for a row left out. */
function placesAt(level: number, useTotal: boolean, at: Layout, places: Int32Array): void {
  const { tree, columnOf, slots, include, count } = at;
  for (let i = 0; i < count; i++) {
    if (include[i] === 0) {
      places[i] = -1;
      continue;
    }
    let node = tree.leafOf[i];
    while (tree.depth[node] > level) node = tree.parent[node];
    places[i] = node * slots + (useTotal || !columnOf ? slots - 1 : columnOf[i]);
  }
}

/** The summary of one group's sorted values: their median, or how many different values there are. */
function runResult(run: Float64Array, median: boolean): number {
  if (median) {
    if (run.length === 0) return NaN;
    const half = run.length >> 1;
    return finiteOrNaN(run.length % 2 === 1 ? run[half] : roundDigits((run[half - 1] + run[half]) / 2));
  }
  let distinct = 0;
  for (let k = 0; k < run.length; k++) {
    if (k === 0 || run[k] !== run[k - 1]) distinct += 1;
  }
  return distinct;
}

/**
 * Median and distinct count, which need every value of a group rather than a
 * running total: for each level and slot, the rows' values are laid out by
 * place (a counting sort), and each place's run is sorted on its own. Every
 * place is met at exactly one level and slot.
 */
function summarizeSorted(texts: readonly string[], aggregation: PivotAggregation, at: Layout): ValueSummary {
  const median = aggregation === 'median';
  const { values, ignored, decimals } = sortedInputs(texts, median, at);
  const size = at.tree.size * at.slots;
  const results = new Float64Array(size).fill(NaN);
  const rowsIn = new Int32Array(size);
  const starts = new Int32Array(size + 1);
  const places = new Int32Array(at.count);
  const laid = new Float64Array(at.count);
  const levels = at.tree.size === 1 ? 0 : Math.max(...at.tree.depth) + 1;
  for (let level = -1; level < levels; level++) {
    for (const useTotal of at.columnOf ? [true, false] : [true]) {
      placesAt(level, useTotal, at, places);
      rowsIn.fill(0);
      starts.fill(0);
      for (let i = 0; i < at.count; i++) {
        if (places[i] < 0) continue;
        rowsIn[places[i]] += 1;
        if (!Number.isNaN(values[i])) starts[places[i] + 1] += 1;
      }
      for (let p = 0; p < size; p++) starts[p + 1] += starts[p];
      const next = starts.slice(0, size);
      for (let i = 0; i < at.count; i++) {
        if (places[i] >= 0 && !Number.isNaN(values[i])) laid[next[places[i]]++] = values[i];
      }
      // A place with no rows at this level and slot is another pass's, or has nothing to show.
      for (let p = 0; p < size; p++) {
        if (rowsIn[p] > 0) results[p] = runResult(laid.subarray(starts[p], starts[p + 1]).sort(), median);
      }
    }
  }
  return { results, ignored: median ? ignored : 0, decimals };
}

export function summarize(texts: readonly string[], value: PivotValueField, at: Layout): ValueSummary {
  return value.aggregation === 'median' || value.aggregation === 'countDistinct'
    ? summarizeSorted(texts, value.aggregation, at)
    : summarizeDirect(texts, value.aggregation, at);
}

/** A value shown as a share of a total: the grand total, its row's total, or its column's total. */
export function shareOf(
  results: Float64Array,
  showAs: PivotShowAs,
  size: number,
  slots: number,
): Float64Array {
  if (showAs === 'value') return results;
  const totalSlot = slots - 1;
  const shares = new Float64Array(size);
  for (let at = 0; at < size; at++) {
    const node = Math.floor(at / slots);
    const slot = at % slots;
    const whole =
      showAs === 'percentOfTotal'
        ? results[totalSlot]
        : showAs === 'percentOfRow'
          ? results[node * slots + totalSlot]
          : results[slot];
    const part = results[at];
    shares[at] = Number.isNaN(part) || Number.isNaN(whole) || whole === 0 ? NaN : roundDigits(part / whole);
  }
  return shares;
}
