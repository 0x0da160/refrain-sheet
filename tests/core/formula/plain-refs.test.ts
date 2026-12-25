// SPDX-License-Identifier: MIT
/** Formulas rewritten without the tokenizer come out as they do with it. */
import { describe, expect, it } from 'vitest';
import {
  adjustFormulaForAxis,
  invalidateSheetRefsInFormula,
  moveFormulaAxis,
  renameSheetInFormula,
  sheetNameKey,
  shiftFormulaRefs,
} from '../../../src/core/formula';
import { plainRefs } from '../../../src/core/formula/plain-refs';

/** Random numbers that are the same every time. */
function random(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state * 48271) % 2147483647;
    return state % below;
  };
}

/** Formulas of cells, and of much that looks like one or stops the reading. */
function writer(next: (below: number) => number): () => string {
  const pick = <T>(all: readonly T[]): T => all[next(all.length)];
  const letters = (): string =>
    Array.from({ length: pick([1, 1, 1, 2, 3]) }, () => String.fromCharCode(65 + next(26))).join('');
  const row = (): number => (next(10) === 0 ? next(12_000_000) : next(40)) + 1;
  const mark = (): string => (next(3) === 0 ? '$' : '');
  const cell = (): string => mark() + letters() + mark() + row();
  const range = (): string => `${cell()}${pick([':', ':', ' : '])}${cell()}`;
  const sheet = (): string =>
    pick(['Data', "'Q 1'", "'It''s'", 'Main', 'main', '売上', 'Jan:Mar', "'Q 1:Q 4'", 'A1', "''"]);
  const odd = [
    ...[
      '"a ""b"" A1"',
      '"open',
      "'open",
      '#REF!',
      '#',
      'A1#',
      'TRUE',
      'tax_rate',
      '_a1',
      '売上高',
      'é5',
      'A1é',
    ],
    ...[
      'x.y',
      'A1.5',
      'A1.B2',
      'A1.',
      'a..b',
      '.5',
      '1.',
      '1..2',
      '2E3',
      '5A',
      '1E',
      'A0',
      'A1B',
      '$',
      'A$',
      'A$1B',
    ],
    ...[
      '[x]',
      'a\\b',
      'a?b',
      '{1,2;3,4}',
      'LOG10(A1)',
      'LOG10 (A1)',
      'T.DIST.2T(A1,2)',
      'A1:LOG10(2)',
      'a1',
      '1:3',
    ],
  ];
  const term = (): string => {
    const kind = next(12);
    if (kind < 4) return cell();
    if (kind < 6) return range();
    if (kind < 8) return `${sheet()}!${next(2) === 0 ? cell() : range()}`;
    if (kind === 8) return `${mark()}${letters()}:${mark()}${letters()}`;
    if (kind === 9) return `SUM(${cell()},${next(100)}.5)`;
    return pick(odd);
  };
  return () => {
    let text = `=${term()}`;
    while (next(3) !== 0) {
      text += pick(['+', '-', '*', '&', '<>', '>=', ' ', ', ', ':', '%/']) + term();
    }
    return text;
  };
}

describe('plainRefs', () => {
  it('finds the cells of a formula, its ranges and their worksheets', () => {
    const read = plainRefs(`=SUM($A$1:B2, Data!C3)*'Q 1'!$D4&"E5"+LEN(tax_1)`)!;
    const found = read.refs.slice(0, read.count);
    expect(found.map(({ row, col, sheet, ranges }) => [row, col, sheet, ranges])).toEqual([
      [0, 0, null, true],
      [1, 1, null, false],
      [2, 2, 'Data', false],
      [3, 3, 'Q 1', false],
    ]);
  });

  it('leaves to the tokenizer what it cannot read', () => {
    for (const src of [
      '=SUM(A:C)',
      '=SUM(1:3)',
      '=Jan:Mar!A1',
      '=売上!A1',
      '=A1#',
      '=#REF!',
      '="open',
      '=2E3',
    ]) {
      expect(plainRefs(src), src).toBeNull();
    }
  });

  it('gives the text that the tokenizer gives', () => {
    // A name that begins with `_` is read by the tokenizer only.
    const [end, main] = ['+_x', sheetNameKey('Main')];
    const next = random(20_261_225);
    const write = writer(next);
    let plain = 0;
    for (let round = 0; round < 20_000; round++) {
      const src = write();
      if (plainRefs(src)) plain += 1;
      const axis = next(2) === 0 ? 'row' : 'col';
      const op = next(2) === 0 ? 'insert' : 'delete';
      const [at, to, count] = [next(40), next(40), 1 + next(4)];
      const own = {
        homeSheet: next(2) === 0 ? 'Main' : 'Data',
        shouldMapCoords: (name: string | null) => name !== null && sheetNameKey(name) === main,
      };
      const options = next(2) === 0 ? own : undefined;
      const rewrites: Array<(text: string) => string> = [
        (text) => adjustFormulaForAxis(text, axis, op, at, count, options),
        (text) => moveFormulaAxis(text, axis, at, count, to, own),
        (text) => shiftFormulaRefs(text, at - to, count - 2),
        (text) => renameSheetInFormula(text, 'main', "It's"),
        (text) => invalidateSheetRefsInFormula(text, 'Q 1', ['Main', 'Q 1', 'Q 2', 'Q 4']),
      ];
      const rewrite = rewrites[round % rewrites.length];
      if (rewrite(src) + end !== rewrite(src + end)) {
        expect(rewrite(src) + end, src).toBe(rewrite(src + end));
      }
    }
    expect(plain).toBeGreaterThan(5000);
  });

  it('keeps a reference that stays where it is as it is written', () => {
    expect(adjustFormulaForAxis('=a1+ b9 +$c$2', 'row', 'insert', 4, 1)).toBe('=a1+ B10 +$c$2');
    expect(adjustFormulaForAxis('=sum(a1 : b2)', 'row', 'insert', 4, 1)).toBe('=sum(a1 : b2)');
    expect(adjustFormulaForAxis('=sum(a1 : b2)', 'row', 'insert', 1, 1)).toBe('=sum(A1:B3)');
    expect(shiftFormulaRefs('=$a$1+a:a', 1, 0)).toBe('=$a$1+a:a');
  });
});
