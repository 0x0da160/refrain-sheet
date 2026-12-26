// SPDX-License-Identifier: MIT
import { isWorkbook } from '../core/editor-document';
import { mergesWithin } from '../core/workbook/merged-cells';
import { type SheetLinks, linksWithin, withLinks, withoutLinks } from '../core/workbook/sheet/links';
import type { Worksheet } from '../core/workbook/worksheet';
import { inputOfValue } from '../core/workbook/entered-input';
import { exactText, type FormulaValue } from '../core/formula/value';
import type { CellRange, TableCopyFormat } from '../core/clipboard';
import {
  copyRows,
  parsePastedText,
  rangeToMatrix,
  rangeToStyleMatrix,
  rangeToTextTable,
  rangeToTsv,
  rangeToValueMatrix,
} from '../core/clipboard';
import type { AppState, Selection, SelectionKind, Tab } from './state';
import { isOneCell } from './state/merged-cells';
import { shownLook } from './state/shown-look';
import type { Commands } from './commands';
import type { CopiedFormats } from './commands/format';
import type { CopiedCells } from './state/entered';
import { t } from './i18n';
import { MAX_IMAGE_BYTES, SHEET_IMAGE_TYPES } from '../core/workbook/sheet/images';
import type { ObjectClip } from '../core/workbook/object-clipboard';
import { asVisualDisplaySource, onScreenGeometry, renderStyledRangeToPng } from './screenshot-export';

/**
 * Copy/paste for cell ranges.
 *
 * Copies produce tab-separated, newline-separated text (display values) so
 * ranges can be pasted into spreadsheet software. An internal clipboard
 * additionally keeps the raw cell inputs and the copy origin, so pasting
 * within the app preserves formulas and adjusts their relative references;
 * when the system clipboard text no longer matches the internal copy, the
 * pasted text is used as-is.
 *
 * The `copy`/`paste` DOM events (Ctrl+C / Ctrl+V) are the primary path —
 * they work in every browser including file:// contexts. The async
 * navigator.clipboard API is used for the menu commands where available.
 */
export class ClipboardController {
  private internal: {
    text: string;
    matrix: string[][];
    /** Calculated values, for Paste Values (null for a CSV document, whose inputs they are). */
    values: FormulaValue[][] | null;
    /** Cell styles and merged cells (null for a CSV document, which has none), for Paste Formatting. */
    formats: CopiedFormats | null;
    /** The cells' links, counted from the first one (null for a CSV document). */
    links: SheetLinks | null;
    origin: Selection;
    kind: SelectionKind;
  } | null = null;
  /**
   * The full range most recently copied, kept separately from `internal`
   * (which drives paste) purely to drive the grid's animated copy-source
   * outline: `clearCopySource` can drop the visual marker (after a paste, or
   * a document/worksheet/selection change) without losing the ability to
   * still paste the copied text/matrix from the system clipboard.
   */
  private copySourceRange: CellRange | null = null;
  /**
   * The objects (shapes, pictures, charts) most recently copied, with the
   * text put on the system clipboard for them (their names): a paste
   * places the objects while the clipboard still holds that text.
   */
  private objectCopy: { clip: ObjectClip; text: string } | null = null;
  /** Whether the latest copy was of objects rather than cells. */
  private copiedObjects = false;

  constructor(
    private readonly state: AppState,
    private readonly commands: Commands,
    private readonly notify: (text: string, kind: 'info' | 'warn' | 'error') => void,
    private readonly dom: Document,
    /** Told about every change to the copy-source range (see
     * {@link copiedRange}), so the grid's animated outline can stay in sync
     * without polling. Optional so existing tests that only exercise
     * copy/paste text/matrix behavior don't need a grid to construct one. */
    private readonly onCopySourceChange: (range: CellRange | null) => void = () => {},
  ) {}

