// SPDX-License-Identifier: MIT
/**
 * What the command layer asks of a text sheet's editor. The UI implements it
 * (`ui/shell/surfaces.ts` hands over the views), so the app layer never
 * imports them.
 */
import type { TextFileKind } from '../../core/interchange/text-file';
import type { Indentation } from '../../core/source/indentation';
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

/** What Edit > Lines does to the lines selected, or to the caret's line. */
export type LineEdit =
  | 'moveUp'
  | 'moveDown'
  | 'duplicate'
  | 'delete'
  | 'toggleComment'
  | 'sortAscending'
  | 'sortDescending'
  | 'removeDuplicates'
  | 'trimEnds';

/** What sorting, removing duplicates or trimming came to. */
export interface LinesEdited {
  /** How many lines were sorted, removed or trimmed; 0 when nothing had to change. */
  readonly lines: number;
  /** How many keep the blanks at their end, which break the line in Markdown. */
  readonly kept: number;
}

/** The characters selected in a text, or all of them when none are, as the part in each line. */
export interface TextParts {
  /** False when nothing is selected, and this is the whole text. */
  readonly selected: boolean;
  readonly lines: readonly string[];
  /** The number, from 1, of the line that the part at `index` is in. */
  lineNumber(index: number): number;
}

/**
 * Which cursors Edit > Select adds: at the same characters as those selected, in
 * the next line, at the end of each line selected, or over the same columns of them.
 */
export type AddCursors = 'nextSame' | 'allSame' | 'above' | 'below' | 'lineEnds' | 'rectangle';

/** What came of it: `noWord` when there is no word at the cursor to look for. */
export type CursorsAdded = 'added' | 'none' | 'noWord' | 'tooMany';

/** Edit > Lines > Indentation…: how the text is indented now, and what can be done about it. */
export interface IndentationDialogInput {
  readonly current: Indentation;
  readonly kind: TextFileKind;
  /** The text cannot be changed, only how it is shown and what Tab types once it can. */
  readonly readOnly: boolean;
}

export interface IndentationChoice {
  readonly indentation: Indentation;
  /** Change the lines that are indented already, too. */
  readonly convert: boolean;
}

/** Where Edit > Lines > Insert Numbers… puts them. */
export interface NumberPlaces {
  readonly count: number;
  /** At the start of each line selected; otherwise in place of what is selected at each cursor. */
  readonly lineStarts: boolean;
}

/** The editor of a text sheet that shows its lines, for Go to Line, Edit > Select, Edit > Lines and Clean Up Values. */
export interface TextLinesPort {
  caret(): CaretPosition;
  /** Put the caret at the start of this line (from 1), in view, and give the text the keyboard. */
  goToLine(line: number): void;
  /** Add cursors, so that what is typed goes in at each one. In a protected text they only select. */
  addCursors(add: AddCursors): CursorsAdded;
  /** Whether this kind of text has comments (`src/core/source/comments.ts`). */
  readonly hasComments: boolean;
  /**
   * Edit whole lines as one step of Undo. Sorting, removing duplicates and
   * trimming take the lines selected, or all of them when the selection stays
   * within one. `markdown` says that the text is Markdown.
   */
  editLines(edit: LineEdit, markdown: boolean): LinesEdited;
  /** How the text is indented: as its lines tell when it opens, or as was chosen. */
  readonly indentation: Indentation;
  /** Indent as `to` from now on, and with `convert` the lines that are indented already, as one step of Undo; says how many changed. */
  changeIndentation(to: Indentation, convert: boolean): number;
  numberPlaces(): NumberPlaces;
  /** Put a text at each of those places, from the top down, as one step of Undo. */
  insertAtPlaces(texts: readonly string[]): void;
  partsToConvert(): TextParts;
  /** Put `convert`'s text in place of each of those parts, as one step of Undo; says how many changed. */
  convertParts(convert: (part: string) => string): number;
}
