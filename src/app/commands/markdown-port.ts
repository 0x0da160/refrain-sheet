// SPDX-License-Identifier: MIT
/**
 * What the command layer asks of the active Markdown sheet's editor: Format
 * > Markdown, Insert > Link… and Table, and the Markdown toolbar run through
 * it. The UI implements it (`ui/shell/surfaces.ts` hands over the Markdown
 * sheet view), so the app layer never imports the view.
 */
import type { MarkdownBlockKind } from '../../core/markdown-block-kinds';
import type { MarkdownThemeSettings } from '../../core/markdown-theme';

/** The marks on a run of text: bold, italic, code. */
export type MarkdownMark = 'strong' | 'em' | 'code';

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
  /** A new table after the caret's block: a header row of empty cells showing `placeholders`, then `rows` empty rows. */
  insertTable(placeholders: readonly string[], rows: number): void;
  /** Whether the preview panel is open (beside the Markdown text only). */
  previewShown(): boolean;
  setPreviewShown(shown: boolean): void;
  /** Show the preview and the formatted view in theme `id`, whose settings are `theme` (already stored). */
  applyTheme(id: string, theme: MarkdownThemeSettings): void;
  /** Open the side panel that chooses and changes the display theme, showing each change at once. */
  editThemes(): void;
}
