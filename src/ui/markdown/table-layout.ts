// SPDX-License-Identifier: MIT
/**
 * The column widths of the Markdown tables in a view: measured here, decided in
 * `src/core/markdown/table-columns.ts`, and written as the `<col>`s of each
 * table. A table that fits as it is gets none and is laid out by the browser.
 *
 * Every table stands in a frame of its own (`tableFrame`), which scrolls
 * sideways when the table is wider, so the text around it does not.
 *
 * It keeps up by itself: with an edit, however it is made (a mutation
 * observer), and with the room there is (a resize observer). Text is measured
 * only when it changed; a resize shares out the widths known already.
 */
import { balancedColumns, unfoldedColumns, type ColumnText } from '../../core/markdown/table-columns';
import type { MarkdownTableView } from '../../core/markdown/theme';
import { el } from '../dom';

/**
 * The most rows of a table being edited that its frame scrolls. Chrome lays the
 * layers of a scrolled box with a caret in it out again at every frame, in a
 * time that grows with the square of what is in it: some 300 ms at 500 rows.
 * A longer table makes the whole view scroll sideways (`.is-long`).
 */
const MOST_ROWS_SCROLLED = 150;

interface MeasuredTable {
  columns: ColumnText[];
  /** The padding and lines of one cell, side to side. */
  chrome: number;
  /** The size of the cells' text. */
  em: number;
  /** The sheet's wrap is off: every line stays one line. */
  unwrapped: boolean;
}

/** `table` in the frame that scrolls it sideways. */
export function tableFrame(table: HTMLElement): HTMLElement {
  return el('div', { className: 'md-table' }, [table]);
}

/** The lines of the text in `node`, as its `<br>`s break them. */
function linesOf(node: Node, lines: string[] = ['']): string[] {
  node.childNodes.forEach((child) => {
    if (child.nodeName === 'BR') {
      lines.push('');
    } else if (child instanceof Text) {
      lines[lines.length - 1] += child.data;
    } else {
      linesOf(child, lines);
    }
  });
  return lines;
}

/** About how long `text` is, in em: a full-width character is one, any other half of one. */
function lengthOf(text: string): number {
  let length = 0;
  for (let i = 0; i < text.length; i++) {
    length += text.charCodeAt(i) >= 0x2e80 ? 1 : 0.5;
  }
  return length;
}

/** Text with nowhere to break: a run of letters, digits and signs without a space. */
const WORD = /[!-~\u00a1-\u024f]+/g;

/** What is read of one column's text without measuring it. */
interface ColumnReading {
  /** How much text it holds, in em. */
  amount: number;
  /** The two longest lines and the longest word, and the rows they are in. */
  longest: { length: number; row: number };
  second: { length: number; row: number };
  word: { length: number; row: number };
}

function readColumns(rows: readonly HTMLTableRowElement[], count: number): ColumnReading[] {
  const none = { length: -1, row: 0 };
  const columns = Array.from({ length: count }, () => ({
    amount: 0,
    longest: none,
    second: none,
    word: none,
  }));
  rows.forEach(({ cells }, row) => {
    for (let i = 0; i < cells.length; i++) {
      const column = columns[i];
      for (const line of linesOf(cells[i])) {
        const length = lengthOf(line);
        column.amount += length;
        if (length > column.longest.length) {
          column.second = column.longest;
          column.longest = { length, row };
        } else if (length > column.second.length) {
          column.second = { length, row };
        }
        for (const word of line.match(WORD) ?? []) {
          if (word.length > column.word.length) {
            column.word = { length: word.length, row };
          }
        }
      }
    }
  });
  return columns;
}

/**
 * Measure `table`: how wide its columns are with no line broken, and as narrow
 * as their words allow. Only the rows that decide it are laid out, in a copy
 * beside it that is never seen, so a letter typed in a long table costs little
 * and the table itself is left alone. Null when it has no size (not on screen).
 */
function measure(table: HTMLTableElement): MeasuredTable | null {
  const rows = Array.from(table.rows);
  const fullest = rows.reduce((most, row, i) => (row.cells.length > rows[most].cells.length ? i : most), 0);
  const cells = Array.from(rows[fullest]?.cells ?? []);
  if (cells.length === 0) {
    return null;
  }
  const style = getComputedStyle(cells[0]);
  const chrome =
    Number.parseFloat(style.paddingLeft) +
    Number.parseFloat(style.paddingRight) +
    // Lines are shared between neighbours, so a cell has one of its two.
    Number.parseFloat(style.borderRightWidth);
  const em = Number.parseFloat(style.fontSize);
  const unwrapped = style.whiteSpace === 'nowrap' || style.getPropertyValue('text-wrap-mode') === 'nowrap';
  const read = readColumns(rows, cells.length);
  const telling = new Set([
    fullest,
    ...read.flatMap(({ longest, second, word }) => [longest.row, second.row, word.row]),
  ]);
  const copy = table.cloneNode(false) as HTMLTableElement;
  copy.removeAttribute('style');
  copy.className = 'is-measured-long';
  for (const part of [table.tHead, ...Array.from(table.tBodies)]) {
    const shown = Array.from(part?.rows ?? []).filter((row) => telling.has(row.rowIndex));
    if (part && shown.length > 0) {
      const section = part.cloneNode(false) as HTMLElement;
      section.append(...shown.map((row) => row.cloneNode(true)));
      copy.append(section);
    }
  }
  table.after(copy);
  const measured = Array.from(copy.rows).find((row) => row.cells.length === cells.length);
  const widths = (): number[] =>
    Array.from(measured?.cells ?? []).map((cell) => cell.getBoundingClientRect().width);
  const natural = widths();
  copy.className = 'is-measured-narrow';
  const words = widths();
  copy.remove();
  if (natural.every((width) => width === 0) || !Number.isFinite(chrome)) {
    return null;
  }
  return {
    chrome,
    em,
    unwrapped,
    columns: read.map(({ amount }, i) => ({
      // Rounded up, so that text which just fits does not wrap.
      natural: Math.max(0, Math.ceil(natural[i] - chrome + 0.5)),
      word: Math.max(0, Math.ceil(words[i] - chrome + 0.5)),
      amount: amount * em,
    })),
  };
}

