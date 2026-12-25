// SPDX-License-Identifier: MIT
/** The `link` of an object in `.rsf` (knowledge/formats/rsf/json-document.md). */
import { describe, expect, it } from 'vitest';
import { decodeRsfWorkbook, encodeRsfWorkbook } from '../../../src/core/rsf/codec';
import type { SheetObject } from '../../../src/core/workbook/sheet/objects';
import { rsfFromTree, rsfTree } from '../../support/rsf-single-sheet';

const BOX: SheetObject = {
  ...{ id: 'o1', name: 'Box', kind: 'rect', row: 0, col: 0 },
  ...{ dx: 0, dy: 0, width: 30, height: 20 },
};
const encoded = (object: SheetObject): Uint8Array =>
  encodeRsfWorkbook({
    delimiter: ',',
    activeSheetId: 's1',
    sheets: [{ id: 's1', name: 'Sheet1', rowCount: 3, columnCount: 3, cells: [], objects: [object] }],
  });
const linkIn = (bytes: Uint8Array): unknown => {
  const decoded = decodeRsfWorkbook(bytes);
  return decoded.ok ? decoded.data.sheets[0].objects?.[0].link : decoded.error;
};
/** What is read of an object with this value as its link. */
function read(link: unknown): unknown {
  const tree = rsfTree(encoded(BOX));
  const [object] = (tree.sheets[0] as unknown as { objects: Array<Record<string, unknown>> }).objects;
  object.link = link;
  return linkIn(rsfFromTree(tree));
}

describe('the link of an object in an .rsf file', () => {
  it('is read back the same, and left out where there is none', () => {
    for (const link of [{ target: '#Sheet1!A1' }, { target: 'https://example.com/', tip: 'There' }]) {
      expect(linkIn(encoded({ ...BOX, link }))).toEqual(link);
    }
    expect(linkIn(encoded(BOX))).toBeUndefined();
    expect(new TextDecoder().decode(encoded(BOX))).not.toContain('"link"');
  });

  it('leaves out what a later release says of it', () => {
    expect(read({ target: '#A1', later: true })).toEqual({ target: '#A1' });
  });

  it.each([
    ['text', '#A1'],
    ['a list', ['#A1']],
    ['no target', { tip: 'x' }],
    ['an empty target', { target: '' }],
    ['a target past the limit', { target: 'a'.repeat(8193) }],
    ['a note that is no text', { target: '#A1', tip: 1 }],
    ['an empty note', { target: '#A1', tip: '' }],
  ])('fails the file with %s', (_, link) => {
    expect(read(link)).toBe('bad-shape');
  });
});
