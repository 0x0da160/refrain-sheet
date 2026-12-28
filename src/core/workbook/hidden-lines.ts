// SPDX-License-Identifier: MIT
/**
 * Rows and columns of a grid worksheet that a person hid. Their cells stay as
 * they are and formulas go on reading them; only the grid, prints and
 * pictures leave them out. (The rows a filter hides are its own:
 * `filter/index.ts`.)
 *
 * Kept as spans from a first to a last line, in order, none touching the
 * next, and never all the lines there are: a sheet that shows nothing has no
 * place to show them again from. Saved in the worksheet's optional `.rsf`
 * keys `hiddenRows` and `hiddenColumns` as `"3:5"` and `"C:E"`, and moved with
 * inserted, deleted and moved rows and columns.
 */
import { columnIndex, columnLabel } from '../formula';

/** Lines `from` to `to`, both hidden, counted from 0. */
export interface HiddenSpan {
  readonly from: number;
  readonly to: number;
}

/** Treat a list as immutable: a change replaces it, so its identity says whether anything changed. */
export type HiddenSpans = readonly HiddenSpan[];

const NONE: HiddenSpans = [];

export const spansEqual = (a: HiddenSpans, b: HiddenSpans): boolean =>
  a === b || (a.length === b.length && a.every(({ from, to }, i) => from === b[i].from && to === b[i].to));

/** `spans`, in any order and overlapping or not, as one list of a worksheet with `size` lines. */
export function tidySpans(spans: HiddenSpans, size = Infinity): HiddenSpans {
  const out: { from: number; to: number }[] = [];
  for (const { from, to } of [...spans].sort((a, b) => a.from - b.from)) {
    const last = out[out.length - 1];
    const end = Math.min(to, size - 1);
    if (end < from) {
      continue;
    }
    if (last && from <= last.to + 1) {
      last.to = Math.max(last.to, end);
    } else {
      out.push({ from, to: end });
    }
  }
  const isAll = out[0]?.from === 0 && out[0].to === size - 1 && size !== Infinity;
  return out.length === 0 || isAll ? NONE : out;
}

/** `spans` with the lines `from` to `to` shown. */
export function withShown(spans: HiddenSpans, from: number, to: number): HiddenSpans {
  return spans.flatMap((span) =>
    span.to < from || span.from > to
      ? [span]
      : [
          { from: span.from, to: from - 1 },
          { from: to + 1, to: span.to },
        ].filter((part) => part.from <= part.to),
  );
}

/** The span `line` is hidden in, or null when the line is shown. */
export function spanAt(spans: HiddenSpans, line: number): HiddenSpan | null {
  let low = 0;
  let high = spans.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const span = spans[mid];
    if (line < span.from) {
      high = mid - 1;
    } else if (line > span.to) {
      low = mid + 1;
    } else {
      return span;
    }
  }
  return null;
}

/** The first line from `line` on that is shown: past the last one when the rest is hidden. */
export const pastHidden = (spans: HiddenSpans, line: number): number =>
  (spanAt(spans, line)?.to ?? line - 1) + 1;

/** The last row and column of what a cell shows, and what it borders on. */
export interface CellEdges {
  bottom: number;
  right: number;
  /** The row under it, and the column after it; past the last one when there is none. */
  below: number;
  after: number;
  /** Whether nothing is drawn above it, or before it, that would draw the line between. */
  onTop: boolean;
  onLeft: boolean;
}

/** What the cells `span` border on once the hidden `rows` and `cols` are left out. */
export const edgesPast = (
  span: { top: number; left: number; bottom: number; right: number },
  rows: HiddenSpans = NONE,
  cols: HiddenSpans = NONE,
): CellEdges => ({
  bottom: span.bottom,
  right: span.right,
  below: pastHidden(rows, span.bottom + 1),
  after: pastHidden(cols, span.right + 1),
  onTop: span.top === 0 || spanAt(rows, span.top - 1)?.from === 0,
  onLeft: span.left === 0 || spanAt(cols, span.left - 1)?.from === 0,
});

/** The spans with a line among `from` to `to`. */
export const spansWithin = (spans: HiddenSpans, from: number, to: number): HiddenSpans =>
  spans.filter((span) => span.from <= to && span.to >= from);

/** How many of the lines `from` to `to` are hidden. */
export const countHidden = (spans: HiddenSpans, from = 0, to = Infinity): number =>
  spans.reduce((n, span) => n + Math.max(0, Math.min(span.to, to) - Math.max(span.from, from) + 1), 0);

/** After `count` lines were inserted at `index`: they are shown, also between hidden ones. */
export function shiftSpansForInsert(spans: HiddenSpans, index: number, count: number): HiddenSpans {
  if (spans.length === 0) {
    return spans;
  }
  return spans.flatMap(({ from, to }) =>
    to < index
      ? [{ from, to }]
      : from >= index
        ? [{ from: from + count, to: to + count }]
        : [
            { from, to: index - 1 },
            { from: index + count, to: to + count },
          ],
  );
}

/** After `count` lines from `index` were deleted, which leaves `size` of them. */
export function shiftSpansForDelete(
  spans: HiddenSpans,
  index: number,
  count: number,
  size = Infinity,
): HiddenSpans {
  if (spans.length === 0) {
    return spans;
  }
  const after = (line: number): number => (line < index ? line : Math.max(index, line - count));
  return tidySpans(
    spans.map(({ from, to }) => ({ from: after(from), to: after(to + 1) - 1 })),
    size,
  );
}

/** After `count` lines from `from` were moved to the boundary `to`: hidden lines stay hidden where they go. */
export function moveSpans(spans: HiddenSpans, from: number, count: number, to: number): HiddenSpans {
  if (spans.length === 0) {
    return spans;
  }
  const dest = to > from ? to - count : to;
  const last = from + count - 1;
  const moved = spansWithin(spans, from, last).map((span) => ({
    from: Math.max(span.from, from) - from + dest,
    to: Math.min(span.to, last) - from + dest,
  }));
  return tidySpans([...shiftSpansForInsert(shiftSpansForDelete(spans, from, count), dest, count), ...moved]);
}

const sets = new WeakMap<HiddenSpans, ReadonlySet<number>>();

/** Every hidden line on its own, for looking one up. The same list answers with the same set. */
export function hiddenLines(spans: HiddenSpans): ReadonlySet<number> {
  let lines = sets.get(spans);
  if (!lines) {
    const all = new Set<number>();
    for (const { from, to } of spans) {
      for (let line = from; line <= to; line++) all.add(line);
    }
    sets.set(spans, (lines = all));
  }
  return lines;
}

/** `"3:5"` for rows, `"C:E"` for columns; a single one is still written as a span. */
export function spanToText({ from, to }: HiddenSpan, axis: 'row' | 'col'): string {
  const name = (line: number): string => (axis === 'row' ? String(line + 1) : columnLabel(line));
  return `${name(from)}:${name(to)}`;
}

/** Reads {@link spanToText}, spelled just as it writes it; null for anything else. */
export function spanFromText(text: unknown, axis: 'row' | 'col'): HiddenSpan | null {
  const ends = typeof text === 'string' ? text.split(':') : [];
  const [from, to] = [0, 1].map((i) => (axis === 'row' ? Number(ends[i]) - 1 : columnIndex(ends[i] ?? '')));
  const inOrder = from >= 0 && from <= to && to < Number.MAX_SAFE_INTEGER;
  return inOrder && spanToText({ from, to }, axis) === text ? { from, to } : null;
}
