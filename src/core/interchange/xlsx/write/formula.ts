// SPDX-License-Identifier: MIT
/**
 * A formula of the app as an `.xlsx` file stores it: functions added after
 * the format was published carry a storage prefix (`_xlfn.XLOOKUP`), and so
 * do variables (`_xlpm.x`); the newest operators are stored as functions
 * (`A1#` as `_xlfn.ANCHORARRAY(A1)`); every worksheet name is quoted, and
 * worksheets go by the names they have in the file.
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
  type IsName,
  isFormulaSyntax,
  parseFormula,
  parseRefEx,
  parseWholeColumnEx,
  parseWholeRowEx,
  partsOf,
} from '../../../formula';
import { lookupFunction } from '../../../formula/functions';
import { isNameText } from '../../../formula/names';
import { type Token, tokenize } from '../../../formula/tokenizer';
import { LAST_ROW } from '../area';

/** Limits of the format: a formula's length without its `=`, a text in it, and calls inside calls. */
export const MAX_STORED_LENGTH = 8191;
export const MAX_LITERAL_LENGTH = 255;
const MAX_NESTING = 64;

/** Functions stored with `_xlfn.`, those the app does not compute included, since a formula may still name one. */
const FUTURE = new Set(
  (
    'ACOT ACOTH AGGREGATE ARABIC ARRAYTOTEXT BASE BETA.DIST BETA.INV BINOM.DIST BINOM.DIST.RANGE ' +
    'BINOM.INV BITAND BITLSHIFT BITOR BITRSHIFT BITXOR BYCOL BYROW CEILING.MATH CEILING.PRECISE ' +
    'CHISQ.DIST CHISQ.DIST.RT CHISQ.INV CHISQ.INV.RT CHISQ.TEST CHOOSECOLS CHOOSEROWS COMBINA CONCAT ' +
    'CONFIDENCE.NORM CONFIDENCE.T COT COTH COVARIANCE.P COVARIANCE.S CSC CSCH DAYS DECIMAL DROP ' +
    'ENCODEURL ERF.PRECISE ERFC.PRECISE EXPAND EXPON.DIST F.DIST F.DIST.RT F.INV F.INV.RT F.TEST ' +
    'FILTERXML FLOOR.MATH FLOOR.PRECISE FORECAST.ETS FORECAST.ETS.CONFINT FORECAST.ETS.SEASONALITY ' +
    'FORECAST.ETS.STAT FORECAST.LINEAR FORMULATEXT GAMMA GAMMA.DIST GAMMA.INV GAMMALN.PRECISE GAUSS ' +
    'GROUPBY HSTACK HYPGEOM.DIST IFNA IFS IMCOSH IMCOT IMCSC IMCSCH IMSEC IMSECH IMSINH IMTAN ISFORMULA ' +
    'ISOMITTED ISOWEEKNUM LAMBDA LET LOGNORM.DIST LOGNORM.INV MAKEARRAY MAP MAXIFS MINIFS MODE.MULT ' +
    'MODE.SNGL MUNIT NEGBINOM.DIST NORM.DIST NORM.INV NORM.S.DIST NORM.S.INV NUMBERVALUE PDURATION ' +
    'PERCENTILE.EXC PERCENTILE.INC PERCENTOF PERCENTRANK.EXC PERCENTRANK.INC PERMUTATIONA PHI PIVOTBY ' +
    'POISSON.DIST QUARTILE.EXC QUARTILE.INC RANDARRAY RANK.AVG RANK.EQ REDUCE REGEXEXTRACT REGEXREPLACE ' +
    'REGEXTEST RRI SCAN SEC SECH SEQUENCE SHEET SHEETS SKEW.P SORTBY STDEV.P STDEV.S SWITCH T.DIST ' +
    'T.DIST.2T T.DIST.RT T.INV T.INV.2T T.TEST TAKE TEXTAFTER TEXTBEFORE TEXTJOIN TEXTSPLIT TOCOL TOROW ' +
    'TRIMRANGE UNICHAR UNICODE UNIQUE VALUETOTEXT VAR.P VAR.S VSTACK WEIBULL.DIST WRAPCOLS WRAPROWS ' +
    'XLOOKUP XMATCH XOR Z.TEST'
  ).split(' '),
);
/** Functions stored with two prefixes. */
const WORKSHEET_FUTURE = new Set(['FILTER', 'SORT']);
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
/** The one function only this app has: a picture in a cell is written as such (`cell-pictures.ts`). */
const OWN = 'PICTURE';

