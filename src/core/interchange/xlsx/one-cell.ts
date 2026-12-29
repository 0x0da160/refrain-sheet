// SPDX-License-Identifier: MIT
/**
 * Ranges where a formula of an `.xlsx` file takes one value.
 *
 * In a formula the file does not mark as an array formula, such a range
 * stands for its cell in the formula's own row or column: `A:A*2` in row 5
 * is `A5*2`. In the app it is the whole range and gives an array, so these
 * are read as the one cell they mean, or with an `@` where there is none, and
 * a defined name that stands for several cells or values with one, too.
 */
import { type AstNode, columnLabel, parseFormulaPlaces, partsOf } from '../../formula';
import { lookupFunction } from '../../formula/functions';
import { canSpill } from '../../formula/spill';
import type { FormulaScope } from './read/formula';
import { CHOOSE_CELLS, takesArrays } from './array-block';

/**
 * What a part of a formula is read as: one value, a range as it is (while an
 * operator in it still takes one value), or an array in all its parts.
 */
type Wanted = 'value' | 'range' | 'array';

/** Functions of a reference: what they are given is never read. */
const OF_REFERENCES = new Set(['COLUMN', 'ROW']);

/** What a defined name stands for, or null for one that the app does not have. */
type KeptName = FormulaScope['kept'];

/**
 * The formula `src` (with its `=`) of the cell at `row`, `col`, with the cells
 * its ranges stand for. `named` is given for one that has names in it.
 */
export function withOneCells(src: string, row: number, col: number, named?: KeptName): string {
  if (!src.includes(':') && !named) {
    return src;
  }
  const { parsed, places } = parseFormulaPlaces(src, named && ((name, sheet) => named(name, sheet) !== null));
  if (!parsed.ok) {
    return src;
  }
  const ranges: AstNode[] = [];
  collect(parsed.ast, 'value', ranges, named);
  let out = '';
  let at = 0;
  for (const range of ranges) {
    const { start, end } = places.get(range)!;
    const written = src.slice(start, end);
    const sheet = written.slice(0, written.lastIndexOf('!') + 1);
    const cell = cellBeside(range, written.slice(sheet.length), row, col);
    out += src.slice(at, start) + (cell === null ? `@${written}` : sheet + cell);
    at = end;
  }
  return out + src.slice(at);
}

/** Gather the ranges of `ast` that are read as one value, from left to right. */
function collect(ast: AstNode, wanted: Wanted, out: AstNode[], named: KeptName | undefined): void {
  const operand = wanted === 'array' ? 'array' : 'value';
  const go = (part: AstNode, as: Wanted): void => collect(part, as, out, named);
  switch (ast.kind) {
    case 'named':
    case 'function': {
      const stands = wanted === 'value' && named?.(ast.name, ast.kind === 'named' ? ast.sheet : undefined);
      if (stands && canSpill(stands)) {
        out.push(ast);
      }
      break;
    }
    case 'range':
    case 'colrange':
    case 'rowrange':
      if (wanted === 'value') {
        out.push(ast);
      }
      break;
    case 'unary':
      go(ast.operand, operand);
      break;
    case 'binary':
      go(ast.left, operand);
      go(ast.right, operand);
      break;
    case 'let':
      ast.values.forEach((value) => go(value, 'range'));
      go(ast.body, wanted);
      break;
    case 'lambda':
    case 'apply':
    case 'intersection':
    case 'union':
    case 'span':
      partsOf(ast).forEach((part) => go(part, 'range'));
      break;
    case 'call':
      ast.args.forEach((arg, i) => go(arg, argumentWanted(ast.name, i, wanted)));
      break;
  }
}

function argumentWanted(name: string, argument: number, wanted: Wanted): Wanted {
  const chosenBy = CHOOSE_CELLS.get(name);
  if (chosenBy) {
    return chosenBy(argument) || wanted === 'value' ? 'value' : 'range';
  }
  if (wanted === 'array' || takesArrays(name, argument)) {
    return 'array';
  }
  const fn = OF_REFERENCES.has(name) ? undefined : lookupFunction(name);
  return (fn?.perCell ?? fn?.spreadsOver)?.(argument) ? 'value' : 'range';
}

/**
 * The cell that the range written `text` has in the row `row`, when it is one
 * column, or in the column `col`, when it is one row. What it is fixed to
 * with `$` stays so.
 */
function cellBeside(range: AstNode, text: string, row: number, col: number): string | null {
  const within = (at: number, a: number, b: number): boolean => at >= Math.min(a, b) && at <= Math.max(a, b);
  const [, column, line] = /^(\$?[A-Z]*)(\$?\d*)/i.exec(text)!;
  switch (range.kind) {
    case 'range': {
      const { from, to } = range;
      const [oneCol, oneRow] = [from.col === to.col, from.row === to.row];
      if ((oneCol && oneRow) || (oneCol && within(row, from.row, to.row))) {
        return column + (oneRow ? line : String(row + 1));
      }
      return oneRow && within(col, from.col, to.col) ? columnLabel(col) + line : null;
    }
    case 'colrange':
      return range.fromCol === range.toCol ? column + String(row + 1) : null;
    case 'rowrange':
      return range.fromRow === range.toRow ? columnLabel(col) + line : null;
    default:
      return null;
  }
}
