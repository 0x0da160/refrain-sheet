// SPDX-License-Identifier: MIT
/** What a control over the cells may say, and that a file with anything else is refused. */
import { describe, expect, it } from 'vitest';
import { controlTextArea, toControl } from '../../../../src/core/workbook/sheet/controls';
import { type SheetObject, validateObject } from '../../../../src/core/workbook/sheet/objects';

const BAD: readonly unknown[] = [
  ...[null, 'button', {}, { type: 'macro' }],
  ...[
    { type: 'button', state: 'on' },
    { type: 'checkbox', state: 'off' },
  ],
  { type: 'button', unprinted: false },
];

describe('a control', () => {
  it('is copied to its own keys, and is none when it says anything else', () => {
    expect(toControl({ type: 'radio', state: 'mixed', unprinted: true, macro: 'x' })).toEqual({
      ...{ type: 'radio', state: 'mixed', unprinted: true },
    });
    expect(BAD.map(toControl)).toEqual(BAD.map(() => null));
  });

  it('is of a rectangle only', () => {
    const object = (own: Partial<SheetObject>): SheetObject => ({
      ...{ id: 'o1', name: 'Box', kind: 'rect', row: 0, col: 0, dx: 0, dy: 0, width: 100, height: 60 },
      ...{ control: { type: 'button' } },
      ...own,
    });
    expect(validateObject(object({}), 9, 9)).toEqual(object({}));
    expect(validateObject(object({ kind: 'ellipse' }), 9, 9)).toBeNull();
    expect(validateObject(object({ control: { type: 'button', state: 'on' } }), 9, 9)).toBeNull();
  });

  it('has its label beside its mark, its arrow or its frame', () => {
    expect(controlTextArea({ type: 'checkbox' }, 100, 20)).toEqual([15, 0, 100, 20]);
    expect(controlTextArea({ type: 'dropdown' }, 100, 20)).toEqual([0, 0, 83, 20]);
    expect(controlTextArea({ type: 'group' }, 100, 20)).toEqual([9, 0, 100, 20]);
    expect(controlTextArea({ type: 'button' }, 100, 20)).toEqual([0, 0, 100, 20]);
    // One too small for them keeps its text inside.
    expect(controlTextArea({ type: 'dropdown' }, 10, 20)).toEqual([0, 0, 0, 20]);
  });
});
