// SPDX-License-Identifier: MIT
/**
 * Rows and columns the user hid or showed again since the `.xlsx` file was
 * read or last written, and what that and a filter make of its rows.
 */
import {
  hiddenLines,
  type HiddenSpans,
  moveSpans,
  shiftSpansForDelete,
  shiftSpansForInsert,
  spanAt,
  spansEqual,
  tidySpans,
  withShown,
} from '../../workbook/hidden-lines';
import type { RsfDocument } from '../../workbook/rsf-document';
import type { Worksheet } from '../../workbook/worksheet';
import type { AxisStep } from './axis-steps';
import { filteredRows } from './filter-write';

/** Rows or columns to hide and to show, by where they are now; all others stay as the file has them. */
export interface HiddenChange {
  readonly hide: HiddenSpans;
  readonly show: HiddenSpans;
}

/** `spans` after `steps`; `added` are the lines that came to be since. */
function after(steps: readonly AxisStep[], spans: HiddenSpans, added = false): HiddenSpans {
  return steps.reduce((now, step) => {
    const { at, count } = step;
    if (step.kind === 'move') {
      return moveSpans(now, at, count, step.to);
    }
    if (step.kind === 'delete') {
      return shiftSpansForDelete(now, at, count);
    }
    const shifted = shiftSpansForInsert(now, at, count);
    return added ? tidySpans([...shifted, { from: at, to: at + count - 1 }]) : shifted;
  }, spans);
}

const without = (spans: HiddenSpans, others: HiddenSpans): HiddenSpans =>
  others.reduce((left, { from, to }) => withShown(left, from, to), spans);

/**
 * What to hide and show when the worksheet had `size` lines and hid `before`,
 * and now, `steps` later, has `count` lines and hides `now`; null for
 * nothing. New lines are shown even where the file hides all the ones the
 * worksheet did not have.
 */
export function hiddenChange(
  before: { spans: HiddenSpans; size: number },
  steps: readonly AxisStep[],
  now: { spans: HiddenSpans; size: number },
): HiddenChange | null {
  const isPlaced = steps.length === 0 && before.size >= now.size;
  if (isPlaced && spansEqual(before.spans, now.spans)) {
    return null;
  }
  const known = after(steps, before.spans);
  const isNew = before.size === 0;
  const added = isNew || isPlaced ? [] : after(steps, [{ from: before.size, to: Infinity }], true);
  const last = now.size - 1;
  const show = without([...without(known, added), ...added], now.spans).flatMap(({ from, to }) =>
    from > last ? [] : [{ from, to: Math.min(to, last) }],
  );
  const hide = without(now.spans, known);
  return hide.length + show.length > 0 ? { hide, show: tidyShown(show) } : null;
}

/** In order: {@link tidySpans} would take all the lines there are for none. */
const tidyShown = (spans: HiddenSpans): HiddenSpans => [...spans].sort((a, b) => a.from - b.from);

export function* eachLine(spans: HiddenSpans): Iterable<number> {
  for (const { from, to } of spans) {
    for (let line = from; line <= to; line++) yield line;
  }
}

export const changedLines = (change: HiddenChange | null): number[] =>
  change ? [...eachLine(change.hide), ...eachLine(change.show)] : [];

/** Whether `change` hides `line`, or undefined when it stays as it is. */
export const hiddenNow = (change: HiddenChange | null, line: number): boolean | undefined =>
  change && spanAt(change.hide, line) ? true : change && spanAt(change.show, line) ? false : undefined;

/** Which rows of the file are to be hidden. */
export interface RowVisibility {
  /** Whether a row is hidden now, or undefined when it stays as the file has it. */
  now(row: number): boolean | undefined;
  /** Rows to hide, also where the file has nothing of them. */
  readonly hide: ReadonlySet<number>;
  /** Rows to show, also where the file hides every row it has nothing of. */
  readonly show: HiddenSpans;
}

/** The rows a filter hides, in another way than the file has it. */
export interface FilteredRows {
  readonly hidden: ReadonlySet<number>;
  /** The rows the filter before could hide, which are shown when they are not hidden now; null for none. */
  readonly before: { readonly from: number; readonly to: number } | null;
}

/** The rows of `sheet` to hide and show for what the user hid by hand and for `filter`; null for none. */
export function rowVisibility(
  doc: RsfDocument,
  sheet: Worksheet,
  change: HiddenChange | null,
  filter: FilteredRows | null,
): RowVisibility | null {
  if (!change && !filter) {
    return null;
  }
  const { hide = [], show = [] } = change ?? {};
  // A filter that moved or went took every row it was over along, so all that are hidden are said again.
  const byHand = hiddenLines(filter ? sheet.hiddenRows : hide);
  const filtered = filter?.hidden ?? (show.length > 0 ? filteredRows(doc, sheet) : new Set<number>());
  const before = filter?.before;
  return {
    hide: filter ? new Set([...byHand, ...filtered]) : byHand,
    show,
    now: (row) => {
      if (byHand.has(row) || (filter && filtered.has(row))) {
        return true;
      }
      const isShown =
        (!!before && before.from <= row && row <= before.to) || (spanAt(show, row) && !filtered.has(row));
      return isShown ? false : undefined;
    },
  };
}
