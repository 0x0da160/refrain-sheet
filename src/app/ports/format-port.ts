// SPDX-License-Identifier: MIT
/** The dialogs of the Format menu, and what they take and give back. */
import type { MarkdownBlockKind } from '../../core/markdown/block-kinds';
import type { MarkdownTableEdit, MarkdownTablePlace } from '../../core/markdown/table-edit';
import type { MarkdownLineSpacing, MarkdownTableView, MarkdownTextWidth } from '../../core/markdown/theme';
import type { BorderPreset } from '../../core/workbook/border-presets';
import type {
  BorderDash,
  BorderLineStyle,
  BorderSide,
  BorderWidth,
  NumberFormat,
} from '../../core/workbook/cell/style';
import type { TextRotation, TextSpread } from '../../core/workbook/cell/text-layout';
import type { DisplayLanguageId } from '../../core/workbook/display-language';
import type { ApplyHandler } from './ui-port';

/** What the Text/Background Color dialog resolved to (null = cancelled, nothing changes). */
export type ColorDialogResult = { action: 'apply'; color: string } | { action: 'clear' };

/**
 * What the Borders dialog resolved to (null = cancelled, nothing changes):
 * either every side's next state for each selected cell (`'apply'`), or a
 * preset drawn across the selected range (`'preset'`: its outline, the
 * lines inside it, one edge, every line, or none).
 */
export type BordersDialogResult =
  | {
      action: 'apply';
      sides: Partial<Record<BorderSide, string | null>>;
      /** Line style/width applied to every side being set (checked) by this apply. */
      lineStyle: BorderLineStyle;
      width: BorderWidth;
    }
  | {
      action: 'preset';
      preset: BorderPreset;
      color: string;
      lineStyle: BorderLineStyle;
      width: BorderWidth;
      dash?: BorderDash;
    };

/**
 * What the Font dialog resolved to (null = cancelled, nothing changes): the
 * selection's font family and size in points, each null to go back to the
 * sheet's own.
 */
/** What the records of a JSON or YAML text open as. */
export type TableChoice = 'here' | 'sheet' | 'csv' | 'tsv' | 'jsonl';

export interface FontDialogResult {
  fontFamily: string | null;
  fontSize: number | null;
}

/** What Copy Table or Document As… copies: the picked block or the whole document, formatted or in a notation. */
export interface MarkdownCopyChoice {
  scope: 'block' | 'document';
  format: 'formatted' | 'markdown' | 'backlog';
}

/**
 * What becomes of text too long for its cell: as the sheet does it, the next
 * line, over the blank cells beside it (`cut`), an ellipsis at the edge of the
 * cell, or smaller letters.
 */
export type LongText = 'sheet' | 'wrap' | 'cut' | 'ellipsis' | 'shrink';

/** How the text of the selected cells is laid out in them. */
export interface TextLayoutChoice {
  long: LongText;
  /** Steps away from the side the text is at. */
  indent: number;
  rotation: TextRotation | null;
  spread: TextSpread | null;
}

/** What the Number Format dialog resolved to (null = cancelled, nothing changes). */
export type NumberFormatDialogResult = { action: 'apply'; format: NumberFormat } | { action: 'clear' };

/** What the Number Format dialog's date preview draws: the cell's date, and the workbook's weekday language. */
export interface NumberFormatDatePreview {
  /** The top-left selected cell's date serial (its number, or the date its text names), or null. */
  sample: number | null;
  /** The workbook's language for weekday names (`TEXT()`'s, File > This File > Date and Weekday Language…). */
  language: DisplayLanguageId;
  /** The cell's text, when it holds one. */
  text?: string;
}