  /**
   * Copy the selected range, remembering raw inputs internally. Returns the
   * TSV text. Rows hidden by an active filter are excluded: the copied
   * rows form one contiguous block for pasting. Rows and columns a person
   * hid are part of the range and are copied with it.
   */
  copyText(): string | null {
    const tab = this.state.activeTab;
    if (!tab) {
      return null;
    }
    const range = this.state.selectedRange(tab);
    if (!range) {
      return null;
    }
    const rows = copyRows(range, this.state.hiddenRows(tab));
    if (rows.length === 0) {
      return null;
    }
    this.copiedObjects = false;
    const [cells, cellRows] = this.copiedCells(tab, range, rows);
    const text = rangeToTsv(tab.doc, cells, cellRows);
    this.internal = {
      text,
      matrix: rangeToMatrix(tab.doc, cells, cellRows),
      values: isWorkbook(tab.doc) ? rangeToValueMatrix(tab.doc, cells, cellRows) : null,
      formats: isWorkbook(tab.doc)
        ? {
            styles: rangeToStyleMatrix(tab.doc, range, rows),
            merges: mergesWithin(tab.doc.activeSheet.merges, range, rows),
          }
        : null,
      links: isWorkbook(tab.doc) ? this.copiedLinks(tab.doc.activeSheet, cells, cellRows) : null,
      origin: { row: range.top, col: range.left },
      kind: tab.selectionKind,
    };
    this.copySourceRange = range;
    this.onCopySourceChange(range);
    return text;
  }

  /** The links of the cells a copy takes; the ones covered by merged cells have none to show. */
  private copiedLinks({ links, merges }: Worksheet, range: CellRange, rows: number[]): SheetLinks {
    const copied = linksWithin(links, range, rows);
    return copied.length === 0
      ? copied
      : mergesWithin(merges, range, rows).reduce<SheetLinks>((now, block) => {
          const link = now.find(({ top, left }) => top === block.top && left === block.left);
          const { top, left } = block;
          return link
            ? withLinks(withoutLinks(now, block), [{ ...link, bottom: top, right: left }])
            : withoutLinks(now, block);
        }, copied);
  }

  /** The cells whose values a copy of `range` takes: one merged cell is copied as the one value it shows. */
  private copiedCells(tab: Tab, range: CellRange, rows: number[]): [CellRange, number[]] {
    const { top, left } = range;
    return isOneCell(tab, range) ? [{ top, left, bottom: top, right: left }, [top]] : [range, rows];
  }

  /**
   * The kind of selection most recently copied into the internal (in-app)
   * clipboard, or null when nothing has been copied yet. Synchronous — never
   * touches the system clipboard — so menu/context-menu enablement can call
   * it directly.
   */
  copiedKind(): SelectionKind | null {
    return this.internal?.kind ?? null;
  }

  /**
   * The full range most recently copied, for the grid's animated copy-source
   * outline — null once nothing has been copied, or after `clearCopySource`.
   * Synchronous, like {@link copiedKind}.
   */
  copiedRange(): CellRange | null {
    return this.copySourceRange;
  }

  /**
   * Clears the remembered copy-source range so the grid's animated outline
   * disappears — called after a paste, and whenever the active document,
   * worksheet, or selection changes in a way that makes the old highlighted
   * range meaningless (see `src/ui/shell/refresh.ts`). `internal`'s text/matrix/kind are
   * untouched, so in-app paste from the system clipboard still works; only
   * the *visual* marker is cleared.
   */
  clearCopySource(): void {
    if (this.copySourceRange === null) {
      return;
    }
    this.copySourceRange = null;
    this.onCopySourceChange(null);
  }

  /**
   * Copy the selected objects, when any is selected, and return the text
   * for the system clipboard (their names); null when none is selected.
   */
  private copySelectedObjects(): string | null {
    const tab = this.state.activeTab;
    const clip = tab ? this.commands.objectActions.copySelected(tab) : null;
    if (!clip) {
      return null;
    }
    const text = clip.objects.map((o) => o.name).join('\n');
    this.objectCopy = { clip, text };
    this.copiedObjects = true;
    this.clearCopySource();
    return text;
  }

