// SPDX-License-Identifier: MIT
/**
 * Fix Cells (`src/core/csv/import-fix.ts`): the cells that fail one rule of
 * a check sheet, fixed with Clean Up Values tools only, and only where the
 * result passes the rule without failing another rule of its column.
 */
import { describe, expect, it } from 'vitest';
import type { CheckColumnRule, CsvCheckSheet } from '../../../src/core/csv/check';
import { fixTools, planImportFix, type ImportFixPlan } from '../../../src/core/csv/import-fix';
import { doc } from '../../support/helpers';

function sheet(rules: Partial<CheckColumnRule>, headerRow = true): CsvCheckSheet {
  return {
    name: 'x',
    headerRow,
    file: {},
    columns: [{ column: { heading: 'code' }, required: false, unique: false, ...rules }],
  };
}

function rule(rules: Partial<CheckColumnRule>): CheckColumnRule {
  return { column: { index: 0 }, required: false, unique: false, ...rules };
}

/** Each change as `row:before>after`. */
function changes(plan: ImportFixPlan): string[] {
  return plan.changes.map((change) => `${change.row}:${change.before}>${change.after}`);
}

describe('fixTools', () => {
  it('has tools for the rules a Clean Up Values tool can help', () => {
    expect(fixTools(rule({ maxChars: 3 }), 'maxChars')).toEqual([{ tool: 'trim' }]);
    expect(fixTools(rule({ maxBytes: 3 }), 'maxBytes')).toEqual([
      { tool: 'trim' },
      { tool: 'width', alphanumeric: 'half', katakana: 'keep' },
    ]);
    expect(fixTools(rule({ format: { kind: 'digits', length: 8 } }), 'format')).toEqual([
      { tool: 'trim' },
      { tool: 'width', alphanumeric: 'half', katakana: 'keep' },
      { tool: 'zeroPad', digits: 8 },
    ]);
    expect(fixTools(rule({ format: { kind: 'digits', maxLength: 8 } }), 'format')).toHaveLength(2);
    expect(fixTools(rule({ refuse: ['halfwidthKana'] }), 'refuse')).toEqual([
      { tool: 'width', alphanumeric: 'keep', katakana: 'full' },
    ]);
    expect(fixTools(rule({ refuse: ['invisible', 'halfwidthKana'] }), 'refuse')).toHaveLength(2);
  });

  it('has none for an empty value, a repeat, or characters only the user can replace', () => {
    expect(fixTools(rule({ required: true }), 'required')).toBeNull();
    expect(fixTools(rule({ unique: true }), 'unique')).toBeNull();
    expect(fixTools(rule({}), 'key')).toBeNull();
    expect(fixTools(rule({ refuse: ['vendor', 'unrepresentable'] }), 'refuse')).toBeNull();
  });
});

describe('planImportFix', () => {
  it('fixes the cells the tools make pass, and leaves the others', () => {
    const csv = doc('code\r\n123\r\n１２３４\r\n 12345678 \r\n12a\r\n123456789\r\n00000001\r\n');
    const plan = planImportFix(csv, sheet({ format: { kind: 'digits', length: 8 } }), 0, 'format', 0);
    expect(plan.failing).toBe(5);
    expect(changes(plan)).toEqual(['1:123>00000123', '2:１２３４>00001234', '3: 12345678 >12345678']);
    expect(plan.tools).toEqual([
      { tool: 'trim' },
      { tool: 'width', alphanumeric: 'half', katakana: 'keep' },
      { tool: 'zeroPad', digits: 8 },
    ]);
    expect(plan.sample).toEqual(plan.changes);
    // The tools change no other cell of the column, so the fix is a step for any file.
    expect(plan.wholeColumn).toBe(true);
  });

  it('names only the tools that changed a fixed cell', () => {
    const csv = doc('code\r\n7\r\n12a\r\n');
    const plan = planImportFix(csv, sheet({ format: { kind: 'digits', length: 3 } }), 0, 'format', 0);
    expect(changes(plan)).toEqual(['1:7>007']);
    expect(plan.tools).toEqual([{ tool: 'zeroPad', digits: 3 }]);
  });

  it('is not a whole-column step when the tools change a cell they do not fix', () => {
    const csv = doc('code\r\n A\r\n C\r\nB\r\n');
    const plan = planImportFix(csv, sheet({ allowed: ['A', 'B'] }), 0, 'allowed', 0);
    expect(plan.failing).toBe(2);
    expect(changes(plan)).toEqual(['1: A>A']);
    expect(plan.wholeColumn).toBe(false);
  });

  it('does not fix a cell into failing another rule of its column', () => {
    const csv = doc('code\r\n12\r\n');
    const plan = planImportFix(
      csv,
      sheet({ format: { kind: 'digits', length: 5 }, maxChars: 4 }),
      0,
      'format',
      0,
    );
    expect(plan.failing).toBe(1);
    expect(plan.changes).toEqual([]);
    expect(plan.tools).toEqual([]);
    expect(plan.wholeColumn).toBe(false);
  });

  it('may leave a rule the cell already failed', () => {
    // Trimming fixes the width; the value is still not allowed, as it was not before.
    const csv = doc('code\r\nabc \r\n');
    const plan = planImportFix(csv, sheet({ maxWidth: 3, allowed: ['x'] }), 0, 'maxWidth', 0);
    expect(changes(plan)).toEqual(['1:abc >abc']);
  });

  it('makes half-width katakana full-width and trims invisible characters at the ends', () => {
    const kana = planImportFix(
      doc('code\r\nｶﾞｽ\r\nガス\r\n'),
      sheet({ refuse: ['halfwidthKana'] }),
      0,
      'refuse',
      0,
    );
    expect(changes(kana)).toEqual(['1:ｶﾞｽ>ガス']);
    const spaces = planImportFix(
      doc('code\r\nabc \r\na​c\r\n'),
      sheet({ refuse: ['invisible'] }),
      0,
      'refuse',
      0,
    );
    expect(spaces.failing).toBe(2);
    expect(changes(spaces)).toEqual(['1:abc >abc']);
  });

  it('leaves the heading row and short rows alone', () => {
    const csv = doc(' code ,x\r\n a ,1\r\nb\r\n');
    const plan = planImportFix(csv, sheet({ maxChars: 1 }), 0, 'maxChars', 1);
    expect(plan.failing).toBe(0);
    const first = planImportFix(csv, sheet({ maxChars: 1 }), 0, 'maxChars', 0);
    expect(changes(first)).toEqual(['1: a >a']);
    const noHeadings = planImportFix(csv, sheet({ maxChars: 4 }, false), 0, 'maxChars', 0);
    expect(changes(noHeadings)).toEqual(['0: code >code']);
  });

  it('plans nothing for a rule no tool helps', () => {
    const plan = planImportFix(doc('code\r\n\r\n'), sheet({ required: true }), 0, 'required', 0);
    expect(plan).toEqual({ tools: [], changes: [], sample: [], failing: 0, wholeColumn: false });
  });
});
