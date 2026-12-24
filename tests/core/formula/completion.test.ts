// SPDX-License-Identifier: MIT
/**
 * Function completion offers the functions people use most first, and while
 * the caret is in a call's arguments the app knows which call and which
 * argument, and where that argument sits in the signature.
 */
import { describe, expect, it } from 'vitest';
import {
  callAtCaret,
  FUNCTION_INFOS,
  functionCompletions,
  signatureParameter,
} from '../../../src/core/formula';
import { COMMON_FUNCTIONS } from '../../../src/core/formula/completion';

const names = (text: string): string[] => functionCompletions(text, text.length).matches.map((m) => m.name);

describe('completion order', () => {
  it('puts the common functions first, then the rest by name, and older names last', () => {
    expect(names('=SU')).toEqual([
      ...['SUM', 'SUMIF'],
      ...['SUBSTITUTE', 'SUBTOTAL', 'SUMIFS', 'SUMPRODUCT', 'SUMSQ', 'SUMX2MY2', 'SUMX2PY2', 'SUMXMY2'],
    ]);
    expect(names('=COV')).toEqual(['COVARIANCE.P', 'COVARIANCE.S', 'COVAR']);
    expect(names('=CO').slice(0, 6)).toEqual(['COUNT', 'COUNTA', 'COUNTIF', 'CONCAT', 'CODE', 'COLUMN']);
    expect(names('=I').slice(0, 5)).toEqual(['IF', 'IFERROR', 'INDEX', 'IFNA', 'IFS']);
  });

  it('puts the name typed in full first', () => {
    expect(names('=MOD')[0]).toBe('MOD');
    expect(names('=COUNTIFS')).toEqual(['COUNTIFS']);
    expect(names('=TEXT')).toEqual(['TEXT', 'TEXTAFTER', 'TEXTBEFORE', 'TEXTJOIN', 'TEXTSPLIT']);
  });

  it('lists only functions that exist, each once', () => {
    const all = new Set(FUNCTION_INFOS.map((f) => f.name));
    for (const name of COMMON_FUNCTIONS) {
      expect(all.has(name), name).toBe(true);
    }
    expect(new Set(COMMON_FUNCTIONS).size).toBe(COMMON_FUNCTIONS.length);
  });
});

describe('callAtCaret', () => {
  const at = (text: string, caret = text.length) => {
    const call = callAtCaret(text, caret);
    return call && `${call.info.name}:${call.argIndex}`;
  };

  it('names the call and the argument the caret is in', () => {
    expect(at('=SUM(')).toBe('SUM:0');
    expect(at('=IF(A1>0, "yes", ')).toBe('IF:2');
    expect(at('=vlookup(A1,B:C,')).toBe('VLOOKUP:2');
    expect(at('=IF(A1>0, "yes", "no")', 5)).toBe('IF:0');
  });

  it('takes the innermost call, and a bracket that is not a call belongs to the one around it', () => {
    expect(at('=ROUND(SUM(A1, ')).toBe('SUM:1');
    expect(at('=ROUND(SUM(A1, B1), ')).toBe('ROUND:1');
    expect(at('=SUM((A1+B1)*2, (C1')).toBe('SUM:1');
  });

  it('skips commas and brackets inside strings and quoted sheet names', () => {
    expect(at('=CONCAT("a, (b", ')).toBe('CONCAT:1');
    expect(at("=SUM('Q1, (x)'!A1, ")).toBe('SUM:1');
    expect(at('=CONCAT("say ""hi, there""", ')).toBe('CONCAT:1');
  });

  it('is null outside a call, inside a string, for an unknown name, or outside a formula', () => {
    expect(at('=A1+')).toBeNull();
    expect(at('=SUM(A1)+')).toBeNull();
    expect(at('=CONCAT("a, ')).toBeNull();
    expect(at('=NOPE(1, ')).toBeNull();
    expect(at('SUM(1, ')).toBeNull();
  });
});

describe('signatureParameter', () => {
  const param = (signature: string, index: number): string | null => {
    const span = signatureParameter(signature, index);
    return span && signature.slice(span.start, span.end);
  };

  it('finds a named parameter, optional ones included', () => {
    const vlookup = 'VLOOKUP(lookup, table, col_index, [range_lookup])';
    expect(param(vlookup, 0)).toBe('lookup');
    expect(param(vlookup, 2)).toBe('col_index');
    expect(param(vlookup, 3)).toBe('[range_lookup]');
    expect(param(vlookup, 4)).toBeNull();
  });

  it('repeats the last group of a function that takes more', () => {
    expect(param('SUM(value, …)', 3)).toBe('value');
    expect(param('COUNTIFS(range1, criterion1, …)', 2)).toBe('range1');
    expect(param('COUNTIFS(range1, criterion1, …)', 5)).toBe('criterion1');
    expect(param('SUMIFS(sum_range, range1, criterion1, …)', 3)).toBe('range1');
    expect(param('TEXTJOIN(delimiter, ignore_empty, text1, …)', 4)).toBe('text1');
    expect(param('SORTBY(array, by_array1, [sort_order1], …)', 4)).toBe('[sort_order1]');
  });

  it('is null for a function without parameters', () => {
    expect(param('NOW()', 0)).toBeNull();
  });

  it('finds a parameter in every signature the app has', () => {
    for (const info of FUNCTION_INFOS) {
      if (!info.signature.endsWith('()')) {
        expect(param(info.signature, 0), info.name).not.toBeNull();
      }
    }
  });
});
