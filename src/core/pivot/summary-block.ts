// SPDX-License-Identifier: MIT
/**
 * The {@link PivotBlock} of a pivot table sheet the app wrote, read from the
 * settings it was made with and from its cells (`layoutSheet` in
 * `src/app/commands/pivot.ts` writes them): a title, a note when rows are left
 * out, one or two header rows, a row for each group and each subtotal, and the
 * total.
 */
import type { PivotRecord } from './index';
import type { PivotBlock, PivotLine, PivotNames } from './block';

/** The names there are, each once. */
const named = (...texts: ReadonlyArray<string | undefined>): PivotNames => [
  ...(new Set(texts.filter((text) => text !== undefined && text !== '')) as Set<string>),
];

/** `cell` reads the pivot table's sheet, and `header` the name of a column of its source, where there is one. */
export function summaryBlock(
  { request, rows, cols }: PivotRecord,
  cell: (row: number, col: number) => string,
  header: (field: number) => string | undefined,
): PivotBlock {
  const { rows: rowGroups, column, values, filters, limit, totals } = request;
  const labels = Math.max(1, rowGroups.length);
  const hasNote =
    filters.some(({ exclude }) => exclude.length > 0) || (limit !== null && rowGroups.length > 0);
  const slotRow = hasNote ? 2 : 1;
  const nameRow = column && values.length > 1 ? slotRow + 1 : slotRow;
  const slots = (cols - labels) / values.length;

  const columns = Array.from({ length: cols }, (_col, c): PivotLine | null => {
    if (c < labels) {
      return null;
    }
    const slot = Math.floor((c - labels) / values.length);
    const isTotal = !column || (totals && slot === slots - 1);
    return {
      items: isTotal ? [] : [cell(slotRow, labels + slot * values.length)],
      value: (c - labels) % values.length,
    };
  });

  let path: string[] = [];
  const lines = Array.from({ length: rows }, (_row, r): PivotLine | null => {
    if (r <= nameRow) {
      return null;
    }
    if (r === rows - 1 && (totals || rowGroups.length === 0)) {
      return { items: [] };
    }
    const shown = Array.from({ length: labels }, (_label, c) => cell(r, c));
    if (shown[labels - 1] === '') {
      // A subtotal: its label stands under the group's own.
      return { items: path.slice(0, shown.findIndex((text) => text !== '') + 1) };
    }
    const first = shown.findIndex((text) => text !== '');
    path = [...path.slice(0, first), ...shown.slice(first)];
    return { items: path };
  });

  return {
    ...{ top: 0, left: 0, bottom: rows - 1, right: cols - 1 },
    // One value is named by the title, and in the header row only where no groups stand in it.
    values: values.map(({ field }, v) =>
      values.length === 1
        ? named(cell(0, 0), column ? undefined : cell(nameRow, labels), header(field))
        : named(cell(nameRow, labels + v), header(field)),
    ),
    rowFields: rowGroups.map(({ field }, i) => named(cell(nameRow, i), header(field))),
    columnFields: column ? [named(header(column.field))] : [],
    ...{ rows: lines, columns },
  };
}
