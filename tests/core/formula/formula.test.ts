// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import {
  adjustFormulaForAxis,
  cellLabel,
  columnIndex,
  columnLabel,
  evaluateAst,
  formatValue,
  functionCompletions,
  isFormula,
  literalToValue,
  MAX_FORMULA_LENGTH,
  parseFormula,
  parseRef,
  shiftFormulaRefs,
  type EvalContext,
  type FormulaValue,
} from '../../../src/core/formula';

/** Evaluate a formula against a small sheet given as a record of A1-keys. */
function evalIn(cells: Record<string, string>, src: string): FormulaValue {
  const ctx: EvalContext = {
    getCell(row, col) {
      const input = cells[cellLabel(row, col)] ?? '';
      if (isFormula(input)) {
        const parsed = parseFormula(input);
        if (!parsed.ok) {
          return { type: 'error', code: parsed.code };
        }
        return evaluateAst(parsed.ast, ctx);
      }
      return literalToValue(input);
    },
  };
  const parsed = parseFormula(src);
  if (!parsed.ok) {
    return { type: 'error', code: parsed.code };
  }
  return evaluateAst(parsed.ast, ctx);
}

function display(cells: Record<string, string>, src: string): string {
  return formatValue(evalIn(cells, src));
}

/** Evaluate against a sheet with explicit used-grid bounds (for whole-column/row ranges). */
function displayBounded(
  cells: Record<string, string>,
  src: string,
  rowCount: number,
  columnCount: number,
): string {
  const ctx: EvalContext = {
    getCell(row, col) {
      const input = cells[cellLabel(row, col)] ?? '';
      if (isFormula(input)) {
        const parsed = parseFormula(input);
        if (!parsed.ok) {
          return { type: 'error', code: parsed.code };
        }
        return evaluateAst(parsed.ast, ctx);
      }
      return literalToValue(input);
    },
    rowCount,
    columnCount,
  };
  const parsed = parseFormula(src);
  if (!parsed.ok) {
    return parsed.code;
  }
  return formatValue(evaluateAst(parsed.ast, ctx));
}

describe('column/cell notation', () => {
  it('maps column labels both ways including multi-letter boundaries', () => {
    const pairs: Array<[number, string]> = [
      [0, 'A'],
      [25, 'Z'],
      [26, 'AA'],
      [51, 'AZ'],
      [52, 'BA'],
      [701, 'ZZ'],
      [702, 'AAA'],
    ];
    for (const [index, label] of pairs) {
      expect(columnLabel(index)).toBe(label);
      expect(columnIndex(label)).toBe(index);
    }
  });

  it('parses A1-style references', () => {
    expect(parseRef('A1')).toEqual({ row: 0, col: 0 });
    expect(parseRef('B2')).toEqual({ row: 1, col: 1 });
    expect(parseRef('AA10')).toEqual({ row: 9, col: 26 });
    expect(parseRef('a1')).toEqual({ row: 0, col: 0 });
    expect(parseRef('A0')).toBeNull();
    expect(parseRef('1A')).toBeNull();
    expect(parseRef('')).toBeNull();
    expect(parseRef('ABCD1')).toBeNull(); // beyond the 3-letter column limit
  });
});

describe('parsing', () => {
  it('accepts the documented grammar', () => {
    for (const ok of [
      '=1',
      '=1.5',
      '=.5',
      '=1+2*3',
      '=(1+2)*3',
      '=-A1',
      '=+3',
      '=A1+B2',
      '=AA10',
      '=SUM(A1:B10)',
      '=sum(a1:b2)',
      '=IF(A1>3,"big","small")',
      '=IF(A1=1,2)',
      '=MIN(A1,B1,5)',
      '=1<>2',
      '=1<=2',
      '="quo""ted"',
      '=#REF!',
      '=SUM()',
    ]) {
      expect(parseFormula(ok).ok, ok).toBe(true);
    }
  });

  it('rejects invalid formulas with #ERROR!', () => {
    for (const bad of ['=', '=1+', '=(1', '=1)', '=A1:', '=1 2', '="open', '=A1..B2', '=@', '=IF(1)']) {
      const result = parseFormula(bad);
      expect(result.ok, bad).toBe(false);
      if (!result.ok) {
        expect(result.code).toBe('#ERROR!');
      }
    }
    // A name nobody has defined is another matter.
    expect(parseFormula('=@x')).toMatchObject({ ok: false, code: '#NAME?' });
  });

  it('reports unsupported functions as #NAME?', () => {
    const result = parseFormula('=NOSUCHFUNCTION(A1,B1:C9,2)');
    expect(result).toEqual({ ok: false, code: '#NAME?' });
    // A bare name that is not a valid cell reference is also a name error.
    expect(parseFormula('=hello')).toEqual({ ok: false, code: '#NAME?' });
    expect(parseFormula('=A0')).toEqual({ ok: false, code: '#NAME?' });
  });

  it('bounds formula length and nesting depth', () => {
    expect(parseFormula('=' + '1+'.repeat(MAX_FORMULA_LENGTH) + '1').ok).toBe(false);
    expect(parseFormula('=' + '('.repeat(200) + '1' + ')'.repeat(200)).ok).toBe(false);
    expect(parseFormula('=' + '('.repeat(20) + '1' + ')'.repeat(20)).ok).toBe(true);
  });
});

