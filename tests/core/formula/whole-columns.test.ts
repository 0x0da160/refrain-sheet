// SPDX-License-Identifier: MIT
/**
 * Formulas over long ranges keep what they found out about a range (sums so
 * far, where each value is, the numbers in order) and work whole columns out
 * as typed arrays. Each must give exactly what going through the cells once
 * more gives, to the last bit and with the same error.
 */
import { describe, expect, it } from 'vitest';
import { evaluateAst, type FormulaValue, parseFormula } from '../../../src/core/formula';
import { ColumnBuilder, valueIn } from '../../../src/core/formula/column-grid';
import { columnBinary, columnUnary } from '../../../src/core/formula/column-math';
import { applyBinary, applyLast, applyUnary } from '../../../src/core/formula/operators';
import { errorValue, type ValueGrid } from '../../../src/core/formula/value';
import { RsfDocument } from '../../../src/core/rsf/document';
import { ColumnStore } from '../../../src/core/workbook/column-store';
import { cellByCell } from '../../support/cell-by-cell';
import { pick, seededRandom, showValue } from '../../support/workbook-values';

type Random = () => number;

const NUMBERS = [0, -0, 1, 2, 3, -5, 0.1, 0.2, 0.30000000000000004, 0.3, 1e15, 1e300, 45748, 45748.5, 1e-7];
const TEXTS = ['東京', 'osaka', 'Osaka', '', ' ', '10', '2025-04-01', '12:30', 'TRUE', 'a*b', 'x'];

function randomValue(rand: Random): FormulaValue {
  const kind = rand();
  if (kind < 0.5) return { type: 'number', value: pick(rand, NUMBERS) };
  if (kind < 0.75) return { type: 'string', value: pick(rand, TEXTS) };
  if (kind < 0.85) return { type: 'boolean', value: rand() < 0.5 };
  if (kind < 0.95) return { type: 'empty' };
  return errorValue(pick(rand, ['#N/A', '#DIV/0!', '#VALUE!'] as const));
}

/** A worksheet column of `cells`, or an array of them. */
function gridOf(cells: readonly FormulaValue[], asRange: boolean): ValueGrid {
  if (!asRange) {
    const built = new ColumnBuilder(cells.length);
    cells.forEach((value, row) => built.set(row, value));
    return built.done();
  }
  const store = new ColumnStore(cells.length + 9);
  return {
    rows: cells.length,
    cols: 1,
    cells: cells.map((value) => [value]),
    column: () => store.view(5, cells.length + 4, (row) => cells[row - 5]),
  };
}

const shown = (grid: ValueGrid | null): string[] | null =>
  grid && Array.from({ length: grid.rows }, (_row, row) => showValue(valueIn(grid.column!()!, row)));

describe('operators over whole columns', () => {
  const OPS = ['+', '-', '*', '/', '=', '<>', '<', '>', '<=', '>='];

  it('give for each row what the operator gives for its two values', () => {
    const rand = seededRandom(3);
    for (let trial = 0; trial < 40; trial++) {
      const length = 64 + Math.floor(rand() * 60);
      const cells = Array.from({ length }, () => randomValue(rand));
      const others = Array.from({ length }, () => randomValue(rand));
      const [left, right] = [gridOf(cells, trial % 2 === 0), gridOf(others, trial % 3 === 0)];
      for (const op of OPS) {
        for (const last of op === '+' || op === '-' ? [false, true] : [false]) {
          const apply = last ? applyLast : applyBinary;
          const name = `trial ${trial}, ${op}${last ? ', the last one' : ''}`;
          expect(shown(columnBinary(op, left, right, last)), name).toEqual(
            cells.map((value, row) => showValue(apply(op, value, others[row]))),
          );
          const single = randomValue(rand);
          const withSingle = `${name}, with ${showValue(single)}`;
          expect(shown(columnBinary(op, left, single, last)), withSingle).toEqual(
            cells.map((value) => showValue(apply(op, value, single))),
          );
          expect(shown(columnBinary(op, single, right, last)), `${withSingle} before it`).toEqual(
            others.map((value) => showValue(apply(op, single, value))),
          );
        }
      }
      for (const op of ['-', '+', '%']) {
        expect(shown(columnUnary(op, left)), op).toEqual(
          cells.map((value) => showValue(applyUnary(op, value))),
        );
      }
    }
  });

  it('leave other shapes to the cells', () => {
    const column = gridOf(
      Array.from({ length: 80 }, (_row, row) => ({ type: 'number', value: row })),
      true,
    );
    const shorter = gridOf(
      Array.from({ length: 70 }, (_row, row) => ({ type: 'number', value: row })),
      true,
    );
    const one: FormulaValue = { type: 'number', value: 1 };
    expect(columnBinary('*', column, shorter, false)).toBeNull();
    expect(columnBinary('*', one, one, false)).toBeNull();
    expect(columnBinary('&', column, one, false)).toBeNull();
    expect(columnUnary('-', one)).toBeNull();
  });
});

