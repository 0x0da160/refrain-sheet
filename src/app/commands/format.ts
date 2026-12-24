// SPDX-License-Identifier: MIT
import type { NotifyPort, FormatDialogsPort } from '../ui-port';
import { isWorkbook } from '../../core/editor-document';
import {
  applyCellStylePatch,
  BORDER_SIDES,
  BORDER_STYLE_KEY,
  BORDER_WIDTH_KEY,
  cellStylesEqual,
  type CellStyle,
  type BorderSide,
  type CellStylePatch,
  type NumberFormat,
  type HorizontalAlign,
  type VerticalAlign,
} from '../../core/workbook/cell-style';
import { borderPresetPatch } from '../../core/workbook/border-presets';
import { dateFromText, momentFromText } from '../../core/formula/text-number';
import type { CellRange } from '../../core/clipboard';
import type { CellChange, Operation, StyleChange } from '../../core/workbook/history';
import {
  mergesAfterRangeMove,
  tidyMerges,
  withoutMerges,
  type MergedRange,
} from '../../core/workbook/merged-cells';
import type { RsfDocument } from '../../core/workbook/rsf-document';
import { remapRuns, runsEqual, runsForText, type TextRun } from '../../core/workbook/rich-text';
import type { AppState, Tab } from '../state';
import { announceSplit, isOneCell, mergesOf } from '../state/merged-cells';
import { t } from '../i18n';
import { localCurrency } from '../currency';
import type {
  BordersDialogResult,
  ColorDialogResult,
  FontDialogResult,
  NumberFormatDialogResult,
} from '../commands';
import { applyWhileOpen } from './shared';

/** Every visible (non-hidden-row) cell of `range`, row-major. */
function rangeCells(
  range: CellRange,
  hidden: ReadonlySet<number> | null,
): Array<{ row: number; col: number }> {
  const cells: Array<{ row: number; col: number }> = [];
  for (let r = range.top; r <= range.bottom; r++) {
    if (hidden?.has(r)) {
      continue;
    }
    for (let c = range.left; c <= range.right; c++) {
      cells.push({ row: r, col: c });
    }
  }
  return cells;
}

/** What a copy keeps for Paste Formatting: each cell's style, and the merged cells counted from the first cell. */
export interface CopiedFormats {
  styles: ReadonlyArray<ReadonlyArray<CellStyle | null>>;
  merges: readonly MergedRange[];
}

/** A patch that clears every style property, for "Clear formatting". */
const CLEAR_PATCH: CellStylePatch = {
  bold: false,
  italic: false,
  underline: false,
  textColor: null,
  backgroundColor: null,
  borderTop: null,
  borderRight: null,
  borderBottom: null,
  borderLeft: null,
  numberFormat: null,
  fontFamily: null,
  fontSize: null,
  horizontalAlign: null,
  verticalAlign: null,
  runs: null,
};

/**
 * Cell-/range-level visual formatting for RSF worksheets: bold, italic,
 * underline, text color, font and size, background color, per-side borders, and a numeric
 * display format. Extracted from `Commands` as a cohesive slice (the pattern
 * `RangeOpsCommands` established) — `Commands` still exposes the same public
 * methods, delegating to an instance of this class.
 *
 * Every change applies to the current selection as one atomic, undoable
 * `styles` history operation (see `src/core/workbook/history.ts`). Styling is purely
 * presentational: it never touches cell values, formula results, sort, or
 * filter, so it is applied even to cells inside a sorted range or a spill
 * (unlike a value write, which those refuse). Rows hidden by an active
 * filter are skipped, matching every other range operation.
 */
export class FormatCommands {
  constructor(
    private readonly state: AppState,
    private readonly ui: NotifyPort & FormatDialogsPort,
  ) {}

  toggleBold(tab: Tab): boolean {
    return this.toggleProperty(tab, 'bold', 'history.toggleBold');
  }

  toggleItalic(tab: Tab): boolean {
    return this.toggleProperty(tab, 'italic', 'history.toggleItalic');
  }

  toggleUnderline(tab: Tab): boolean {
    return this.toggleProperty(tab, 'underline', 'history.toggleUnderline');
  }

  /** Open the Text Color dialog (preselected from the top-left selected cell) and apply the choice. */
  async promptTextColor(tab: Tab): Promise<boolean> {
    return this.promptColor(
      tab,
      'textColor',
      (current) => this.ui.chooseTextColor(current),
      'history.setTextColor',
    );
  }