describe('evaluation', () => {
  it('applies arithmetic with standard precedence and parentheses', () => {
    expect(display({}, '=1+2*3')).toBe('7');
    expect(display({}, '=(1+2)*3')).toBe('9');
    expect(display({}, '=2*3-4/2')).toBe('4');
    expect(display({}, '=-(1+2)')).toBe('-3');
    expect(display({}, '=10/4')).toBe('2.5');
  });

  it('joins text with & between + - and the comparisons', () => {
    const cells = { A1: 'Total', B1: '12', C1: '', D1: '=1/0' };
    expect(display(cells, '=A1&": "&B1')).toBe('Total: 12');
    expect(display(cells, '=A1&C1&TRUE')).toBe('TotalTRUE');
    expect(display(cells, '=1+2&3*4')).toBe('312');
    expect(display(cells, '=1&2="12"')).toBe('TRUE');
    expect(display(cells, '=A1&D1')).toBe('#DIV/0!');
    expect(display(cells, '=A1&')).toBe('#ERROR!');
  });

  it('resolves cell references, coercing numeric strings and empties', () => {
    const cells = { A1: '4', B2: ' 2.5 ', C1: '', D1: 'text' };
    expect(display(cells, '=A1+B2')).toBe('6.5');
    expect(display(cells, '=A1+C1')).toBe('4'); // empty counts as 0
    expect(display(cells, '=A1+D1')).toBe('#VALUE!');
    expect(display(cells, '=Z99')).toBe('0'); // out-of-sheet reference behaves as an empty cell
    expect(display(cells, '=Z99+1')).toBe('1'); // ...which coerces to 0 in arithmetic
  });

  it('divides by zero into #DIV/0!', () => {
    expect(display({}, '=1/0')).toBe('#DIV/0!');
    expect(display({ A1: '0' }, '=5/A1')).toBe('#DIV/0!');
  });

  it('propagates errors through operators and functions', () => {
    const cells = { A1: '=1/0' };
    expect(display(cells, '=A1+1')).toBe('#DIV/0!');
    expect(display(cells, '=SUM(A1:A1)')).toBe('#DIV/0!');
    expect(display({}, '=#REF!+1')).toBe('#REF!');
  });

  it('computes SUM, AVERAGE, MIN, MAX, COUNT over ranges and scalars', () => {
    const cells = { A1: '1', A2: '2', A3: '3', B1: 'x', B2: '', B3: '4' };
    expect(display(cells, '=SUM(A1:A3)')).toBe('6');
    expect(display(cells, '=SUM(A1:B3)')).toBe('10'); // strings/empties skipped
    expect(display(cells, '=SUM(A1:A2,B3,5)')).toBe('12');
    expect(display(cells, '=AVERAGE(A1:A3)')).toBe('2');
    expect(display(cells, '=AVERAGE(B1:B2)')).toBe('#DIV/0!'); // nothing numeric
    expect(display(cells, '=MIN(A1:A3)')).toBe('1');
    expect(display(cells, '=MAX(A1:B3)')).toBe('4');
    expect(display(cells, '=COUNT(A1:B3)')).toBe('4');
    expect(display(cells, '=COUNT(A1:A3,B1)')).toBe('3'); // scalar string not counted
    expect(display(cells, '=SUM(A3:A1)')).toBe('6'); // reversed range normalizes
  });

  it('evaluates IF with comparisons and numeric conditions', () => {
    const cells = { A1: '5' };
    expect(display(cells, '=IF(A1>3,"big","small")')).toBe('big');
    expect(display(cells, '=IF(A1<3,"big","small")')).toBe('small');
    expect(display(cells, '=IF(A1-5,1,2)')).toBe('2'); // 0 is false
    expect(display(cells, '=IF(A1=5,1)')).toBe('1');
    expect(display(cells, '=IF(A1<>5,1)')).toBe('FALSE'); // missing else
    expect(display(cells, '=IF("nope",1,2)')).toBe('#VALUE!');
  });

  it('compares strings and mixed types with documented semantics', () => {
    expect(display({}, '="a"<"b"')).toBe('TRUE');
    expect(display({}, '="a"="a"')).toBe('TRUE');
    expect(display({ A1: 'x' }, '=A1=1')).toBe('FALSE');
    expect(display({ A1: 'x' }, '=A1<>1')).toBe('TRUE');
    expect(display({ A1: 'x' }, '=A1>1')).toBe('TRUE');
    expect(display({ A1: '' }, '=A1=""')).toBe('TRUE');
  });

  it('shows the first cell of a range where only one fits', () => {
    expect(display({ A1: '4' }, '=A1:B2')).toBe('4');
    expect(display({ A1: '4' }, '=A1:B2+1')).toBe('5');
  });
});

