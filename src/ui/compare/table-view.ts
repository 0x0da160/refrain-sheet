// SPDX-License-Identifier: MIT
/**
 * Two tables side by side, in one table, or one over the other. Only the rows
 * and columns in view are drawn. One scroller moves both sides, so they always
 * stand at the same place: rows are placed in its track, and every row takes
 * the sideways place from `--shift`.
 */
import { columnTitle } from '../../app/commands/compare/wording';
import { t } from '../../app/i18n';
import type { CompareLayout } from '../../app/prefs/compare';
import type { CompareSide } from '../../app/state/comparisons';
import { aroundDifference } from '../../core/compare/lines';
import { isAmount, withInvisibleShown } from '../../core/compare/loose';
import type { ComparedColumn, Step, TableComparison } from '../../core/compare/tables';
import { el } from '../dom';
import { foldButton, rowNumber, scrollRegion, type BodyContext, type CompareBody } from './body';
import { cellNodes, stepSign } from './cells';
import type { ShownRow } from './session';
import { shownValue } from './words';

/** Browsers stop at an element of about 17 to 33 million pixels; a longer table is scrolled faster instead. */
const MAX_TRACK = 12_000_000;
/** Rows drawn above and below the ones in view. */
const SPARE_ROWS = 8;
/** Pixels drawn beside the columns in view, so a small move sideways draws nothing. */
const SPARE_WIDTH = 480;
/** A cell shows one line; more of its text than this never fits. */
const MAX_CELL_TEXT = 300;
/** Rows looked at for the width of a column. */
const ROWS_MEASURED = 600;

/** The room for the arrow between two values in one cell, in em. */
const ARROW_WIDTH = 3;

/** The width of text in the grid's font, in em: a full-width character is as wide as it is high. */
function textWidth(text: string): number {
  let width = 0;
  for (const char of text.slice(0, MAX_CELL_TEXT)) {
    width += /[\u1100-\u11ff\u2e80-\uff60\uffe0-\uffe6]/.test(char) ? 1 : 0.56;
  }
  return width;
}

/** A value on one line. */
const oneLine = (text: string): string => text.slice(0, MAX_CELL_TEXT).replace(/\r\n|\r|\n/g, '↵');

type Pane = CompareSide | 'both';

export class TableView implements CompareBody {
  readonly element: HTMLElement;
  private readonly table: TableComparison;
  private readonly rows: readonly ShownRow[];
  private readonly columns: ComparedColumn[];
  private readonly pinned: boolean;
  /** Where each column starts, in em, with the end of the last one. */
  private readonly starts: number[] = [0];
  /** The width of the column of row numbers, in em. */
  private readonly numberWidth: number;
  /** The widest a column gets, in em. */
  private readonly widest: number;
  /** The columns most of whose values are amounts: their headings stand over them, at the right. */
  private readonly amounts = new Set<ComparedColumn>();
  private readonly track = el('div', { className: 'compare-track' });
  private readonly layer = el('div', { className: 'compare-layer' });
  private head: HTMLElement | null = null;
  /** The rows on screen by their place. */
  private readonly drawn = new Map<number, HTMLElement>();
  /** The columns drawn: from the first to before the second. */
  private window: [number, number] = [0, 0];
  private em = 12;
  private rowHeight = 24;
  private shift = -1;

  constructor(
    private readonly context: BodyContext,
    table: TableComparison,
    private readonly layout: Exclude<CompareLayout, 'list'>,
  ) {
    const { session, preferences } = context;
    this.table = table;
    this.rows = session.rows(preferences.range);
    this.columns = session.columnsOf(table);
    this.pinned = table.keys.length > 0 && this.columns[0] === table.keys[0];
    const longest = Math.max(
      table.left.rows.length + table.left.offset,
      table.right.rows.length + table.right.offset,
    );
    // In one table the names of the two files stand over the numbers.
    const names = layout === 'one' ? [t('compare.left'), t('compare.right')] : [];
    this.numberWidth = Math.max(3 * 0.6, String(longest).length * 0.6, ...names.map(textWidth)) + 1;
    this.widest = layout === 'one' ? 26 : context.narrow ? 12 : 19;
    for (const width of this.widths()) this.starts.push(this.starts[this.starts.length - 1] + width);
    this.element = scrollRegion(`compare-table ${layout}`, t('compare.result'));
    this.element.style.setProperty('--number-width', `${this.numberWidth}em`);
    this.layer.setAttribute('role', 'table');
    this.layer.setAttribute('aria-rowcount', String(this.rows.length + 1));
    this.track.append(this.layer);
    this.element.append(this.track);
    this.element.addEventListener('scroll', () => this.paint(), { passive: true });
    this.element.addEventListener('click', (event) => {
      const row = (event.target as Element).closest<HTMLElement>('.compare-row');
      const at = Number(row?.dataset.at ?? -1);
      if (at >= 0) context.onPick(at);
    });
  }

