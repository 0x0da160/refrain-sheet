// SPDX-License-Identifier: MIT
/**
 * What the command layer asks of a JSON or YAML sheet's editor: Format >
 * JSON and YAML and the data toolbar run through it. The UI implements it
 * (`ui/shell/surfaces.ts` hands over the JSON and YAML sheet views), so the
 * app layer never imports the views.
 */

/** The kinds of sheet whose text is data: JSON and YAML. */
export type DataSheetKind = 'json' | 'yaml';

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
