// SPDX-License-Identifier: MIT
/**
 * Text functions.
 */
import {
  boundedText,
  codePointLength,
  convertWidth,
  lastCodePoints,
  sliceCodePoints,
  splitText,
  substituteText,
  toCodePoints,
  trimText,
} from '../text';
import { formatValueAsText } from '../text-format';
import { toNumber } from '../text-number';
import {
  coerceToBoolean,
  coerceToText,
  flattenGrid,
  type FormulaValue,
  MAX_ARRAY_CELLS,
  MAX_SPLIT_DELIMITERS,
  MAX_TEXT_LENGTH,
  numberValue,
  scalarGrid,
  textValue,
} from '../value';
import {
  boundedGrid,
  CALC_ERR,
  collectValues,
  gridOf,
  gridOrScalar,
  NA_ERR,
  NUM_ERR,
  numberOf,
  optionalBoolean,
  optionalNumber,
  textOf,
  VALUE_ERR,
} from './helpers';
import { EACH, type FnArg, functionGroup, type FunctionDef } from './contract';

const { defs, def } = functionGroup();

// ----- Priority B: text -----

for (const name of ['LEFT', 'RIGHT'] as const) {
  def({
    name,
    minArgs: 1,
    maxArgs: 2,
    signature: `${name}(text, [num_chars])`,
    example: `=${name}(A1, 3)`,
    category: 'text',
    perCell: EACH,
    call: (args) => {
      const t = textOf(args[0]);
      if (!t.ok) {
        return t.error;
      }
      const countArg = optionalNumber(args, 1, 1, 0);
      if (!countArg.ok) {
        return countArg.error;
      }
      const count = Math.trunc(countArg.n);
      if (count < 0) {
        return VALUE_ERR;
      }
      return textValue(name === 'LEFT' ? sliceCodePoints(t.s, 0, count) : lastCodePoints(t.s, count));
    },
  });
}

def({
  name: 'MID',
  minArgs: 3,
  maxArgs: 3,
  signature: 'MID(text, start_num, num_chars)',
  example: '=MID(A1, 2, 3)',
  category: 'text',
  perCell: EACH,
  call: (args) => {
    const t = textOf(args[0]);
    if (!t.ok) {
      return t.error;
    }
    const start = numberOf(args[1]);
    if (!start.ok) {
      return start.error;
    }
    const count = numberOf(args[2]);
    if (!count.ok) {
      return count.error;
    }
    const s = Math.trunc(start.n);
    const n = Math.trunc(count.n);
    if (s < 1 || n < 0) {
      return VALUE_ERR;
    }
    return textValue(sliceCodePoints(t.s, s - 1, n));
  },
});

def({
  name: 'LEN',
  minArgs: 1,
  maxArgs: 1,
  signature: 'LEN(text)',
  example: '=LEN(A1)',
  category: 'text',
  perCell: EACH,
  call: (args) => {
    const t = textOf(args[0]);
    return t.ok ? numberValue(codePointLength(t.s)) : t.error;
  },
});

def({
  name: 'TRIM',
  minArgs: 1,
  maxArgs: 1,
  signature: 'TRIM(text)',
  example: '=TRIM(A1)',
  category: 'text',
  perCell: EACH,
  call: (args) => {
    const t = textOf(args[0]);
    return t.ok ? textValue(trimText(t.s)) : t.error;
  },
});

for (const name of ['UPPER', 'LOWER'] as const) {
  def({
    name,
    minArgs: 1,
    maxArgs: 1,
    signature: `${name}(text)`,
    example: `=${name}(A1)`,
    category: 'text',
    perCell: EACH,
    call: (args) => {
      const t = textOf(args[0]);
      if (!t.ok) {
        return t.error;
      }
      // Locale-independent case mapping: a locale-aware fold would make a
      // workbook's values depend on the host's language.
      return textValue(name === 'UPPER' ? t.s.toUpperCase() : t.s.toLowerCase());
    },
  });
}

def({
  name: 'CONCAT',
  minArgs: 1,
  maxArgs: Infinity,
  signature: 'CONCAT(text1, …)',
  example: '=CONCAT(A1:A3)',
  category: 'text',
  call: (args) => {
    const values: FormulaValue[] = [];
    const err = collectValues(args, values);
    if (err) {
      return err;
    }
    let out = '';
    for (const v of values) {
      if (v.type === 'error') {
        return v;
      }
      out += coerceToText(v) ?? '';
      if (out.length > MAX_TEXT_LENGTH) {
        return VALUE_ERR;
      }
    }
    const bounded = boundedText(out);
    return bounded === null ? VALUE_ERR : textValue(bounded);
  },
});

/** Every value of an argument as text, the empty ones included. */
function textsOf(arg: FnArg): { ok: true; list: string[] } | { ok: false; error: FormulaValue } {
  const read = arg.isOmitted() ? { ok: true as const, grid: scalarGrid(textValue('')) } : gridOf(arg);
  if (!read.ok) {
    return read;
  }
  const values = flattenGrid(read.grid);
  const error = values.find((value) => value.type === 'error');
  return error ? { ok: false, error } : { ok: true, list: values.map((value) => coerceToText(value) ?? '') };
}

