// SPDX-License-Identifier: MIT
/**
 * Building and painting the header, corner, and data cells of the rendered
 * window — values as text, never HTML — plus the formula-reference overlay
 * and the header filter buttons.
 *
 * A collaborator of the grid (see `./core.ts`): it owns no state of its own
 * beyond what is declared here, and reaches shared grid state through
 * `this.core`.
 */
import { headingWithButtons } from '../../app/state/heading-row';
import { fieldAlign, headingAlign } from '../../app/table-view';
import { isCsv, isWorkbook } from '../../core/editor-document';
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  ChevronDown,
  Ellipsis,
  EllipsisVertical,
  ListFilter,
  Plus,
} from 'lucide';
import type { CommandId } from '../../app/commands';
import type { Tab } from '../../app/state';
import { goalAt } from '../../app/state/links';
import { mergesOf } from '../../app/state/merged-cells';
import { shownLook, shownValue } from '../../app/state/shown-look';
import { t } from '../../app/i18n';
import { isCoarsePointer } from '../../app/phone-layout';
import type { MergedRange } from '../../core/workbook/merged-cells';
import { shownTarget } from '../../core/link-target';
import { drawnByCode } from '../../core/workbook/cell/number-format';
import type { NumberFormat } from '../../core/workbook/cell/style';
import { isKeptValue } from '../../core/workbook/entered-input';
import { runsForText, type TextRun } from '../../core/workbook/rich-text';
import { columnLabel, type FormulaRefRange } from '../../core/formula';
import { cellTypeWords } from '../cell/type-icons';
import { el } from '../dom';
import type { FormulaLivePreview } from '../formula-bar';
import { createIcon } from '../icon';
import {
  clampFormulaRefs,
  matchFormulaRefSpan,
  formulaRefsExceedViewport,
  type ClampedFormulaRef,
} from './formula-ref-overlay';
import { fillerNode, paintAlign, paintCellStyle, paintCsvCell } from './cell-paint';
import { spanOf } from './cell-span';
import { setCellWidth } from './narrow-columns';
import { columnTooltip } from './head-types';
import { markGroups } from './group-marks';
import { markHiddenBeside } from './hidden-marks';
import { richTextNodes } from '../rich-text-render';
import { matchesInValue } from '../../core/search';
import { markedText, rangesInShown } from '../find/marks';
import type { GridCore, RenderWindow } from './core';
import { paintCellType, TYPE_COLORS } from './type-marks';
import { partButton } from '../components/button';
import { setTooltip, tooltipAttrs } from '../tooltip';

/** The tooltip of each header boundary's + (see `CellBuilder.insertButton`). */
const INSERT_BUTTON_LABELS = {
  'sheet.insertRowAbove': 'grid.insertRowAboveButton',
  'sheet.insertRowBelow': 'grid.insertRowBelowButton',
  'sheet.insertColLeft': 'grid.insertColLeftButton',
  'sheet.insertColRight': 'grid.insertColRightButton',
} satisfies Partial<Record<CommandId, string>>;

/** The button of a heading that says nothing yet: it shows while its cell is pointed at or selected. */
const QUIET = 'quiet';

export class CellBuilder {
  constructor(private readonly core: GridCore) {}

