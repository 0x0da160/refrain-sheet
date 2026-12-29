// SPDX-License-Identifier: MIT
/**
 * Spreadsheet formula parser and evaluator.
 *
 * Formulas begin with `=` and are evaluated by a hand-written tokenizer,
 * recursive-descent parser, and tree-walking evaluator. There is no `eval`,
 * `new Function`, or any other dynamic code execution anywhere, and
 * evaluation is fully offline.
 *
 * Grammar (documented and testable):
 *
 *   formula     := '=' expr
 *   expr        := comparison
 *   comparison  := concat (('=' | '<>' | '<=' | '>=' | '<' | '>') concat)*
 *   concat      := additive ('&' additive)*
 *   additive    := term (('+' | '-') term)*
 *   term        := power (('*' | '/') power)*
 *   power       := factor ('^' factor)*
 *   factor      := ('+' | '-') factor | ['@'] cells '%'*
 *   cells       := span (SPACE span)*           (A1:C3 B2:D4; what they have in common)
 *   span        := primary ('#' | ':' primary | '(' args ')')*
 *                                               (A1#, A1:INDEX(B:B,3), LAMBDA(x,x+1)(2))
 *   primary     := NUMBER | STRING | ERROR | reference | array | NAME
 *                | FUNC '(' args ')' | '(' expr ')' | '(' cells (',' cells)+ ')'
 *                | 'LET' '(' (NAME ',' expr ',')+ expr ')'
 *                | 'LAMBDA' '(' ((NAME | '[' NAME ']') ',')* expr ')'
 *   args        := [expr] (',' [expr])*
 *   reference   := [sheet [':' sheet] '!'] (ref | range | colrange | rowrange)
 *   array       := '{' row (';' row)* '}'       (e.g. {1,2;3,4}; rows of one length)
 *   row         := value (',' value)*
 *   value       := ['-'] NUMBER | STRING | BOOLEAN | ERROR
 *   sheet       := NAME | "'" QUOTED "'"        (Sheet1, 'Quarter 1', 'O''Brien')
 *   ref         := ['$'] LETTERS ['$'] DIGITS   (A1, $A$1, $A1, A$1, AA10)
 *   range       := ref ':' ref                  (e.g. A1:B10, $A$1:B10)
 *   colrange    := colref ':' colref            (e.g. A:A, $A:C; whole columns)
 *   rowrange    := rowref ':' rowref            (e.g. 1:1, $2:10; whole rows)
 *   colref      := ['$'] LETTERS
 *   rowref      := ['$'] DIGITS
 *
 * A reference may be qualified with a worksheet of the same workbook
 * (`Sheet1!A1`, `Sheet1!$A$1`, `SUM(Sheet1!A1:A10)`, `'Quarter 1'!$A$1:$B10`).
 * The name is single-quoted when it is not a plain identifier, and a literal
 * single quote inside it is doubled (`'O''Brien'!A1`). An unqualified
 * reference always means the current worksheet. Both endpoints of a range
 * belong to the qualifying worksheet. Two names (`Jan:Mar!A1`,
 * `'Jan 1:Mar 1'!A1`) mean the same cells on every worksheet from one to the
 * other. A reference naming a worksheet that does not exist — including one
 * that was deleted — evaluates to #REF! and is never redirected to another
 * worksheet.
 *
 * References support the four A1-style forms: relative (`A1`), absolute
 * (`$A$1`), and the two mixed forms (`$A1`, `A$1`). The `$` markers never
 * change what a formula evaluates to — a reference resolves to the same cell
 * either way. They control how the reference *adjusts* when the formula is
 * copied, filled, or pasted elsewhere: absolute components stay fixed while
 * relative components shift by the copy offset. Row/column insertion and
 * deletion adjust absolute and relative references alike (both track the
 * referenced cell's new position), always preserving the written `$` markers.
 *
 * Whole-column and whole-row ranges are bounded to the used grid when a
 * formula is evaluated (see EvalContext.rowCount / columnCount); they never
 * imply an unbounded spreadsheet.
 *
 * Supported functions come from the registry in `functions/`, which
 * is the single source of truth for names, arity, evaluation, autocomplete,
 * and help. The value model, coercion rules, error set, and the documented
 * limits live in `value.ts`.
 *
 * A function may return a rectangular array, which makes the formula a
 * **dynamic array**: `spill.ts` writes the result across the worksheet and the
 * formula cell becomes the spill anchor.
 */

export {
  EMPTY_VALUE,
  errorValue,
  exactText,
  formatValue,
  literalToValue,
  MAX_FORMULA_LENGTH,
  type FormulaValue,
  type ValueGrid,
} from './value';
export { valueTarget } from './linked-value';
export { valuePicture } from './picture-value';
export {
  FUNCTION_INFOS,
  SUPPORTED_FUNCTIONS,
  VOLATILE_FUNCTIONS,
  type FunctionCategory,
  type FunctionInfo,
} from './functions';
export {
  cellLabel,
  type CellRefEx,
  columnIndex,
  columnLabel,
  isFormula,
  isValidSheetName,
  MAX_REF_COLUMN,
  MAX_REF_ROW,
  MAX_SHEET_NAME_LENGTH,
  parseRef,
  parseRefEx,
  parseWholeColumnEx,
  parseWholeRowEx,
  quoteSheetName,
  quoteSheetSpan,
  refLabel,
  sheetNameKey,
  sheetNameNeedsQuoting,
  type SpanEnd,
} from './refs';
export { type AstNode, partsOf } from './ast';
export { callAtCaret, functionCompletions, signatureParameter } from './completion';
export { isFormulaSyntax, type IsName, parseFormula, parseFormulaPlaces, type ParseResult } from './parser';
export type { EvalContext } from './eval-context';
export { evaluateAst, evaluateAstArray, evaluateCells } from './evaluator';
export {
  bySheet,
  formulaReferencesSheet,
  invalidateSheetRefsInFormula,
  type RangeMap,
  type RefMap,
  type RefMaps,
  refRewriter,
  renameSheetInFormula,
  type SheetRewriteOptions,
  type SpanMap,
} from './rewrite';
export {
  adjustFormulaForAxis,
  axisAdjuster,
  axisMover,
  extractFormulaRefs,
  type FormulaRefRange,
  moveFormulaAxis,
  movedAxisIndex,
  shiftFormulaRefs,
} from './ref-scan';
