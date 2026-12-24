// SPDX-License-Identifier: MIT
/**
 * Text functions about single characters, their codes and their bytes, and
 * numbers written as text.
 */
import { dateFromText, momentFromText, numberFromText, timeFromText } from '../text-number';
import { groupThousands } from '../text-format';
import { byteLength, sliceBytes } from '../text';
import { MAX_TEXT_LENGTH } from '../value';
import type { FunctionDef } from './contract';
import { NA_ERR, roundTo, VALUE_ERR } from './helpers';
import { valueFunctionGroup } from './per-cell';

const { defs, def } = valueFunctionGroup();

// ----- Characters and their codes -----

/** The characters of the codes 0 to 255 in Windows-1252, the set `CHAR` and `CODE` use everywhere. */
const CHARACTERS = new TextDecoder('windows-1252').decode(
  Uint8Array.from({ length: 256 }, (_v, code) => code),
);

def({
  name: 'CHAR',
  signature: 'CHAR(number)',
  example: '=CHAR(10)',
  category: 'text',
  takes: ['number'],
  apply: (code) => (code >= 1 && code < 256 ? CHARACTERS[Math.trunc(code)] : VALUE_ERR),
});

def({
  name: 'CODE',
  signature: 'CODE(text)',
  example: '=CODE(A1)',
  category: 'text',
  takes: ['text'],
  apply: (text) => {
    const code = text === '' ? -1 : CHARACTERS.indexOf(text[0]);
    return code === -1 ? VALUE_ERR : code;
  },
});

def({
  name: 'UNICHAR',
  signature: 'UNICHAR(number)',
  example: '=UNICHAR(12354)',
  category: 'text',
  takes: ['number'],
  apply: (number) => {
    const code = Math.trunc(number);
    if (code < 1 || code > 0x10ffff) {
      return VALUE_ERR;
    }
    // Half of a surrogate pair is not a character.
    return code >= 0xd800 && code <= 0xdfff ? NA_ERR : String.fromCodePoint(code);
  },
});

def({
  name: 'UNICODE',
  signature: 'UNICODE(text)',
  example: '=UNICODE(A1)',
  category: 'text',
  takes: ['text'],
  apply: (text) => text.codePointAt(0) ?? VALUE_ERR,
});

def({
  name: 'CLEAN',
  signature: 'CLEAN(text)',
  example: '=CLEAN(A1)',
  category: 'text',
  takes: ['text'],
  apply: (text) => Array.from(text, (ch) => (ch < ' ' ? '' : ch)).join(''),
});

def({
  name: 'PROPER',
  signature: 'PROPER(text)',
  example: '=PROPER(A1)',
  category: 'text',
  takes: ['text'],
  apply: (text) => {
    let inWord = false;
    return Array.from(text, (ch) => {
      const cased = inWord ? ch.toLowerCase() : ch.toUpperCase();
      inWord = /\p{L}/u.test(ch);
      return cased;
    }).join('');
  },
});

def({
  name: 'EXACT',
  signature: 'EXACT(text1, text2)',
  example: '=EXACT(A1, B1)',
  category: 'text',
  takes: ['text', 'text'],
  apply: (a, b) => a === b,
});

def({
  name: 'REPT',
  signature: 'REPT(text, number_times)',
  example: '=REPT("*", 5)',
  category: 'text',
  takes: ['text', 'number'],
  apply: (text, times) => {
    const count = Math.trunc(times);
    // Checked before the text is built: a few letters can ask for terabytes.
    return count < 0 || text.length * count > MAX_TEXT_LENGTH
      ? VALUE_ERR
      : text.repeat(text === '' ? 0 : count);
  },
});

// ----- Bytes -----

def({
  name: 'LENB',
  signature: 'LENB(text)',
  example: '=LENB(A1)',
  category: 'text',
  takes: ['text'],
  apply: byteLength,
});

for (const name of ['LEFTB', 'RIGHTB'] as const) {
  def({
    name,
    signature: `${name}(text, [num_bytes])`,
    example: `=${name}(A1, 4)`,
    category: 'text',
    takes: ['text', 'number!'],
    apply: (text, bytes = 1) => {
      const count = Math.min(Math.trunc(bytes), byteLength(text));
      return count < 0 ? VALUE_ERR : sliceBytes(text, name === 'LEFTB' ? 0 : byteLength(text) - count, count);
    },
  });
}