describe('whole-column and whole-row ranges', () => {
  it('parses whole-column and whole-row ranges', () => {
    for (const src of ['=SUM(A:A)', '=SUM(A:C)', '=SUM(1:1)', '=SUM(2:10)', '=AVERAGE(B:B)']) {
      expect(parseFormula(src).ok).toBe(true);
    }
    // Mixed cell/whole references are invalid.
    expect(parseFormula('=SUM(A1:A)').ok).toBe(false);
    expect(parseFormula('=SUM(A:A1)').ok).toBe(false);
    expect(parseFormula('=SUM(1:A)').ok).toBe(false);
  });

  it('sums a whole column bounded to the used grid', () => {
    // 4 rows x 2 cols. Column A holds 1,2,3 then empty; B holds text/number.
    const cells = { A1: '1', A2: '2', A3: '3', B1: 'x', B2: '10' };
    expect(displayBounded(cells, '=SUM(A:A)', 4, 2)).toBe('6');
    expect(displayBounded(cells, '=SUM(A:B)', 4, 2)).toBe('16');
    expect(displayBounded(cells, '=COUNT(A:A)', 4, 2)).toBe('3');
    expect(displayBounded(cells, '=AVERAGE(A:A)', 4, 2)).toBe('2');
    expect(displayBounded(cells, '=MAX(A:B)', 4, 2)).toBe('10');
  });

  it('sums a whole row bounded to the used grid', () => {
    const cells = { A1: '1', B1: '2', C1: '3', A2: '100' };
    expect(displayBounded(cells, '=SUM(1:1)', 2, 3)).toBe('6');
    expect(displayBounded(cells, '=SUM(1:2)', 2, 3)).toBe('106');
    expect(displayBounded(cells, '=COUNT(1:1)', 2, 3)).toBe('3');
  });

  it('clamps to the used grid rather than an unbounded sheet', () => {
    const cells = { A1: '5', A2: '5' };
    // Only 2 used rows: a whole-column sum sees exactly those.
    expect(displayBounded(cells, '=SUM(A:A)', 2, 1)).toBe('10');
    // A column beyond the used grid is empty (SUM = 0).
    expect(displayBounded(cells, '=SUM(D:D)', 2, 1)).toBe('0');
    // No used grid at all resolves to empty.
    expect(displayBounded(cells, '=SUM(A:A)', 0, 0)).toBe('0');
  });

  it('gives the cells of the used grid', () => {
    expect(displayBounded({ A1: '1' }, '=A:A', 1, 1)).toBe('1');
    expect(displayBounded({ A1: '1' }, '=1:1+1', 1, 1)).toBe('2');
  });

  it('adjusts whole-column ranges on column insert/delete', () => {
    expect(adjustFormulaForAxis('=SUM(A:A)', 'col', 'insert', 0, 1)).toBe('=SUM(B:B)');
    expect(adjustFormulaForAxis('=SUM(A:C)', 'col', 'delete', 1, 1)).toBe('=SUM(A:B)');
    expect(adjustFormulaForAxis('=SUM(B:B)', 'col', 'delete', 1, 1)).toBe('=SUM(#REF!)');
    // A row operation leaves whole-column ranges untouched.
    expect(adjustFormulaForAxis('=SUM(A:A)', 'row', 'insert', 0, 3)).toBe('=SUM(A:A)');
  });

  it('adjusts whole-row ranges on row insert/delete', () => {
    expect(adjustFormulaForAxis('=SUM(1:1)', 'row', 'insert', 0, 1)).toBe('=SUM(2:2)');
    expect(adjustFormulaForAxis('=SUM(1:3)', 'row', 'delete', 1, 1)).toBe('=SUM(1:2)');
    expect(adjustFormulaForAxis('=SUM(2:2)', 'row', 'delete', 1, 1)).toBe('=SUM(#REF!)');
    // A column operation leaves whole-row ranges untouched.
    expect(adjustFormulaForAxis('=SUM(1:1)', 'col', 'insert', 0, 3)).toBe('=SUM(1:1)');
  });

  it('shifts whole ranges on copy/paste deltas', () => {
    expect(shiftFormulaRefs('=SUM(A:A)', 0, 1)).toBe('=SUM(B:B)');
    expect(shiftFormulaRefs('=SUM(1:1)', 2, 0)).toBe('=SUM(3:3)');
    expect(shiftFormulaRefs('=SUM(A:A)', 0, -1)).toBe('=SUM(#REF!)');
  });
});

