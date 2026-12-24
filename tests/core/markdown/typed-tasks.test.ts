// SPDX-License-Identifier: MIT
/**
 * A checkbox typed at the start of a list item in the formatted Markdown
 * editor (`typedTask`, and `typedBlock` for a paragraph typed or pasted as
 * `- [ ] …` in one go).
 */
import { describe, expect, it } from 'vitest';
import { typedBlock, typedTask } from '../../../src/core/markdown/typed-blocks';

const paragraph = (text: string) => ({
  type: 'paragraph' as const,
  children: [{ type: 'text' as const, text }],
});

describe('typedTask', () => {
  it('reads an empty or ticked box followed by a space, in half or full width', () => {
    expect(typedTask('[ ] milk')).toEqual({ checked: false, marker: 4 });
    expect(typedTask('[x] milk')).toEqual({ checked: true, marker: 4 });
    expect(typedTask('[X] ')).toEqual({ checked: true, marker: 4 });
    expect(typedTask('［　］　牛乳')).toEqual({ checked: false, marker: 4 });
    expect(typedTask('［ｘ］ 牛乳')).toEqual({ checked: true, marker: 4 });
  });

  it('reads nothing until the space after the box, and nothing that is not a box', () => {
    expect(typedTask('[ ]')).toBeNull();
    expect(typedTask('[y] maybe')).toBeNull();
    expect(typedTask('a [ ] b')).toBeNull();
  });
});

describe('typedBlock: a checklist typed in one go', () => {
  it('turns "- [ ] text" into a checklist item and counts the whole marker', () => {
    expect(typedBlock(paragraph('- [ ] buy milk'))).toEqual({
      block: { type: 'list', ordered: false, items: [[{ type: 'text', text: 'buy milk' }]], tasks: [false] },
      marker: 6,
    });
    expect(typedBlock(paragraph('1. [x] '))).toEqual({
      block: { type: 'list', ordered: true, items: [[]], tasks: [true] },
      marker: 7,
    });
  });

  it('leaves a plain bulleted item as it was', () => {
    expect(typedBlock(paragraph('- milk'))).toEqual({
      block: { type: 'list', ordered: false, items: [[{ type: 'text', text: 'milk' }]] },
      marker: 2,
    });
  });
});