  /**
   * Build one column-header cell (letter label, optional filter button, and
   * resize handle). Shared by the windowed header loop and the pinned first
   * column's header cell — the same cell markup either way, since only the
   * pinned copy's positioning (see `.colpin`) differs.
   */
  buildColumnHeaderCell(tab: Tab, c: number, pinned: boolean): HTMLElement {
    const doc = tab.doc;
    const filter = doc.filter;
    const head = el('div', {
      className: `vcell vhead${pinned ? ' pinned' : ''}`,
      text: columnLabel(c),
      attrs: {
        role: 'columnheader',
        'data-colhead': String(c),
        'aria-colindex': String(c + 2),
        ...tooltipAttrs(columnTooltip(c, pinned)),
      },
    });
    this.setWidth(tab, head, c);
    // Active filter: every column of the filtered range gets a keyboard-
    // accessible filter button in its header; columns that carry criteria
    // show it filled. The button dispatches the same shared filter command
    // as the menu and context menu.
    // With a header row, the buttons sit in the header row's own cells
    // instead (see `headerFilterButton`).
    if (filter && !filter.headerRow && c >= filter.left && c <= filter.right) {
      const filtered = filter.columns.some((column) => column.col === c);
      const key = filtered ? 'grid.filterButtonActive' : 'grid.filterButton';
      const filterButton = partButton('filter-indicator', {
        className: `${filtered ? ' active' : ''}`,
        text: '▼',
        attrs: {
          'data-colfilter': String(c),
          'aria-label': t(key, { letter: columnLabel(c) }),
          'data-tooltip': t(key, { letter: columnLabel(c) }),
        },
      });
      filterButton.addEventListener('mousedown', (event) => event.stopPropagation());
      filterButton.addEventListener('click', (event) => {
        event.stopPropagation();
        void this.core.commands.filterDialog(tab, c);
      });
      head.append(filterButton);
    }
    this.appendHeaderTools(tab, head, 'col', c);
    // Draggable boundary to resize; double-click auto-fits to visible content.
    const handle = el('div', {
      className: 'col-resize-handle',
      attrs: { 'data-colresize': String(c), 'aria-hidden': 'true', 'data-tooltip': t('grid.resizeTitle') },
    });
    head.append(handle);
    return head;
  }

  /**
   * The row/column header's hover tools: a grip to drag the row/column (or
   * the selected rows/columns it belongs to) somewhere else, and a small +
   * on each of its two boundaries that inserts one row there (above or
   * below) or one column (left or right). CSS shows them only while a mouse
   * hovers the header: a column's grip (one row of dots) along the middle
   * of its top edge, a row's along its left edge, and each + on the outer
   * corner of the boundary it inserts at, clear of the label and of the
   * column resize strip. The same actions stay reachable from the menus and the
   * context menu. The grip is offered only where a move is possible: an RSF
   * worksheet (moving is a structural edit a byte-preserving CSV cannot
   * represent), and for rows not while a sort reorders what is shown. A
   * locked worksheet gets neither tool.
   */
  private appendHeaderTools(tab: Tab, head: HTMLElement, axis: 'row' | 'col', index: number): void {
    const doc = tab.doc;
    markGroups(this.core, tab, head, axis, index);
    const gapBefore = markHiddenBeside(this.core, tab, head, axis, index);
    if (isWorkbook(doc) && doc.activeSheet.locked) {
      return;
    }
    if (isWorkbook(doc) && (axis === 'col' || doc.sort === null)) {
      const grip = el('span', {
        className: 'head-grip',
        attrs: {
          'data-axismove': axis,
          'aria-hidden': 'true',
          'data-tooltip': t(axis === 'row' ? 'grid.moveRowGrip' : 'grid.moveColGrip'),
        },
      });
      grip.append(createIcon(axis === 'row' ? EllipsisVertical : Ellipsis, '', 12));
      head.append(grip);
    }
    // Before hidden rows or columns, "above" or "left" would not say which side of them is meant.
    if (!gapBefore) {
      head.append(this.insertButton(axis, index, 'before'));
    }
    head.append(this.insertButton(axis, index, 'after'));
  }