  private widths(): number[] {
    const { session } = this.context;
    const both = this.layout === 'one';
    const widths = this.columns.map((column) => textWidth(columnTitle(column)));
    /** How many more of a column's values are amounts than are not. */
    const more = this.columns.map(() => 0);
    let measured = 0;
    for (const row of this.rows) {
      if (typeof row !== 'number') continue;
      if (++measured > ROWS_MEASURED) break;
      const step = session.steps[row];
      this.columns.forEach((column, i) => {
        const left = this.table.value(step, column, 'left');
        const right = this.table.value(step, column, 'right');
        const changed = both && session.difference(this.table, step, column) !== null;
        const needs = changed
          ? textWidth(shownValue(left)) + textWidth(shownValue(right)) + ARROW_WIDTH
          : Math.max(textWidth(left), textWidth(right));
        widths[i] = Math.max(widths[i], needs);
        const value = right || left;
        if (value !== '') more[i] += isAmount(value) ? 1 : -1;
      });
    }
    this.columns.forEach((column, i) => more[i] > 0 && this.amounts.add(column));
    return widths.map((width) => Math.min(this.widest, Math.max(4, width) + 1.4));
  }

  // ----- Drawing -----

  private headCells(pane: Pane): HTMLElement {
    return this.cellBox((column) => {
      const cell = el('div', { className: 'compare-cell', attrs: { role: 'columnheader' } });
      if (pane !== 'both' && column[pane] < 0) {
        cell.classList.add('absent');
        return cell;
      }
      const former = column.formerName;
      const title = columnTitle(column);
      cell.textContent =
        former === undefined || pane === 'right'
          ? title
          : pane === 'left'
            ? former
            : t('compare.columnRenamed', { name: title, former });
      cell.classList.toggle('key', this.table.keys.includes(column));
      cell.classList.toggle('number', this.amounts.has(column));
      cell.classList.toggle('in-focus', this.context.session.focus?.column === column);
      cell.classList.toggle('skipped', column.skipped);
      return cell;
    });
  }

  private rowCells(step: Step, pane: Pane): HTMLElement {
    const { session, preferences } = this.context;
    if (pane !== 'both' && step[pane] < 0) {
      const box = el('div', { className: 'compare-cells void' });
      if (this.layout === 'flip') {
        box.append(el('span', { className: 'compare-void-note', text: t(`compare.rowMissing.${pane}`) }));
      }
      return box;
    }
    return this.cellBox((column) => {
      const cell = el('div', { className: 'compare-cell', attrs: { role: 'cell' } });
      if (pane !== 'both' && column[pane] < 0) {
        cell.classList.add('absent');
        return cell;
      }
      const difference = session.difference(this.table, step, column);
      const [left, right] = this.cellTexts(step, column, difference !== null);
      const side = pane === 'both' ? (step.right < 0 || column.right < 0 ? 'left' : 'right') : pane;
      const value = side === 'left' ? left : right;
      cell.classList.toggle('number', isAmount(value));
      cell.classList.toggle('skipped', column.skipped);
      if (difference) cell.classList.add('different', difference === 'style' ? 'style' : 'value');
      if (difference && pane === 'both') {
        const was = shownValue(left);
        const is = shownValue(right);
        cell.append(
          el('del', { text: was }),
          el('span', { className: 'compare-arrow', text: '→' }),
          el('ins', { text: is }),
        );
        cell.dataset.tooltip = `${was} → ${is}`;
      } else if (difference) {
        cell.append(...cellNodes(left, right, side, difference !== 'style', preferences.level));
        cell.dataset.tooltip = `${shownValue(left)} → ${shownValue(right)}`;
      } else {
        cell.textContent = withInvisibleShown(value);
        if (value.length > 8) cell.dataset.tooltip = cell.textContent;
      }
      return cell;
    });
  }

