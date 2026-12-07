// SPDX-License-Identifier: MIT
import { isWorkbook } from '../core/editor-document';
import type { LosslessDocument } from '../core/csv/lossless-document';
import type { RsfDocument } from '../core/workbook/rsf-document';
import { Lock, Maximize, Minimize, Minus, PencilLine, Plus, TriangleAlert } from 'lucide';
import type { AppState, Tab } from '../app/state';
import type { CommandId } from '../app/commands';
import { t } from '../app/i18n';
import { SHEET_ZOOM_LEVELS } from '../app/settings';
import { getStatusItemOrder, getStatusItemPlace, type StatusItemId } from '../app/status-bar-prefs';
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

function formatStat(n: number): string {
  if (Number.isInteger(n)) {
    return n.toLocaleString('en-US');
  }
  return Number(n.toFixed(10)).toLocaleString('en-US', { maximumFractionDigits: 10 });
}

/** Decimal places a value shows once floating-point noise is stripped, as {@link formatStat} shows it. */
function fractionDigits(n: number): number {
  const fixed = Math.abs(n).toFixed(10);
  const dot = fixed.indexOf('.');
  return dot < 0 ? 0 : fixed.slice(dot + 1).replace(/0+$/, '').length;
}

/**
 * The average, rounded to two decimal places more than the selected values
 * show (at most 10): whole numbers average to `1,241.61`, not
 * `1,241.6111111111`. The values' places are read from the minimum, the
 * maximum and the sum, which together carry the most precise value in all but
 * contrived cases. The sum, minimum and maximum are shown as they are.
 */
function formatAverage(average: number, min: number, max: number, sum: number): string {
  const places = Math.min(10, Math.max(fractionDigits(min), fractionDigits(max), fractionDigits(sum)) + 2);
  return Number(average.toFixed(places)).toLocaleString('en-US', { maximumFractionDigits: places });
}

/** Items that a phone keeps behind Details even when they are set to show in the bar. */
const PHONE_DETAILS: ReadonlySet<StatusItemId> = new Set([
  'kind',
  'encoding',
  'delimiter',
  'lineEndings',
  'size',
  'gridSize',
  'formulas',
  'engine',
  'version',
]);

/** What the status bar's own controls (zoom, full screen, Details) run. */
export interface StatusBarCommands {
  run(id: CommandId): Promise<void>;
  isEnabled(id: CommandId): boolean;
}

/**
 * Status bar: current encoding interpretation, BOM state, delimiter,
 * line-ending style, file size, undecodable-byte warning, structural
 * problems, edit count, and the selected cell.
 */
export class StatusBar {
  readonly element: HTMLElement;
  /** Generation token; bumping it cancels any in-flight background stats scan. */
  private statsToken = 0;
  /**
   * Whether the file details (encoding, size, …) are shown on a phone, where
   * they collapse behind a Details button to keep the bar to one line.
   * Desktop always shows them. Kept across re-renders.
   */
  private detailsOpen = false;
  /**
   * The caret of the Markdown/JSON/YAML/text worksheet editor on screen, or
   * null when none is. Set by the app shell (see `main.ts`); those
   * worksheets show a line/column instead of a grid size and cell.
   */
  editorCaret: (() => CaretPosition | null) | null = null;
  /** The line/column segment while an editor worksheet is active, updated in place as the caret moves. */
  private editorPosition: HTMLElement | null = null;
  /** The items set to show behind Details, as last drawn. */
  private detailItems: HTMLElement[] = [];
  /**
   * Every file detail as last drawn (wherever it is set to show, even
   * hidden): the desktop Details button lists them all, so it always has
   * the whole picture of the file.
   */
  private allDetails: Array<{ id: StatusItemId; node: HTMLElement }> = [];
  /** The items put in the bar (or behind Details) this render, to arrange in the user's order. */
  private placed: Array<{ id: StatusItemId; node: HTMLElement }> = [];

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
   * Add item `id` where View > Customize Status Bar… puts it: in the bar
   * (on a phone, file details go behind Details), behind the Details
   * button, or nowhere.
   */
  private place(id: StatusItemId, node: HTMLElement, parent: HTMLElement = this.element): void {
    const place = getStatusItemPlace(id);
    if (id !== 'selection' && id !== 'version') {
      this.allDetails.push({ id, node });
    }
    if (place === 'hidden') {
      return;
    }
    if (place === 'details') {
      node.classList.add('status-detail', 'status-in-details');
      this.detailItems.push(node);
    } else if (PHONE_DETAILS.has(id)) {
      node.classList.add('status-detail');
    }
    parent.append(node);
    if (parent === this.element) {
      this.placed.push({ id, node });
    }
  }