const ROWS = 230;
const COLUMNS = ['A', 'B', 'C', 'D', 'E'];

/** Column B holds numbers, C few different texts, D numbers in order, and the others anything. */
function randomInput(rand: Random, col: number, row: number, errors: number): string {
  if (rand() < errors) return pick(rand, ['=1/0', '="a"+1', '=NA()']);
  const kind = rand();
  if (col === 3) return String(row * 2 + (row % 3));
  if (kind < 0.1) return '';
  if (col === 1) return String(Math.floor(rand() * 160 - 40) / 4);
  if (col === 2) return pick(rand, ['東京', '大阪', 'osaka', 'Osaka', 'a*b']);
  if (kind < 0.5) return pick(rand, ['0', '1', '2', '10', '-5', '0.1', '0.2', '2.5', '1e15', '45748']);
  if (kind < 0.8) return pick(rand, ['東京', 'osaka', 'abc', '2025-04-01', '1/2', 'x~y']);
  return pick(rand, ['=TRUE', '=FALSE', '=""', '="10"', '=1+0.2']);
}

function randomFormula(rand: Random): string {
  const int = (from: number, to: number): number => from + Math.floor(rand() * (to - from + 1));
  const length = rand() < 0.4 ? ROWS : int(64, ROWS);
  const running = rand() < 0.4;
  const range = (): string => {
    const col = pick(rand, COLUMNS);
    const top = running ? 1 : int(1, ROWS - length + 1);
    return `Data!${col}${top}:${col}${top + length - 1}`;
  };
  const single = (): string =>
    pick(rand, [
      `Data!${pick(rand, COLUMNS)}${int(1, ROWS)}`,
      '2',
      '0.3',
      '"OSAKA"',
      '"a~*b"',
      '"o*"',
      'TRUE',
      '""',
    ]);
  const array = (depth: number): string => {
    const inner = (): string => (depth > 1 ? range() : array(depth + 1));
    return pick(rand, [
      () => range(),
      () => `(${inner()}${pick(rand, ['=', '<>', '>', '<='])}${single()})`,
      () => `(${inner()}${pick(rand, ['*', '+', '-', '/'])}${rand() < 0.5 ? single() : inner()})`,
      () => `--${inner()}`,
      () => `IF(${inner()},${inner()}${rand() < 0.5 ? `,${single()}` : ''})`,
      () => `${pick(rand, ['ISNUMBER', 'LEN', 'MONTH', 'ABS'])}(${inner()})`,
    ])();
  };
  const criterion = (): string => pick(rand, [single(), single(), `">"&${single()}`, `"<="&${single()}`]);
  return pick(rand, [
    () => `=${pick(rand, ['SUM', 'AVERAGE', 'MIN', 'MAX', 'COUNT', 'COUNTA'])}(${range()},${range()})`,
    () => `=${pick(rand, ['SUM', 'MAX', 'COUNTBLANK', 'COUNTA', 'MEDIAN', 'STDEV', 'PRODUCT'])}(${range()})`,
    () => `=SUBTOTAL(${pick(rand, ['9', '2', '4', '103'])},${range()})`,
    () => `=${pick(rand, ['MAXIFS', 'MINIFS', 'SUMIFS'])}(${range()},${range()},${criterion()})`,
    () => `=COUNTIFS(${range()},${criterion()},${range()},${criterion()})`,
    () => `=${pick(rand, ['RANK', 'RANK.AVG'])}(${single()},${range()}${rand() < 0.5 ? ',1' : ''})`,
    () => `=MATCH(${single()},${range()},${pick(rand, ['0', '0', '1', '-1'])})`,
    () => `=XMATCH(${single()},${range()},${pick(rand, ['0', '-1', '1', '2'])},${pick(rand, ['1', '-1'])})`,
    () => `=XMATCH(${single()},${range()},${pick(rand, ['0', '-1', '1'])},${pick(rand, ['2', '-2'])})`,
    () => `=XLOOKUP(${single()},${range()},${range()},"-",${pick(rand, ['0', '-1', '1'])})`,
    () => `=LOOKUP(${single()},${range()},${range()})`,
    () => `=VLOOKUP(${single()},Data!B1:E${length},${int(1, 4)},${pick(rand, ['0', '1'])})`,
    () => `=LOOKUP(2,1/${array(0)},${range()})`,
    () => `=SUMPRODUCT(${array(0)},${array(0)})`,
    () => `=${pick(rand, ['SUM', 'MAX', 'COUNT'])}(${array(0)})`,
    () => `=INDEX(${range()},MATCH(1,${array(0)}*${array(0)},0))`,
  ])();
}