  /** The + on a header's leading (`before`: top/left) or trailing (`after`: bottom/right) boundary. */
  private insertButton(axis: 'row' | 'col', index: number, side: 'before' | 'after'): HTMLButtonElement {
    const command: keyof typeof INSERT_BUTTON_LABELS =
      axis === 'row'
        ? side === 'before'
          ? 'sheet.insertRowAbove'
          : 'sheet.insertRowBelow'
        : side === 'before'
          ? 'sheet.insertColLeft'
          : 'sheet.insertColRight';
    const label = t(INSERT_BUTTON_LABELS[command]);
    const insert = partButton('head-insert', {
      className: `head-insert-${side}`,
      attrs: { tabindex: '-1', 'aria-label': label, 'data-tooltip': label },
    });
    insert.append(createIcon(Plus, '', 12));
    insert.addEventListener('mousedown', (event) => {
      event.stopPropagation();
      event.preventDefault();
    });
    insert.addEventListener('click', (event) => {
      event.stopPropagation();
      const current = this.core.state.activeTab;
      if (!current) {
        return;
      }
      this.core.editing.commitEditor();
      if (axis === 'row') {
        this.core.pointer.selectRows(current, index, index);
      } else {
        this.core.pointer.selectCols(current, index, index);
      }
      this.core.editing.focusGrid();
      void this.core.commands.run(command);
    });
    return insert;
  }

  /**
   * Build the interactive top-left corner Select All Cells control. It shows
   * no visible text by design (like conventional spreadsheet corner cells);
   * its purpose is conveyed by the localized accessible name and tooltip, and
   * its pressed state mirrors the whole-sheet selection.
   */
  buildCorner(tab: Tab): HTMLElement {
    const corner = partButton('vcell', {
      className: 'vhead vcorner',
      attrs: { 'aria-label': t('grid.selectAllCorner'), 'data-tooltip': t('grid.selectAllCorner') },
    });
    corner.style.width = `${this.core.metrics.headW(tab)}px`;
    // Enter/Space activate natively; a pointer tap does the same. Focus the
    // grid afterward so keyboard navigation and copy keep working.
    corner.addEventListener('click', () => {
      this.core.editing.focusGrid();
      void this.core.commands.run('edit.selectAll');
    });
    this.core.cornerButton = corner;
    this.syncCorner();
    return corner;
  }

  /** Reflect whole-sheet selection state onto the corner control for AT. */
  syncCorner(): void {
    const corner = this.core.cornerButton;
    if (!corner) {
      return;
    }
    corner.setAttribute('aria-pressed', this.core.element.classList.contains('sel-all') ? 'true' : 'false');
  }

  // ----- Formula-reference highlighting -----

  /**
   * Highlight the given referenced ranges while a formula is being edited
   * (formula bar or inline editor). The highlight is fully separate from the
   * ordinary selection/active-cell rendering: it uses its own `fref-*`
   * classes, cycling through four visually distinct color + border-pattern
   * pairs (solid/dashed/dotted/double — never color alone). Pass an empty
   * array to clear. Only the currently rendered (virtualized) cells are
   * touched; a floating status note appears when a referenced range extends
   * beyond the rendered viewport.
   */
  setFormulaRefs(refs: FormulaRefRange[]): void {
    if (refs.length === 0 && this.core.formulaRefs.length === 0) {
      return;
    }
    this.core.formulaRefs = refs;
    this.refreshFormulaRefs();
  }

  /**
   * Render the formula bar's in-progress raw text on the active cell,
   * ahead of the actual commit — mirrors how the grid's own inline editor
   * already shows uncommitted text live. Pass `null` to restore the cell's
   * committed value. Only repaints the previous and new preview cells (not
   * a full window repaint), and never touches a cell under an open inline
   * editor, which already renders its own live text.
   */
  setFormulaLivePreview(preview: FormulaLivePreview | null): void {
    const prev = this.core.formulaLivePreview;
    this.core.formulaLivePreview = preview;
    const tab = this.core.state.activeTab;
    if (!tab) return;
    for (const p of [prev, preview]) {
      if (!p) continue;
      if (this.core.editor && this.core.editor.row === p.row && this.core.editor.col === p.col) continue;
      const cell = this.core.pointer.cellAt(p.row, p.col);
      if (cell) this.paintCell(tab, cell, p.row, p.col);
    }
  }