  /** Open the Background Color dialog and apply the choice. */
  async promptBackgroundColor(tab: Tab): Promise<boolean> {
    return this.promptColor(
      tab,
      'backgroundColor',
      (current) => this.ui.chooseBackgroundColor(current),
      'history.setBackgroundColor',
    );
  }

  /** A color dialog for `key`, preselected from the top-left selected cell; Apply sets the color, Clear removes it. */
  private async promptColor(
    tab: Tab,
    key: 'textColor' | 'backgroundColor',
    choose: (current: string | null) => Promise<ColorDialogResult | null>,
    label: string,
  ): Promise<boolean> {
    const range = this.state.selectedRange(tab);
    const doc = tab.doc;
    if (!range || !isWorkbook(doc)) {
      return false;
    }
    const current = doc.getStyle(range.top, range.left)?.[key] ?? null;
    return applyWhileOpen<ColorDialogResult>(
      () => choose(current),
      (result) =>
        this.isStillActive(tab, doc) &&
        this.applyToSelection(tab, { [key]: result.action === 'apply' ? result.color : null }, label),
    );
  }

  /** Open the Borders dialog (preselected from the top-left selected cell) and apply the choice. */
  async promptBorders(tab: Tab): Promise<boolean> {
    const range = this.state.selectedRange(tab);
    const doc = tab.doc;
    if (!range || !isWorkbook(doc)) {
      return false;
    }
    const style = doc.getStyle(range.top, range.left);
    const current: Partial<Record<BorderSide, string>> = {};
    let currentLineStyle = null;
    let currentWidth = null;
    for (const side of BORDER_SIDES) {
      if (style?.[side] !== undefined) {
        current[side] = style[side];
        currentLineStyle ??= style[BORDER_STYLE_KEY[side]] ?? null;
        currentWidth ??= style[BORDER_WIDTH_KEY[side]] ?? null;
      }
    }
    return applyWhileOpen<BordersDialogResult>(
      (onApply) => this.ui.chooseBorders(current, currentLineStyle, currentWidth, onApply),
      (result) => {
        if (!this.isStillActive(tab, doc)) {
          return false;
        }
        if (result.action === 'preset') {
          const range = this.state.selectedRange(tab);
          return (
            range !== null &&
            this.applyPatchPerCell(
              tab,
              range,
              (row, col) => borderPresetPatch(result.preset, result, range, row, col),
              'history.setBorders',
            )
          );
        }
        const patch: CellStylePatch = { ...result.sides };
        for (const side of BORDER_SIDES) {
          if (result.sides[side] !== undefined && result.sides[side] !== null) {
            patch[BORDER_STYLE_KEY[side]] = result.lineStyle;
            patch[BORDER_WIDTH_KEY[side]] = result.width;
          }
        }
        return this.applyToSelection(tab, patch, 'history.setBorders');
      },
    );
  }

  /** Open the Number Format dialog (preselected from, and previewing, the top-left selected cell) and apply the choice. */
  async promptNumberFormat(tab: Tab): Promise<boolean> {
    const range = this.state.selectedRange(tab);
    const doc = tab.doc;
    if (!range || !isWorkbook(doc)) {
      return false;
    }
    const current = doc.getStyle(range.top, range.left)?.numberFormat ?? null;
    const value = doc.evaluateCell(range.top, range.left);
    // A date typed as text is a number under a date format alone, so only the preview of those shows it.
    const typed = value.type === 'number' && !doc.isFormulaCell(range.top, range.left);
    const text = value.type === 'string' ? value.value : typed ? value.written : undefined;
    const sample = value.type === 'number' && text === undefined ? value.value : null;
    const dateSample = text === undefined ? sample : dateFromText(text) && momentFromText(text);
    const dates = { sample: dateSample, language: doc.displayLanguage, text };
    return applyWhileOpen<NumberFormatDialogResult>(
      () => this.ui.chooseNumberFormat(current, sample, dates),
      (result) =>
        this.isStillActive(tab, doc) &&
        this.applyToSelection(
          tab,
          { numberFormat: result.action === 'apply' ? result.format : null },
          'history.setNumberFormat',
        ),
    );
  }

