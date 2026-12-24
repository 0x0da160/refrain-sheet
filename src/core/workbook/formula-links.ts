// SPDX-License-Identifier: MIT
/**
 * The links formulas give their cells with `HYPERLINK`. They belong to the
 * formula and change with it, so they are read from its results
 * (`../formula/linked-value.ts`) and kept nowhere.
 */
import { valueTarget } from '../formula';
import { linkPlace, openableAddress } from '../link-target';
import type { RsfDocument } from '../rsf/document';
import { blocksOf, type CellOf, linkIndex, MAX_LINK_TARGET, type SheetLink } from './sheet/links';
import type { Worksheet } from './worksheet';

const CALLS_LINK = /\bHYPERLINK\s*\(/i;

/**
 * Where the formula that fills the cell at `row`, `col` says that it leads, or
 * null. A formula that only refers to such a cell leads nowhere.
 */
export function formulaTarget(doc: RsfDocument, sheet: Worksheet, row: number, col: number): string | null {
  let input = sheet.getValue(row, col);
  if (input === '') {
    const from = doc.spillAnchorAt(sheet.id, row, col);
    input = from ? sheet.getValue(from.row, from.col) : '';
  }
  const target = CALLS_LINK.test(input) ? valueTarget(doc.evaluateInSheet(sheet, row, col)) : null;
  return target !== null && target.length <= MAX_LINK_TARGET ? target : null;
}

/**
 * The links formulas give the cells of `sheet` as links of the cells
 * themselves, for a file that gets no such formula: those the app follows,
 * on cells without a link of their own.
 */
export function linksOfFormulas(doc: RsfDocument, sheet: Worksheet): SheetLink[] {
  const cells: Array<CellOf<string>> = [];
  const own = linkIndex(sheet.links);
  for (const runs of sheet.formulas.runs()) {
    for (const { col, start, end } of runs) {
      if (!CALLS_LINK.test(sheet.getValue(start, col))) {
        continue;
      }
      for (let top = start; top <= end; top++) {
        const { bottom, right } = doc.spillAnchorAt(sheet.id, top, col) ?? { bottom: top, right: col };
        for (let r = top; r <= bottom; r++) {
          for (let c = col; c <= right; c++) {
            const target = own.at(r, c) ? null : formulaTarget(doc, sheet, r, c);
            if (target !== null && (linkPlace(target) || openableAddress(target) !== null)) {
              cells.push({ row: r, col: c, value: target });
            }
          }
        }
      }
    }
  }
  return blocksOf(cells).map(({ value: target, ...block }) => ({ ...block, target }));
}
