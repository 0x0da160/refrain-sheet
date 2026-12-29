// SPDX-License-Identifier: MIT
/**
 * Values as text: as they would be written in a formula, in words, in
 * kanji, and as a web address has them.
 */
import { kanjiNumber, restyleDigits } from '../format-names';
import { formatValueAsText } from '../text-format';
import { spokenText } from '../text-reading';
import {
  coerceToText,
  flattenGrid,
  type FormulaValue,
  MAX_TEXT_LENGTH,
  numberValue,
  textValue,
  type ValueGrid,
} from '../value';
import { EACH, type FunctionDef, functionGroup } from './contract';
import { gridWithErrors, NA_ERR, NUM_ERR, optionalNumber, roundTo, textOf, VALUE_ERR } from './helpers';
import { valueFunctionGroup } from './per-cell';

const { defs, def } = valueFunctionGroup();
const lists = functionGroup();

// ----- As a formula has them -----

/** A value as text; `strict` as it is written in a formula, with a text in quotes. */
function written(value: FormulaValue, strict: boolean): string {
  if (value.type === 'error') {
    return value.code;
  }
  const text = coerceToText(value) ?? '';
  return strict && value.type === 'string' ? `"${text.replace(/"/g, '""')}"` : text;
}

/** An array as text: its values one after the other or, `strict`, as an array constant. */
const writtenArray = (grid: ValueGrid, strict: boolean): string =>
  strict
    ? `{${grid.cells.map((line) => line.map((value) => written(value, true)).join(',')).join(';')}}`
    : flattenGrid(grid)
        .map((value) => written(value, false))
        .join(', ');

for (const name of ['VALUETOTEXT', 'ARRAYTOTEXT'] as const) {
  const single = name === 'VALUETOTEXT';
  lists.def({
    name,
    minArgs: 1,
    maxArgs: 2,
    signature: `${name}(${single ? 'value' : 'array'}, [format])`,
    example: single ? '=VALUETOTEXT(A1, 1)' : '=ARRAYTOTEXT(A1:B3)',
    category: 'text',
    ...(single ? { perCell: EACH } : {}),
    call: (args) => {
      const format = optionalNumber(args, 1, 0);
      if (!format.ok) {
        return format.error;
      }
      const kind = Math.trunc(format.n);
      if (kind !== 0 && kind !== 1) {
        return VALUE_ERR;
      }
      const read = gridWithErrors(args[0]);
      if (!read.ok) {
        return read.error;
      }
      const text = single ? written(read.grid.cells[0][0], kind === 1) : writtenArray(read.grid, kind === 1);
      return text.length > MAX_TEXT_LENGTH ? VALUE_ERR : textValue(text);
    },
  });
}

/** Texts are read one after the other; numbers and what formulas give have no reading. */
lists.def({
  name: 'PHONETIC',
  minArgs: 1,
  maxArgs: 1,
  signature: 'PHONETIC(reference)',
  example: '=PHONETIC(A1)',
  category: 'text',
  call: ([reference], { book }) => {
    const at = reference.areas?.() ?? null;
    if (at && !at.ok) {
      return at.error;
    }
    if (at && at.areas.length > 1) {
      return NA_ERR;
    }
    const read = reference.grid();
    if (!read.ok) {
      return read.error;
    }
    const area = at?.areas[0];
    let spoken = '';
    for (const [r, row] of read.grid.cells.entries()) {
      for (const [c, value] of row.entries()) {
        if (value.type === 'string') {
          spoken +=
            area && book?.spokenAt
              ? book.spokenAt(area.sheet, area.top + r, area.left + c)
              : spokenText(value.value, null);
        }
      }
      if (spoken.length > MAX_TEXT_LENGTH) {
        return VALUE_ERR;
      }
    }
    return textValue(spoken);
  },
});