  /**
   * Arrange the items put in the bar in the order View > Customize Status
   * Bar… gives them, all together where the first of them was drawn; the
   * fixed indicators and controls drawn between them follow after.
   */
  private arrangePlaced(): void {
    if (this.placed.length < 2) {
      return;
    }
    const rank = rankOf(getStatusItemOrder());
    const marker = document.createComment('');
    this.element.insertBefore(marker, this.placed[0]!.node);
    for (const { node } of [...this.placed].sort((a, b) => rank(a.id) - rank(b.id))) {
      this.element.insertBefore(node, marker);
    }
    marker.remove();
  }

  /** The phone-only button that shows or hides the file details. */
  private appendDetailsToggle(): void {
    const button = el('button', {
      className: 'status-details-toggle',
      text: t('status.details'),
      attrs: { type: 'button', 'aria-expanded': String(this.detailsOpen) },
    });
    button.addEventListener('click', () => {
      this.detailsOpen = !this.detailsOpen;
      this.element.classList.toggle('details-open', this.detailsOpen);
      button.setAttribute('aria-expanded', String(this.detailsOpen));
    });
    this.element.append(button);
  }

  render(): void {
    // Any rerender invalidates a scan targeting the previous selection/document.
    this.statsToken += 1;
    this.editorPosition = null;
    this.detailItems = [];
    this.allDetails = [];
    this.placed = [];
    clearChildren(this.element);
    this.element.classList.toggle('details-open', this.detailsOpen);
    const tab = this.state.activeTab;
    if (!tab) {
      this.appendEnd(null);
      return;
    }
    const doc = tab.doc;

    if (isWorkbook(doc)) {
      this.renderWorkbook(tab, doc);
    } else {
      this.renderCsv(tab, doc);
      this.appendDetailsToggle();
      this.appendSelection(tab);
    }
    this.arrangePlaced();
    this.appendEnd(tab);
  }

  /** Workbook status: grid size, formulas, filter and sort indicators — or an editor worksheet's caret. */
  private renderWorkbook(tab: Tab, doc: RsfDocument): void {
    const textFile = tab.textFile;
    this.place(
      'kind',
      el('span', {
        className: 'doc-kind',
        text: t(textFile ? `status.doc.${textFile.kind}` : 'status.doc.rsf'),
      }),
    );
    if (textFile) {
      // Opened from a text file: Save writes back in this encoding and these line endings.
      const bom =
        textFile.encoding === 'utf-8' ? `, ${textFile.bom ? t('status.bom.yes') : t('status.bom.no')}` : '';
      const lineEnding = textFile.lineEnding.toUpperCase();
      this.place(
        'encoding',
        el('span', {
          text: `${t('status.encoding')}: ${t(`encoding.${textFile.encoding}`)}${bom} · ${t('status.lineEndings')}: ${lineEnding}`,
        }),
      );
    }
    if (tab.fileSize !== null) {
      this.place('size', el('span', { text: formatFileSize(tab.fileSize) }));
    }
    this.appendProtection(tab);
    const caret = doc.activeSheet.kind === 'grid' ? null : (this.editorCaret?.() ?? null);
    if (caret) {
      // An editor worksheet is a text document, not a grid: no rows ×
      // columns, formulas, filter or cell reference.
      if (doc.isDirty) {
        this.element.append(el('span', { text: t('status.unsaved') }));
      }
      this.appendDetailsToggle();
      const position = el('span', { className: 'status-editor-position', attrs: { role: 'status' } });
      this.place('selection', position);
      this.editorPosition = position;
      this.updateEditorCaret(caret);
      return;
    }
    this.place(
      'gridSize',
      el('span', { text: t('status.gridSize', { rows: doc.rowCount, cols: doc.columnCount }) }),
    );
    const formulas = doc.countFormulaCells();
    if (formulas > 0) {
      this.place('formulas', el('span', { text: t('status.formulas', { n: formulas }) }));
    }
    this.appendSortFilter(tab);
    if (doc.isDirty) {
      this.element.append(el('span', { text: t('status.unsaved') }));
    }
    this.appendDetailsToggle();
    this.appendSelection(tab);
  }