describe('formulas filled down over the same ranges', () => {
  for (const errors of [0, 0.004]) {
    it(`give what a single one gives, ${errors ? 'with errors in the cells' : 'before and after edits'}`, () => {
      const rand = seededRandom(errors ? 21 : 20);
      const doc = RsfDocument.empty('book.rsf', ROWS, COLUMNS.length, 'Data');
      const data = doc.sheets[0];
      for (let row = 0; row < ROWS; row++) {
        COLUMNS.forEach((_name, col) =>
          doc.setCellOn(data.id, row, col, randomInput(rand, col, row, errors)),
        );
      }
      const formulas = Array.from({ length: 260 }, () => randomFormula(rand));
      const calc = doc.createWorksheet('Calc', formulas.length, 1);
      doc.insertSheetAt(1, calc);
      formulas.forEach((src, row) => doc.setCellOn(calc.id, row, 0, src));
      const seen = new Set<string>();
      for (let round = 0; round < 5; round++) {
        const differing: string[] = [];
        formulas.forEach((src, row) => {
          const parsed = parseFormula(src);
          if (!parsed.ok) {
            throw new Error(`the test wrote a formula that does not parse: ${src}`);
          }
          // Another context knows nothing of what earlier formulas found out.
          const want = showValue(evaluateAst(parsed.ast, cellByCell(doc, calc)));
          const got = showValue(doc.evaluateInSheet(calc, row, 0));
          seen.add(got);
          if (got !== want) {
            differing.push(`${src}: ${got}, by itself ${want}`);
          }
        });
        expect(differing, `round ${round}`).toEqual([]);
        for (let edit = 0; edit < 3; edit++) {
          const [row, col] = [Math.floor(rand() * ROWS), Math.floor(rand() * COLUMNS.length)];
          doc.setCellOn(data.id, row, col, randomInput(rand, col, row, errors));
        }
      }
      // Many different results, or the comparison proves nothing.
      expect(seen.size).toBeGreaterThan(errors ? 60 : 120);
    });
  }

  it('add the same numbers in the same order, wherever the sum so far was kept', () => {
    const doc = RsfDocument.empty('book.rsf', 1100, 3, 'Data');
    const { id } = doc.sheets[0];
    let sum = 0;
    const sums: string[] = [];
    for (let row = 0; row < 1100; row++) {
      const value = row % 7 === 0 ? 1e15 : row % 5 === 0 ? -1e15 : 0.1;
      doc.setCellOn(id, row, 0, String(value));
      doc.setCellOn(id, row, 1, `=SUM(A$1:A${row + 1})`);
      sum += value;
      sums.push(`number ${sum}`);
    }
    const down = sums.map((_sum, row) => showValue(doc.evaluateInSheet(doc.sheets[0], row, 1)));
    expect(down).toEqual(sums);
    // One changed cell is in every sum below it.
    doc.setCellOn(id, 500, 0, '3');
    expect(showValue(doc.evaluateInSheet(doc.sheets[0], 499, 1))).toBe(sums[499]);
    expect(showValue(doc.evaluateInSheet(doc.sheets[0], 1099, 1))).not.toBe(sums[1099]);
  });

  it('do not keep what they saw of a cell that was still being worked out', () => {
    const doc = RsfDocument.empty('book.rsf', 100, 2, 'Data');
    const { id } = doc.sheets[0];
    for (let row = 0; row < 100; row++) {
      doc.setCellOn(id, row, 0, '1');
    }
    // B1 reads A50, which reads the whole column that it is in itself.
    doc.setCellOn(id, 49, 0, '=IFERROR(SUM(A1:A100),7)');
    doc.setCellOn(id, 0, 1, '=A50');
    doc.setCellOn(id, 1, 1, '=SUM(A1:A100)');
    doc.setCellOn(id, 2, 1, '=MATCH(7,A1:A100,0)');
    const values = [0, 1, 2].map((row) => showValue(doc.evaluateInSheet(doc.sheets[0], row, 1)));
    expect(values).toEqual(['number 7', 'number 106', 'number 50']);
  });
});

describe('MATCH and VLOOKUP', () => {
  it('take a wildcard after ~ as the character itself, as XLOOKUP and COUNTIF do', () => {
    const doc = RsfDocument.empty('book.rsf', 3, 3, 'Data');
    const { id } = doc.sheets[0];
    ['ab', 'a*b', 'a?b'].forEach((text, row) => doc.setCellOn(id, row, 0, text));
    ['=MATCH("a~*b",A1:A3,0)', '=MATCH("a~?b",A1:A3,0)', '=VLOOKUP("A~*B",A1:A3,1,FALSE)'].forEach(
      (src, row) => doc.setCellOn(id, row, 1, src),
    );
    const values = [0, 1, 2].map((row) => showValue(doc.evaluateInSheet(doc.sheets[0], row, 1)));
    expect(values).toEqual(['number 2', 'number 3', 'string "a*b"']);
  });
});
