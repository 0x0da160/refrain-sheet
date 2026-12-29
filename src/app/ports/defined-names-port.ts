// SPDX-License-Identifier: MIT
/** What the app layer gives the panel of the defined names (Insert > Defined Names…). */

/**
 * The cell a definition is shown and entered for: what it does not fix with
 * `$` counts from there, and what has no worksheet is on the one of the cell.
 */
export interface NamedFrom {
  sheetId: string;
  row: number;
  col: number;
}

export interface DefinedNameDraft {
  name: string;
  /** What it stands for, as entered: a formula, a value or a text. */
  meaning: string;
  /** The worksheet it is the own name of, by its id; null for the whole file. */
  sheetId: string | null;
  comment: string;
}

export interface DefinedNameEntry extends DefinedNameDraft {
  /** Tells it from the others. */
  id: string;
  /** Whether it stands for cells, which can be shown. */
  isPlace: boolean;
}

/** What keeps a draft from being a name. */
export type DefinedNameProblem =
  'noName' | 'badName' | 'taken' | 'tableName' | 'noMeaning' | 'badMeaning' | 'tooMany';

export interface DefinedNamesInput {
  /** The cell that is active now. */
  from(): NamedFrom;
  /**
   * The names that have `search` in them or in what they stand for, by their
   * alphabet and as they read in the cell `from`: no more than `most`, and how
   * many there are.
   */
  entries(from: NamedFrom, search: string, most: number): { list: DefinedNameEntry[]; count: number };
  /** The name with the id `id` as it reads in the cell `from`; null when it is gone. */
  entry(id: string, from: NamedFrom): DefinedNameEntry | null;
  sheets(): ReadonlyArray<{ id: string; name: string }>;
  /** The selected cells, as what a name stands for. */
  selected(): string;
  /** Whether `meaning` counts from the cell it is entered for. */
  isRelative(meaning: string): boolean;
  /** What is wrong with `draft` as a new name, or in place of the one with the id `of`. */
  check(draft: DefinedNameDraft, from: NamedFrom, of: string | null): DefinedNameProblem | null;
  /** Take the draft; resolves with the id the name has then, or null when nothing was changed. */
  save(draft: DefinedNameDraft, from: NamedFrom, of: string | null): Promise<string | null>;
  remove(id: string): void;
  /** Select the cells a name stands for. */
  show(id: string): void;
  /** Tells `listener` of every change that could be one of the names, until the result is called. */
  onChange(listener: () => void): () => void;
}

export interface DefinedNamesPort {
  /** Show the panel; resolves when it is closed. */
  showDefinedNames(input: DefinedNamesInput): Promise<void>;
}