  /** Whether a paste of `text` (null: the clipboard could not be read) places the copied objects. */
  private pastesObjects(text: string | null): ObjectClip | null {
    const copy = this.copiedObjects ? this.objectCopy : null;
    return copy && (text === null || text === '' || text === copy.text) ? copy.clip : null;
  }

  /** Ctrl+C / Cmd+C: write TSV (or the selected objects' names) into the clipboard event. */
  handleCopyEvent(event: ClipboardEvent): boolean {
    const text = this.copySelectedObjects() ?? this.copyText();
    if (text === null || !event.clipboardData) {
      return false;
    }
    event.clipboardData.setData('text/plain', text);
    event.preventDefault();
    return true;
  }

  /**
   * Ctrl+X / Cmd+X: copy the selection into the clipboard event, then clear
   * the copied cells as one undoable edit. Pasting afterwards works like
   * pasting a copy (formula references adjust to the new spot); Move
   * Selected Cells stays the way to relocate cells with references intact.
   */
  handleCutEvent(event: ClipboardEvent): boolean {
    const tab = this.state.activeTab;
    if (!tab || !this.handleCopyEvent(event)) {
      return false;
    }
    if (this.copiedObjects) {
      this.commands.objectActions.deleteSelected(tab);
    } else {
      this.commands.clearRange(tab);
    }
    return true;
  }

  /**
   * Ctrl+V / Cmd+V: paste the clipboard event text, or, when it holds a
   * picture and no text, place the picture over the sheet.
   */
  handlePasteEvent(event: ClipboardEvent): boolean {
    const text = event.clipboardData?.getData('text/plain') ?? '';
    const objects = this.pastesObjects(text === '' && pastedPicture(event) ? 'picture' : text);
    if (objects && this.state.activeTab) {
      event.preventDefault();
      void this.commands.objectActions.paste(this.state.activeTab, objects);
      return true;
    }
    const picture = text === '' ? pastedPicture(event) : null;
    if (picture) {
      const tab = this.state.activeTab;
      if (!tab) {
        return false;
      }
      event.preventDefault();
      if (picture.size > MAX_IMAGE_BYTES) {
        this.commands.refuseTooLargeImage();
      } else {
        void picture.arrayBuffer().then((buffer) => this.commands.insertImage(tab, new Uint8Array(buffer)));
      }
      return true;
    }
    if (text === '') {
      // A copied blank cell puts an empty string on the clipboard; paste it
      // from the internal clipboard so it clears the destination.
      const internal = this.internal;
      const tab = this.state.activeTab;
      if (internal?.text !== '' || !tab) {
        return false;
      }
      event.preventDefault();
      void this.commands
        .applyPaste(tab, internal.matrix, internal.origin, internal.links, internal.formats?.styles)
        .then(() => this.clearCopySource());
      return true;
    }
    event.preventDefault();
    void this.pasteText(text);
    return true;
  }

  /** Paste text at the active cell (internal matrix when it matches the copy). */
  async pasteText(text: string): Promise<void> {
    const tab = this.state.activeTab;
    if (!tab) {
      return;
    }
    if (this.internal && this.internal.text === text) {
      const { matrix, origin, links, formats } = this.internal;
      await this.commands.applyPaste(tab, matrix, origin, links, formats?.styles);
      this.clearCopySource();
      return;
    }
    const matrix = parsePastedText(text);
    await this.commands.applyPaste(tab, matrix, null);
    this.clearCopySource();
  }

