// SPDX-License-Identifier: MIT
/**
 * The defined names of a workbook as an `.xlsx` file has them. One the format
 * cannot hold is left out, and with it every formula that uses it: those are
 * written as their results.
 */
import type { IsName } from '../../../formula';
import { markedDefinition } from '../../../formula/definition';
import { definitionFormula } from '../../../formula/names';
import type { NameBook, WorkbookName } from '../../../workbook/names';
import { encodeXString, escapeXml, tag } from '../xml';
import { type FileNames, MAX_STORED_LENGTH, storedFormula } from './formula';

/** A defined name of a file, or one the format reserves (`_xlnm.Print_Area`). */
export interface NameInFile {
  name: string;
  /** The place among all sheets of the file of the one it is for; null for the whole workbook. */
  sheet: number | null;
  /** What it stands for, or null when it is not to be there. */
  formula: string | null;
  comment?: string;
  hidden?: boolean;
}

export interface DefinedNameElement extends NameInFile {
  formula: string;
}

/** The element of a name. */
export function newDefinedName({ name, sheet, formula, comment, hidden }: DefinedNameElement): string {
  const note = comment === undefined ? undefined : encodeXString(comment);
  return tag('definedName', { name, comment: note, localSheetId: sheet, hidden }, escapeXml(formula));
}

/** Names inside names that are followed: as many as formulas are worked out with. */
const MAX_DEPTH = 32;

export class StoredNames {
  /** What was worked out; null for a name the file cannot have. */
  private readonly known = new Map<WorkbookName, string | null>();
  private depth = 0;

  constructor(
    private readonly names: NameBook,
    /** {@link FileNames.sheet}. */
    private readonly sheet: FileNames['sheet'],
    /** {@link FileNames.hasPivots}. */
    private readonly hasPivots = false,
  ) {}

  /** What formulas on the worksheet `sheetId` (null for the definition of a name of the workbook) may refer to. */
  on(sheetId: string | null): FileNames {
    const isName: IsName = (name, sheet) => {
      const found = this.names.find(name, sheetId, sheet);
      return found !== null && this.textOf(found) !== null;
    };
    const isUndefined: IsName = (name, sheet) => this.names.find(name, sheetId, sheet) === null;
    return { sheet: this.sheet, isName, isUndefined, hasPivots: this.hasPivots };
  }

  /** What the file says that `name` stands for, or null when it cannot have it. */
  textOf(name: WorkbookName): string | null {
    const known = this.known.get(name);
    if (known !== undefined || this.depth >= MAX_DEPTH) {
      return known ?? null;
    }
    this.known.set(name, ''); // one inside itself: whether the file can have it is for the rest to say
    this.depth += 1;
    const stored = storedFormula(definitionFormula(name.formula), this.on(name.sheetId), {
      isDefinition: true,
    });
    this.depth -= 1;
    const text = stored === null ? null : markedDefinition(`=${stored}`).slice(1);
    const kept = text !== null && text.length <= MAX_STORED_LENGTH ? text : null;
    this.known.set(name, kept);
    return kept;
  }
}