  /** Open the Font dialog (preselected from the top-left selected cell) and apply the choice. */
  async promptFont(tab: Tab): Promise<boolean> {
    const range = this.state.selectedRange(tab);
    const doc = tab.doc;
    if (!range || !isWorkbook(doc)) {
      return false;
    }
    const style = doc.getStyle(range.top, range.left);
    const current: FontDialogResult = {
      fontFamily: style?.fontFamily ?? null,
      fontSize: style?.fontSize ?? null,
    };
    return applyWhileOpen<FontDialogResult>(
      () => this.ui.chooseFont(current),
      (result) =>
        this.isStillActive(tab, doc) &&
        this.applyToSelection(
          tab,
          { fontFamily: result.fontFamily, fontSize: result.fontSize },
          'history.setFont',
        ),
    );
  }

  /**
   * Apply a preset number format to the selection in one step (the
   * Ctrl+Shift+1 / 4 / 5 keys). Currency follows the display language: yen
   * with no decimals in Japanese, dollars with two decimals otherwise.
   */
  applyNumberPreset(tab: Tab, preset: 'number' | 'currency' | 'percent'): boolean {
    if (!isWorkbook(tab.doc)) {
      return false;
    }
    const currency = localCurrency();
    const format: NumberFormat =
      preset === 'number'
        ? { kind: 'number', decimals: 2, thousands: true }
        : preset === 'percent'
          ? { kind: 'percent', decimals: 0, thousands: false }
          : {
              kind: 'currency',
              decimals: currency.decimals,
              thousands: true,
              currencySymbol: currency.symbol,
            };
    return this.applyToSelection(tab, { numberFormat: format }, 'history.setNumberFormat');
  }

  /**
   * Paste Formatting: give the selection the copied cells' styles and merged
   * cells (values untouched), as one undoable entry. Like a paste, it starts
   * at the selection's top-left cell and repeats the copied pattern over a
   * larger selection whose size is an exact multiple of it. Cells past the
   * sheet's current edge and rows hidden by a filter are skipped.
   */
  pasteStyles(tab: Tab, { styles, merges }: CopiedFormats): boolean {
    const doc = tab.doc;
    const dest = this.state.selectedRange(tab);
    if (!isWorkbook(doc) || !dest || styles.length === 0 || styles[0].length === 0) {
      return false;
    }
    const srcH = styles.length;
    const srcW = styles[0].length;
    const destH = dest.bottom - dest.top + 1;
    const destW = dest.right - dest.left + 1;
    const tile =
      !isOneCell(tab, dest) && (destH > srcH || destW > srcW) && destH % srcH === 0 && destW % srcW === 0;
    const area = {
      top: dest.top,
      left: dest.left,
      bottom: Math.min(dest.top + (tile ? destH : srcH), doc.rowCount) - 1,
      right: Math.min(dest.left + (tile ? destW : srcW), doc.columnCount) - 1,
    };
    if (area.bottom < area.top || area.right < area.left) {
      return false;
    }
    const merged = this.pastedMerges(tab, doc, area, { merges, height: srcH, width: srcW });
    if ('split' in merged) {
      announceSplit(this.state, merged.split);
      return false;
    }
    const hidden = this.state.hiddenRows(tab);
    const sheetId = doc.activeSheetId;
    const changes: StyleChange[] = [];
    for (const { row, col } of rangeCells(area, hidden)) {
      const before = doc.getStyle(row, col);
      const after = styles[(row - area.top) % srcH][(col - area.left) % srcW];
      if (!cellStylesEqual(before, after)) {
        changes.push({ row, col, before, after });
      }
    }
    const applied = this.state.pushEntry(tab, {
      label: 'history.pasteFormats',
      sheetId,
      ops: [
        { type: 'merges', before: doc.activeSheet.merges, after: merged.merges, sheetId },
        { type: 'styles', changes, sheetId },
      ],
    });
    this.state.setSelection(tab, { row: area.top, col: area.left }, { row: area.bottom, col: area.right });
    if (applied && merged.hiding) {
      this.ui.notify(t('notify.mergeWouldHide'), 'info');
    }
    return applied;
  }

