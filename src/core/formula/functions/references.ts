// SPDX-License-Identifier: MIT
/**
 * The size of a range, a cell's address as text, and values that lead somewhere
 * or stand for a picture.
 */
import { linkedValue } from '../linked-value';
import { pictureValue } from '../picture-value';
import { columnLabel, MAX_REF_COLUMN, MAX_REF_ROW, quoteSheetName } from '../refs';
import { numberValue, textValue } from '../value';
import { EACH, type FunctionDef, functionGroup } from './contract';
import { gridOf, textOf, VALUE_ERR } from './helpers';
import { valueFunctionGroup } from './per-cell';

const { defs, def } = functionGroup();

for (const name of ['ROWS', 'COLUMNS'] as const) {
  const rows = name === 'ROWS';
  def({
    name,
    minArgs: 1,
    maxArgs: 1,
    signature: `${name}(array)`,
    example: `=${name}(A1:C10)`,
    category: 'lookup',
    call: (args) => {
      // The size of a reference is known without reading its cells.
      const where = args[0].area?.();
      if (where) {
        if (!where.ok) {
          return where.error;
        }
        const { top, bottom, left, right } = where.area;
        return numberValue(rows ? bottom - top + 1 : right - left + 1);
      }
      const read = gridOf(args[0]);
      return read.ok ? numberValue(rows ? read.grid.rows : read.grid.cols) : read.error;
    },
  });
}

def({
  name: 'HYPERLINK',
  minArgs: 1,
  maxArgs: 2,
  signature: 'HYPERLINK(link, [text])',
  example: '=HYPERLINK("https://example.com/", "Example")',
  category: 'lookup',
  perCell: EACH,
  call: ([link, text]) => {
    const target = textOf(link);
    if (!target.ok) {
      return target.error;
    }
    const shown = text ? text.value() : textValue(target.s);
    // A blank cell is 0 as a result, as it is for any other formula that gives one.
    return shown.type === 'error'
      ? shown
      : linkedValue(shown.type === 'empty' ? numberValue(0) : shown, target.s);
  },
});

def({
  name: 'PICTURE',
  minArgs: 1,
  maxArgs: 2,
  signature: 'PICTURE(picture_id, [alt_text])',
  example: '=PICTURE("img-0123456789abcdef-4k", "Logo")',
  category: 'lookup',
  perCell: EACH,
  call: ([id, alt]) => {
    const [name, text] = [textOf(id), alt ? textOf(alt) : { ok: true as const, s: '' }];
    if (!name.ok) {
      return name.error;
    }
    return text.ok ? pictureValue(name.s, text.s) : text.error;
  },
});

const texts = valueFunctionGroup();

texts.def({
  name: 'ADDRESS',
  signature: 'ADDRESS(row_num, column_num, [abs_num], [a1], [sheet_text])',
  example: '=ADDRESS(2, 3)',
  category: 'lookup',
  takes: ['number', 'number', 'number?', 'boolean?', 'text?'],
  apply: (rowNumber, colNumber, fixed = 1, a1 = true, sheet = undefined) => {
    const [row, col, kind] = [Math.trunc(rowNumber), Math.trunc(colNumber), Math.trunc(fixed)];
    if (row < 1 || row > MAX_REF_ROW + 1 || col < 1 || col > MAX_REF_COLUMN + 1 || kind < 1 || kind > 4) {
      return VALUE_ERR;
    }
    // 1 fixes both, 2 the row, 3 the column, 4 neither.
    const fixedRow = kind <= 2;
    const fixedCol = kind % 2 === 1;
    const cell = a1
      ? `${fixedCol ? '$' : ''}${columnLabel(col - 1)}${fixedRow ? '$' : ''}${row}`
      : `R${fixedRow ? row : `[${row}]`}C${fixedCol ? col : `[${col}]`}`;
    return sheet === undefined ? cell : `${sheet === '' ? '' : quoteSheetName(sheet)}!${cell}`;
  },
});

export const REFERENCE_FUNCTIONS: readonly FunctionDef[] = [...defs, ...texts.defs];
