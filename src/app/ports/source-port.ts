// SPDX-License-Identifier: MIT
/**
 * What the command layer asks of a text sheet's editor. The UI implements it
 * (`ui/shell/surfaces.ts` hands over the views), so the app layer never
 * imports them.
 */
import type { CaretPosition } from '../../core/text-editing';

/** The kinds of sheet whose text is data: JSON and YAML. */
export type DataSheetKind = 'json' | 'yaml';

/** A JSON or YAML sheet's editor: Format > JSON and YAML and the data toolbar run through it. */
export interface SourceSheetPort {
  /**
   * Indent the text the standard way, in place, as one undoable edit. Text
   * with a syntax error is left as typed and the error reported.
   */
  format(): void;
  /**
   * Check the text now. With an error, put the caret on it and return false;
   * with none, return true.
   */
  checkSyntax(): boolean;
  /** Whether the preview panel is open beside the text. */
  previewShown(): boolean;
  setPreviewShown(shown: boolean): void;
}

/** The editor of a text sheet that shows its lines, for Go to Line. */
export interface TextLinesPort {
  caret(): CaretPosition;
  /** Put the caret at the start of this line (from 1), in view, and give the text the keyboard. */
  goToLine(line: number): void;
}