  /**
   * The sheet's merged cells after the copied ones are repeated over `area`,
   * in place of those there: `split` names one that would be taken apart.
   * Copied ones that would hide a value are left out (`hiding`), and rows that
   * a filter hides or a sort shows elsewhere keep the merged cells they have.
   */
  private pastedMerges(
    tab: Tab,
    doc: RsfDocument,
    area: CellRange,
    copied: { merges: readonly MergedRange[]; height: number; width: number },
  ): { merges: readonly MergedRange[]; hiding: boolean } | { split: MergedRange } {
    const { merges } = doc.activeSheet;
    if ((merges.length === 0 && copied.merges.length === 0) || doc.sort || this.state.hiddenRows(tab)) {
      return { merges, hiding: false };
    }
    const there = mergesAfterRangeMove(merges, area, area);
    if ('split' in there) {
      return there;
    }
    const added: MergedRange[] = [];
    let hiding = false;
    for (let top = area.top; top <= area.bottom; top += copied.height) {
      for (let left = area.left; left <= area.right; left += copied.width) {
        for (const block of copied.merges) {
          const at = {
            top: top + block.top,
            left: left + block.left,
            bottom: Math.min(top + block.bottom, area.bottom),
            right: Math.min(left + block.right, area.right),
          };
          const hides = rangeCells(at, null).some(
            ({ row, col }) => (row !== at.top || col !== at.left) && doc.getValue(row, col) !== '',
          );
          hiding ||= hides;
          if (!hides) {
            added.push(at);
          }
        }
      }
    }
    const all = tidyMerges([...withoutMerges(merges, area), ...added], doc.rowCount, doc.columnCount);
    return { merges: all, hiding };
  }

  /**
   * The style change a single-cell edit brings to the cell's rich text
   * (RSF grid worksheets only), or null when there is none. `runs` from the
   * cell editor replaces the formatted parts (null clears them); left out,
   * they carry over from the old text to the new (`remapRuns`). Runs that
   * no longer matched the cell's text are dropped.
   */
  styleForEdit(
    tab: Tab,
    row: number,
    col: number,
    value: string,
    runs: TextRun[] | null | undefined,
  ): { before: CellStyle | null; after: CellStyle | null } | null {
    const doc = tab.doc;
    if (!isWorkbook(doc) || doc.activeSheet.kind !== 'grid') {
      return null;
    }
    if (row < 0 || row >= doc.rowCount || col < 0 || col >= doc.columnCount) {
      return null;
    }
    const before = doc.getStyle(row, col);
    const current = doc.getValue(row, col);
    if (runs === undefined && (!before?.runs || current === value)) {
      return null;
    }
    const next = runs === undefined ? remapRuns(current, value, runsForText(before?.runs, current)) : runs;
    const nextRuns = next && runsForText(next, value) ? next : null;
    if (runsEqual(before?.runs, nextRuns ?? undefined)) {
      return null;
    }
    return { before, after: applyCellStylePatch(before, { runs: nextRuns }) };
  }

  /**
   * Commit one cell's new input together with its new style (rich text) as
   * one undoable entry; either part may be unchanged.
   */
  editCellWithStyle(
    tab: Tab,
    row: number,
    col: number,
    value: string,
    before: CellStyle | null,
    after: CellStyle | null,
  ): boolean {
    const doc = tab.doc;
    if (!isWorkbook(doc)) {
      return false;
    }
    const sheetId = doc.activeSheetId;
    const previous = doc.getValue(row, col);
    const ops: Operation[] = [];
    const changes: CellChange[] = previous === value ? [] : [{ row, col, before: previous, after: value }];
    if (changes.length > 0) {
      ops.push({ type: 'cells', changes, sheetId });
    }
    ops.push({ type: 'styles', changes: [{ row, col, before, after }], sheetId });
    const typed = changes.length > 0 || runsEqual(before?.runs, after?.runs);
    const label = typed ? 'history.editCell' : 'history.formatText';
    return this.state.pushEntry(tab, { label, sheetId, ops }, changes);
  }

  /** Remove every style property from the selection (values are untouched). */
  clearFormatting(tab: Tab): boolean {
    return this.applyToSelection(tab, CLEAR_PATCH, 'history.clearFormatting');
  }

  /**
   * Whether the selection is currently "on" for a boolean property — true
   * only when every visible cell in it already has the property set (the
   * same "uniform selection" rule spreadsheets use for Bold/Italic/
   * Underline). Drives both the next toggle's direction and the menu's
   * checked state.
   */
  isActive(tab: Tab, key: 'bold' | 'italic' | 'underline'): boolean {
    const doc = tab.doc;
    if (!isWorkbook(doc)) {
      return false;
    }
    const range = this.state.selectedRange(tab);
    if (!range) {
      return false;
    }
    return this.shownCells(tab, range).every(({ row, col }) => doc.getStyle(row, col)?.[key]);
  }

