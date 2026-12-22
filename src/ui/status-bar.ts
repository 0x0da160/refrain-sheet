// SPDX-License-Identifier: MIT
import { isCsv, isWorkbook } from '../core/editor-document';
import type { LosslessDocument } from '../core/csv/lossless-document';
import type { RsfDocument } from '../core/workbook/rsf-document';
import { Lock, Maximize, Minimize, Minus, PencilLine, Plus, TriangleAlert } from 'lucide';
import type { AppState, Tab } from '../app/state';
import type { CommandId } from '../app/commands';
import { t } from '../app/i18n';
import { SHEET_ZOOM_LEVELS } from '../app/settings';
import { SAVED_NOTE_MS } from '../app/state/saved-edits';
import {
  getStatusAggregate,
  getStatusItemOrder,
  getStatusItemPlace,
  setStatusAggregate,
  type StatusItemId,
} from '../app/status-bar-prefs';
import { APP_VERSION_DISPLAY } from '../app/version';
import { forEachIndexSliced } from '../core/scheduler';
import type { CaretPosition } from '../core/text-editing';
import {
  computeSelectionStats,
  SelectionStatsAccumulator,
  type SelectionStats,
  type StatsRange,
} from '../core/stats';
import { el, clearChildren } from './dom';
import { createIcon } from './icon';
import { openAnchoredPopover } from './anchored-popover';
import { ContextMenu } from './context-menu';
import { LongPress } from './grid/touch-gestures';
import { aggregatesFor, aggregateText, allFigures } from './status-figures';
import { csvFormatLines, editorSizeText } from './status-format';
import {
  csvFormatItem,
  detailLine,
  editsItem,
  reviewEditsAction,
  savedEditsItem,
  type DetailAction,
  type StatusBarCommands,
} from './status-items';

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

/** A file size: the exact byte count, and a rounded KB/MB figure once it is 1 KB or more. */
export function formatFileSize(bytes: number): string {
  const exact = t('status.size', { size: bytes.toLocaleString('en-US') });
  if (bytes < 1024) {
    return exact;
  }
  const [value, unit] = bytes < 1024 * 1024 ? [bytes / 1024, 'KB'] : [bytes / (1024 * 1024), 'MB'];
  return t('status.sizeRounded', { exact, rounded: `${value.toFixed(1)} ${unit}` });
}

/** The bar's three groups, left to right (design system D-55). */
interface Groups {
  /** The file: its kind and format, its warnings, the filter and sort. */
  document: HTMLElement;
  /** The selection: one figure for a range, or a text sheet's caret. */
  selection: HTMLElement;
  /** Editing: protection, unsaved changes, zoom, Details, full screen. */
  edit: HTMLElement;
}

/** An item the user can place, drawn this render (in the bar or not). */
interface Placed {
  id: StatusItemId;
  node: HTMLElement;
}

/** One line of the Details popover, and what pressing it runs, if anything. */
interface DetailLine {
  text: string;
  action?: DetailAction;
}

/** One status item as the Details popover lists it. */
interface Detail {
  id: StatusItemId;
  lines: readonly string[];
  /** What pressing it there runs, when it can be pressed. */
  action?: DetailAction;
}

/**
 * The status bar: one line in three groups (design system D-55) — the file
 * (kind, format, warnings, filter and sort), the selection (one figure for a
 * range, which a click changes, or a text sheet's caret), and editing
 * (protection, unsaved changes, zoom, Details, full screen). What can be
 * pressed is a chip. The bar never wraps: when it is too narrow, items make
 * way, from the right group first, and Details lists them.
 */