def({
  name: 'MIDB',
  signature: 'MIDB(text, start_num, num_bytes)',
  example: '=MIDB(A1, 3, 4)',
  category: 'text',
  takes: ['text', 'number', 'number'],
  apply: (text, start, bytes) =>
    start < 1 || bytes < 0 ? VALUE_ERR : sliceBytes(text, Math.trunc(start) - 1, Math.trunc(bytes)),
});

def({
  name: 'REPLACEB',
  signature: 'REPLACEB(old_text, start_num, num_bytes, new_text)',
  example: '=REPLACEB(A1, 1, 4, "x")',
  category: 'text',
  takes: ['text', 'number', 'number', 'text'],
  apply: (text, start, bytes, replacement) => {
    const [from, count] = [Math.trunc(start) - 1, Math.trunc(bytes)];
    if (from < 0 || count < 0) {
      return VALUE_ERR;
    }
    const all = byteLength(text);
    const after = Math.min(all, from + count);
    return sliceBytes(text, 0, Math.min(from, all)) + replacement + sliceBytes(text, after, all - after);
  },
});

// ----- Numbers written as text -----

def({
  name: 'VALUE',
  signature: 'VALUE(text)',
  example: '=VALUE("1,234.5")',
  category: 'text',
  takes: ['value'],
  apply: (value) => {
    switch (value.type) {
      case 'empty':
        return 0;
      case 'boolean':
        return VALUE_ERR;
      case 'string':
        return numberFromText(value.value) ?? momentFromText(value.value) ?? VALUE_ERR;
      default:
        return value;
    }
  },
});

def({
  name: 'NUMBERVALUE',
  signature: 'NUMBERVALUE(text, [decimal_separator], [group_separator])',
  example: '=NUMBERVALUE("1.234,5", ",", ".")',
  category: 'text',
  takes: ['text', 'text?', 'text?'],
  apply: (text, decimalMark = '.', groupMark = ',') => {
    if (decimalMark === '' || groupMark === '') {
      return VALUE_ERR;
    }
    const [whole, ...decimals] = text.replace(/\s/g, '').split(decimalMark[0]);
    if (decimals.length > 1 || decimals.some((part) => part.includes(groupMark[0]))) {
      return VALUE_ERR;
    }
    const written = [whole.split(groupMark[0]).join(''), ...decimals].join('.');
    return written === '' ? 0 : (numberFromText(written) ?? VALUE_ERR);
  },
});

def({
  name: 'FIXED',
  signature: 'FIXED(number, [decimals], [no_commas])',
  example: '=FIXED(1234.567, 1)',
  category: 'text',
  takes: ['number', 'number!', 'boolean?'],
  apply: (value, decimals = 2, noCommas = false) => {
    const digits = fixedDigits(value, decimals, !noCommas);
    return digits === null ? VALUE_ERR : `${digits.negative ? '-' : ''}${digits.text}`;
  },
});

/** A number with so many decimals, without its sign; below 0 decimals it is rounded to tens and hundreds. */
function fixedDigits(
  value: number,
  decimals: number,
  grouped: boolean,
): { negative: boolean; text: string } | null {
  const digits = Math.trunc(decimals);
  const rounded = digits > 100 ? null : roundTo(value, digits, 'half');
  if (rounded === null || Math.abs(rounded) >= 1e21) {
    return null;
  }
  const [whole, fraction] = Math.abs(rounded).toFixed(Math.max(0, digits)).split('.');
  return {
    negative: rounded < 0,
    text: `${grouped ? groupThousands(whole) : whole}${fraction ? `.${fraction}` : ''}`,
  };
}

for (const name of ['DOLLAR', 'USDOLLAR'] as const) {
  def({
    name,
    signature: `${name}(number, [decimals])`,
    example: `=${name}(1234.567, 2)`,
    category: 'text',
    takes: ['number', 'number!'],
    apply: (value, decimals = 2) => {
      const digits = fixedDigits(value, decimals, true);
      return digits === null ? VALUE_ERR : digits.negative ? `($${digits.text})` : `$${digits.text}`;
    },
  });
}

for (const [name, read, example] of [
  ['DATEVALUE', dateFromText, '=DATEVALUE("2026-12-24")'],
  ['TIMEVALUE', timeFromText, '=TIMEVALUE("10:30")'],
] as const) {
  def({
    name,
    signature: `${name}(${name === 'DATEVALUE' ? 'date' : 'time'}_text)`,
    example,
    category: 'date',
    takes: ['text'],
    apply: (text) => read(text) ?? VALUE_ERR,
  });
}

export const CHARACTER_FUNCTIONS: readonly FunctionDef[] = defs;