  /** The filter (rows shown of all) and sort indicators, when either is on. */
  private appendSortFilter(tab: Tab): void {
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
      );
    }
  }

  /** CSV status: encoding, delimiter, line endings, size, problems, edits, engine. */
  private renderCsv(tab: Tab, doc: LosslessDocument): void {
    this.place('kind', el('span', { className: 'doc-kind', text: t('status.doc.csv') }));
    this.appendProtection(tab);
    const encodingLabel = t(`encoding.${doc.encoding}`);
    const bomLabel =
      doc.encoding === 'utf-8' ? `, ${doc.bomLength > 0 ? t('status.bom.yes') : t('status.bom.no')}` : '';
    this.place('encoding', el('span', { text: `${t('status.encoding')}: ${encodingLabel}${bomLabel}` }));

    const delimiterKey =
      doc.delimiter === ','
        ? 'status.delimiter.comma'
        : doc.delimiter === ';'
          ? 'status.delimiter.semicolon'
          : 'status.delimiter.tab';
    this.place('delimiter', el('span', { text: `${t('status.delimiter')}: ${t(delimiterKey)}` }));

    const { crlf, lf, cr } = doc.lineEndings;
    const kinds = [crlf > 0, lf > 0, cr > 0].filter(Boolean).length;
    let leLabel: string;
    if (kinds === 0) leLabel = t('status.lineEndings.none');
    else if (kinds > 1) leLabel = t('status.lineEndings.mixed');
    else leLabel = crlf > 0 ? 'CRLF' : lf > 0 ? 'LF' : 'CR';
    if (doc.rowCount > 0 && !doc.hasFinalNewline && kinds > 0) {
      leLabel += ` (${t('status.noFinalNewline')})`;
    }
    this.place('lineEndings', el('span', { text: `${t('status.lineEndings')}: ${leLabel}` }));
    this.place('size', el('span', { text: formatFileSize(doc.bytes.length) }));

    if (doc.diagnostics.length > 0) {
      const problems = el('button', { className: 'status-problems', attrs: { type: 'button' } }, [
        createIcon(TriangleAlert, 'status-problems-icon', 12),
        el('span', { text: t('status.problems', { n: doc.diagnostics.length }) }),
      ]);
      problems.addEventListener('click', this.onShowProblems);
      this.element.append(problems);
    }

    const hasUndecodable = doc.hasUndecodableAnywhere();
    if (hasUndecodable) {
      this.element.append(el('span', { className: 'warn', text: t('status.undecodable') }));
    }

    if (doc.editCount > 0) {
      this.place('edits', el('span', { text: t('status.edits', { n: doc.editCount }) }));
    }
    this.appendSortFilter(tab);

    this.place(
      'engine',
      el('span', {
        className: 'engine-tag',
        text: t('status.engine', { engine: doc.engineName.toUpperCase() }),
        attrs: { title: t('status.engineTitle') },
      }),
    );
  }

  /** Show where the editor's caret is (cheap: only the one segment changes). */
  updateEditorCaret(caret: CaretPosition): void {
    if (!this.editorPosition) {
      return;
    }
    this.editorPosition.textContent = `${t('status.editorCaret', { line: caret.line, col: caret.col })} · ${t(
      'status.editorSize',
      { lines: caret.lines.toLocaleString('en-US'), chars: caret.chars.toLocaleString('en-US') },
    )}`;
  }

  /**
   * Append the protection switch: one button that shows the file's state —
   * "Protected" with a lock, or "Edit" with a pencil — and flips it on a
   * click (File > Protect File, `file.toggleProtect`, see
   * `AppState.setReadOnly`).
   */
  private appendProtection(tab: Tab): void {
    const locked = tab.readOnly;
    const button = el(
      'button',
      {
        className: `status-protect ${locked ? 'status-protect-on' : 'status-protect-edit'}`,
        attrs: {
          type: 'button',
          title: `${t(locked ? 'status.protectedTitle' : 'status.editingTitle')} ${t(
            locked ? 'status.protect.editTitle' : 'status.protect.protectTitle',
          )}`,
        },
      },
      [
        createIcon(locked ? Lock : PencilLine, 'status-protected-icon', 12),
        el('span', { text: t(locked ? 'status.protected' : 'status.protect.edit') }),
      ],
    );
    button.addEventListener('click', this.onToggleProtect);
    this.element.append(button);
  }

  /**
   * The bar's right end: the Details button (items set to show there), the
   * app version, the spreadsheet zoom (− , the zoom levels, +) and full
   * screen. Two versions are drawn — "Version v1.2.3" and a bare
   * "v1.2.3" — and CSS picks one per breakpoint (a phone shows the short one,
   * #478), so this never reads the viewport width.
   */
  private appendEnd(tab: Tab | null): void {
    if (tab) {
      this.element.append(this.detailsButton(tab));
    }
    const end = el('span', { className: 'status-end' });
    const version = el('span', { className: 'status-version' }, [
      el('span', {
        className: 'status-version-full',
        text: t('dialog.about.version', { version: APP_VERSION_DISPLAY }),
      }),
      el('span', { className: 'status-version-short', text: APP_VERSION_DISPLAY }),
    ]);
    // With no document open, the version is all the bar shows.
    if (tab) {
      this.place('version', version, end);
    } else {
      end.append(version);
    }
    if (tab && this.commands?.isEnabled('view.zoom.in')) {
      end.append(this.zoomControl(tab));
    }
    if (this.commands?.isEnabled('view.fullscreen')) {
      end.append(this.fullscreenButton());
    }
    this.element.append(end);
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
   * The desktop Details button: the file's name and where it is saved, then
   * every status item about the file (wherever each is set to show), and a
   * way to change what the bar shows.
   */
  private detailsButton(tab: Tab): HTMLElement {
    const button = el('button', {
      className: 'status-more',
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
    const items = [
      el('span', { text: t('status.fileName', { name: tab.name }) }),
      el('span', { text: t('status.location', { place: location }) }),
      ...(isWorkbook(doc) && !tab.textFile
        ? [el('span', { text: t('status.sheetCount', { n: doc.sheetCount }) })]
        : []),
      ...[...this.allDetails].sort((a, b) => rank(a.id) - rank(b.id)).map((item) => item.node),
    ];
    button.addEventListener('click', () => {
      void openAnchoredPopover({
        placement: { kind: 'below', rect: button.getBoundingClientRect(), anchor: button },
        label: t('status.details'),
        className: 'status-details-popover',
        build: (root, close) => {
          const list = el(
            'ul',
            { className: 'status-details-list' },
            items.map((item) => {
              const copy = item.cloneNode(true) as HTMLElement;
              copy.classList.remove('status-detail', 'status-in-details');
              copy.removeAttribute('role');
              return el('li', {}, [copy]);
            }),
          );
          const customize = el('button', {
            className: 'status-customize',
            text: t('menu.view.customizeStatusBar'),
            attrs: { type: 'button' },
          });
          customize.addEventListener('click', () => {
            close();
            void this.commands?.run('view.customizeStatusBar');
          });
          root.append(list, customize);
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
   * Append the active-cell reference and, when more than one cell is selected,
   * the selection statistics (count, non-empty, numeric, and — when any
   * numeric cell is present — sum/average/min/max).
   *
   * These live inside their own `role="status"` region, separate from the
   * rest of the status bar: the surrounding document metadata (encoding,
   * delimiter, filter/sort state, etc.) does not change on every cell
   * navigation, so it must not sit inside the live region a screen reader
   * re-announces on each `render()`.
   */
  private appendSelection(tab: Tab): void {
    if (!tab.selection || getStatusItemPlace('selection') === 'hidden') {
      return;
    }
    const region = el('span', { className: 'status-selection', attrs: { role: 'status' } });
    region.append(this.selectionLabel(tab.selection.row, tab.selection.col));
    this.place('selection', region);

    const range = this.state.selectedRange(tab);
    if (!range) {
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
      const stats = computeSelectionStats(range, readDisplay, (r) => doc.fieldCount(r), isHidden);
      for (const span of this.statsSpans(stats)) {
        region.append(span);
      }
      return;
    }
    // Large selection: the selection label above already rendered; the
    // aggregate scan runs in time slices in the background. The host span is
    // replaced in place when (and only when) this scan is still current.
    const host = el('span', { className: 'sel-stats' }, [
      el('span', { className: 'sel-stat calculating', text: t('status.sel.calculating') }),
    ]);
    region.append(host);
    void this.computeStatsDeferred(this.statsToken, tab, range, readDisplay, host);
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
    clearChildren(host);
    for (const span of this.statsSpans(acc.finalize())) {
      host.append(span);
    }
  }

  private statsSpans(stats: SelectionStats): HTMLElement[] {
    // The lead figure is the one a phone keeps in the bar (see mobile-layout.css):
    // the sum when there is one, otherwise the count.
    const stat = (text: string, lead = false): HTMLElement =>
      el('span', { className: lead ? 'sel-stat sel-stat-lead' : 'sel-stat', text });
    const spans: HTMLElement[] = [
      stat(t('status.sel.count', { n: stats.count }), stats.numeric === 0),
      stat(t('status.sel.nonEmpty', { n: stats.nonEmpty })),
      stat(t('status.sel.numeric', { n: stats.numeric })),
    ];
    if (stats.numeric > 0) {
      spans.push(stat(t('status.sel.sum', { v: formatStat(stats.sum) }), true));
    }
    if (stats.numeric > 0 && stats.average !== null && stats.min !== null && stats.max !== null) {
      spans.push(
        el('span', {
          className: 'sel-stat',
          text: t('status.sel.avg', { v: formatAverage(stats.average, stats.min, stats.max, stats.sum) }),
        }),
        el('span', { className: 'sel-stat', text: t('status.sel.min', { v: formatStat(stats.min) }) }),
        el('span', { className: 'sel-stat', text: t('status.sel.max', { v: formatStat(stats.max) }) }),
      );
    }
    return spans;
  }

  private selectionLabel(row: number, col: number): HTMLElement {
    return el('span', { text: t('status.cell', { row: row + 1, col: col + 1 }) });
  }
}

/** Position of each item in `order`, as a sort key. */
function rankOf(order: readonly StatusItemId[]): (id: StatusItemId) => number {
  return (id) => order.indexOf(id);
}