  refreshFormulaRefs(): void {
    const tab = this.core.state.activeTab;
    const usable = tab !== null && tab.doc === this.core.lastDoc;
    const rows = usable ? tab.doc.rowCount : 0;
    const cols = usable ? tab.doc.columnCount : 0;
    const ranges = clampFormulaRefs(usable ? this.core.formulaRefs : [], rows, cols);
    for (const cell of this.core.canvas.querySelectorAll<HTMLElement>('[data-row][data-col]')) {
      const match = matchFormulaRefSpan(spanOf(cell), ranges);
      cell.classList.toggle('fref', match !== null);
      for (let k = 0; k < 4; k++) {
        cell.classList.toggle(`fref-${k}`, match !== null && match.idx === k);
      }
      cell.classList.toggle('fref-top', match?.top ?? false);
      cell.classList.toggle('fref-bottom', match?.bottom ?? false);
      cell.classList.toggle('fref-left', match?.left ?? false);
      cell.classList.toggle('fref-right', match?.right ?? false);
    }
    this.updateRefIndicator(tab, ranges);
  }

  /** Show/hide the "reference extends beyond the visible area" status note. */
  private updateRefIndicator(tab: Tab | null, ranges: ClampedFormulaRef[]): void {
    const win = this.core.window;
    let clipped = false;
    if (tab && win && ranges.length > 0) {
      // The window's slots already start past the pinned rows; while it sits
      // right below them, the pinned rows extend the visible band to the top.
      const base = this.core.metrics.scrollRowBase(tab);
      clipped = formulaRefsExceedViewport(ranges, {
        firstRow: win.rowStart === base ? 0 : win.rowStart,
        lastRow: win.rowEnd - 1,
        colStart: win.colStart,
        colEnd: win.colEnd,
      });
    }
    if (!clipped) {
      this.core.refIndicator.hidden = true;
      return;
    }
    this.core.refIndicator.textContent = t('grid.refsBeyond');
    const rect = this.core.element.getBoundingClientRect();
    this.core.refIndicator.style.left = `${rect.left + 8}px`;
    this.core.refIndicator.style.top = `${Math.max(0, rect.bottom - 34)}px`;
    this.core.refIndicator.hidden = false;
  }

  buildRowCells(tab: Tab, rowEl: HTMLElement, row: number, win: RenderWindow, pinned: boolean): void {
    const doc = tab.doc;
    const head = el('div', {
      className: `vcell vrowhead${pinned ? ' pinned' : ''}`,
      text: String(row + 1),
      attrs: { role: 'rowheader', 'data-rowhead': String(row), 'aria-colindex': '1' },
    });
    if (pinned) {
      setTooltip(head, t('grid.stickyRowTitle', { n: row + 1 }));
    }
    head.style.width = `${this.core.metrics.headW(tab)}px`;
    this.appendHeaderTools(tab, head, 'row', row);
    // An RSF sheet of cells: the bottom edge drags to set the row's height.
    if (isWorkbook(doc) && doc.activeSheet.kind === 'grid' && doc.activeSheet.paper === undefined) {
      head.append(
        el('div', {
          className: 'row-resize-handle',
          attrs: {
            'data-rowresize': String(row),
            'aria-hidden': 'true',
            'data-tooltip': t('grid.rowResizeTitle'),
          },
        }),
      );
    }
    rowEl.append(head);
    const fieldCount = doc.fieldCount(row);
    const frozenCols = this.core.metrics.frozenColCount(tab);
    const merges = mergesOf(tab);
    const build = (c: number): HTMLElement =>
      merges.at(row, c) ? this.buildUnderMerge(tab, c) : this.buildDataCell(tab, row, c, fieldCount);
    this.appendPinned(tab, rowEl, frozenCols, build);
    const originX = this.core.metrics.colOffset(tab, this.core.metrics.scrollColBase(tab));
    const spacer = el('div', { className: 'vspacer', attrs: { 'aria-hidden': 'true' } });
    spacer.style.width = `${this.core.metrics.colOffset(tab, win.colStart) - originX}px`;
    rowEl.append(spacer);
    rowEl.append(...this.core.metrics.shownCols(tab, win.colStart, win.colEnd).map(build));
    this.appendTextFromOutside(tab, rowEl, row);
  }

