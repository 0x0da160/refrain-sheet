// SPDX-License-Identifier: MIT
/**
 * A formula of the app as an `.xlsx` file stores it: functions added after
 * the format was published carry a storage prefix (`_xlfn.XLOOKUP`), every
 * worksheet name is quoted, and worksheets go by the names they have in the
 * file.
 *
 * An application may refuse a whole file over one formula it cannot read, so
 * anything the format does not allow gives null and the cell keeps its value
 * instead. So does a function that would connect to a server or start a
 * program there: the app does neither, so nobody has seen it happen here, and
 * a formula that came in with a CSV file would first do it in the file's next
 * reader.
 *
 * `HYPERLINK` is between the two. It acts only on a press, and the app shows
 * where it leads, but another application may follow what this one does not.
 * So a new file gets the value and, where the app follows it, a link that
 * stays as it is (`grid.ts`), and only a file that is edited in place,
 * which has formulas of its own, gets the formula.
 */
import {
  type AstNode,
  invalidateSheetRefsInFormula,
  isFormulaSyntax,
  parseFormula,
  parseRefEx,
  parseWholeColumnEx,
  parseWholeRowEx,
} from '../../../formula';
import { type Token, tokenize } from '../../../formula/tokenizer';
import { LAST_ROW } from '../area';
import { sortOrderToFile } from '../sort-order';

/** Limits of the format: a formula's length without its `=`, a text in it, and calls inside calls. */
export const MAX_STORED_LENGTH = 8191;
const MAX_LITERAL_LENGTH = 255;
const MAX_NESTING = 64;

/** Functions stored with `_xlfn.`, those the app does not compute included, since a formula may still name one. */
const FUTURE = new Set(
  (
    'ACOT ACOTH AGGREGATE ARABIC ARRAYTOTEXT BASE BINOM.DIST BINOM.INV BITAND BITLSHIFT BITOR BITRSHIFT BITXOR ' +
    'CEILING.MATH CHOOSECOLS CHOOSEROWS CONCAT COT COVARIANCE.P COVARIANCE.S DAYS DECIMAL DROP EXPAND ' +
    'FLOOR.MATH FORECAST.LINEAR FORMULATEXT HSTACK IFNA IFS ISFORMULA ISOWEEKNUM MAXIFS MINIFS MODE.MULT ' +
    'MODE.SNGL NORM.DIST ' +
    'NORM.INV NORM.S.DIST NORM.S.INV NUMBERVALUE PERCENTILE.EXC PERCENTILE.INC PERCENTRANK.EXC ' +
    'PERCENTRANK.INC QUARTILE.EXC QUARTILE.INC RANDARRAY RANK.AVG RANK.EQ SEQUENCE SHEET SHEETS SORTBY ' +
    'STDEV.P STDEV.S SWITCH TAKE TEXTAFTER TEXTBEFORE TEXTJOIN TEXTSPLIT TOCOL TOROW UNICHAR UNICODE UNIQUE ' +
    'VALUETOTEXT VAR.P VAR.S VSTACK WRAPCOLS WRAPROWS XLOOKUP XMATCH XOR'
  ).split(' '),
);
/** Functions stored with two prefixes. */
const WORKSHEET_FUTURE = new Set(['FILTER', 'SORT']);
/** Functions that name their own variables, which the format marks in a way of their own. */
const NAMES_VARIABLES = /^(?:LET|LAMBDA|MAP|REDUCE|SCAN|BYROW|BYCOL|MAKEARRAY)$/;

/** What a stored function name can start with. */
const STORAGE_PREFIX = /^(?:_XLFN\.|_XLWS\.|_XLUDF\.)+/;
/**
 * Functions that load from an address, or send to one, or run code outside
 * the workbook, in Excel or in Google Sheets. `_XLL.` calls an add-in.
 */
const REACHES_OUT = new Set(
  (
    'AI CALL COPILOT DDE DETECTLANGUAGE EVALUATE EXEC GEMINI HYPERLINK IMAGE PY QUERY REGISTER REGISTER.ID RTD ' +
    'SQL.REQUEST STOCKHISTORY TRANSLATE UNREGISTER WEBSERVICE'
  ).split(' '),
);
const REACHES_OUT_FAMILY = /^(?:_XLL\.|CUBE|GOOGLE|IMPORT)/;

/** The arguments (from 0) that must be cells, not a value worked out; a function is asked per position. */
const CELL_ARGUMENTS: Readonly<Record<string, (index: number) => boolean>> = {
  AVERAGEIF: (i) => i !== 1,
  AVERAGEIFS: (i) => i === 0 || i % 2 === 1,
  COLUMN: () => true,
  COUNTBLANK: () => true,
  COUNTIF: (i) => i === 0,
  COUNTIFS: (i) => i % 2 === 0,
  MAXIFS: (i) => i === 0 || i % 2 === 1,
  MINIFS: (i) => i === 0 || i % 2 === 1,
  'RANK.AVG': (i) => i === 1,
  'RANK.EQ': (i) => i === 1,
  ROW: () => true,
  SUBTOTAL: (i) => i > 0,
  SUMIF: (i) => i !== 1,
  SUMIFS: (i) => i === 0 || i % 2 === 1,
};
const CELLS = new Set(['ref', 'range', 'colrange', 'rowrange', 'error', 'blank']);
/** Functions whose result can be cells. */
const GIVES_CELLS = new Set(['CHOOSE', 'IF', 'IFS', 'INDEX', 'SWITCH', 'XLOOKUP']);

