// SPDX-License-Identifier: MIT
import { isCsv, isWorkbook } from '../../core/editor-document';
import type { LosslessDocument } from '../../core/csv/lossless-document';
import type { RsfDocument } from '../../core/rsf/document';
import { Info, Lock, Maximize, Minimize, Minus, PencilLine, Plus, TriangleAlert } from 'lucide';
import type { AppState, Tab } from '../../app/state';
import { figureReader } from '../../app/state/cell-text';
import { isOneCell } from '../../app/state/merged-cells';
import type { CommandId } from '../../app/commands';
import { t } from '../../app/i18n';
import { SHEET_ZOOM_LEVELS } from '../../app/settings';
import { SAVED_NOTE_MS } from '../../app/state/saved-edits';
import { isJsonFormat, tableFormatOf } from '../../app/table-format';
import {
  getStatusAggregate,
  getStatusItemOrder,
  getStatusItemPlace,
  setStatusAggregate,
  type StatusItemId,
} from '../../app/prefs/status-bar';
import { forEachIndexSliced } from '../../core/scheduler';
import type { Indentation } from '../../core/source/indentation';
import type { CaretPosition } from '../../core/text-editing';
import {
  computeSelectionStats,
  SelectionStatsAccumulator,
  type SelectionStats,
  type StatsRange,
} from '../../core/stats';
import { el, clearChildren } from '../dom';
import { openAnchoredPopover } from '../anchored-popover';
import { ContextMenu } from '../context-menu';
import { LongPress } from '../grid/touch-gestures';
import { aggregatesFor, aggregateText, allFigures } from './figures';
import { detailTable, fileDetails, filteredRows } from './details';
import { editorSizeText, formatFileSize } from './format';
import {
  checkItem,
  csvFormatItem,
  editsItem,
  indentationItem,
  savedEditsItem,
  textFormatItem,
  undecodableNote,
  unsavedItem,
  type StatusBarCommands,
} from './items';
import { barButton, iconButton, textButton } from '../components/button';
import { tooltipAttrs } from '../tooltip';
import type { MenuChecks } from '../menu-bar/menus';
import { viewOptionsButton } from './view-options';

/**
 * Selections up to this many cells compute their statistics synchronously
 * (imperceptible cost); larger selections render immediately with a
 * "Calculating…" placeholder and fill the statistics in from a time-sliced
 * background scan, so selecting (or drag-extending) a huge range never blocks
 * the selection feedback itself.
 */
export const SYNC_STATS_CELL_LIMIT = 20_000;

/** Debounce before a background stats scan starts (drags cancel and restart it). */
export const STATS_DEBOUNCE_MS = 60;

/** The bar's three groups, left to right (design system D-55). */
interface Groups {
  /** The file: its format, its warnings, the filter and sort. */
  document: HTMLElement;
  /** The selection: one figure for a range, or a text sheet's caret. */
  selection: HTMLElement;
  /** Editing: protection, what a save rewrote, zoom, Details, full screen. */
  edit: HTMLElement;
}

/** An item the user can place, drawn this render (in the bar or not). */
interface Placed {
  id: StatusItemId;
  node: HTMLElement;
}

/**
 * The status bar: one line in three groups (design system D-55) — the file
 * (format, warnings, filter and sort), the selection (one figure for a
 * range, which a click changes, or a text sheet's caret), and editing
 * (protection, zoom, Details, full screen). What the file's tab says already,
 * its kind and that it has unsaved changes, is not said again (D-98). What
 * can be pressed is a chip or an icon. The bar never wraps: when it is too
 * narrow, items make way, from the right group first, and Details lists them.
 */