  /** The text of cells out of sight that reaches the window over blank cells. */
  private appendTextFromOutside(tab: Tab, rowEl: HTMLElement, row: number): void {
    this.core.text.appendFromOutside(tab, rowEl, row, (col) =>
      this.buildDataCell(tab, row, col, tab.doc.fieldCount(row)),
    );
  }

  /** Append the cells `build` makes for the pinned columns, each stuck right of the row numbers and of the ones before it. */
  appendPinned(tab: Tab, rowEl: HTMLElement, frozenCols: number, build: (c: number) => HTMLElement): void {
    const { metrics } = this.core;
    const cells = metrics.shownCols(tab, 0, frozenCols).map((c) => {
      const cell = build(c);
      cell.classList.add('colpin');
      cell.style.left = `${metrics.headW(tab) + metrics.colOffset(tab, c)}px`;
      return cell;
    });
    cells[cells.length - 1]?.classList.add('colpin-edge');
    rowEl.append(...cells);
  }

  private setWidth(tab: Tab, cell: HTMLElement, col: number): void {
    const { metrics } = this.core;
    setCellWidth(cell, metrics.colWidth(tab, col), metrics.zoomOf(tab));
  }

  /** The place a merged block takes in one row and column: invisible, under the block's own cell (`merge-layer.ts`). */
  private buildUnderMerge(tab: Tab, c: number): HTMLElement {
    const place = el('div', { className: 'vcell under-merge', attrs: { 'aria-hidden': 'true' } });
    this.setWidth(tab, place, c);
    return place;
  }

  /** The cell of a merged block, painted as its first cell; `merge-layer.ts` places it. */
  buildMergedCell(tab: Tab, { top, left, bottom, right }: MergedRange): HTMLElement {
    const cell = el('div', {
      className: 'vcell merged',
      attrs: {
        role: 'gridcell',
        'data-row': String(top),
        'data-col': String(left),
        'data-bottom': String(bottom),
        'data-right': String(right),
        'aria-colindex': String(left + 2),
        'aria-rowspan': String(bottom - top + 1),
        'aria-colspan': String(right - left + 1),
      },
    });
    this.paintCell(tab, cell, top, left);
    return cell;
  }

  /** Build one data cell (or a void placeholder past the row's field count). */
  private buildDataCell(tab: Tab, row: number, c: number, fieldCount: number): HTMLElement {
    if (c >= fieldCount) {
      const voidCell = el('div', { className: 'vcell void', attrs: { 'aria-hidden': 'true' } });
      this.setWidth(tab, voidCell, c);
      return voidCell;
    }
    const cell = el('div', {
      className: 'vcell',
      attrs: {
        role: 'gridcell',
        'data-row': String(row),
        'data-col': String(c),
        'aria-colindex': String(c + 2),
      },
    });
    this.setWidth(tab, cell, c);
    this.paintCell(tab, cell, row, c);
    return cell;
  }