/**
 * `src` (with its `=`) as the text of an `<f>` element, or null when the
 * format cannot hold it. `sheetName` gives the name a worksheet has in the
 * file, or null when the workbook has none by that name. `mayLink` allows
 * `HYPERLINK`.
 */
export function storedFormula(
  src: string,
  sheetName: (name: string) => string | null,
  mayLink = false,
): string | null {
  const parsed = parseFormula(src);
  if (parsed.ok ? !allowed(parsed.ast, 0) : !isFormulaSyntax(src)) {
    return null;
  }
  let text = sortOrderToFile(src);
  if (text === null) {
    return null;
  }
  for (const token of tokenize(src)) {
    const name = token.type === 'sheetname' ? String(token.value) : token.text;
    const isSheet = token.type === 'sheetname' || (token.type === 'ident' && src[token.end] === '!');
    if (isSheet && sheetName(name) === null) {
      text = invalidateSheetRefsInFormula(text, name);
    }
  }
  const tokens = tokenize(text);
  let out = '';
  let at = 1; // after the `=`
  for (let i = 1; i < tokens.length; i++) {
    const written = writeToken(tokens, i, sheetName, mayLink);
    if (written === null) {
      return null;
    }
    out += text.slice(at, tokens[i].start).replace(/\t/g, ' ') + written;
    at = tokens[i].end;
  }
  return out === '' || out.length > MAX_STORED_LENGTH ? null : out;
}

/** Whether the format allows every part of a formula the app reads. */
function allowed(ast: AstNode, depth: number): boolean {
  switch (ast.kind) {
    case 'string':
      return ast.value.length <= MAX_LITERAL_LENGTH;
    case 'array':
      return ast.grid.cells
        .flat()
        .every((value) => value.type !== 'string' || value.value.length <= MAX_LITERAL_LENGTH);
    case 'unary':
      return allowed(ast.operand, depth);
    case 'binary':
      return allowed(ast.left, depth) && allowed(ast.right, depth);
    case 'call': {
      const needsCells = CELL_ARGUMENTS[ast.name.toUpperCase()];
      return (
        depth < MAX_NESTING &&
        ast.args.every((arg, i) => allowed(arg, depth + 1) && (!needsCells?.(i) || isCells(arg)))
      );
    }
    default:
      return true;
  }
}

function isCells(ast: AstNode): boolean {
  return CELLS.has(ast.kind) || (ast.kind === 'call' && GIVES_CELLS.has(ast.name.toUpperCase()));
}

function writeToken(
  tokens: readonly Token[],
  i: number,
  sheetName: (name: string) => string | null,
  mayLink: boolean,
): string | null {
  const token = tokens[i];
  const next = tokens[i + 1]?.type;
  const inSpan = next === 'colon' || tokens[i - 1]?.type === 'colon';
  switch (token.type) {
    case 'sheetname':
      return quotedName(String(token.value), sheetName);
    case 'ident':
      return next === 'bang'
        ? quotedName(token.text, sheetName)
        : writeWord(token.text, next === 'lparen', inSpan, mayLink);
    case 'number':
      // A row of a whole-row range stays as it is; `1.` and `1e5` are written the plain way.
      return inSpan
        ? Number(token.value) > LAST_ROW + 1
          ? null
          : token.text
        : String(token.value).toUpperCase();
    case 'error':
      return STORED_ERRORS[token.text] ?? token.text;
    default:
      return token.text;
  }
}

function quotedName(name: string, sheetName: (name: string) => string | null): string {
  return `'${(sheetName(name) ?? name).replace(/'/g, "''")}'`;
}

function reachesOut(name: string): boolean {
  return REACHES_OUT.has(name) || REACHES_OUT_FAMILY.test(name);
}

/** A function name, a reference, TRUE or FALSE. */
function writeWord(word: string, isCall: boolean, inSpan: boolean, mayLink: boolean): string | null {
  const name = word.toUpperCase();
  if (isCall) {
    return NAMES_VARIABLES.test(name) ||
      (reachesOut(name.replace(STORAGE_PREFIX, '')) && !(mayLink && name === 'HYPERLINK'))
      ? null
      : WORKSHEET_FUTURE.has(name)
        ? `_xlfn._xlws.${name}`
        : FUTURE.has(name)
          ? `_xlfn.${name}`
          : name;
  }
  const row = parseRefEx(word)?.row ?? (inSpan ? parseWholeRowEx(word)?.index : undefined);
  if (row !== undefined) {
    return row > LAST_ROW ? null : name;
  }
  // Any other word would be a defined name, which the app does not have.
  return name === 'TRUE' || name === 'FALSE' || (inSpan && parseWholeColumnEx(word)) ? name : null;
}

/** The app's errors the format does not have, as the nearest it does. */
export const STORED_ERRORS: Readonly<Record<string, string>> = {
  '#ERROR!': '#VALUE!',
  '#CYCLE!': '#NUM!',
  // Known to newer versions only, which work them out again when the file opens.
  '#SPILL!': '#VALUE!',
  '#CALC!': '#VALUE!',
};
