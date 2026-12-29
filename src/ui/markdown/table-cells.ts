// SPDX-License-Identifier: MIT
/**
 * A table of the formatted editor (`visual.ts`) as it is on the page: which
 * cell the caret is in, and what its empty heading cells show. What becomes of
 * its rows and columns is in `src/core/markdown/table-edit.ts`.
 */
import { t } from '../../app/i18n';
import type { MarkdownTablePlace } from '../../core/markdown/table-edit';

const cellsOf = (row: Element | undefined): HTMLElement[] =>
  Array.from(row?.children ?? []).filter((cell) => cell instanceof HTMLElement);

/** Where in `table` the cell `cell` is; null when it is not one of its cells. */
export function placeInTable(table: HTMLElement, cell: Element | null): MarkdownTablePlace | null {
  const rows = Array.from(table.querySelectorAll('tr'));
  const row = rows.findIndex((line) => cell !== null && cell.parentElement === line);
  return row < 0
    ? null
    : {
        row,
        column: cellsOf(rows[row]).indexOf(cell as HTMLElement),
        rows: rows.length,
        columns: Math.max(...rows.map((line) => line.children.length)),
      };
}

/** The cell of `table` at `row` and `column`, the heading row being row 0; without a place, its last cell. */
export function cellOfTable(
  table: HTMLElement,
  place?: { row: number; column: number },
): HTMLElement | undefined {
  const rows = Array.from(table.querySelectorAll('tr'));
  const cells = cellsOf(rows[place?.row ?? rows.length - 1]);
  return cells[place?.column ?? cells.length - 1];
}

/** Let the empty heading cells of `table` show which column they are for, until typed in. */
export function nameEmptyHeadings(table: HTMLElement): void {
  table.querySelectorAll<HTMLElement>('th').forEach((cell, i) => {
    cell.dataset.placeholder = t('menu.markdown.tableColumn', { n: i + 1 });
  });
}