  /**
   * The most recently copied rectangular range, for Insert Copied Cells…
   * Prefers the internal clipboard (raw inputs + origin, so formulas adjust);
   * falls back to parsing the system clipboard text (origin unknown).
   */
  async getCopied(): Promise<CopiedCells | null> {
    let text: string | null;
    try {
      text = await navigator.clipboard.readText();
    } catch {
      text = null;
    }
    if (this.internal && (text === null || text === '' || text === this.internal.text)) {
      const { matrix, origin, links, formats } = this.internal;
      return { matrix, origin, links, looks: formats?.styles };
    }
    if (text !== null && text !== '') {
      const matrix = parsePastedText(text);
      return matrix.length > 0 ? { matrix, origin: null, links: null } : null;
    }
    return null;
  }

  /**
   * Menu Cut: copy through the async clipboard API, then clear the cells.
   * When the browser blocks clipboard access nothing is cleared, so a cut
   * can never lose data that did not reach the clipboard.
   */
  async cutViaApi(): Promise<void> {
    const tab = this.state.activeTab;
    const text = this.copySelectedObjects() ?? this.copyText();
    if (!tab || text === null) {
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      this.notify(t('notify.cutBlocked'), 'warn');
      return;
    }
    if (this.copiedObjects) {
      this.commands.objectActions.deleteSelected(tab);
    } else {
      this.commands.clearRange(tab);
    }
    this.notify(t('notify.cut'), 'info');
  }

  /** Menu Copy: async clipboard API with a graceful message when blocked. */
  async copyViaApi(): Promise<void> {
    const text = this.copySelectedObjects() ?? this.copyText();
    if (text === null) {
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      this.notify(t('notify.copied'), 'info');
    } catch {
      // The internal clipboard still works for in-app paste.
      this.notify(t('notify.clipboardBlocked'), 'warn');
    }
  }

  /**
   * Menu Copy As > Markdown Table / Backlog Table: writes the selected range
   * to the system clipboard as a text table (see `rangeToTextTable` for the
   * formats). Text only — unlike `copyScreenshotAsPng`, no image is
   * produced — so this does not need the image-write Clipboard API and works
   * wherever `copyViaApi` does.
   */
  async copyTextTable(format: TableCopyFormat): Promise<void> {
    const tab = this.state.activeTab;
    if (!tab) {
      return;
    }
    const range = this.state.selectedRange(tab);
    if (!range) {
      return;
    }
    const rows = copyRows(range, this.state.hiddenRows(tab));
    if (rows.length === 0) {
      return;
    }
    const text = rangeToTextTable(tab.doc, ...this.copiedCells(tab, range, rows), format);
    try {
      await navigator.clipboard.writeText(text);
      this.notify(t(format.startsWith('backlog') ? 'notify.copiedBacklog' : 'notify.copiedMarkdown'), 'info');
    } catch {
      this.notify(t('notify.clipboardBlocked'), 'warn');
    }
  }

  /**
   * Menu "Copy Image": renders the selected range to a PNG that reproduces
   * its actual on-screen appearance — theme colors, the current sheet
   * font/zoom, wrap-text line breaks, and any per-cell bold/italic/underline,
   * text/background color, and border (see `screenshot-export.ts`) — and
   * writes it to the system clipboard.
   */
  async copyScreenshotAsPng(): Promise<void> {
    await this.copyRangeImageToClipboard();
  }

