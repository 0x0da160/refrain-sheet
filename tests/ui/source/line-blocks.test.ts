// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The blocks the lines of the JSON and YAML code editor are kept in
 * (`LineBlocks`): the lines stay whole and in order through any edit, each
 * block numbers its lines from the right one and has a strut of as many
 * lines, and only a block none of whose lines can wrap is left out of the
 * layout when it is out of view. How tall the blocks really are takes a
 * browser: `scripts/ui-check/code-lines.mjs`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SourceCodeLayer } from '../../../src/ui/source/code-layer';
import { BLOCK_LINES, widthLimit } from '../../../src/ui/source/line-blocks';

interface Shown {
  from: number;
  strut: number;
  texts: string[];
  even: boolean;
}

/** The blocks of a layer, as they are in the page. */
function blocksOf(layer: SourceCodeLayer): Shown[] {
  return [...layer.element.querySelectorAll('.source-code-block')].map((block) => {
    const strut = block.querySelector('.source-code-strut')!;
    const lines = block.querySelector<HTMLElement>('.source-code-lines')!;
    return {
      from: Number(lines.style.getPropertyValue('--code-from')),
      strut: strut.textContent!.length,
      texts: [...lines.querySelectorAll('.source-code-text')].map((line) => line.textContent!),
      even: block.classList.contains('is-even'),
    };
  });
}

/** The layer shows `text`, in blocks that know which lines they have. */
function expectWhole(layer: SourceCodeLayer, text: string): void {
  const blocks = blocksOf(layer);
  const lines = text.split('\n');
  expect(blocks.flatMap(({ texts }) => texts)).toEqual(lines);
  expect(lines.map((_, i) => layer.lineElement(i)!.textContent)).toEqual(lines);
  let from = 0;
  for (const block of blocks) {
    expect(block.from).toBe(from);
    expect(block.strut).toBe(block.texts.length);
    expect(block.texts.length).toBeGreaterThan(0);
    expect(block.texts.length).toBeLessThanOrEqual(2 * BLOCK_LINES);
    from += block.texts.length;
  }
}

const numbered = (count: number, from = 0): string[] =>
  Array.from({ length: count }, (_, i) => `k${from + i}: 1`);

