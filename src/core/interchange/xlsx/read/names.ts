// SPDX-License-Identifier: MIT
/**
 * The defined names of an `.xlsx` file as the workbook has them. The names the
 * format keeps for itself (`_xlnm.Print_Area`) are not among them, and neither
 * are those the app has nothing for: a macro, a place in another file, or a
 * name it does not allow. A formula with one of these has it written out
 * (`./formula.ts`).
 */
import { isFormulaSyntax, type AstNode } from '../../../formula';
import { definitionFormula, isNameText, nameKey } from '../../../formula/names';
import { MAX_NAME_COMMENT, MAX_NAMES, NameBook, nameKeyOn, type WorkbookName } from '../../../workbook/names';
import { boolAttr, decodeXString, numAttr, type XmlNode } from '../xml';
import { type FormulaScope, translateFormula } from './formula';

/** A name of the format itself. */
export const BUILT_IN = /^_xlnm\./i;

/** What the definitions of names go by: the scope of a sheet, by its place in the file, and that of the workbook for null. */
export type ScopeOf = (sheet: number | null) => FormulaScope | null;

/** A defined name of the file, and the sheet it is the own name of, by its place in the file. */
export interface FileName extends Omit<WorkbookName, 'sheetId'> {
  sheet: number | null;
}

/** What the definition `text` is in the app, or null when it has no such formula. */
function definitionOf(text: string, scope: FormulaScope): string | null {
  const read = translateFormula(text.trim().replace(/^=/, ''), scope, 0, 0);
  return read.ok && isFormulaSyntax(definitionFormula(read.src)) ? read.src : null;
}

/** Any name at all: what it stands for is known once all of them are read. */
const SOMETHING: AstNode = { kind: 'blank' };

/** The names among the `definedName` elements `nodes` that the app can have, in the file's order. */
export function readNames(nodes: readonly XmlNode[], scopeOf: ScopeOf): FileName[] {
  const taken = new Set<string>();
  const found = nodes.flatMap(({ attrs, text }) => {
    const { name = '', localSheetId, comment = '' } = attrs;
    const sheet = numAttr(localSheetId);
    const key = nameKeyOn(name, sheet === null ? null : String(sheet));
    const isMacro = [attrs.function, attrs.vbProcedure, attrs.xlm].some((flag) => boolAttr(flag));
    if (BUILT_IN.test(name) || isMacro || !isNameText(name) || taken.has(key) || taken.size >= MAX_NAMES) {
      return [];
    }
    taken.add(key);
    const note = decodeXString(comment).slice(0, MAX_NAME_COMMENT);
    return [
      {
        name,
        sheet,
        text,
        ...(note ? { comment: note } : {}),
        ...(boolAttr(attrs.hidden) ? { hidden: true } : {}),
      },
    ];
  });
  const known = new Set(found.map(({ name }) => nameKey(name)));
  const scopes = new Map<number | null, FormulaScope | null>();
  const scopeOn = (sheet: number | null): FormulaScope | null => {
    let own = scopes.get(sheet);
    if (own === undefined) {
      const scope = scopeOf(sheet);
      own = scope && {
        ...scope,
        sheet: '', // the cells of a table are named with their worksheet
        tableAt: () => null,
        kept: (name) => (known.has(nameKey(name)) ? SOMETHING : null),
      };
      scopes.set(sheet, own);
    }
    return own;
  };
  return found.flatMap(({ text, ...own }) => {
    const scope = scopeOn(own.sheet);
    const formula = scope && definitionOf(text, scope);
    return formula ? [{ ...own, formula }] : [];
  });
}

/** The names of a file by the worksheets the app has them for, whose names take the place of ids. */
export function nameBookOf(names: readonly WorkbookName[]): NameBook {
  const own = new Set(names.map(({ sheetId }) => sheetId));
  const book = new NameBook({ byName: (name) => (own.has(name) ? { id: name } : null) });
  book.replace(names);
  return book;
}