  private paintCell(tab: Tab, cell: HTMLElement, row: number, col: number): void {
    const doc = tab.doc;
    const preview = this.core.formulaLivePreview;
    const value =
      preview && preview.row === row && preview.col === col ? preview.value : shownValue(doc, row, col);
    const button = this.headerFilterButton(tab, row, col);
    const look = shownLook(this.core.state, tab);
    const style = look(row, col);
    const rich = this.richRuns(tab, row, col, value);
    const nodes = rich
      ? null
      : (this.findMarks(tab, row, col, value) ?? fillerNodes(tab, row, col, value, style?.numberFormat));
    cell.classList.toggle('rich-text', rich !== null);
    if (rich) {
      // Rich text: one span per formatted part (text only, never HTML).
      const spans = richTextNodes(rich, style, style?.ruleTextColor);
      // One wrapper, so a wrapped row's flex cell lays the parts out as one
      // run of text rather than as side-by-side flex items.
      const body = el('span', { className: 'rich-text-body' }, spans);
      cell.replaceChildren(body, ...(button ? [button] : []));
    } else {
      this.setPlainContent(cell, value, nodes, button);
    }
    cell.classList.toggle('has-filter-button', button !== null && !button.classList.contains(QUIET));
    const mark = this.core.cellMarker?.(row, col) ?? null;
    cell.classList.toggle('diff-value', mark === 'value');
    cell.classList.toggle('diff-format', mark === 'format');
    // The button of a heading is where its words are not, and at the left on a touch screen in any
    // case: the grip of the selection is at the right there (`./selection-grip.ts`).
    const placeButton = (align: string): void => {
      cell.classList.toggle('button-at-start', button !== null && (align === 'right' || isCoarsePointer()));
    };
    if (isCsv(doc)) {
      // A heading sits where most of the values below it do.
      const { heading } = this.core;
      const align = heading?.row === row ? headingAlign(heading.kinds[col]) : fieldAlign(value);
      paintAlign(cell, align);
      placeButton(align);
      paintCsvCell(cell, tab, doc, row, col);
    } else {
      placeButton('left');
      const formula = doc.isFormulaCell(row, col) && !isKeptValue(doc.getValue(row, col));
      cell.classList.toggle('formula', formula);
      const isError = formula && doc.evaluateCell(row, col).type === 'error';
      cell.classList.toggle('cell-error', isError);
      const comment = doc.getComment(row, col);
      cell.classList.toggle('cell-comment', comment !== null);
      // Tooltip shows the underlying formula expression and/or the comment
      // text, whichever apply; cleared when neither does.
      const titleParts: string[] = [];
      // Labelled, so the tooltip also says what the green text and the corner marks mean.
      if (formula) {
        titleParts.push(t('grid.formulaTitle', { formula: doc.getValue(row, col) }));
      }
      if (comment !== null) {
        titleParts.push(t('grid.commentTitle', { comment }));
      }
      const link = goalAt(tab, row, col);
      if (link) {
        // Where it leads as well as its note, which can say anything.
        titleParts.push(
          ...(link.tip ? [link.tip] : []),
          t('grid.linkTitle', { target: shownTarget(link.target) }),
        );
      }
      const edges = this.core.metrics.edgesOf(tab, spanOf(cell));
      this.core.joints.note(row, col, paintCellStyle(cell, doc, row, col, edges, look));
      const looksLike = paintCellType(cell, doc, row, col, this.core.element.classList.contains(TYPE_COLORS));
      if (looksLike) {
        titleParts.push(t('grid.looksOtherwiseTitle', cellTypeWords(looksLike)));
      }
      const whole = this.core.text.lay(tab, cell, row, col, value);
      if (whole !== null) {
        titleParts.push(t('grid.wholeNumberTitle', { value: whole }));
      }
      setTooltip(cell, titleParts.join('\n'));
      if (rich) {
        // Each part carries its own lines; cell-wide ones could not be
        // switched off for a plain part.
        cell.classList.remove('cell-underline', 'cell-double', 'cell-strike');
      }
    }
  }

  /**
   * A plain cell's content: its text, or the `nodes` it is split into around
   * find marks or its number format's filler. A header-row filter cell keeps its text node first, then its button,
   * so caret hit-testing keeps working.
   */
  private setPlainContent(
    cell: HTMLElement,
    value: string,
    nodes: Node[] | null,
    button: HTMLButtonElement | null,
  ): void {
    if (button) {
      cell.replaceChildren(...(nodes ?? [value]), button);
      return;
    }
    if (nodes) {
      cell.replaceChildren(...nodes);
    } else if (cell.textContent !== value || cell.childElementCount > 0) {
      cell.textContent = value;
    }
  }