  /** The cells of `range` a person sees: not in a hidden row, nor under a merged cell. */
  private shownCells(tab: Tab, range: CellRange): Array<{ row: number; col: number }> {
    const merges = mergesOf(tab);
    return rangeCells(range, this.state.hiddenRows(tab)).filter(({ row, col }) => !merges.covers(row, col));
  }

  /**
   * Whether a still-open format panel may apply to `tab`: it is still the
   * active tab and still shows the document the panel was opened for (the
   * panel stays open across applies, so the user may have switched away).
   * Each apply then targets whatever range is selected at that moment.
   */
  private isStillActive(tab: Tab, doc: Tab['doc']): boolean {
    return tab.doc === doc && this.state.activeTab === tab;
  }

  /**
   * Whether every visible selected cell has `align` as an alignment of its
   * own. A cell with none follows its value (`autoAlign`: a number or a date
   * on the right, anything else on the left), and no alignment shows as
   * pressed for it. Drives the menu and toolbar pressed state.
   */
  isAlignActive(tab: Tab, align: HorizontalAlign): boolean {
    const doc = tab.doc;
    const range = this.state.selectedRange(tab);
    if (!isWorkbook(doc) || !range) {
      return false;
    }
    return this.shownCells(tab, range).every(
      ({ row, col }) => doc.getStyle(row, col)?.horizontalAlign === align,
    );
  }

  /**
   * Align the selection's text left, center or right, as one undo step.
   * Pressing the alignment the whole selection already has takes it back to
   * the automatic alignment, which follows each cell's value.
   */
  setHorizontalAlign(tab: Tab, align: HorizontalAlign): boolean {
    const next = this.isAlignActive(tab, align) ? null : align;
    return this.applyToSelection(tab, { horizontalAlign: next }, 'history.setAlign');
  }

  /** Whether every visible selected cell sits at `align` up and down (no alignment of its own: the middle). */
  isVerticalAlignActive(tab: Tab, align: VerticalAlign): boolean {
    const doc = tab.doc;
    const range = this.state.selectedRange(tab);
    if (!isWorkbook(doc) || !range) {
      return false;
    }
    return this.shownCells(tab, range).every(
      ({ row, col }) => (doc.getStyle(row, col)?.verticalAlign ?? 'middle') === align,
    );
  }

  /**
   * Put the selection's text at the top, middle or bottom of its rows, as
   * one undo step. The middle is the default, so it is stored as no value.
   */
  setVerticalAlign(tab: Tab, align: VerticalAlign): boolean {
    return this.applyToSelection(
      tab,
      { verticalAlign: align === 'middle' ? null : align },
      'history.setVerticalAlign',
    );
  }

  private toggleProperty(tab: Tab, key: 'bold' | 'italic' | 'underline', label: string): boolean {
    return this.applyToSelection(tab, { [key]: !this.isActive(tab, key) }, label);
  }

  private applyToSelection(tab: Tab, patch: CellStylePatch, label: string): boolean {
    const range = this.state.selectedRange(tab);
    if (!range) {
      return false;
    }
    return this.applyPatch(tab, range, patch, label);
  }

  private applyPatch(tab: Tab, range: CellRange, patch: CellStylePatch, label: string): boolean {
    return this.applyPatchPerCell(tab, range, () => patch, label);
  }

  /** Apply the patch `patchAt` gives each visible cell of `range` (null leaves it alone) as one undo step. */
  private applyPatchPerCell(
    tab: Tab,
    range: CellRange,
    patchAt: (row: number, col: number) => CellStylePatch | null,
    label: string,
  ): boolean {
    const doc = tab.doc;
    if (!isWorkbook(doc)) {
      return false;
    }
    const hidden = this.state.hiddenRows(tab);
    const sheetId = doc.activeSheetId;
    const changes: StyleChange[] = [];
    for (let r = range.top; r <= range.bottom; r++) {
      if (hidden?.has(r)) {
        continue;
      }
      for (let c = range.left; c <= range.right; c++) {
        const patch = patchAt(r, c);
        if (!patch) {
          continue;
        }
        const before = doc.getStyle(r, c);
        const after = applyCellStylePatch(before, patch);
        if (!cellStylesEqual(before, after)) {
          changes.push({ row: r, col: c, before, after });
        }
      }
    }
    if (changes.length === 0) {
      return false;
    }
    return this.state.pushEntry(tab, { label, sheetId, ops: [{ type: 'styles', changes, sheetId }] });
  }
}