describe('LineBlocks', () => {
  it('keeps the lines whole, in order and rightly numbered through edits of every size', () => {
    const layer = new SourceCodeLayer('yaml');
    let lines = numbered(1000);
    layer.update(lines.join('\n'));
    expectWhole(layer, lines.join('\n'));
    expect(blocksOf(layer)).toHaveLength(1000 / BLOCK_LINES);
    // At the start, inside a block, across two and more of them, at the end; grown, shrunk and replaced.
    const edits: Array<[at: number, removed: number, added: number]> = [
      [0, 0, 1],
      [0, 1, 0],
      [250, 1, 1],
      [250, 0, 90],
      [250, 0, 90],
      [195, 10, 3],
      [95, 420, 1],
      [300, 0, 730],
      [100, 100, 0],
      [0, 100, 0],
      [600, 1, 0],
    ];
    for (const [round, [at, removed, added]] of edits.entries()) {
      lines = [...lines.slice(0, at), ...numbered(added, 10_000 * (round + 1)), ...lines.slice(at + removed)];
      layer.update(lines.join('\n'));
      expectWhole(layer, lines.join('\n'));
    }
    lines.push('last: 1');
    layer.update(lines.join('\n'));
    expectWhole(layer, lines.join('\n'));
    layer.update('');
    expectWhole(layer, '');
    layer.update('a: 1\nb: 2');
    expectWhole(layer, 'a: 1\nb: 2');
  });

  it('leaves the other blocks alone when a line is edited', () => {
    const layer = new SourceCodeLayer('yaml');
    const lines = numbered(500);
    layer.update(lines.join('\n'));
    const before = [...layer.element.querySelectorAll('.source-code-block')];
    lines[250] = 'k250: 2';
    lines.splice(251, 0, 'new: 1');
    layer.update(lines.join('\n'));
    expect([...layer.element.querySelectorAll('.source-code-block')]).toEqual(before);
    expectWhole(layer, lines.join('\n'));
  });

  describe('with a room for the lines', () => {
    /** The width (px) of each character of the samples, and of the room for a line. */
    const sizes = { character: 10, room: 0 };
    let notify: (targets: 'gauge' | 'all') => void = () => {};

    function open(text: string, room: number): SourceCodeLayer {
      vi.stubGlobal(
        'ResizeObserver',
        class {
          private readonly targets: Element[] = [];
          constructor(callback: (entries: unknown[]) => void) {
            notify = (which) =>
              callback(
                (which === 'all' ? this.targets : this.targets.slice(0, 1)).map((target, i) => ({
                  target,
                  contentRect: { width: i === 0 ? sizes.room : sizes.room && 1 },
                })),
              );
          }
          observe(target: Element): void {
            this.targets.push(target);
          }
        },
      );
      // jsdom lays nothing out: every character is as wide as the test says.
      Range.prototype.getBoundingClientRect = () => ({ width: sizes.character }) as DOMRect;
      Object.assign(sizes, { character: 10, room });
      const layer = new SourceCodeLayer('yaml');
      layer.update(text);
      notify('all');
      return layer;
    }

    afterEach(() => {
      vi.unstubAllGlobals();
      Reflect.deleteProperty(Range.prototype, 'getBoundingClientRect');
    });

    const even = (layer: SourceCodeLayer): boolean[] => blocksOf(layer).map((block) => block.even);

    it('leaves out only the blocks whose every line fits, and decides again when the room changes', () => {
      const lines = numbered(3 * BLOCK_LINES);
      lines[BLOCK_LINES + 5] = `long: ${'x'.repeat(40)}`;
      const layer = open(lines.join('\n'), 300);
      expect(even(layer)).toEqual([true, false, true]);
      sizes.room = 600;
      notify('gauge');
      expect(even(layer)).toEqual([true, true, true]);
      sizes.room = 50;
      notify('gauge');
      expect(even(layer)).toEqual([false, false, false]);
    });

    it('decides again for a block that was edited, and for a wider font', () => {
      const lines = numbered(2 * BLOCK_LINES);
      const layer = open(lines.join('\n'), 300);
      expect(even(layer)).toEqual([true, true]);
      lines[3] = `long: ${'x'.repeat(40)}`;
      layer.update(lines.join('\n'));
      expect(even(layer)).toEqual([false, true]);
      lines[3] = 'short: 1';
      layer.update(lines.join('\n'));
      expect(even(layer)).toEqual([true, true]);
      sizes.character = 60;
      notify('all');
      expect(even(layer)).toEqual([false, false]);
    });

    it('lays every block out while the editor was never on screen', () => {
      const layer = open(numbered(BLOCK_LINES).join('\n'), 0);
      expect(even(layer)).toEqual([false]);
      sizes.room = 300;
      notify('all');
      expect(even(layer)).toEqual([true]);
      // Hidden again: what is known of the room still holds.
      sizes.room = 0;
      notify('all');
      expect(even(layer)).toEqual([true]);
    });
  });
});

describe('widthLimit', () => {
  const advances = { ascii: 8, latin: 9, square: 13 };

  it('counts each character as the widest of its kind', () => {
    expect(widthLimit('', advances)).toBe(0);
    expect(widthLimit('"a": 1', advances)).toBe(6 * 8);
    expect(widthLimit('\ta', advances)).toBe(5 * 8);
    expect(widthLimit('né', advances)).toBe(8 + 9);
    expect(widthLimit('商品、한', advances)).toBeGreaterThanOrEqual(4 * 13);
  });

  it('gives no limit for a line with a character of no known width', () => {
    for (const text of [
      '😀',
      '→',
      'שלום',
      'a\u0301',
      '\u00ad',
      '\u2028',
      '\u200b',
      'が'.normalize('NFD'),
      'ｱ',
      '\u0000',
    ]) {
      expect(widthLimit(`a ${text} b`, advances)).toBe(Infinity);
    }
  });
});
