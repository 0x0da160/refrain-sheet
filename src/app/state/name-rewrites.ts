// SPDX-License-Identifier: MIT
/** The defined names of a workbook when places move, or worksheets come, go or are called something else. */
import { renameSheetInFormula } from '../../core/formula';
import type { Operation } from '../../core/workbook/history';
import type { WorkbookName } from '../../core/workbook/names';
import type { RsfDocument } from '../../core/rsf/document';
import type { Worksheet } from '../../core/workbook/worksheet';

const swapped = (doc: RsfDocument, after: readonly WorkbookName[]): Operation[] =>
  after.length === doc.names.list.length && after.every((name, i) => name === doc.names.list[i])
    ? []
    : [{ type: 'names', before: doc.names.list, after }];

/** `rewrite` given to what each name stands for, for those outside the worksheets `without`, whose own names go. */
export const nameRewrites = (
  doc: RsfDocument,
  rewrite: (formula: string) => string,
  without: readonly string[] = [],
): Operation[] =>
  swapped(
    doc,
    doc.names.list.flatMap((name) => {
      if (name.sheetId !== null && without.includes(name.sheetId)) {
        return [];
      }
      const formula = rewrite(name.formula);
      return [formula === name.formula ? name : { ...name, formula }];
    }),
  );

/** The names of the worksheet `source` alone for its copy as well, where they stand for the cells of the copy. */
export function namesOfCopy(doc: RsfDocument, source: Worksheet, copy: Worksheet): Operation[] {
  const own = doc.names.list.filter(({ sheetId }) => sheetId === source.id);
  return swapped(doc, [
    ...doc.names.list,
    ...own.map((name) => ({
      ...name,
      sheetId: copy.id,
      formula: renameSheetInFormula(name.formula, source.name, copy.name),
    })),
  ]);
}