/** The arguments (from 0) that must be cells, not a value worked out; a function is asked per position. */
const CELL_ARGUMENTS: Readonly<Record<string, (index: number) => boolean>> = {
  AREAS: () => true,
  AVERAGEIF: (i) => i !== 1,
  AVERAGEIFS: (i) => i === 0 || i % 2 === 1,
  CELL: (i) => i === 1,
  COLUMN: () => true,
  COUNTBLANK: () => true,
  COUNTIF: (i) => i === 0,
  COUNTIFS: (i) => i % 2 === 0,
  FORMULATEXT: () => true,
  GETPIVOTDATA: (i) => i === 1,
  ISFORMULA: () => true,
  MAXIFS: (i) => i === 0 || i % 2 === 1,
  MINIFS: (i) => i === 0 || i % 2 === 1,
  OFFSET: (i) => i === 0,
  PHONETIC: () => true,
  RANK: (i) => i === 1,
  'RANK.AVG': (i) => i === 1,
  'RANK.EQ': (i) => i === 1,
  ROW: () => true,
  SUBTOTAL: (i) => i > 0,
  SUMIF: (i) => i !== 1,
  SUMIFS: (i) => i === 0 || i % 2 === 1,
};
/** Functions of a table in cells: the first and the last argument. */
const OF_DATABASE = /^D(?:AVERAGE|COUNTA?|GET|MAX|MIN|PRODUCT|STDEVP?|SUM|VARP?)$/;
const CELLS = new Set([
  ...['ref', 'range', 'colrange', 'rowrange', 'sheets', 'union', 'intersection', 'span', 'spill', 'single'],
  ...['error', 'blank', 'name', 'named', 'let', 'apply'],
]);
/** Functions whose result can be cells. */
const GIVES_CELLS = new Set([
  ...['CHOOSE', 'IF', 'IFS', 'INDEX', 'INDIRECT', 'OFFSET', 'SWITCH', 'TRIMRANGE', 'XLOOKUP'],
]);

/** What the formulas on one worksheet may refer to in the file they are written into. */
export interface FileNames {
  /** The name a worksheet has in the file, or null when the workbook has none by that name. */
  sheet(name: string): string | null;
  /** Whether the file has a defined name; `sheet` is a worksheet written before it. */
  isName: IsName;
  /** Whether nothing is defined for a name here either: it is an error in every application, and no loss. */
  isUndefined?: IsName;
  /** Whether the file has pivot tables: what the app has of them is written into a new file as plain cells. */
  hasPivots?: boolean;
}

export interface FormulaOptions {
  /** Allows `HYPERLINK`. */
  mayLink?: boolean;
  /** It is what a defined name stands for, not the formula of a cell or a rule. */
  isDefinition?: boolean;
}

/**
 * `src` (with its `=`) as the text of an `<f>` element, or null when the
 * format cannot hold it.
 */
export function storedFormula(
  src: string,
  names: FileNames,
  { mayLink = false, isDefinition = false }: FormulaOptions = {},
): string | null {
  const parsed = parseFormula(
    src,
    (name, sheet) => names.isName(name, sheet) || names.isUndefined?.(name, sheet) === true,
  );
  if (parsed.ok ? !allowed(parsed.ast, 0, names) : !isFormulaSyntax(src)) {
    return null;
  }
  let text = src;
  for (const name of sheetsNamed(tokenize(src))) {
    if (names.sheet(name) === null) {
      text = invalidateSheetRefsInFormula(text, name);
    }
  }
  const tokens = tokenize(text);
  const writer = new FormulaWriter(tokens, parsed.ok ? variablesOf(parsed.ast) : new Set(), names, mayLink);
  // A formula takes one value of a range by itself where it is not marked as an array formula.
  const written = writer.write(parsed.ok && parsed.ast.kind === 'single' && !isDefinition);
  if (written === null) {
    return null;
  }
  let out = '';
  let at = 1; // after the `=`
  written.forEach((part, i) => {
    out += text.slice(at, tokens[i + 1].start).replace(/\t/g, ' ') + part;
    at = tokens[i + 1].end;
  });
  return out === '' || out.length > MAX_STORED_LENGTH ? null : out;
}

/** The worksheets that are named, both ends of a range of them included. */
function sheetsNamed(tokens: readonly Token[]): string[] {
  return tokens.flatMap((token, i) => {
    if (token.type === 'sheetname') {
      return String(token.value).split(':');
    }
    return token.type === 'ident' && (tokens[i + 1]?.type === 'bang' || beginsSpan(tokens, i))
      ? [token.text]
      : [];
  });
}