  /**
   * Renders the selection to a screen-accurate PNG and writes it to the
   * system clipboard. The async Clipboard API's image write has inconsistent
   * browser support, including on `file://`, so this feature-detects first
   * and reports a warning rather than throwing when it is unavailable.
   */
  private async copyRangeImageToClipboard(): Promise<void> {
    const tab = this.state.activeTab;
    if (!tab) {
      return;
    }
    const range = this.state.selectedRange(tab);
    if (!range) {
      return;
    }
    if (typeof ClipboardItem === 'undefined' || typeof navigator.clipboard?.write !== 'function') {
      this.notify(t('notify.copyImageUnsupported'), 'warn');
      return;
    }
    const { colWidths, rowHeight } = onScreenGeometry(tab, range);
    const blob = await renderStyledRangeToPng(
      this.dom,
      asVisualDisplaySource(tab.doc, shownLook(this.state, tab)),
      range,
      this.state.hiddenRows(tab),
      colWidths,
      rowHeight,
      tab.wrapCells,
    );
    if (blob === null) {
      this.notify(t('notify.clipboardBlocked'), 'warn');
      return;
    }
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      this.notify(t('notify.copiedScreenshot'), 'info');
    } catch {
      this.notify(t('notify.clipboardBlocked'), 'warn');
    }
  }

  /**
   * Whether the system clipboard still holds the app's own last copy (or
   * cannot be read, in which case the internal copy is trusted). Text
   * copied elsewhere since then means the internal copy is stale.
   */
  private async internalIsCurrent(): Promise<string | null | true> {
    let text: string | null;
    try {
      text = await navigator.clipboard.readText();
    } catch {
      text = null;
    }
    if (this.internal && (text === null || text === '' || text === this.internal.text)) {
      return true;
    }
    return text;
  }

  /**
   * Paste Values: the copied cells' calculated values, never their formulas
   * or formatting. Text copied from elsewhere is already plain values and is
   * pasted as-is.
   */
  async pasteValuesViaApi(): Promise<void> {
    const tab = this.state.activeTab;
    if (!tab) {
      return;
    }
    const current = await this.internalIsCurrent();
    if (current === true && this.internal) {
      const { values, matrix } = this.internal;
      if (values) {
        // Without a number format: thousands separators or a currency sign are not values.
        const text = isWorkbook(tab.doc) ? inputOfValue : exactText;
        await this.commands.applyPaste(
          tab,
          values.map((row) => row.map(text)),
          null,
          null,
          [[null]],
        );
      } else {
        await this.commands.applyPaste(tab, matrix, null);
      }
      this.clearCopySource();
      return;
    }
    if (typeof current === 'string' && current !== '') {
      await this.commands.applyPaste(tab, parsePastedText(current), null);
      this.clearCopySource();
      return;
    }
    this.notify(t('notify.pasteBlocked'), 'warn');
  }

  /**
   * Paste Formatting: the copied cells' formatting only. Needs a copy made
   * in this app from a spreadsheet document, since the system clipboard
   * carries text alone.
   */
  async pasteFormatsViaApi(): Promise<void> {
    const tab = this.state.activeTab;
    if (!tab) {
      return;
    }
    const current = await this.internalIsCurrent();
    const formats = current === true ? this.internal?.formats : null;
    if (!formats) {
      this.notify(t('notify.noFormatsToPaste'), 'info');
      return;
    }
    this.commands.pasteStyles(tab, formats);
    this.clearCopySource();
  }

  /** Menu Paste: async clipboard API, falling back to the internal clipboard. */
  async pasteViaApi(): Promise<void> {
    const tab = this.state.activeTab;
    if (!tab) {
      return;
    }
    let text: string | null;
    try {
      text = await navigator.clipboard.readText();
    } catch {
      text = null;
    }
    const objects = this.pastesObjects(text);
    if (objects) {
      await this.commands.objectActions.paste(tab, objects);
      return;
    }
    if (text !== null && text !== '') {
      await this.pasteText(text);
      return;
    }
    if (this.internal) {
      const { matrix, origin, links, formats } = this.internal;
      await this.commands.applyPaste(tab, matrix, origin, links, formats?.styles);
      this.clearCopySource();
      return;
    }
    this.notify(t('notify.pasteBlocked'), 'warn');
  }
}

/** The first file on the clipboard that is a picture the app shows, if any. */
function pastedPicture(event: ClipboardEvent): File | null {
  for (const file of Array.from(event.clipboardData?.files ?? [])) {
    if ((SHEET_IMAGE_TYPES as readonly string[]).includes(file.type)) {
      return file;
    }
  }
  return null;
}