describe('reference rewriting', () => {
  it('shifts relative references on copy/paste deltas', () => {
    expect(shiftFormulaRefs('=A1+B2', 1, 1)).toBe('=B2+C3');
    expect(shiftFormulaRefs('=SUM(A1:B2)*2', 2, 0)).toBe('=SUM(A3:B4)*2');
    expect(shiftFormulaRefs('=A1', -1, 0)).toBe('=#REF!');
    expect(shiftFormulaRefs('=A1', 0, -1)).toBe('=#REF!');
    // Strings and function names are untouched.
    expect(shiftFormulaRefs('=IF(A1=1,"A1",SUM(B1:B2))', 1, 0)).toBe('=IF(A2=1,"A1",SUM(B2:B3))');
    expect(shiftFormulaRefs('=A1&"-"&B1', 1, 0)).toBe('=A2&"-"&B2');
    // Unparseable formulas are left alone.
    expect(shiftFormulaRefs('=("broken', 1, 1)).toBe('=("broken');
  });

  it('adjusts references for row insertion', () => {
    expect(adjustFormulaForAxis('=A1+A5', 'row', 'insert', 1, 2)).toBe('=A1+A7');
    expect(adjustFormulaForAxis('=SUM(A1:A3)', 'row', 'insert', 1, 1)).toBe('=SUM(A1:A4)');
    expect(adjustFormulaForAxis('=SUM(A2:A3)', 'row', 'insert', 0, 1)).toBe('=SUM(A3:A4)');
    expect(adjustFormulaForAxis('=A1', 'row', 'insert', 5, 3)).toBe('=A1');
  });

  it('adjusts references for row deletion with #REF! and range clamping', () => {
    expect(adjustFormulaForAxis('=A5', 'row', 'delete', 1, 2)).toBe('=A3');
    expect(adjustFormulaForAxis('=A2', 'row', 'delete', 1, 1)).toBe('=#REF!');
    expect(adjustFormulaForAxis('=SUM(A1:A10)', 'row', 'delete', 1, 2)).toBe('=SUM(A1:A8)');
    expect(adjustFormulaForAxis('=SUM(A2:A3)', 'row', 'delete', 1, 2)).toBe('=SUM(#REF!)');
    expect(adjustFormulaForAxis('=SUM(A2:A5)', 'row', 'delete', 0, 2)).toBe('=SUM(A1:A3)');
    expect(adjustFormulaForAxis('=A2+SUM(A2:B2)', 'row', 'delete', 1, 1)).toBe('=#REF!+SUM(#REF!)');
  });

  it('adjusts references for column operations', () => {
    expect(adjustFormulaForAxis('=B1+C1', 'col', 'insert', 1, 1)).toBe('=C1+D1');
    expect(adjustFormulaForAxis('=B1', 'col', 'delete', 1, 1)).toBe('=#REF!');
    expect(adjustFormulaForAxis('=SUM(A1:C1)', 'col', 'delete', 1, 1)).toBe('=SUM(A1:B1)');
    expect(adjustFormulaForAxis('=SUM(Z1:AA2)', 'col', 'insert', 0, 1)).toBe('=SUM(AA1:AB2)');
  });
});