export class StatusBar {
  readonly element: HTMLElement;
  /** Generation token; bumping it cancels any in-flight background stats scan. */
  private statsToken = 0;
  /**
   * The caret of the Markdown/JSON/YAML/text worksheet editor on screen, or
   * null when none is. Set by the app shell; those worksheets
   * show a line/column instead of a figure for the selection.
   */
  editorCaret: (() => CaretPosition | null) | null = null;
  /** How the text in that editor is indented, or null when none shows its lines. */
  editorIndentation: (() => Indentation | null) | null = null;
  /**
   * Where that caret is in the structure of a JSON or YAML text (`DataPathBar`),
   * or null for another worksheet. The view keeps it up to date; the bar only
   * gives it a place, before the line and column.
   */
  editorPath: (() => HTMLElement | null) | null = null;
  /** Go to the next cell of a CSV file that has characters which cannot be read. Set by the app shell. */
  onNextUndecodable: (() => void) | null = null;
  /**
   * The line/column and the line and character counts while an editor
   * worksheet is active, updated in place as the caret moves.
   */
  private editorPosition: HTMLElement | null = null;
  private editorSize: HTMLElement | null = null;
  /** What the View menu shows as on, for the button that offers the same choices. Set by the app shell. */
  viewChecks: MenuChecks | null = null;
  /** The items that make way when the bar is too narrow, in the order they do. */
  private yielding: HTMLElement[] = [];
  /** The zoom and full-screen controls as last drawn, which Details offers once they make way. */
  private zoomNode: HTMLElement | null = null;
  private viewNode: HTMLElement | null = null;
  private fullscreenNode: HTMLElement | null = null;
  /** The selected cell, when it is set to show in the bar. */
  private cellNodes: HTMLElement[] = [];
  /** The icon that shows a text file's unsaved changes. */
  private unsavedNode: HTMLElement | null = null;
  /** For a moment, what a save rewrote. */
  private savedNode: HTMLElement | null = null;
  private savedTimer: ReturnType<typeof setTimeout> | undefined;
  /** Whether {@link fitSoon} has the bar measured shortly. */
  private fitting = false;
  /** A long press on the figure opened all of them: the click that follows it is not a step. */
  private readonly figurePress = new LongPress();
  private figureHeld = false;

  constructor(
    private readonly state: AppState,
    private readonly onShowProblems: () => void,
    private readonly onToggleProtect: () => void,
    private readonly commands: StatusBarCommands | null = null,
  ) {
    this.element = el('div', { className: 'status-bar' });
    this.element.addEventListener('contextmenu', (event) => {
      if (this.commands && !(event.target as Element).closest('select')) {
        event.preventDefault();
        this.openMenu(event.clientX, event.clientY);
      }
    });
    document.addEventListener('fullscreenchange', () => this.render());
    this.render();
  }