def({
  name: 'TEXTJOIN',
  minArgs: 3,
  maxArgs: Infinity,
  signature: 'TEXTJOIN(delimiter, ignore_empty, text1, …)',
  example: '=TEXTJOIN(", ", TRUE, A1:A10)',
  category: 'text',
  call: (args) => {
    // Several delimiters are used in turn, and then from the first one again.
    const delimiters = textsOf(args[0]);
    if (!delimiters.ok) {
      return delimiters.error;
    }
    const between = delimiters.list;
    const flagValue = args[1].value();
    if (flagValue.type === 'error') {
      return flagValue;
    }
    const ignoreEmpty = coerceToBoolean(flagValue);
    if (ignoreEmpty === null) {
      return VALUE_ERR;
    }
    const values: FormulaValue[] = [];
    const err = collectValues(args.slice(2), values);
    if (err) {
      return err;
    }
    let joined = '';
    let count = 0;
    for (const v of values) {
      if (v.type === 'error') {
        return v;
      }
      const text = coerceToText(v) ?? '';
      if (ignoreEmpty && text === '') {
        continue;
      }
      joined += count === 0 ? text : between[(count - 1) % between.length] + text;
      count++;
      if (joined.length > MAX_TEXT_LENGTH) {
        return VALUE_ERR;
      }
    }
    return textValue(joined);
  },
});

def({
  name: 'SUBSTITUTE',
  minArgs: 3,
  maxArgs: 4,
  signature: 'SUBSTITUTE(text, old_text, new_text, [instance_num])',
  example: '=SUBSTITUTE(A1, "-", "/")',
  category: 'text',
  perCell: EACH,
  call: (args) => {
    const text = textOf(args[0]);
    if (!text.ok) {
      return text.error;
    }
    const oldText = textOf(args[1]);
    if (!oldText.ok) {
      return oldText.error;
    }
    const newText = textOf(args[2]);
    if (!newText.ok) {
      return newText.error;
    }
    const instanceArg = optionalNumber(args, 3, 0);
    if (!instanceArg.ok) {
      return instanceArg.error;
    }
    let instance: number | undefined;
    if (instanceArg.provided) {
      instance = Math.trunc(instanceArg.n);
      if (instance < 1) {
        return VALUE_ERR;
      }
    }
    const result = substituteText(text.s, oldText.s, newText.s, instance);
    return result === null ? VALUE_ERR : textValue(result);
  },
});

def({
  name: 'REPLACE',
  minArgs: 4,
  maxArgs: 4,
  signature: 'REPLACE(old_text, start_num, num_chars, new_text)',
  example: '=REPLACE(A1, 1, 3, "abc")',
  category: 'text',
  perCell: EACH,
  call: (args) => {
    const oldText = textOf(args[0]);
    if (!oldText.ok) {
      return oldText.error;
    }
    const start = numberOf(args[1]);
    if (!start.ok) {
      return start.error;
    }
    const count = numberOf(args[2]);
    if (!count.ok) {
      return count.error;
    }
    const newText = textOf(args[3]);
    if (!newText.ok) {
      return newText.error;
    }
    const s = Math.trunc(start.n);
    const n = Math.trunc(count.n);
    if (s < 1 || n < 0) {
      return VALUE_ERR;
    }
    const points = toCodePoints(oldText.s);
    const head = points.slice(0, s - 1).join('');
    const tail = points.slice(s - 1 + n).join('');
    const bounded = boundedText(head + newText.s + tail);
    return bounded === null ? VALUE_ERR : textValue(bounded);
  },
});

def({
  name: 'TEXT',
  minArgs: 2,
  maxArgs: 2,
  signature: 'TEXT(value, format_text)',
  example: '=TEXT(1234.5, "#,##0.00")',
  category: 'text',
  perCell: EACH,
  call: (args, ctx) => {
    const value = args[0].value();
    if (value.type === 'error') {
      return value;
    }
    const format = textOf(args[1]);
    if (!format.ok) {
      return format.error;
    }
    // A text that is no number is drawn as the code draws text, which is
    // as it is unless the code has an `@`; TRUE and FALSE are such texts.
    const number = value.type === 'boolean' ? null : toNumber(value);
    const rendered = formatValueAsText(number ?? coerceToText(value) ?? '', format.s, ctx.displayLanguage);
    if (rendered === null) {
      return VALUE_ERR;
    }
    const bounded = boundedText(rendered);
    return bounded === null ? VALUE_ERR : textValue(bounded);
  },
});

/**
 * The delimiters one TEXTSPLIT argument names: none when the slot is absent
 * or left empty, otherwise the text of every cell of the value or range,
 * leaving out empty ones.
 */
