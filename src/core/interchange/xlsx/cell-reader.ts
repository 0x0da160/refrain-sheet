// SPDX-License-Identifier: MIT
/**
 * The values of an imported workbook's cells as the file stores them: a
 * formula's stored result where it has one, so reading a rule's range or a
 * chart's series never starts a recalculation of the whole workbook.
 */
import { type AstNode, isFormula, parseFormula } from '../../formula';
import type { FormulaValue } from '../../formula/value';
import type { CellMemo } from '../../workbook/cell/memo';
import { formatCellValue, typedValue } from '../../workbook/cell/number-format';
import type { DisplayLanguageId } from '../../workbook/display-language';
import type { RsfDocument } from '../../rsf/document';
import type { Worksheet } from '../../workbook/worksheet';
import type { Area } from './area';
import { literalFormulaValue } from './cell-input';
import { type FormulaScope, translateFormula, withoutNames } from './read/formula';

const EMPTY: FormulaValue = { type: 'empty' };

export class StoredCells {
  constructor(
    private readonly doc: RsfDocument,
    /** Each worksheet's stored formula results. */
    private readonly stored: ReadonlyMap<Worksheet, CellMemo<FormulaValue>>,
  ) {}

  get displayLanguage(): DisplayLanguageId {
    return this.doc.displayLanguage;
  }

  isLineHidden(sheet: Worksheet, axis: 'row' | 'col', line: number): boolean {
    return this.doc.isLineHidden(sheet, axis, line);
  }

  sheetById(id: string): Worksheet | null {
    return this.doc.sheetById(id);
  }

  sheetByName(name: string): Worksheet | null {
    return this.doc.sheetByName(name);
  }

  evaluateInSheet(sheet: Worksheet, row: number, col: number): FormulaValue {
    if (!sheet.contains(row, col)) {
      return EMPTY;
    }
    const input = sheet.getValue(row, col);
    if (!isFormula(input)) {
      return typedValue(input, () => sheet.getStyle(row, col)?.numberFormat);
    }
    return (
      this.stored.get(sheet)?.get(row, col) ??
      literalFormulaValue(input) ??
      this.doc.evaluateInSheet(sheet, row, col)
    );
  }

  display(sheet: Worksheet, row: number, col: number): string {
    const format = sheet.getStyle(row, col)?.numberFormat;
    return formatCellValue(this.evaluateInSheet(sheet, row, col), format, this.doc.displayLanguage);
  }
}

/** A cell range on a worksheet of the workbook. */
export interface SheetArea extends Area {
  sheet: string;
}

/**
 * What a formula that is only a constant or a reference says: a value, or
 * the cells it names. Null for a formula that computes something, or one the
 * app cannot read.
 */
export function readOperand(
  text: string | undefined,
  scope: FormulaScope,
): { value: FormulaValue } | { area: SheetArea } | null {
  if (text === undefined || text.trim() === '') {
    return null;
  }
  const translated = translateFormula(text.trim().replace(/^=/, ''), withoutNames(scope), 0, 0);
  const parsed = translated.ok ? parseFormula(translated.src) : null;
  if (!parsed?.ok) {
    return null;
  }
  const area = areaOf(parsed.ast, scope.sheet);
  if (area) {
    return { area };
  }
  const value = constantOf(parsed.ast);
  return value ? { value } : null;
}

export function constantOf(ast: AstNode): FormulaValue | null {
  switch (ast.kind) {
    case 'number':
    case 'string':
    case 'boolean':
      return { type: ast.kind, value: ast.value } as FormulaValue;
    case 'unary': {
      const inner = constantOf(ast.operand);
      if (inner?.type !== 'number') {
        return null;
      }
      const factor = ast.op === '-' ? -1 : ast.op === '%' ? 0.01 : 1;
      return { type: 'number', value: inner.value * factor };
    }
    default:
      return null;
  }
}

function areaOf(ast: AstNode, sheet: string): SheetArea | null {
  switch (ast.kind) {
    case 'ref':
      return { sheet: ast.sheet ?? sheet, top: ast.row, left: ast.col, bottom: ast.row, right: ast.col };
    case 'range':
      return {
        sheet: ast.sheet ?? sheet,
        top: Math.min(ast.from.row, ast.to.row),
        left: Math.min(ast.from.col, ast.to.col),
        bottom: Math.max(ast.from.row, ast.to.row),
        right: Math.max(ast.from.col, ast.to.col),
      };
    case 'colrange':
      return {
        sheet: ast.sheet ?? sheet,
        top: 0,
        left: Math.min(ast.fromCol, ast.toCol),
        bottom: Number.MAX_SAFE_INTEGER,
        right: Math.max(ast.fromCol, ast.toCol),
      };
    default:
      return null;
  }
}