/** Cell formatting pickers. */
export interface FormatDialogsPort {
  /**
   * Text Color: a color picker preselected from `current` (null when the
   * selection has none, or is mixed). Resolves with the chosen color,
   * `'clear'` to remove it, or null when closed (nothing changes).
   */
  chooseTextColor(current: string | null): Promise<ColorDialogResult | null>;
  /** Background Color — see {@link chooseTextColor}. */
  chooseBackgroundColor(current: string | null): Promise<ColorDialogResult | null>;
  /**
   * The Borders dialog: a preset to draw across the selection (outline,
   * inside lines, one edge, all, none) with a color, line style and width
   * preselected from `current`. Each choice is applied through `onApply` at
   * once; resolves null when closed.
   */
  chooseBorders(
    current: Partial<Record<BorderSide, string>>,
    currentLineStyle: BorderLineStyle | BorderDash | null,
    currentWidth: BorderWidth | null,
    onApply?: ApplyHandler<BordersDialogResult>,
  ): Promise<BordersDialogResult | null>;
  /**
   * The Number Format dialog: number, percent, currency or date with their
   * fields, or a format code, preselected from `current` (null: none, or
   * mixed). It previews `sample` (the top-left selected cell's number) or
   * `dates` in the format. Resolves with the chosen format, `'clear'` to
   * remove it, or null when closed (nothing changes).
   */
  chooseNumberFormat(
    current: NumberFormat | null,
    sample?: number | null,
    dates?: NumberFormatDatePreview,
  ): Promise<NumberFormatDialogResult | null>;
  /**
   * The Font dialog: a font family and a size, preselected from `current`
   * (the top-left selected cell's). Resolves with the choice, or null when
   * closed (nothing changes).
   */
  chooseFont(current: FontDialogResult): Promise<FontDialogResult | null>;
  /**
   * The Text Layout dialog, preselected from `current` (the top-left selected
   * cell's). Resolves with what the person changed, or null when closed.
   */
  /** `hasEllipsis`: whether the file can keep that choice for long text. */
  chooseTextLayout(
    current: TextLayoutChoice,
    hasEllipsis: boolean,
  ): Promise<Partial<TextLayoutChoice> | null>;
  /** Format > Markdown > Paragraph Type…: a small list under the button, `current` marked. Null: closed. */
  chooseMarkdownBlockKind(current: MarkdownBlockKind | null): Promise<MarkdownBlockKind | null>;
  /** View > Markdown > Line Spacing…: the same small list, for how far apart the lines are. Null: closed. */
  chooseMarkdownLineSpacing(current: MarkdownLineSpacing): Promise<MarkdownLineSpacing | null>;
  /** View > Markdown > Text Width…: the same small list; `current` can be a width set by dragging. Null: closed. */
  chooseMarkdownTextWidth(current: MarkdownTextWidth): Promise<MarkdownTextWidth | null>;
  /**
   * View > Markdown > Table View…: fit or scroll them, or see one in a window
   * of its own (`enlarge`), offered only when a table is picked. Null: closed.
   */
  chooseMarkdownTableView(
    current: MarkdownTableView,
    canEnlarge: boolean,
  ): Promise<MarkdownTableView | 'enlarge' | null>;
  /** Edit > Copy As > Copy Table or Document As…: what to copy, and as what. `picked` is the block there is to copy. Null: closed. */
  chooseMarkdownCopy(picked: 'table' | 'text' | null): Promise<MarkdownCopyChoice | null>;
  /**
   * Insert > Link…: the address for the selected text, `current` filled in
   * when it is a link already. An empty string takes the link off; null: closed.
   */
  chooseMarkdownLink(current: string): Promise<string | null>;
  /**
   * Format > Markdown > Table Rows & Columns…: what to do beside the caret's
   * cell, `place`, in a small list where what cannot be done is greyed. Null: closed.
   */
  chooseMarkdownTableEdit(place: MarkdownTablePlace): Promise<MarkdownTableEdit | null>;
  /**
   * Sheet > Convert > To Table…: as what to open the records of a JSON or YAML
   * text, in a small list; `here` (offered when `canEditHere`) edits them as a
   * table in the same file. Null: closed.
   */
  chooseTableFormat(canEditHere: boolean): Promise<TableChoice | null>;
}