  /**
   * The find highlight for a plain cell's text, or null when nothing to paint.
   * Only the cell's input is searched, so a cell that shows something else (a
   * formula's result, a number format) is not marked; gaps its number format
   * leaves beside the text do not count.
   */
  private findMarks(tab: Tab, row: number, col: number, shown: string): Node[] | null {
    const highlight = this.core.findHighlight;
    const input = highlight ? tab.doc.getValue(row, col) : '';
    if (!highlight || input.trim() !== shown.trim()) {
      return null;
    }
    const matches = highlight.found
      ? rangesInShown(highlight.found(row, col), input, shown)
      : matchesInValue(shown, highlight.query);
    if (matches.length === 0) {
      return null;
    }
    const current = highlight.current;
    const emphasized = current !== null && current.row === row && current.col === col;
    return markedText(shown, matches, () => emphasized);
  }

  /**
   * The rich-text runs to paint for a cell, or null for plain text: only on
   * a grid worksheet, only while the runs still spell out the cell's input,
   * and only when the cell shows that input as-is, but for gaps its number
   * format leaves beside it (not a formula result or a number format's
   * rendering, and not a live formula preview).
   */
  private richRuns(tab: Tab, row: number, col: number, shown: string): readonly TextRun[] | null {
    const doc = tab.doc;
    if (!isWorkbook(doc) || doc.activeSheet.kind !== 'grid') {
      return null;
    }
    const { runs, script } = doc.getStyle(row, col) ?? {};
    const input = runs ? doc.getValue(row, col) : '';
    const parts = runs && input.trim() === shown.trim() ? runsForText(runs, input) : null;
    // A whole text that is raised or lowered is drawn as one such part.
    return parts ?? (script && script !== 'baseline' && shown !== '' ? [{ text: shown }] : null);
  }