  /** The two values of a cell on one line; of ones too long for it, the part where they differ. */
  private cellTexts(step: Step, column: ComparedColumn, differ: boolean): [string, string] {
    const [left, right] = this.context.session.values(this.table, step, column);
    const both = this.layout === 'one';
    const widths = [textWidth(left), textWidth(right)];
    const width = both ? widths[0] + widths[1] : Math.max(...widths);
    if (!differ || width <= this.widest) return [oneLine(left), oneLine(right)];
    const near = aroundDifference(left, right, both ? 4 : 8);
    return [oneLine(near.left), oneLine(near.right)];
  }

  /** A pane of one row, with the columns in view made by `make`. */
  private cellBox(make: (column: ComparedColumn) => HTMLElement): HTMLElement {
    const [from, to] = this.window;
    const strip = el('div', { className: 'compare-strip' });
    const add = (i: number, before: number): void => {
      const column = this.columns[i];
      const cell = make(column);
      cell.style.width = `${this.starts[i + 1] - this.starts[i]}em`;
      if (before > 0) cell.style.marginInlineStart = `${before}em`;
      if (column.left < 0) cell.classList.add('column-added');
      if (column.right < 0) cell.classList.add('column-removed');
      if (i === 0 && this.pinned) cell.classList.add('pinned');
      strip.append(cell);
    };
    if (this.pinned && from > 0) add(0, 0);
    const drawnTo = this.pinned && from > 0 ? this.starts[1] : 0;
    for (let i = from; i < to; i++) add(i, i === from ? this.starts[from] - drawnTo : 0);
    return el('div', { className: 'compare-cells' }, [strip]);
  }

  private headRow(): HTMLElement {
    const number = (text: string): HTMLElement => el('span', { className: 'compare-number', text });
    const sign = (): HTMLElement => el('span', { className: 'compare-sign same' });
    const { front } = this.context.session;
    const cells =
      this.layout === 'side'
        ? [number(''), this.headCells('left'), sign(), number(''), this.headCells('right')]
        : this.layout === 'one'
          ? [number(t('compare.left')), number(t('compare.right')), sign(), this.headCells('both')]
          : [number(''), sign(), this.headCells(front)];
    return el('div', { className: 'compare-row head', attrs: { role: 'row' } }, cells);
  }

  private row(place: number): HTMLElement {
    const { session } = this.context;
    const shown = this.rows[place];
    if (typeof shown !== 'number') {
      return el('div', { className: 'compare-row folded', attrs: { role: 'row' } }, [
        foldButton(this.context, shown),
      ]);
    }
    const step = session.steps[shown];
    const kind = session.shownKind(step);
    const number = (side: CompareSide): HTMLElement => rowNumber(session.fileRow(step, side));
    const sign = stepSign(session, step);
    const { front } = session;
    const cells =
      this.layout === 'side'
        ? [number('left'), this.rowCells(step, 'left'), sign, number('right'), this.rowCells(step, 'right')]
        : this.layout === 'one'
          ? [number('left'), number('right'), sign, this.rowCells(step, 'both')]
          : [number(front), sign, this.rowCells(step, front)];
    const row = el('div', { className: `compare-row ${kind}`, attrs: { role: 'row' } }, cells);
    if (kind !== 'same') row.dataset.at = String(shown);
    row.classList.toggle('at', shown === session.at);
    return row;
  }

  // ----- Placing -----

  private get paneWidth(): number {
    const numbers = this.layout === 'flip' ? 1 : 2;
    const sides = this.element.clientWidth - (numbers * this.numberWidth + 2) * this.em;
    return Math.max(this.em, this.layout === 'side' ? sides / 2 : sides);
  }

  /** The height of all rows, and how many pixels of it one pixel of scrolling stands for. */
  private get fullHeight(): number {
    return (this.rows.length + 1) * this.rowHeight;
  }

  private get ratio(): number {
    const view = this.element.clientHeight;
    return this.fullHeight > MAX_TRACK ? (this.fullHeight - view) / (MAX_TRACK - view) : 1;
  }