lists.def({
  name: 'CONCATENATE',
  minArgs: 1,
  maxArgs: Infinity,
  signature: 'CONCATENATE(text1, [text2], …)',
  example: '=CONCATENATE(A1, " ", B1)',
  category: 'compatibility',
  olderNameOf: 'CONCAT',
  perCell: EACH,
  call: (args) => {
    let text = '';
    for (const arg of args) {
      const part = textOf(arg);
      if (!part.ok) {
        return part.error;
      }
      text += part.s;
    }
    return text.length > MAX_TEXT_LENGTH ? VALUE_ERR : textValue(text);
  },
});

// ----- In Japanese -----

def({
  name: 'DATESTRING',
  signature: 'DATESTRING(serial_number)',
  example: '=DATESTRING(A1)',
  category: 'date',
  takes: ['number'],
  apply: (serial) => formatValueAsText(serial, 'ggge"年"mm"月"dd"日"') ?? NUM_ERR,
});

def({
  name: 'NUMBERSTRING',
  signature: 'NUMBERSTRING(number, type)',
  example: '=NUMBERSTRING(1234, 2)',
  category: 'text',
  takes: ['number', 'number'],
  apply: (value, kind) => {
    const digits = coerceToText(numberValue(Math.round(value))) ?? '';
    switch (Math.trunc(kind)) {
      case 1:
        return kanjiNumber(digits, 1);
      case 2:
        return kanjiNumber(digits, 2);
      case 3:
        return restyleDigits(digits, 1);
      default:
        return NUM_ERR;
    }
  },
});

// ----- In Thai -----

const THAI_DIGITS = ['', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'];
const THAI_PLACES = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน'];
const THAI_MILLION = 'ล้าน';

/** Up to six digits in words. A 1 after tens and a 2 of tens have words of their own, and one ten has no digit. */
function thaiBlock(digits: string): string {
  return [...digits]
    .map((digit, i) => {
      const place = digits.length - 1 - i;
      if (digit === '0') {
        return '';
      }
      if (place === 1) {
        return `${digit === '1' ? '' : digit === '2' ? 'ยี่' : THAI_DIGITS[Number(digit)]}${THAI_PLACES[1]}`;
      }
      const afterTens = place === 0 && digit === '1' && digits.length > 1 && digits[i - 1] !== '0';
      return afterTens ? 'เอ็ด' : THAI_DIGITS[Number(digit)] + THAI_PLACES[place];
    })
    .join('');
}

/** A whole number in words, by its millions. */
function thaiNumber(digits: string): string {
  const millions = digits.slice(0, -6).replace(/^0+/, '');
  const rest = thaiBlock(digits.slice(-6).replace(/^0+/, ''));
  return millions === '' ? rest : `${thaiNumber(millions)}${THAI_MILLION}${rest}`;
}

def({
  name: 'BAHTTEXT',
  signature: 'BAHTTEXT(number)',
  example: '=BAHTTEXT(1234)',
  category: 'text',
  takes: ['number'],
  apply: (value) => {
    const rounded = roundTo(Math.abs(value), 2, 'half');
    if (rounded === null || rounded >= 1e15) {
      return VALUE_ERR;
    }
    const [baht, satang] = rounded.toFixed(2).split('.');
    const [whole, part] = [thaiNumber(baht), thaiNumber(satang)];
    const amount = whole === '' && part !== '' ? '' : `${whole === '' ? 'ศูนย์' : whole}บาท`;
    return `${value < 0 && rounded > 0 ? 'ลบ' : ''}${amount}${part === '' ? 'ถ้วน' : `${part}สตางค์`}`;
  },
});

// ----- In a web address -----

def({
  name: 'ENCODEURL',
  signature: 'ENCODEURL(text)',
  example: '=ENCODEURL("a b")',
  category: 'text',
  takes: ['text'],
  apply: (text) =>
    // Half of a surrogate pair is no character, and cannot be encoded.
    encodeURIComponent(text.replace(/[\ud800-\udfff]/gu, '\ufffd')).replace(
      /[!'()*]/g,
      (mark) => `%${mark.charCodeAt(0).toString(16).toUpperCase()}`,
    ),
});

export const WORDING_FUNCTIONS: readonly FunctionDef[] = [...defs, ...lists.defs];
