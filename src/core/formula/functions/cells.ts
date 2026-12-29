// SPDX-License-Identifier: MIT
/**
 * What a cell is rather than what it holds: its formula, its worksheet, its
 * address, and the kind of its value.
 */
import { quoteSheetName, refLabel, sheetNameKey } from '../refs';
import {
  booleanValue,
  type ErrorCode,
  type FormulaValue,
  MAX_ARRAY_CELLS,
  numberValue,
  textValue,
} from '../value';
import {
  EACH,
  type FnArg,
  type FnContext,
  type FnResult,
  functionGroup,
  type FunctionDef,
  type RefArea,
} from './contract';
import { boundedGrid, gridOrScalar, isBlank, NA_ERR, NUM_ERR, REF_ERR, textOf, VALUE_ERR } from './helpers';

const { defs, def } = functionGroup();

// ----- Formulas -----

for (const [name, answer] of [
  ['ISFORMULA', (formula: string | null) => booleanValue(formula !== null)],
  ['FORMULATEXT', (formula: string | null) => (formula === null ? NA_ERR : textValue(formula))],
] as const) {
  def({
    name,
    minArgs: 1,
    maxArgs: 1,
    signature: `${name}(reference)`,
    example: `=${name}(A1)`,
    category: name === 'ISFORMULA' ? 'information' : 'lookup',
    dynamic: true,
    spreadsOver: () => true,
    call: ([reference], ctx) => {
      const at = reference.area?.() ?? null;
      if (!at?.ok) {
        return at?.error ?? VALUE_ERR;
      }
      return overArea(at.area, (row, col) => answer(ctx.book?.formulaAt?.(at.area.sheet, row, col) ?? null));
    },
  });
}

function overArea(area: RefArea, of: (row: number, col: number) => FormulaValue): FnResult {
  const [rows, cols] = [area.bottom - area.top + 1, area.right - area.left + 1];
  if (rows * cols > MAX_ARRAY_CELLS) {
    return NUM_ERR;
  }
  return gridOrScalar(
    boundedGrid(
      Array.from({ length: rows }, (_row, r) =>
        Array.from({ length: cols }, (_col, c) => of(area.top + r, area.left + c)),
      ),
    ),
  );
}

// ----- Worksheets -----

/** The number of a worksheet by its name, from 1; #N/A when there is none. */
function sheetNumber(name: string, ctx: FnContext): FormulaValue {
  const names = ctx.book?.sheetNames?.().map(sheetNameKey) ?? [];
  const index = names.indexOf(sheetNameKey(name));
  return index === -1 ? NA_ERR : numberValue(index + 1);
}

def({
  name: 'SHEET',
  minArgs: 0,
  maxArgs: 1,
  signature: 'SHEET([value])',
  example: '=SHEET()',
  category: 'information',
  call: ([value], ctx) => {
    const own = numberValue((ctx.sheet ?? 0) + 1);
    if (!value || value.isOmitted()) {
      return own;
    }
    const at = value.areas?.() ?? null;
    if (at) {
      return at.ok ? (at.areas[0].sheet === undefined ? own : sheetNumber(at.areas[0].sheet, ctx)) : at.error;
    }
    const name = textOf(value);
    return name.ok ? sheetNumber(name.s, ctx) : name.error;
  },
});

def({
  name: 'SHEETS',
  minArgs: 0,
  maxArgs: 1,
  signature: 'SHEETS([reference])',
  example: '=SHEETS()',
  category: 'information',
  call: ([reference], ctx) => {
    if (!reference || reference.isOmitted()) {
      return numberValue(ctx.book?.sheetNames?.().length ?? 1);
    }
    const at = reference.areas?.() ?? null;
    return at?.ok ? numberValue(new Set(at.areas.map(({ sheet }) => sheet)).size) : (at?.error ?? NA_ERR);
  },
});

// ----- The app -----

/**
 * What `INFO` says of the program. Formulas ask it to tell programs and
 * systems apart, so it is the same everywhere: a workbook that says one thing
 * here and another there would be of no use.
 */
const SYSTEM: ReadonlyMap<string, FormulaValue> = new Map([
  ['origin', textValue('$A:$A$1')],
  ['osversion', textValue('Windows (64-bit) NT 10.00')],
  ['recalc', textValue('Automatic')],
  ['release', textValue('16.0')],
  ['system', textValue('pcdos')],
  // Where the file is, and how much memory there is, a page is not told.
  ...['directory', 'memavail', 'memused', 'totmem'].map((asked) => [asked, NA_ERR] as const),
]);

def({
  name: 'INFO',
  minArgs: 1,
  maxArgs: 1,
  signature: 'INFO(type_text)',
  example: '=INFO("numfile")',
  category: 'information',
  perCell: EACH,
  call: ([type], ctx) => {
    const asked = textOf(type);
    if (!asked.ok) {
      return asked.error;
    }
    const about = asked.s.toLowerCase();
    return about === 'numfile'
      ? numberValue(ctx.book?.sheetNames?.().length ?? 1)
      : (SYSTEM.get(about) ?? VALUE_ERR);
  },
});

// ----- Kinds of values -----

def({
  name: 'ISREF',
  minArgs: 1,
  maxArgs: 1,
  signature: 'ISREF(value)',
  example: '=ISREF(A1)',
  category: 'information',
  call: ([value]) => booleanValue(value.areas?.()?.ok === true),
});