  resize(): void {
    const { element, track, layer } = this;
    const style = getComputedStyle(element);
    this.em = parseFloat(style.fontSize) || 12;
    this.rowHeight = Math.round(this.em * 2);
    layer.style.setProperty('--row-height', `${this.rowHeight}px`);
    const width = element.clientWidth;
    const total = this.starts[this.columns.length] * this.em;
    layer.style.width = `${width}px`;
    track.style.width = `${width + Math.max(0, total - this.paneWidth)}px`;
    track.style.height = `${Math.min(MAX_TRACK, this.fullHeight)}px`;
    this.redraw();
  }

  private redraw(): void {
    for (const row of this.drawn.values()) row.remove();
    this.drawn.clear();
    this.head?.remove();
    this.head = null;
    this.window = [0, 0];
    this.paint();
  }

  /** Whether the columns in view are drawn; else draws all rows again with them. */
  private fitWindow(): void {
    const { em, starts, columns } = this;
    const from = this.element.scrollLeft / em;
    const to = from + this.paneWidth / em;
    const [first, last] = this.window;
    const covers =
      last > 0 && (first === 0 || starts[first] <= from) && (last === columns.length || starts[last] >= to);
    if (covers) return;
    const spare = SPARE_WIDTH / em;
    let start = 0;
    while (start < columns.length - 1 && starts[start + 1] < from - spare) start++;
    let end = start + 1;
    while (end < columns.length && starts[end] < to + spare) end++;
    this.window = [start, Math.min(end, columns.length)];
    for (const row of this.drawn.values()) row.remove();
    this.drawn.clear();
    this.head?.remove();
    this.head = this.headRow();
    this.layer.prepend(this.head);
  }

  private paint(): void {
    const { element, rowHeight, drawn, ratio } = this;
    if (element.scrollLeft !== this.shift) {
      this.shift = element.scrollLeft;
      this.layer.style.setProperty('--shift', `${-this.shift}px`);
    }
    const end = this.starts[this.columns.length] * this.em;
    element.classList.toggle('more', this.shift + this.paneWidth < end - 1);
    this.fitWindow();
    const top = element.scrollTop * ratio;
    // A test page has no height: draw as many rows as a small window shows.
    const view = element.clientHeight || 600;
    const first = Math.max(0, Math.floor(top / rowHeight) - SPARE_ROWS);
    const last = Math.min(this.rows.length, Math.ceil((top + view) / rowHeight) + SPARE_ROWS);
    for (const [place, row] of drawn) {
      if (place < first || place >= last) {
        row.remove();
        drawn.delete(place);
      }
    }
    for (let place = first; place < last; place++) {
      let row = drawn.get(place);
      const isNew = !row;
      if (!row) {
        row = this.row(place);
        drawn.set(place, row);
        this.layer.append(row);
      }
      if (isNew || ratio !== 1) {
        row.style.top = `${(place + 1) * rowHeight + (element.scrollTop - top)}px`;
      }
    }
  }

  // ----- Moving -----

  get scroll(): { top: number; left: number } {
    return { top: this.element.scrollTop, left: this.element.scrollLeft };
  }

  set scroll({ top, left }: { top: number; left: number }) {
    this.element.scrollTop = top;
    this.element.scrollLeft = left;
    this.paint();
  }

  goTo(at: number): void {
    const place = this.rows.indexOf(at);
    if (place < 0) return;
    const { element, rowHeight } = this;
    const middle = (place + 1) * rowHeight - element.clientHeight / 2;
    element.scrollTop = Math.max(0, middle / this.ratio);
    this.revealChange(this.context.session.steps[at]);
    this.redraw();
  }

  /** Move sideways until the first changed cell of the row is in view, of a finding in focus its own. */
  private revealChange(step: Step): void {
    const { session } = this.context;
    if (step.left < 0 || step.right < 0) return;
    const [first] = session.changedCells(this.table, step);
    if (first) this.showColumn(first.column);
  }

  /** Move sideways until `column` is in view. */
  showColumn(column: ComparedColumn): void {
    const changed = this.columns.indexOf(column);
    if (changed < 0) return;
    const { element, em, starts } = this;
    const from = (starts[changed] - (this.pinned && changed > 0 ? starts[1] : 0)) * em;
    const to = starts[changed + 1] * em;
    if (from < element.scrollLeft) element.scrollLeft = Math.max(0, from - em);
    else if (to > element.scrollLeft + this.paneWidth) {
      // Of a column wider than the view, its start.
      element.scrollLeft = Math.min(from, to - this.paneWidth + em);
    }
  }
}