/** Whether `Jan:Mar!` begins at token `i`. */
const beginsSpan = (tokens: readonly Token[], i: number): boolean =>
  tokens[i].type === 'ident' &&
  tokens[i + 1]?.type === 'colon' &&
  tokens[i + 2]?.type === 'ident' &&
  tokens[i + 3]?.type === 'bang' &&
  !parseRefEx(tokens[i].text);

/** The variables of a formula, in upper case. */
function variablesOf(ast: AstNode, into = new Set<string>()): Set<string> {
  if (ast.kind === 'let') {
    ast.names.forEach((name) => into.add(name));
  } else if (ast.kind === 'lambda') {
    ast.params.forEach(({ name }) => into.add(name));
  }
  partsOf(ast).forEach((part) => variablesOf(part, into));
  return into;
}

/** Whether the format allows every part of a formula the app reads. */
function allowed(ast: AstNode, depth: number, names: FileNames): boolean {
  switch (ast.kind) {
    case 'string':
      return ast.value.length <= MAX_LITERAL_LENGTH;
    case 'array':
      return ast.grid.cells
        .flat()
        .every((value) => value.type !== 'string' || value.value.length <= MAX_LITERAL_LENGTH);
    case 'call': {
      const name = lookupFunction(ast.name)?.olderNameOf ?? ast.name;
      const needsCells = OF_DATABASE.test(name) ? (i: number) => i !== 1 : CELL_ARGUMENTS[name];
      return (
        depth < MAX_NESTING &&
        (name !== 'GETPIVOTDATA' || names.hasPivots === true) &&
        ast.args.every(
          (arg, i) => allowed(arg, depth + 1, names) && (!needsCells?.(i) || isCells(arg, names)),
        )
      );
    }
    default:
      return partsOf(ast).every((part) => allowed(part, depth, names));
  }
}

function isCells(ast: AstNode, { isName }: FileNames): boolean {
  return (
    CELLS.has(ast.kind) ||
    (ast.kind === 'call' && GIVES_CELLS.has(ast.name.toUpperCase())) ||
    (ast.kind === 'function' && isName(ast.name, undefined))
  );
}

/** What a range is stored in whose colon has a dot at the ends that leave out blank rows and columns. */
const TRIMMED: Readonly<Record<string, string>> = {
  '.:': '_TRO_LEADING',
  ':.': '_TRO_TRAILING',
  '.:.': '_TRO_ALL',
};

/** The tokens of a formula, without its `=`, as they are stored. */
class FormulaWriter {
  /** What is written for each token from the second on. */
  private readonly out: string[] = [];

  constructor(
    private readonly tokens: readonly Token[],
    private readonly variables: ReadonlySet<string>,
    private readonly names: FileNames,
    private readonly mayLink: boolean,
  ) {}

  /** One text for each token after the `=`, or null when one has no stored form. `plain` leaves out an `@` in front. */
  write(plain: boolean): string[] | null {
    const { tokens, out } = this;
    for (let i = 1; i < tokens.length; i++) {
      if (beginsSpan(tokens, i)) {
        out.push(this.quoted(`${tokens[i].text}:${tokens[i + 2].text}`), '', '');
        i += 2;
        continue;
      }
      const written = this.token(i);
      if (written === null) {
        return null;
      }
      out.push(written);
    }
    // From the last on, so that what stands inside is there when what is around it is written.
    for (let i = tokens.length - 1; i > 0; i--) {
      const isSingle = tokens[i].type === 'op' && tokens[i].text === '@';
      const trimmed = tokens[i].type === 'colon' ? TRIMMED[tokens[i].text] : undefined;
      if (trimmed) {
        out[i - 1] = ':';
        out[startOfCells(tokens, i - 1) - 1] = `_xlfn.${trimmed}(${out[startOfCells(tokens, i - 1) - 1]}`;
        out[endOfCells(tokens, i + 1) - 1] += ')';
      }
      if (isSingle || tokens[i].type === 'hash') {
        const [from, to] = isSingle ? [i, endOfCells(tokens, i + 1)] : [startOfCells(tokens, i - 1), i];
        const name = isSingle ? 'SINGLE' : 'ANCHORARRAY';
        out[i - 1] = '';
        if (isSingle && plain && i === 1) {
          break;
        }
        out[from - 1] = `_xlfn.${name}(${out[from - 1]}`;
        out[to - 1] += ')';
      }
    }
    return out;
  }