/** Give `table` the columns `view` asks for in the room its frame has. */
function fit(table: HTMLTableElement, measured: MeasuredTable, view: MarkdownTableView): void {
  const { columns, chrome, em, unwrapped } = measured;
  const frame = table.parentElement;
  const chromes = columns.length * chrome + 1;
  const room = (frame?.clientWidth ?? 0) - chromes;
  const natural = columns.reduce((total, column) => total + column.natural, 0);
  if (unwrapped || natural <= room) {
    if (table.classList.contains('is-fitted')) {
      table.querySelector(':scope > colgroup')?.remove();
      table.style.removeProperty('width');
      table.classList.remove('is-fitted');
    }
    return;
  }
  const share = view === 'scroll' ? unfoldedColumns : balancedColumns;
  // Whole pixels, so that most letters typed in a cell leave every column where it is.
  const widths = share(columns, room, em).map((width) => `${Math.floor(width) + chrome}px`);
  const group = Array.from(table.querySelectorAll<HTMLElement>(':scope > colgroup > col'));
  if (group.length === widths.length && group.every((column, i) => column.style.width === widths[i])) {
    return;
  }
  table.querySelector(':scope > colgroup')?.remove();
  table.prepend(
    el(
      'colgroup',
      {},
      widths.map((width) => {
        const column = el('col');
        column.style.width = width;
        return column;
      }),
    ),
  );
  table.style.width = `calc(${widths.join(' + ')} + 1px)`;
  table.classList.add('is-fitted');
}

/** The tables whose text, rows or cells `records` changed. */
function changedTables(records: readonly MutationRecord[]): Set<HTMLTableElement> {
  const tables = new Set<HTMLTableElement>();
  for (const { target, addedNodes } of records) {
    const inside = (target instanceof Element ? target : target.parentElement)?.closest('table');
    if (inside) {
      tables.add(inside);
    }
    addedNodes.forEach((node) => {
      if (node instanceof HTMLTableElement) {
        tables.add(node);
      } else if (node instanceof Element) {
        node.querySelectorAll('table').forEach((table) => tables.add(table));
      }
    });
  }
  return tables;
}

export class TableLayout {
  private readonly measured = new WeakMap<HTMLTableElement, MeasuredTable>();
  private readonly edits: MutationObserver;
  private readonly room: ResizeObserver | null;

  /** Lay out every table in a `tableFrame` inside `surface`, as `view` says each time. */
  constructor(
    private readonly surface: HTMLElement,
    private readonly view: () => MarkdownTableView,
  ) {
    this.edits = new MutationObserver((records) => this.lay([...changedTables(records)], true));
    this.edits.observe(surface, { childList: true, characterData: true, subtree: true });
    // The content box changes with the window and the width of the text.
    this.room = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this.refresh(false));
    this.room?.observe(surface);
  }

  /** Leave the tables as they are from now on. */
  stop(): void {
    this.edits.disconnect();
    this.room?.disconnect();
  }

  /** Lay out every table again; `remeasure` false when only the room for them changed. */
  refresh(remeasure = true): void {
    this.lay([...this.surface.querySelectorAll<HTMLTableElement>('.md-table > table')], remeasure);
  }

  private lay(tables: readonly HTMLTableElement[], remeasure: boolean): void {
    const shown = tables.filter((table) => table.parentElement?.classList.contains('md-table'));
    if (shown.length === 0 || this.surface.clientWidth === 0) {
      return;
    }
    for (const table of shown) {
      table.parentElement?.classList.toggle('is-long', table.rows.length > MOST_ROWS_SCROLLED);
      const size = Number.parseFloat(getComputedStyle(table).fontSize);
      const known = remeasure ? undefined : this.measured.get(table);
      const now = known && known.em === size ? known : measure(table);
      if (now) {
        this.measured.set(table, now);
        fit(table, now, this.view());
      }
    }
    // The columns just written, and the copies that were measured, are no edit.
    this.edits.takeRecords();
  }
}