describe('powers, percentages and exponents', () => {
  const value = (src: string) => formatValue(evalIn({ A1: '8', A2: '=A1%' }, src));

  it('raises to a power from left to right, after signs and before products', () => {
    expect(value('=2^3')).toBe('8');
    expect(value('=2^3^2')).toBe('64');
    expect(value('=-2^2')).toBe('4');
    expect(value('=2^-1')).toBe('0.5');
    expect(value('=3*2^2+1')).toBe('13');
    expect(value('=A1^(1/3)')).toBe('2');
  });

  it('reports a power with no value as an error', () => {
    expect(value('=0^0')).toBe('#NUM!');
    expect(value('=0^-1')).toBe('#DIV/0!');
    expect(value('=(-8)^(1/3)')).toBe('#NUM!');
    expect(value('=10^400')).toBe('#NUM!');
  });

  it('reads % after a value as a hundredth', () => {
    expect(value('=50%')).toBe('0.5');
    expect(value('=A1*110%')).toBe('8.8');
    expect(value('=200%^2')).toBe('4');
    expect(value('=A1%%')).toBe('0.0008');
    expect(value('=-5%')).toBe('-0.05');
    expect(value('=A2')).toBe('0.08');
  });

  it('reads an exponent in a number, and still reads references and names', () => {
    expect(value('=1.5E3')).toBe('1500');
    expect(value('=2e-2')).toBe('0.02');
    expect(value('=.5E+1')).toBe('5');
    expect(value('=1E')).toBe('#ERROR!');
    expect(value('=1E5A')).toBe('#ERROR!');
    expect(shiftFormulaRefs('=E5*1E5', 1, 0)).toBe('=E6*1E5');
  });

  it('is an error when an operand is missing', () => {
    for (const src of ['=%', '=^2', '=2^', '=2%3']) {
      expect(parseFormula(src).ok).toBe(false);
    }
    expect(parseFormula(`=1${'%'.repeat(5000)}`).ok).toBe(false);
  });
});

describe('literal coercion and formatting', () => {
  it('coerces literals like a spreadsheet', () => {
    expect(literalToValue('42')).toEqual({ type: 'number', value: 42 });
    expect(literalToValue(' 3.5 ')).toEqual({ type: 'number', value: 3.5 });
    expect(literalToValue('')).toEqual({ type: 'empty' });
    expect(literalToValue('abc')).toEqual({ type: 'string', value: 'abc' });
    expect(literalToValue('1e3')).toEqual({ type: 'number', value: 1000 });
  });

  it('formats values for display', () => {
    expect(formatValue({ type: 'number', value: 2.5 })).toBe('2.5');
    expect(formatValue({ type: 'boolean', value: true })).toBe('TRUE');
    expect(formatValue({ type: 'empty' })).toBe('');
    expect(formatValue({ type: 'error', code: '#CYCLE!' })).toBe('#CYCLE!');
  });
});

describe('function autocomplete', () => {
  const names = (text: string, caret = text.length) =>
    functionCompletions(text, caret).matches.map((m) => m.name);

  it('completes a bare function-name prefix at the caret', () => {
    expect(names('=SUM').slice(0, 5)).toEqual(['SUM', 'SUMIF', 'SUMIFS', 'SUMPRODUCT', 'SUMSQ']);
    expect(names('=MOD')).toEqual(['MOD', 'MODE.MULT', 'MODE.SNGL', 'MODE']);
    expect(names('=aver')).toEqual(['AVERAGE', 'AVERAGEA', 'AVERAGEIF', 'AVERAGEIFS']); // case-insensitive
    expect(functionCompletions('=SU', 3).word).toBe('SU');
  });

  it('completes after operators and open parens', () => {
    expect(names('=1+SUMI')).toEqual(['SUMIF', 'SUMIFS']);
    expect(names('=IF(A1>0,SUMI')).toEqual(['SUMIF', 'SUMIFS']);
    expect(names('=AV')).toEqual(['AVERAGE', 'AVEDEV', 'AVERAGEA', 'AVERAGEIF', 'AVERAGEIFS']);
  });

  it('completes the dotted statistical names from any prefix', () => {
    // The older names that are written like the word come first or last, not in between.
    expect(names('=STDEV')).toEqual(['STDEV', 'STDEV.P', 'STDEV.S', 'STDEVA', 'STDEVPA', 'STDEVP']);
    expect(names('=STDEV.')).toEqual(['STDEV.P', 'STDEV.S']);
    expect(names('=STDEV.S')).toEqual(['STDEV.S']);
    expect(names('=RANK.')).toEqual(['RANK.AVG', 'RANK.EQ']);
  });

  it('completes a name with digits in it, which also reads as a cell reference', () => {
    expect(names('=LOG1')).toEqual(['LOG10']);
    expect(names('=1+DAYS3')).toEqual(['DAYS360']);
    expect(names('=$LOG1')).toEqual([]);
    expect(names('=2LOG1')).toEqual([]);
  });

  it('does not complete completed cell references or opened calls', () => {
    expect(names('=A1')).toEqual([]); // digit ends the word: it is a reference
    expect(names('=SUM(')).toEqual([]); // caret sits after '('
  });

  it('returns nothing outside a formula or with no word before the caret', () => {
    expect(names('SU')).toEqual([]); // not a formula
    expect(names('=')).toEqual([]);
    expect(names('=SUM(1,)', 7)).toEqual([]);
  });
});