function delimitersOf(
  args: readonly FnArg[],
  index: number,
): { ok: true; list: string[] } | { ok: false; error: FormulaValue } {
  if (index >= args.length || args[index].isOmitted()) {
    return { ok: true, list: [] };
  }
  const g = gridOf(args[index]);
  if (!g.ok) {
    return g;
  }
  if (g.grid.rows * g.grid.cols > MAX_SPLIT_DELIMITERS) {
    return { ok: false, error: VALUE_ERR };
  }
  const list: string[] = [];
  for (const row of g.grid.cells) {
    for (const v of row) {
      if (v.type === 'error') {
        return { ok: false, error: v };
      }
      const text = coerceToText(v) ?? '';
      if (text !== '') {
        list.push(text);
      }
    }
  }
  return { ok: true, list };
}

def({
  name: 'TEXTSPLIT',
  minArgs: 2,
  maxArgs: 6,
  signature: 'TEXTSPLIT(text, col_delimiter, [row_delimiter], [ignore_empty], [match_mode], [pad_with])',
  example: '=TEXTSPLIT(A1, ",")',
  category: 'text',
  dynamic: true,
  call: (args) => {
    const text = textOf(args[0]);
    if (!text.ok) {
      return text.error;
    }
    const colDelims = delimitersOf(args, 1);
    if (!colDelims.ok) {
      return colDelims.error;
    }
    const rowDelims = delimitersOf(args, 2);
    if (!rowDelims.ok) {
      return rowDelims.error;
    }
    const delimiterCount = colDelims.list.length + rowDelims.list.length;
    if (delimiterCount === 0 || delimiterCount > MAX_SPLIT_DELIMITERS) {
      return VALUE_ERR;
    }
    const ignoreEmpty = optionalBoolean(args, 3, false);
    if (!ignoreEmpty.ok) {
      return ignoreEmpty.error;
    }
    const mode = optionalNumber(args, 4, 0);
    if (!mode.ok) {
      return mode.error;
    }
    const matchMode = Math.trunc(mode.n);
    if (matchMode !== 0 && matchMode !== 1) {
      return VALUE_ERR;
    }
    const pad = args.length > 5 && !args[5].isOmitted() ? args[5].value() : NA_ERR;
    const ignoreCase = matchMode === 1;
    // Rows first, then each row into columns: a row delimiter wins over a
    // column delimiter that overlaps it.
    const keep = (pieces: string[]): string[] =>
      ignoreEmpty.b ? pieces.filter((piece) => piece !== '') : pieces;
    const lines = keep(rowDelims.list.length > 0 ? splitText(text.s, rowDelims.list, ignoreCase) : [text.s]);
    const table: string[][] = [];
    let width = 0;
    for (const line of lines) {
      const pieces = keep(colDelims.list.length > 0 ? splitText(line, colDelims.list, ignoreCase) : [line]);
      if (pieces.length > 0) {
        table.push(pieces);
        width = Math.max(width, pieces.length);
      }
    }
    if (table.length === 0) {
      return CALC_ERR;
    }
    // Checked before the padded rectangle is built: a few long rows and many
    // short ones could otherwise ask for far more cells than the text holds.
    if (table.length * width > MAX_ARRAY_CELLS) {
      return NUM_ERR;
    }
    const cells = table.map((pieces) => {
      const row: FormulaValue[] = pieces.map(textValue);
      while (row.length < width) {
        row.push(pad);
      }
      return row;
    });
    return gridOrScalar(boundedGrid(cells));
  },
});

/** Symbols whose other width is not the one 0xFEE0 further on: the quotation marks and the yen sign of Japanese text. */
const OTHER_WIDTHS: ReadonlyArray<readonly [half: string, full: string]> = [
  ['"', '”'],
  ["'", '’'],
  ['`', '‘'],
  ['\\', '￥'],
];
const TO_FULL = new Map(OTHER_WIDTHS);
const TO_HALF = new Map(OTHER_WIDTHS.map(([half, full]) => [full, half]));

/**
 * The same conversion as Data > Clean Up Values' width tool, applied to
 * letters, digits, symbols, spaces, and katakana together, after the few
 * symbols these functions convert in their own way.
 */
function convertForms(text: string, width: 'half' | 'full'): string {
  const own = width === 'full' ? text.replace(/["'`\\]/g, (symbol) => TO_FULL.get(symbol)!) : text;
  const converted = convertWidth(own, width, width);
  return width === 'half' ? converted.replace(/[”’‘￥]/g, (symbol) => TO_HALF.get(symbol)!) : converted;
}

for (const [name, width] of [
  ['ASC', 'half'],
  ['JIS', 'full'],
] as const) {
  def({
    name,
    minArgs: 1,
    maxArgs: 1,
    signature: `${name}(text)`,
    example: `=${name}(A1)`,
    category: 'text',
    perCell: EACH,
    call: (args) => {
      const t = textOf(args[0]);
      if (!t.ok) {
        return t.error;
      }
      const bounded = boundedText(convertForms(t.s, width));
      return bounded === null ? VALUE_ERR : textValue(bounded);
    },
  });
}

export const TEXT_FUNCTIONS: readonly FunctionDef[] = defs;