  /**
   * The filter button of a header-row cell of the active filter range, or
   * null for any other cell. Shows whether the column narrows the rows
   * (filled) and whether the rows are ordered by it (an arrow); opens the
   * column menu (see `src/ui/column-menu.ts`). Without a filter, a heading of
   * a file without formats has one, too, which shows while the cell is pointed
   * at or selected.
   */
  private headerFilterButton(tab: Tab, row: number, col: number): HTMLButtonElement | null {
    const doc = tab.doc;
    if (!this.hasColumnMenu(tab, row, col)) {
      return null;
    }
    const { filter, sort } = doc;
    const key = sort && sort.keys[0]?.col === col ? sort.keys[0] : null;
    const filtered = filter?.columns.some((column) => column.col === col) ?? false;
    const isQuiet = filter === null && key === null;
    const letter = columnLabel(col);
    const parts = [t('grid.headerFilterButton', { letter })];
    if (filtered) {
      parts.push(t('grid.headerFilterFiltered'));
    }
    if (key) {
      parts.push(t(key.ascending ? 'grid.headerFilterSortedAsc' : 'grid.headerFilterSortedDesc'));
    }
    const label = parts.join(' ');
    const button = partButton('header-filter-button', {
      className: `${filtered ? ' filtered' : ''}${key ? ' sorted' : ''}${isQuiet ? ` ${QUIET}` : ''}`,
      attrs: {
        tabindex: '-1',
        'data-headerfilter': String(col),
        'aria-label': label,
        'aria-haspopup': 'dialog',
        'data-tooltip': label,
      },
    });
    if (filtered) {
      button.append(createIcon(ListFilter, 'header-filter-icon', 12));
    }
    if (key) {
      button.append(
        createIcon(key.ascending ? ArrowUpNarrowWide : ArrowDownWideNarrow, 'header-filter-icon', 12),
      );
    }
    if (!filtered && !key) {
      button.append(createIcon(ChevronDown, 'header-filter-icon', 12));
    }
    // Keep a press from starting a selection drag or opening the editor.
    button.addEventListener('mousedown', (event) => event.stopPropagation());
    button.addEventListener('dblclick', (event) => event.stopPropagation());
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      this.openColumnMenu(tab, col, button);
    });
    return button;
  }

  /** Whether a cell opens the menu of its column: a heading of the active filter, or without one, of the table. */
  hasColumnMenu(tab: Tab, row: number, col: number): boolean {
    return tab.doc.filter === null
      ? row === headingWithButtons(tab.doc)?.row && tab.doc.getValue(row, col) !== ''
      : this.isHeaderFilterCell(tab, row, col);
  }

  /**
   * True for a header-row cell of the active filter range whose column holds
   * a value (it carries a filter button). An empty column gets no button
   * until something is typed into it.
   */
  private isHeaderFilterCell(tab: Tab, row: number, col: number): boolean {
    const doc = tab.doc;
    const filter = doc.filter;
    if (
      filter === null ||
      !filter.headerRow ||
      row !== filter.top ||
      col < filter.left ||
      col > filter.right
    ) {
      return false;
    }
    // Memoized per document revision: an empty column would otherwise be
    // scanned top to bottom on every render.
    const revision = doc.revisionCounter;
    let cache = this.filledColumns;
    if (!cache || cache.doc !== doc || cache.revision !== revision || cache.filter !== filter) {
      cache = { doc, revision, filter, cols: new Map() };
      this.filledColumns = cache;
    }
    let filled = cache.cols.get(col);
    if (filled === undefined) {
      filled = false;
      for (let r = filter.top; r <= filter.bottom && !filled; r++) {
        filled = doc.getValue(r, col) !== '';
      }
      cache.cols.set(col, filled);
    }
    return filled;
  }

  /** Which filter-range columns hold a value, for {@link isHeaderFilterCell}. */
  private filledColumns: {
    doc: object;
    revision: number;
    filter: object;
    cols: Map<number, boolean>;
  } | null = null;

  /** Open the column menu for `col` below `anchor`, then return focus to the grid. */
  openColumnMenu(tab: Tab, col: number, anchor: HTMLElement | null): void {
    const r = anchor?.getBoundingClientRect();
    const rect = r ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null;
    void this.core.commands.columnMenu(tab, col, rect).finally(() => {
      if (this.core.state.activeTab === tab) {
        this.core.editing.focusGrid();
      }
    });
  }

  private repaintCell(tab: Tab, cell: HTMLElement): void {
    const row = Number(cell.dataset.row);
    const col = Number(cell.dataset.col);
    if (this.core.editor?.row !== row || this.core.editor.col !== col) {
      this.paintCell(tab, cell, row, col); // never the cell under an open inline editor
    }
  }

  /** Repaint the cells of `cols` (null: all) in a rendered row, and the text that reaches it from out of sight. */
  paintRowCells(tab: Tab, rowEl: HTMLElement, cols: ReadonlySet<number> | null): void {
    for (const cell of rowEl.querySelectorAll<HTMLElement>('[data-row][data-col]')) {
      if (cols === null || cols.has(Number(cell.dataset.col))) {
        this.repaintCell(tab, cell);
      }
    }
    this.appendTextFromOutside(tab, rowEl, Number(rowEl.dataset.row));
  }

  /** Repaint the currently rendered cells in place (values/classes only). */
  paintWindowCells(tab: Tab): void {
    const cells = this.core.canvas.querySelectorAll<HTMLElement>('[data-row][data-col]');
    for (const cell of cells) {
      this.repaintCell(tab, cell);
    }
    for (const rowEl of this.core.canvas.querySelectorAll<HTMLElement>(
      '[role="row"][data-row]:not(.merge-row)',
    )) {
      this.appendTextFromOutside(tab, rowEl, Number(rowEl.dataset.row));
    }
  }
}

/** The parts of a text its number format fills the cell between (`_ "¥"* #,##0_ `), or null for one text. */
function fillerNodes(
  { doc }: Tab,
  row: number,
  col: number,
  shown: string,
  format: NumberFormat | undefined,
): Node[] | null {
  if (!isWorkbook(doc) || format?.code === undefined) {
    return null;
  }
  const drawn = drawnByCode(doc.evaluateCell(row, col), format);
  return drawn?.fill && drawn.text === shown ? [fillerNode(drawn, drawn.fill)] : null;
}
