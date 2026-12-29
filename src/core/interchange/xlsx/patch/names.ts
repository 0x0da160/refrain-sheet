// SPDX-License-Identifier: MIT
/**
 * The defined names of a workbook that its `.xlsx` file does not have as the
 * app does: new and deleted ones, and those that stand for something else.
 * What is the same in both is not written, however the file puts it.
 */
import { isFormula } from '../../../formula';
import { nameKey } from '../../../formula/names';
import { tokenize } from '../../../formula/tokenizer';
import type { RsfDocument } from '../../../rsf/document';
import { nameKeyOn, type WorkbookName } from '../../../workbook/names';
import type { Worksheet } from '../../../workbook/worksheet';
import { readArea } from '../area';
import type { LossLog, XlsxEditLossKind } from '../losses';
import type { XlsxPackage } from '../package';
import type { FileName } from '../read/names';
import type { Book } from '../read/workbook';
import type { NameInFile, StoredNames } from '../write/names';
import { namesStillUsed } from './name-uses';
import type { AppScopes } from './scopes';

export interface NamesContext {
  doc: RsfDocument;
  /** The file as it is so far. */
  pack: XlsxPackage;
  book: Book;
  /** The app's worksheets in the order of the file's. */
  sheets: readonly Worksheet[];
  scopes: AppScopes;
  /** The place among all sheets of the file of the worksheet with an id; null when it is not in the file. */
  placeOf(sheetId: string): number | null;
  stored: StoredNames;
  losses: LossLog<XlsxEditLossKind>;
}

const isSame = (own: WorkbookName, known: FileName): boolean =>
  own.name === known.name &&
  own.formula === known.formula &&
  (own.comment ?? '') === (known.comment ?? '') &&
  !own.hidden === !known.hidden;

const keyIn = (name: string, sheet: number | null): string =>
  nameKeyOn(name, sheet === null ? null : String(sheet));

/** What the workbook part is to be given (`withNames`). */
export function changedNames(ctx: NamesContext): NameInFile[] {
  const { doc, book, scopes, placeOf, stored, losses } = ctx;
  const inFile = new Map(
    book.namesIn((place) => scopes.at(place)).map((known) => [keyIn(known.name, known.sheet), known]),
  );
  const changed = doc.names.list.flatMap((own): NameInFile[] => {
    const { name, sheetId, comment, hidden } = own;
    const sheet = sheetId === null ? null : placeOf(sheetId);
    if (sheetId !== null && sheet === null) {
      return []; // of a worksheet that the file does not have
    }
    const key = keyIn(name, sheet);
    const known = inFile.get(key);
    if (known && isSame(own, known)) {
      inFile.delete(key);
      return [];
    }
    // A file has no two things of one name, be they names or tables.
    const formula = !known && book.scope.table(name) ? null : stored.textOf(own);
    if (formula === null) {
      losses.add('definedName');
      return [];
    }
    inFile.delete(key);
    return [{ name, sheet, formula, comment, hidden }];
  });
  return [...changed, ...deleted([...inFile.values()], ctx)];
}

/** The names of the file that are to go, but for those that something the app does not write goes by. */
function deleted(gone: readonly FileName[], { pack, book, sheets, losses }: NamesContext): NameInFile[] {
  if (gone.length === 0) {
    return [];
  }
  const at = new Map(book.sheets.map(({ path }, i) => [path, sheets[i]]));
  const used = namesStillUsed(
    pack,
    book.path,
    new Set(gone.map(({ name }) => nameKey(name))),
    (path, cell) => {
      const [sheet, area] = [at.get(path), readArea(cell ?? undefined)];
      return !!sheet && !!area && isFormula(sheet.getValue(area.top, area.left));
    },
  );
  return gone.flatMap(({ name, sheet }) => {
    if (used.has(nameKey(name))) {
      losses.add('definedNameUsed');
      return [];
    }
    return [{ name, sheet, formula: null }];
  });
}

/** Whether `formula` has a defined name that is deleted from the file, for which it gives `#NAME?` in any application. */
export function usesDeleted(formula: string, names: readonly NameInFile[]): boolean {
  const gone = names.flatMap(({ name, formula: now }) => (now === null ? [nameKey(name)] : []));
  return (
    gone.length > 0 &&
    tokenize(formula).some(({ type, text }) => type === 'ident' && gone.includes(nameKey(text)))
  );
}