  private token(i: number): string | null {
    const { tokens } = this;
    const token = tokens[i];
    const next = tokens[i + 1]?.type;
    const inSpan = next === 'colon' || tokens[i - 1]?.type === 'colon';
    switch (token.type) {
      case 'sheetname':
        return this.quoted(String(token.value));
      case 'ident':
        return next === 'bang'
          ? this.quoted(token.text)
          : this.word(token.text, next === 'lparen', inSpan, this.sheetBefore(i));
      case 'optional':
        return `_xlop.${String(token.value)}`;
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

  /** The name of a worksheet, or of a range of them (`Jan:Mar`), by the names of the file. */
  private quoted(name: string): string {
    const names = name.split(':').map((one) => this.names.sheet(one) ?? one);
    return `'${names.join(':').replace(/'/g, "''")}'`;
  }

  /** The worksheet written before token `i`. */
  private sheetBefore(i: number): string | undefined {
    const { tokens } = this;
    const before = tokens[i - 1]?.type === 'bang' ? tokens[i - 2] : undefined;
    return before?.type === 'sheetname' ? String(before.value) : before?.text;
  }

  /** A function name, a reference, a variable, a defined name, TRUE or FALSE. */
  private word(word: string, isCall: boolean, inSpan: boolean, sheet: string | undefined): string | null {
    const name = word.toUpperCase();
    if (sheet === undefined && this.variables.has(name)) {
      return `_xlpm.${word}`;
    }
    if (isCall) {
      return !lookupFunction(name) && this.names.isName(word, sheet) ? word : this.call(name);
    }
    const row = parseRefEx(word)?.row ?? (inSpan ? parseWholeRowEx(word)?.index : undefined);
    if (row !== undefined) {
      return row > LAST_ROW ? null : name;
    }
    if (name === 'TRUE' || name === 'FALSE' || (inSpan && parseWholeColumnEx(word))) {
      return name;
    }
    if (this.names.isName(word, sheet)) {
      return word;
    }
    if (lookupFunction(name)) {
      return this.call(name) === null ? null : `_xleta.${name}`;
    }
    return this.names.isUndefined?.(word, sheet) && isNameText(word) ? word : null;
  }

  private call(name: string): string | null {
    if (staysHere(name.replace(STORAGE_PREFIX, '')) && !(this.mayLink && name === 'HYPERLINK')) {
      return null;
    }
    return WORKSHEET_FUTURE.has(name) ? `_xlfn._xlws.${name}` : FUTURE.has(name) ? `_xlfn.${name}` : name;
  }
}

/** The token that ends the cells, or the brackets, that begin at token `i`: `A1`, `Jan!A1:B2`, `OFFSET(…)`, `A1#`. */
function endOfCells(tokens: readonly Token[], i: number): number {
  let end = i;
  if (tokens[end + 1]?.type === 'bang') {
    end += 2;
  }
  if (tokens[end].type === 'lparen' || tokens[end + 1]?.type === 'lparen') {
    end = matching(tokens, tokens[end].type === 'lparen' ? end : end + 1, 1);
  }
  while (tokens[end + 1]?.type === 'hash') {
    end += 1;
  }
  return tokens[end + 1]?.type === 'colon' ? endOfCells(tokens, end + 2) : end;
}

/** The token that begins the cells that end at token `i`, before a `#`. */
function startOfCells(tokens: readonly Token[], i: number): number {
  let start = i;
  if (tokens[start].type === 'rparen') {
    start = matching(tokens, start, -1);
    return tokens[start - 1]?.type === 'ident' ? start - 1 : start;
  }
  if (tokens[start - 1]?.type === 'bang') {
    start -= 2;
  }
  return start;
}

/** The token of the bracket that belongs to the one at token `i`, looked for forwards (1) or backwards (-1). */
function matching(tokens: readonly Token[], i: number, step: 1 | -1): number {
  let depth = 0;
  for (let j = i; j > 0 && j < tokens.length; j += step) {
    depth += tokens[j].type === 'lparen' ? 1 : tokens[j].type === 'rparen' ? -1 : 0;
    if (depth === 0) {
      return j;
    }
  }
  return i;
}

/** Whether a file is never given a formula that calls `name`. */
function staysHere(name: string): boolean {
  return name === OWN || REACHES_OUT.has(name) || REACHES_OUT_FAMILY.test(name);
}

/** The app's errors the format does not have, as the nearest it does. */
export const STORED_ERRORS: Readonly<Record<string, string>> = {
  '#ERROR!': '#VALUE!',
  '#CYCLE!': '#NUM!',
  // Known to newer versions only, which work them out again when the file opens.
  '#SPILL!': '#VALUE!',
  '#CALC!': '#VALUE!',
};