export class StatusBar {
  readonly element: HTMLElement;
  /** Generation token; bumping it cancels any in-flight background stats scan. */
  private statsToken = 0;
  /**
   * The caret of the Markdown/JSON/YAML/text worksheet editor on screen, or
   * null when none is. Set by the app shell (see `main.ts`); those
   * worksheets show a line/column instead of a figure for the selection.
   */
  editorCaret: (() => CaretPosition | null) | null = null;
  /**
   * The line/column and the line and character counts while an editor
   * worksheet is active, updated in place as the caret moves.
   */
  private editorPosition: HTMLElement | null = null;
  private editorSize: HTMLElement | null = null;
  /** Every file detail as last drawn, wherever it is set to show: Details lists them all. */
  private details: Detail[] = [];
  /** The items that make way when the bar is too narrow, in the order they do. */
  private yielding: HTMLElement[] = [];
  /** The zoom and full-screen controls as last drawn, which Details offers once they make way. */
  private zoomNode: HTMLElement | null = null;
  private fullscreenNode: HTMLElement | null = null;
  /** The selected cell, when it is set to show in the bar. */
  private cellNodes: HTMLElement[] = [];
  /** Unsaved changes while there are some, or for a moment what a save rewrote. */
  private unsavedNode: HTMLElement | null = null;
  private savedTimer: ReturnType<typeof setTimeout> | undefined;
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
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => this.fit()).observe(this.element);
    }
    this.render();
  }

  render(): void {
    // Any rerender invalidates a scan targeting the previous selection/document.
    this.statsToken += 1;
    this.editorPosition = null;
    this.editorSize = null;
    this.unsavedNode = null;
    clearTimeout(this.savedTimer);
    this.details = [];
    this.yielding = [];
    this.zoomNode = null;
    this.fullscreenNode = null;
    this.cellNodes = [];
    clearChildren(this.element);
    const tab = this.state.activeTab;
    if (!tab) {
      // With no document open, the version is all the bar shows.
      const end = el('span', { className: 'status-group status-group-edit' }, [this.versionNode()]);
      if (this.commands?.isEnabled('view.fullscreen')) {
        end.append(this.fullscreenButton());
      }
      this.element.append(end);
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
    // last, a text sheet's line and character counts and the unsaved note,
    // which a phone needs the room of.
    this.yielding = [
      ...[this.fullscreenNode, this.zoomNode].filter((node) => node !== null),
      ...this.cellNodes,
      ...placed.reverse(),
      ...[this.editorSize, this.unsavedNode].filter((node) => node !== null),
    ];
    this.element.append(groups.document, groups.selection, groups.edit);
    this.fit();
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

  /** Record item `id` for Details and, when it is set to show in the bar, add it to `into`. */
  private place(
    id: StatusItemId,
    node: HTMLElement,
    into: Placed[],
    lines?: readonly string[],
    action?: DetailAction,
  ): void {
    if (id !== 'selection' && id !== 'cell') {
      this.details.push({ id, lines: lines ?? [node.textContent ?? ''], action });
    }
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
        text: t(textFile ? `status.doc.${textFile.kind}` : 'status.doc.rsf'),
      }),
      placed,
    );
    if (textFile) {
      // Opened from a text file: Save writes back in this encoding and these line endings.
      const encoding = `${t(`encoding.${textFile.encoding}`)}${textFile.encoding === 'utf-8' && textFile.bom ? ` ${t('status.bom.yes')}` : ''}`;
      const lineEnding = textFile.lineEnding.toUpperCase();
      const bom =
        textFile.encoding === 'utf-8' ? `, ${textFile.bom ? t('status.bom.yes') : t('status.bom.no')}` : '';
      this.place(
        'format',
        el('span', {
          className: 'status-format',
          text: t('status.formatText', { encoding, lineEndings: lineEnding }),
        }),
        placed,
        [
          `${t('status.encoding')}: ${t(`encoding.${textFile.encoding}`)}${bom}`,
          `${t('status.lineEndings')}: ${lineEnding}`,
        ],
      );
    }
    if (tab.fileSize !== null) {
      this.place('size', el('span', { text: formatFileSize(tab.fileSize) }), placed);
    }
    const caret = doc.activeSheet.kind === 'grid' ? null : (this.editorCaret?.() ?? null);
    if (caret) {
      // An editor worksheet is a text document, not a grid: no rows ×
      // columns, formulas, filter or figure for a selection.
      const nodes = this.arrange(placed, groups.document);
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
    const nodes = this.arrange(placed, groups.document);
    this.appendSelection(tab, groups.selection);
    return nodes;
  }

  /** The filter (rows shown of all) and sort indicators, when either is on. */
  private placeSortFilter(tab: Tab, placed: Placed[]): void {
    const doc = tab.doc;
    // Active filter: visible-row / total-row count over the filtered range.
    if (doc.filter !== null) {
      const hidden = this.state.hiddenRows(tab);
      const dataTop = doc.filter.headerRow ? doc.filter.top + 1 : doc.filter.top;
      const total = Math.max(0, doc.filter.bottom - dataTop + 1);
      const shown = total - (hidden ? hidden.size : 0);
      this.place(
        'filter',
        el('span', {
          className: 'status-filter',
          text: t('status.filtered', { shown, total }),
          attrs: { title: t('status.filteredTitle') },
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
          attrs: { title: t('status.sortedTitle') },
        }),
        placed,
      );
    }
  }

  /** CSV status: kind, the format chip, warnings, edits, filter and sort, engine, and the selection. */
  private renderCsv(tab: Tab, doc: LosslessDocument, groups: Groups): HTMLElement[] {
    const placed: Placed[] = [];
    this.place('kind', el('span', { className: 'doc-kind', text: t('status.doc.csv') }), placed);
    this.place('format', csvFormatItem(doc, this.commands), placed, csvFormatLines(doc));
    this.place('size', el('span', { text: formatFileSize(doc.bytes.length) }), placed);
    if (doc.editCount > 0 || doc.deletedRowCount > 0) {
      this.place('edits', editsItem(doc, this.commands), placed, undefined, reviewEditsAction());
    }
    this.placeSortFilter(tab, placed);
    this.place(
      'engine',
      el('span', {
        className: 'engine-tag',
        text: t('status.engine', { engine: doc.engineName.toUpperCase() }),
        attrs: { title: t('status.engineTitle') },
      }),
      placed,
    );
    const nodes = this.arrange(placed, groups.document);
    // Warnings about the file stay in the bar whatever its width.
    if (doc.diagnostics.length > 0) {
      const problems = el('button', { className: 'status-problems', attrs: { type: 'button' } }, [
        createIcon(TriangleAlert, 'status-problems-icon', 12),
        el('span', { text: t('status.problems', { n: doc.diagnostics.length }) }),
      ]);
      problems.addEventListener('click', this.onShowProblems);
      groups.document.append(problems);
    }
    if (doc.hasUndecodableAnywhere()) {
      groups.document.append(el('span', { className: 'warn', text: t('status.undecodable') }));
    }
    this.appendSelection(tab, groups.selection);
    return nodes;
  }

  /** Show where the editor's caret is (cheap: only the two segments change). */
  updateEditorCaret(caret: CaretPosition): void {
    if (!this.editorPosition || !this.editorSize) {
      return;
    }
    this.editorPosition.textContent = t('status.editorCaret', { line: caret.line, col: caret.col });
    this.editorSize.textContent = editorSizeText(caret);
  }

  /**
   * The editing group: protection, unsaved changes, zoom, Details and full
   * screen. The zoom and full screen make way first when the bar is too
   * narrow; Details then offers them.
   */
  private renderEdit(tab: Tab, group: HTMLElement): void {
    group.append(this.protection(tab));
    if (tab.doc.isDirty) {
      this.unsavedNode = el('span', { className: 'status-unsaved', text: t('status.unsaved') });
      group.append(this.unsavedNode);
    } else {
      this.placeSavedEdits(tab, group);
    }
    if (this.commands?.isEnabled('view.zoom.in')) {
      this.zoomNode = this.zoomControl(tab);
      group.append(this.zoomNode);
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
    this.unsavedNode = node;
    group.append(node);
    this.savedTimer = setTimeout(() => {
      node.remove();
      this.fit();
    }, left);
  }

  /**
   * The protection chip: "Protected" with a lock, or "Editing" with a
   * pencil, and a click flips it (File > This File > Protect File,
   * `file.toggleProtect`, see `AppState.setReadOnly`).
   */
  private protection(tab: Tab): HTMLElement {
    const locked = tab.readOnly;
    const button = el(
      'button',
      {
        className: `status-chip status-protect ${locked ? 'status-protect-on' : 'status-protect-edit'}`,
        attrs: {
          type: 'button',
          title: `${t(locked ? 'status.protectedTitle' : 'status.editingTitle')} ${t(
            locked ? 'status.protect.editTitle' : 'status.protect.protectTitle',
          )}`,
        },
      },
      [
        createIcon(locked ? Lock : PencilLine, 'status-protected-icon', 12),
        el('span', { text: t(locked ? 'status.protected' : 'status.editing') }),
      ],
    );
    button.addEventListener('click', this.onToggleProtect);
    return button;
  }

  /** "Version v1.2.3", or a bare "v1.2.3" on a phone (CSS picks one, #478). */
  private versionNode(): HTMLElement {
    return el('span', { className: 'status-version' }, [
      el('span', {
        className: 'status-version-full',
        text: t('dialog.about.version', { version: APP_VERSION_DISPLAY }),
      }),
      el('span', { className: 'status-version-short', text: APP_VERSION_DISPLAY }),
    ]);
  }

  /** − , a list of the zoom levels (and the current one when it is not a level), + . */
  private zoomControl(tab: Tab): HTMLElement {
    const commands = this.commands!;
    const step = (id: CommandId, icon: typeof Plus, label: string): HTMLElement => {
      const button = el('button', {
        className: 'status-icon-button',
        attrs: { type: 'button', 'aria-label': label, 'data-tooltip': label },
      });
      button.append(createIcon(icon, 'status-icon', 14));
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
        className: 'status-zoom-select',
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
    const button = el('button', {
      className: 'status-icon-button status-fullscreen',
      attrs: { type: 'button', 'aria-label': label, 'aria-pressed': String(on), 'data-tooltip': label },
    });
    button.append(createIcon(on ? Minimize : Maximize, 'status-icon', 14));
    button.addEventListener('click', () => void this.commands?.run('view.fullscreen'));
    return button;
  }

  /**
   * The Details chip: the file's name and where it is saved, every status
   * item about the file (wherever each is set to show), the app version, the
   * zoom and full screen when they made way, and a way to change what the
   * bar shows.
   */
  private detailsButton(tab: Tab): HTMLElement {
    const button = el('button', {
      className: 'status-chip status-more',
      text: t('status.details'),
      attrs: { type: 'button', 'aria-haspopup': 'dialog' },
    });
    const doc = tab.doc;
    const location = tab.drive
      ? t('status.location.drive')
      : tab.handle
        ? t('status.location.local')
        : tab.fileSize !== null
          ? t('status.location.opened')
          : t('status.location.none');
    const rank = rankOf(getStatusItemOrder());
    const line = (text: string, action?: DetailAction): DetailLine => ({ text, action });
    const lines: DetailLine[] = [
      line(t('status.fileName', { name: tab.name })),
      line(t('status.location', { place: location })),
      ...(isWorkbook(doc) && !tab.textFile ? [line(t('status.sheetCount', { n: doc.sheetCount }))] : []),
      ...[...this.details]
        .sort((a, b) => rank(a.id) - rank(b.id))
        .flatMap((item) => item.lines.map((text) => line(text, item.action))),
      line(t('dialog.about.version', { version: APP_VERSION_DISPLAY })),
    ];
    button.addEventListener('click', () => {
      const madeWay = (node: HTMLElement | null): boolean =>
        node?.classList.contains('status-made-way') ?? false;
      const caret = this.editorPosition ? (this.editorCaret?.() ?? null) : null;
      const shown = [
        ...lines,
        ...(caret ? [line(editorSizeText(caret))] : []),
        ...(madeWay(this.unsavedNode) ? [line(t('status.unsaved'))] : []),
      ];
      void openAnchoredPopover({
        placement: { kind: 'below', rect: button.getBoundingClientRect(), anchor: button },
        label: t('status.details'),
        className: 'status-details-popover',
        build: (root, close) => {
          root.append(
            el(
              'ul',
              { className: 'status-details-list' },
              shown.map(({ text, action }) => detailLine(text, action, this.commands, close)),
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
          const customize = el('button', {
            className: 'status-customize',
            text: t('menu.view.customizeStatusBar'),
            attrs: { type: 'button' },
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
    if (area <= 1) {
      return;
    }
    const doc = tab.doc;
    const readDisplay = (r: number, c: number): string =>
      isWorkbook(doc) ? doc.getDisplayValue(r, c) : doc.getValue(r, c);
    // Rows hidden by an active filter are excluded from the aggregates (the
    // stats describe the visible selection).
    const hidden = this.state.hiddenRows(tab);
    const isHidden = hidden ? (r: number): boolean => hidden.has(r) : undefined;
    if (area <= SYNC_STATS_CELL_LIMIT) {
      region.append(
        this.figure(computeSelectionStats(range, readDisplay, (r) => doc.fieldCount(r), isHidden)),
      );
      return;
    }
    // Large selection: the placeholder shows at once; the scan runs in time
    // slices in the background and replaces it when (and only when) the scan
    // is still current.
    const host = el('span', { className: 'sel-stats' }, [
      el('span', { className: 'sel-stat calculating', text: t('status.sel.calculating') }),
    ]);
    region.append(host);
    void this.computeStatsDeferred(this.statsToken, tab, range, readDisplay, host);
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
    const chip = el('button', {
      className: 'status-chip sel-stat status-figure',
      text: aggregateText(stats, kind),
      attrs: { type: 'button', title: t('status.figure.title') },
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
        root.append(
          el(
            'ul',
            { className: 'status-details-list' },
            allFigures(stats).map((line) => el('li', { text: line })),
          ),
        );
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
    readDisplay: (row: number, col: number) => string,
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
      readDisplay,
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