/** The numbers that `TYPE` gives: they can be added up to ask for several kinds. */
const TYPES = { number: 1, empty: 1, string: 2, boolean: 4, error: 16 } as const;
const ARRAY_TYPE = 64;
const LAMBDA_TYPE = 128;

def({
  name: 'TYPE',
  minArgs: 1,
  maxArgs: 1,
  signature: 'TYPE(value)',
  example: '=TYPE(A1)',
  category: 'information',
  call: ([value]) => {
    if (value.lambda?.()) {
      return numberValue(LAMBDA_TYPE);
    }
    return numberValue(value.isSingle?.() === false ? ARRAY_TYPE : TYPES[value.value().type]);
  },
});

/** The numbers of the errors. This app's own two have none. */
const ERROR_NUMBERS: Readonly<Partial<Record<ErrorCode, number>>> = {
  '#NULL!': 1,
  '#DIV/0!': 2,
  '#VALUE!': 3,
  '#REF!': 4,
  '#NAME?': 5,
  '#NUM!': 6,
  '#N/A': 7,
  '#SPILL!': 9,
  '#CALC!': 14,
};

def({
  name: 'ERROR.TYPE',
  minArgs: 1,
  maxArgs: 1,
  signature: 'ERROR.TYPE(error_val)',
  example: '=ERROR.TYPE(A1)',
  category: 'information',
  perCell: () => true,
  call: ([value]) => {
    const error = value.value();
    const number = error.type === 'error' ? ERROR_NUMBERS[error.code] : undefined;
    return number === undefined ? NA_ERR : numberValue(number);
  },
});

// ----- About a cell -----

/** The first cell of the reference, or the formula's own cell without one. */
function cellOf(reference: FnArg | undefined, ctx: FnContext): RefArea | FormulaValue {
  if (reference && !reference.isOmitted()) {
    const at = reference.area?.() ?? null;
    return at?.ok ? at.area : (at?.error ?? VALUE_ERR);
  }
  const { cell } = ctx;
  return cell ? { top: cell.row, bottom: cell.row, left: cell.col, right: cell.col } : REF_ERR;
}

/** What there is to know of a cell from its place and its value. How it looks is not known here. */
type About = (at: RefArea, value: () => FormulaValue, ctx: FnContext) => FormulaValue;
const about: Readonly<Record<string, About>> = {
  address: ({ sheet, top, left }) =>
    textValue(`${sheet === undefined ? '' : `${quoteSheetName(sheet)}!`}${refLabel(top, left, true, true)}`),
  col: ({ left }) => numberValue(left + 1),
  row: ({ top }) => numberValue(top + 1),
  contents: (_at, value) => {
    const held = value();
    return isBlank(held) ? numberValue(0) : held;
  },
  type: (_at, value) => {
    const held = value();
    return textValue(isBlank(held) ? 'b' : held.type === 'string' ? 'l' : 'v');
  },
  // Without the name of the file: what formulas take from it is the worksheet after the `]`.
  filename: ({ sheet }, _value, ctx) =>
    textValue(`[]${sheet ?? ctx.book?.sheetNames?.()[ctx.sheet ?? 0] ?? ''}`),
};
const ABOUT = new Map(Object.entries(about));

def({
  name: 'CELL',
  minArgs: 1,
  maxArgs: 2,
  signature: 'CELL(info_type, [reference])',
  example: '=CELL("address", A1)',
  category: 'information',
  call: ([info, reference], ctx) => {
    const asked = textOf(info);
    if (!asked.ok) {
      return asked.error;
    }
    const at = cellOf(reference, ctx);
    if (!('top' in at)) {
      return at;
    }
    return ABOUT.get(asked.s.toLowerCase())?.(at, () => firstValue(reference), ctx) ?? NA_ERR;
  },
});

// ----- Pivot tables -----

def({
  name: 'GETPIVOTDATA',
  minArgs: 2,
  maxArgs: 254,
  signature: 'GETPIVOTDATA(data_field, pivot_table, [field1, item1], …)',
  example: '=GETPIVOTDATA("Sales", A3, "Region", "East")',
  category: 'lookup',
  reaches: true,
  perCell: (i) => i !== 1,
  call: ([value, pivot, ...pairs], ctx) => {
    const wanted = textOf(value);
    if (!wanted.ok) {
      return wanted.error;
    }
    const at = pivot.area?.() ?? null;
    if (!at?.ok || pairs.length % 2 === 1) {
      return at?.ok === false ? at.error : REF_ERR;
    }
    const items: Array<readonly [string, FormulaValue]> = [];
    for (let i = 0; i < pairs.length; i += 2) {
      const [field, item] = [textOf(pairs[i]), pairs[i + 1].value()];
      if (!field.ok || item.type === 'error') {
        return field.ok ? item : field.error;
      }
      items.push([field.s, item]);
    }
    const { sheet, top: row, left: col } = at.area;
    return ctx.book?.pivotValue?.(sheet, { row, col }, wanted.s, items) ?? REF_ERR;
  },
});

function firstValue(reference: FnArg | undefined): FormulaValue {
  const read = reference?.grid();
  return read?.ok ? read.grid.cells[0][0] : (read?.error ?? VALUE_ERR);
}

export const CELL_FUNCTIONS: readonly FunctionDef[] = defs;
