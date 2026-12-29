// SPDX-License-Identifier: MIT
/**
 * What the command layer asks of the active Markdown sheet's editor: Format
 * > Markdown, Insert > Link… and Table, Insert > Rows & Columns in a table,
 * Copy Table or Document As…, and the Markdown toolbar run through it. The UI
 * implements it (`ui/shell/surfaces.ts` hands over the Markdown sheet view), so
 * the app layer never imports the view.
 */
import type { MarkdownBlock } from '../../core/markdown';
import type { MarkdownBlockKind } from '../../core/markdown/block-kinds';
import type { MarkdownTableEdit, MarkdownTablePlace } from '../../core/markdown/table-edit';
import type { MarkdownThemeSettings } from '../../core/markdown/theme';

/** The marks on a run of text: bold, italic, code. */
export type MarkdownMark = 'strong' | 'em' | 'code';

/** A paragraph, table or other block, as it is shown and as it is written in the source. */
export interface MarkdownPickedBlock {
  block: MarkdownBlock;
  source: string;
}

export interface MarkdownEditorPort {
  /** Whether the sheet shows its formatted view (見たまま) rather than its Markdown text. */
  formatted(): boolean;
  setFormatted(formatted: boolean): void;
  /** The kind of the block holding the caret in the formatted view, or null (no caret yet, or a table). */
  blockKind(): MarkdownBlockKind | null;
  setBlockKind(kind: MarkdownBlockKind): void;
  /** Whether the selected text is entirely in `mark`. */
  markActive(mark: MarkdownMark): boolean;
  toggleMark(mark: MarkdownMark): void;
  /** Whether the caret is in text that takes marks and links: not in a code block, nor before any click. */
  caretInText(): boolean;
  /**
   * Remember the selection a link is being chosen for and return its address
   * now ('' when it is no link), or null when there is no text to link.
   */
  beginLink(): string | null;
  /** Link the remembered selection to `href` ('' takes the link off); null only puts the selection back. */
  endLink(href: string | null): void;
  /** A new table after the caret's block: a header row of `columns` empty cells, then `rows` empty rows. */
  insertTable(columns: number, rows: number): void;
  /** Which cell of its table the caret is in, and the size of that table; null when it is in no table. */
  tablePlace(): MarkdownTablePlace | null;
  /** Add a row or column beside the caret's cell, or delete the cell's row or column: one step for Undo. */
  editTable(edit: MarkdownTableEdit): void;
  /** The block the caret is in or that was last pressed, also in a protected file; null when there is none, or it is empty. */
  pickedBlock(): MarkdownPickedBlock | null;
  /** The whole document as it is written. */
  source(): string;
  /** Show the tables as `getMarkdownTableView` now says. */
  refreshTables(): void;
  /** Show the picked table in a window of its own, as large as the screen allows. */
  enlargeTable(): void;
  /** Whether the preview panel is open (beside the Markdown text only). */
  previewShown(): boolean;
  setPreviewShown(shown: boolean): void;
  /** Show the preview and the formatted view in theme `id`, whose settings are `theme` (already stored), at the stored line spacing and width. */
  applyTheme(id: string, theme: MarkdownThemeSettings): void;
  /** Open the side panel that chooses and changes the display theme, showing each change at once. */
  editThemes(): void;
}