  /**
   * Fit the bar again whenever `box`, which holds the row the bar shares with
   * the worksheet tabs (foot-row.css), changes width. The bar's own width
   * follows what it says, so watching that would have each fit call for the
   * next.
   */
  followWidthOf(box: HTMLElement): void {
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => this.fit()).observe(box);
    }
  }

  render(): void {
    // Any rerender invalidates a scan targeting the previous selection/document.
    this.statsToken += 1;
    this.editorPosition = null;
    this.editorSize = null;
    this.unsavedNode = null;
    this.savedNode = null;
    clearTimeout(this.savedTimer);
    this.yielding = [];
    this.zoomNode = null;
    this.viewNode = null;
    this.fullscreenNode = null;
    this.cellNodes = [];
    clearChildren(this.element);
    const tab = this.state.activeTab;
    if (!tab) {
      // With no document open, full screen is all the bar has; the home screen shows the version.
      if (this.commands?.isEnabled('view.fullscreen')) {
        this.element.append(
          el('span', { className: 'status-group status-group-edit' }, [this.fullscreenButton()]),
        );
      }
      return;
    }
    const group = (name: keyof Groups): HTMLElement =>
      el('span', {
        className: `status-group status-group-${name}`,
        attrs: { role: 'group', 'aria-label': t(`status.group.${name}`) },
      });
    const groups: Groups = {
      document: group('document'),
      selection: group('selection'),
      edit: group('edit'),
    };
    const placed = isWorkbook(tab.doc)
      ? this.renderWorkbook(tab, tab.doc, groups)
      : this.renderCsv(tab, tab.doc, groups);
    this.renderEdit(tab, groups.edit);
    // From the right group first (design system D-55): full screen and zoom,
    // then the selected cell, then the file's items from the right end;
    // last, a text sheet's line and character counts and its unsaved changes,
    // and what a save rewrote, which a phone needs the room of.
    this.yielding = [
      ...[this.fullscreenNode, this.viewNode, this.zoomNode].filter((node) => node !== null),
      ...this.cellNodes,
      ...placed.reverse(),
      ...[this.editorSize, this.unsavedNode, this.savedNode].filter((node) => node !== null),
    ];
    const path = this.editorPosition ? (this.editorPath?.() ?? null) : null;
    this.element.append(groups.document, ...(path ? [path] : []), groups.selection, groups.edit);
    this.fitSoon();
  }

  /** {@link fit} once what is going on is through: an edit that moves the selection renders the bar twice. */
  private fitSoon(): void {
    if (!this.fitting) {
      this.fitting = true;
      queueMicrotask(() => {
        this.fitting = false;
        this.fit();
      });
    }
  }

  /**
   * Keep the bar to one line: put back what made way last time, then let
   * items make way, in order, until the rest fits. The bar has no layout
   * while it is not on screen, and then nothing makes way.
   */
  private fit(): void {
    for (const node of this.yielding) {
      node.classList.remove('status-made-way');
    }
    if (this.element.clientWidth === 0) {
      return;
    }
    for (const node of this.yielding) {
      if (this.element.scrollWidth <= this.element.clientWidth) {
        break;
      }
      // One the layout hides already (a phone's zoom) makes no room.
      if (node.getClientRects().length > 0) {
        node.classList.add('status-made-way');
      }
    }
  }

  /** Add item `id` to `into` when it is set to show in the bar. */
  private place(id: StatusItemId, node: HTMLElement, into: Placed[]): void {
    if (getStatusItemPlace(id) === 'bar') {
      into.push({ id, node });
    }
  }

  /** Append the placed items to `group` in the order View > Customize Status Bar… gives them; returns their nodes. */
  private arrange(placed: Placed[], group: HTMLElement): HTMLElement[] {
    const rank = rankOf(getStatusItemOrder());
    const nodes = [...placed].sort((a, b) => rank(a.id) - rank(b.id)).map((item) => item.node);
    group.append(...nodes);
    return nodes;
  }

  /** Workbook status: kind, format, counts, filter and sort, and the selection — or an editor worksheet's caret. */
  private renderWorkbook(tab: Tab, doc: RsfDocument, groups: Groups): HTMLElement[] {
    const placed: Placed[] = [];
    const textFile = tab.textFile;
    this.place(
      'kind',
      el('span', {
        className: 'doc-kind',
        text: t(`status.doc.${textFile?.kind ?? (tab.xlsx ? 'xlsx' : 'rsf')}`),
      }),
      placed,
    );
    if (textFile) {
      this.place('format', textFormatItem(tab, textFile, this.commands), placed);
    }
    if (tab.fileSize !== null) {
      this.place('size', el('span', { text: formatFileSize(tab.fileSize) }), placed);
    }
    const caret = doc.activeSheet.kind === 'grid' ? null : (this.editorCaret?.() ?? null);
    if (caret) {
      // An editor worksheet is a text document, not a grid: no rows ×
      // columns, formulas, filter or figure for a selection.
      const indentation = this.editorIndentation?.() ?? null;
      if (indentation) {
        this.place('indentation', indentationItem(indentation, this.commands), placed);
      }
      const nodes = this.arrange(placed, groups.document);
      if (textFile?.undecodable) {
        groups.document.append(undecodableNote());
      }
      const position = el('span', { className: 'status-editor-position' });
      const size = el('span', { className: 'status-editor-size' });
      const region = el('span', { className: 'status-selection', attrs: { role: 'status' } }, [
        position,
        size,
      ]);
      const inSelection: Placed[] = [];
      this.place('selection', region, inSelection);
      this.arrange(inSelection, groups.selection);
      this.editorPosition = position;
      this.editorSize = size;
      this.updateEditorCaret(caret);
      return nodes;
    }
    this.place(
      'gridSize',
      el('span', { text: t('status.gridSize', { rows: doc.rowCount, cols: doc.columnCount }) }),
      placed,
    );
    const formulas = doc.countFormulaCells();
    if (formulas > 0) {
      this.place('formulas', el('span', { text: t('status.formulas', { n: formulas }) }), placed);
    }
    this.placeSortFilter(tab, placed);
    this.placeCheck(placed);
    const nodes = this.arrange(placed, groups.document);
    this.appendSelection(tab, groups.selection);
    return nodes;
  }

  /** The filter (rows shown of all) and sort indicators, when either is on. */
  private placeSortFilter(tab: Tab, placed: Placed[]): void {
    const doc = tab.doc;
    // Active filter: visible-row / total-row count over the filtered range.
    const filtered = filteredRows(this.state, tab);
    if (filtered) {
      this.place(
        'filter',
        el('span', {
          className: 'status-filter',
          text: t('status.filtered', filtered),
          attrs: tooltipAttrs(t('status.filteredTitle')),
        }),
        placed,
      );
    }
    // Active sort: session-only view state, like the filter indicator above.
    if (doc.sort !== null) {
      this.place(
        'sort',
        el('span', {
          className: 'status-sort',
          text: t('status.sorted', { keys: doc.sort.keys.length }),
          attrs: tooltipAttrs(t('status.sortedTitle')),
        }),
        placed,
      );
    }
  }

  /** What opens Check File (design system D-111). */
  private placeCheck(placed: Placed[]): void {
    const node = checkItem(this.commands);
    if (node) {
      this.place('check', node, placed);
    }
  }

  /** CSV status: kind, the format chip, warnings, edits, filter and sort, engine, and the selection. */
  private renderCsv(tab: Tab, doc: LosslessDocument, groups: Groups): HTMLElement[] {
    const placed: Placed[] = [];
    const format = tableFormatOf(tab) ?? 'csv';
    this.place('kind', el('span', { className: 'doc-kind', text: t(`status.doc.${format}`) }), placed);
    this.place('format', csvFormatItem(tab, doc, isJsonFormat(format), this.commands), placed);
    this.place('size', el('span', { text: formatFileSize(doc.bytes.length) }), placed);
    if (doc.hasEdits) {
      this.place('edits', editsItem(doc, this.commands), placed);
    }
    this.placeSortFilter(tab, placed);
    if (!isJsonFormat(format)) {
      this.place(
        'engine',
        el('span', {
          className: 'engine-tag',
          text: t('status.engine', { engine: doc.engineName.toUpperCase() }),
          attrs: tooltipAttrs(t('status.engineTitle')),
        }),
        placed,
      );
    }
    this.placeCheck(placed);
    const nodes = this.arrange(placed, groups.document);
    // Warnings about the file stay in the bar whatever its width.
    if (doc.diagnostics.length > 0) {
      groups.document.append(
        barButton({
          label: t('status.problems', { n: doc.diagnostics.length }),
          icon: TriangleAlert,
          className: 'status-chip status-problems',
          onClick: this.onShowProblems,
        }),
      );
    }
    if (doc.hasUndecodableAnywhere()) {
      groups.document.append(undecodableNote(this.onNextUndecodable));
    }
    this.appendSelection(tab, groups.selection);
    return nodes;
  }

  /** Show where the editor's caret is (cheap: only the two segments change). */
  updateEditorCaret(caret: CaretPosition): void {
    if (!this.editorPosition || !this.editorSize) {
      return;
    }
    this.editorPosition.textContent =
      caret.cursors > 1
        ? t('status.cursors', { n: caret.cursors.toLocaleString('en-US') })
        : t('status.editorCaret', { line: caret.line, col: caret.col });
    this.editorSize.textContent = editorSizeText(caret);
    this.fitSoon();
  }

  /**
   * The editing group: protection, zoom, Details and full screen. The zoom
   * and full screen make way first when the bar is too narrow; Details then
   * offers them.
   */
  private renderEdit(tab: Tab, group: HTMLElement): void {
    group.append(this.protection(tab));
    if (tab.doc.isDirty) {
      this.unsavedNode = unsavedItem(this.commands);
      group.append(...(this.unsavedNode ? [this.unsavedNode] : []));
    } else {
      this.placeSavedEdits(tab, group);
    }
    if (this.commands?.isEnabled('view.zoom.in')) {
      this.zoomNode = this.zoomControl(tab);
      group.append(this.zoomNode);
    }
    if (this.commands && this.viewChecks && !this.viewChecks.textSheet?.()) {
      this.viewNode = viewOptionsButton(this.commands, this.viewChecks);
      group.append(this.viewNode);
    }
    group.append(this.detailsButton(tab));
    if (this.commands?.isEnabled('view.fullscreen')) {
      this.fullscreenNode = this.fullscreenButton();
      group.append(this.fullscreenNode);
    }
  }

  /** For a few seconds after a CSV save, how many places of the file it rewrote. */
  private placeSavedEdits(tab: Tab, group: HTMLElement): void {
    const saved = tab.savedEdits;
    const left = saved && isCsv(tab.doc) ? saved.at + SAVED_NOTE_MS - performance.now() : 0;
    if (!saved || left <= 0) {
      return;
    }
    const node = savedEditsItem(saved.count);
    this.savedNode = node;
    group.append(node);
    this.savedTimer = setTimeout(() => {
      node.remove();
      this.fit();
    }, left);
  }

  /**
   * Protection: "Protected" with a lock, or a pencil alone while the file can
   * be edited, as most of the time it can (D-98). A click flips it (File >
   * This File > Protect File, `file.toggleProtect`, see `AppState.setReadOnly`).
   */
  private protection(tab: Tab): HTMLElement {
    if (tab.readOnly) {
      return barButton({
        label: t('status.protected'),
        icon: Lock,
        className: 'status-chip status-protect status-protect-on',
        attrs: { 'data-tooltip': `${t('status.protectedTitle')} ${t('status.protect.editTitle')}` },
        onClick: this.onToggleProtect,
      });
    }
    return iconButton({
      label: t('status.editing'),
      icon: PencilLine,
      small: true,
      className: 'status-protect status-protect-edit',
      tooltip: `${t('status.editing')}\n${t('status.editingTitle')} ${t('status.protect.protectTitle')}`,
      onClick: this.onToggleProtect,
    });
  }

  /** − , a list of the zoom levels (and the current one when it is not a level), + . */
  private zoomControl(tab: Tab): HTMLElement {
    const commands = this.commands!;
    const step = (id: CommandId, icon: typeof Plus, label: string): HTMLElement => {
      const button = iconButton({ label: label, icon: icon, small: true });
      button.addEventListener('click', () => void commands.run(id));
      return button;
    };
    const levels: number[] = [...SHEET_ZOOM_LEVELS];
    if (!levels.includes(tab.zoom)) {
      levels.push(tab.zoom);
      levels.sort((a, b) => a - b);
    }
    const select = el(
      'select',
      {
        className: 'select-bar status-zoom-select',
        attrs: { 'aria-label': t('status.zoom'), 'data-tooltip': t('status.zoom') },
      },
      levels.map((level) => el('option', { text: `${level}%`, attrs: { value: String(level) } })),
    ) as HTMLSelectElement;
    select.value = String(tab.zoom);
    select.addEventListener('change', () => {
      const id = `view.zoom.${select.value}` as CommandId;
      if ((SHEET_ZOOM_LEVELS as readonly number[]).includes(Number(select.value))) {
        void commands.run(id);
      }
    });
    return el(
      'span',
      { className: 'status-zoom', attrs: { role: 'group', 'aria-label': t('status.zoom') } },
      [
        step('view.zoom.out', Minus, t('menu.view.zoomOut')),
        select,
        step('view.zoom.in', Plus, t('menu.view.zoomIn')),
      ],
    );
  }

  private fullscreenButton(): HTMLElement {
    const on = document.fullscreenElement != null;
    const label = t(on ? 'status.exitFullscreen' : 'menu.view.fullscreen');
    const button = iconButton({
      label: label,
      icon: on ? Minimize : Maximize,
      small: true,
      className: 'status-fullscreen',
      attrs: { 'aria-pressed': String(on) },
    });
    button.addEventListener('click', () => void this.commands?.run('view.fullscreen'));
    return button;
  }

  /**
   * The Details button: everything about the file in a table (wherever each
   * item is set to show), the zoom and full screen when they made way, and a
   * way to change what the bar shows.
   */
  private detailsButton(tab: Tab): HTMLElement {
    const button = iconButton({
      label: t('status.details'),
      icon: Info,
      small: true,
      className: 'status-more',
      attrs: { 'aria-haspopup': 'dialog' },
    });
    button.addEventListener('click', () => {
      const madeWay = (node: HTMLElement | null): boolean =>
        node?.classList.contains('status-made-way') ?? false;
      void openAnchoredPopover({
        placement: { kind: 'below', rect: button.getBoundingClientRect(), anchor: button },
        label: t('status.details'),
        className: 'status-details-popover',
        opener: '.status-more',
        build: (root, close) => {
          const isGrid = !isWorkbook(tab.doc) || tab.doc.activeSheet.kind === 'grid';
          const caret = isGrid ? null : (this.editorCaret?.() ?? null);
          root.append(
            detailTable(
              t('status.details'),
              fileDetails(this.state, tab, caret, this.editorIndentation?.() ?? null),
              this.commands,
              close,
            ),
          );
          // The controls that made way for the rest of the bar.
          const controls = [
            ...(madeWay(this.zoomNode) ? [this.zoomControl(tab)] : []),
            ...(madeWay(this.fullscreenNode) ? [this.fullscreenButton()] : []),
          ];
          if (controls.length > 0) {
            root.append(el('div', { className: 'status-details-controls' }, controls));
          }
          const customize = textButton({
            label: t('menu.view.customizeStatusBar'),
            className: 'status-customize',
          });
          customize.addEventListener('click', () => {
            close();
            void this.commands?.run('view.customizeStatusBar');
          });
          root.append(customize);
        },
      });
    });
    return button;
  }

  private openMenu(x: number, y: number): void {
    ContextMenu.open(
      [
        {
          label: t('menu.view.customizeStatusBar'),
          onSelect: () => void this.commands?.run('view.customizeStatusBar'),
        },
      ],
      x,
      y,
    );
  }

  /**
   * The selection group: for a range of more than one cell, one figure (the
   * sum unless another was chosen), and the selected cell when it is set to
   * show.
   *
   * These live inside their own `role="status"` region, separate from the
   * rest of the status bar: the surrounding document metadata (encoding,
   * delimiter, filter/sort state, etc.) does not change on every cell
   * navigation, so it must not sit inside the live region a screen reader
   * re-announces on each `render()`.
   */
  private appendSelection(tab: Tab, group: HTMLElement): void {
    if (!tab.selection) {
      return;
    }
    const region = el('span', { className: 'status-selection', attrs: { role: 'status' } });
    const placed: Placed[] = [];
    this.place(
      'cell',
      el('span', { text: t('status.cell', { row: tab.selection.row + 1, col: tab.selection.col + 1 }) }),
      placed,
    );
    this.cellNodes = this.arrange(placed, region);
    group.append(region);
    const range = this.state.selectedRange(tab);
    if (!range || getStatusItemPlace('selection') !== 'bar') {
      return;
    }
    const area = (range.bottom - range.top + 1) * (range.right - range.left + 1);
    if (isOneCell(tab, range)) {
      return;
    }
    const doc = tab.doc;
    const readCell = figureReader(doc);
    // Rows hidden by an active filter are excluded from the aggregates (the
    // stats describe the visible selection).
    const hidden = this.state.hiddenRows(tab);
    const isHidden = hidden ? (r: number): boolean => hidden.has(r) : undefined;
    if (area <= SYNC_STATS_CELL_LIMIT) {
      region.append(this.figure(computeSelectionStats(range, readCell, (r) => doc.fieldCount(r), isHidden)));
      return;
    }
    // Large selection: the placeholder shows at once; the scan runs in time
    // slices in the background and replaces it when (and only when) the scan
    // is still current.
    const host = el('span', { className: 'sel-stats' }, [
      el('span', { className: 'sel-stat calculating', text: t('status.sel.calculating') }),
    ]);
    region.append(host);
    void this.computeStatsDeferred(this.statsToken, tab, range, readCell, host);
  }

  /**
   * The selection's figure as a chip: a click shows the next one (sum,
   * average, count, minimum, maximum) and keeps it for later selections; a
   * right-click or a long press lists them all.
   */
  private figure(stats: SelectionStats): HTMLElement {
    const kinds = aggregatesFor(stats);
    const chosen = getStatusAggregate();
    let kind = kinds.includes(chosen) ? chosen : kinds[0]!;
    const chip = barButton({
      label: aggregateText(stats, kind),
      className: 'status-chip sel-stat status-figure',
      attrs: tooltipAttrs(t('status.figure.title')),
    });
    chip.addEventListener('click', () => {
      if (this.figureHeld) {
        this.figureHeld = false;
        return;
      }
      if (kinds.length < 2) {
        this.openFigures(chip, stats);
        return;
      }
      kind = kinds[(kinds.indexOf(kind) + 1) % kinds.length]!;
      setStatusAggregate(kind);
      chip.textContent = aggregateText(stats, kind);
    });
    chip.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.openFigures(chip, stats);
    });
    chip.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse') return;
      this.figureHeld = false;
      this.figurePress.arm(event, () => {
        this.figureHeld = true;
        this.openFigures(chip, stats);
      });
    });
    chip.addEventListener('pointermove', (event) => {
      if (this.figurePress.movedFromOrigin(event)) this.figurePress.clear();
    });
    for (const type of ['pointerup', 'pointercancel'] as const) {
      chip.addEventListener(type, () => this.figurePress.clear());
    }
    return chip;
  }

  /** Every figure for the selected range, in a popover under the chip. */
  private openFigures(chip: HTMLElement, stats: SelectionStats): void {
    void openAnchoredPopover({
      placement: { kind: 'below', rect: chip.getBoundingClientRect(), anchor: chip },
      label: t('status.figures'),
      className: 'status-details-popover status-figures-popover',
      build: (root) => {
        root.append(detailTable(t('status.figures'), [{ title: null, rows: allFigures(stats) }]));
      },
    });
  }

  /**
   * Debounced, time-sliced statistics scan for large selections. A newer
   * render (selection change, edit, tab switch) bumps the token and abandons
   * this scan at its next yield point; the placeholder simply stays until the
   * newer render's own scan completes.
   */
  private async computeStatsDeferred(
    token: number,
    tab: Tab,
    range: StatsRange,
    readCell: (row: number, col: number) => string,
    host: HTMLElement,
  ): Promise<void> {
    const doc = tab.doc;
    await new Promise((resolve) => setTimeout(resolve, STATS_DEBOUNCE_MS));
    if (token !== this.statsToken || tab.doc !== doc) {
      return;
    }
    const hidden = this.state.hiddenRows(tab);
    const acc = new SelectionStatsAccumulator(
      range,
      readCell,
      (r) => doc.fieldCount(r),
      hidden ? (r) => hidden.has(r) : undefined,
    );
    const rows = range.bottom - range.top + 1;
    const completed = await forEachIndexSliced(rows, (i) => acc.scanRow(range.top + i), {
      budgetMs: 8,
      shouldStop: () => token !== this.statsToken || tab.doc !== doc,
    });
    if (!completed || token !== this.statsToken || !host.isConnected) {
      return;
    }
    host.replaceWith(this.figure(acc.finalize()));
    this.fit();
  }
}

/** Position of each item in `order`, as a sort key. */
function rankOf(order: readonly StatusItemId[]): (id: StatusItemId) => number {
  return (id) => order.indexOf(id);
}
