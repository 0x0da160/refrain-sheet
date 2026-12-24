// SPDX-License-Identifier: MIT
// Saves that used to change the rows of a CSV file (#880): each saved file
// must read back as the rows on screen, with the BOM asked for. The
// property tests in row-deletion-fuzz.test.ts cover the same with
// random files, edits and save options.
import { describe, expect, it } from 'vitest';
import type { DelimiterId } from '../../../src/core/csv/byte-csv-parser';
import type { EncodingId } from '../../../src/core/csv/encoding';
import type { LosslessDocument } from '../../../src/core/csv/lossless-document';
import { serializeDocument, KEEP_SAVE_OPTIONS, type SaveOptions } from '../../../src/core/csv/serializer';
import { deleteRows, doc, utf8 } from '../../support/helpers';

const BOM = [0xef, 0xbb, 0xbf];

function values(d: LosslessDocument): string[][] {
  return Array.from({ length: d.rowCount }, (_, r) =>
    Array.from({ length: d.fieldCount(r) }, (_, c) => d.getValue(r, c)),
  );
}

/** Save `d` and open the result again as `encoding`, with `d`'s delimiter. */
function saveAndReopen(
  d: LosslessDocument,
  options: SaveOptions = KEEP_SAVE_OPTIONS,
  allowNcr = false,
): { bytes: Uint8Array; text: string; reopened: LosslessDocument } {
  const result = serializeDocument(d, options, allowNcr);
  if (!result.ok) throw new Error('not saved');
  const encoding: EncodingId = options.encoding === 'keep' ? d.encoding : options.encoding;
  const delimiter: DelimiterId = d.delimiter;
  return {
    bytes: result.bytes,
    text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(result.bytes),
    reopened: doc(result.bytes, { encoding, delimiter }),
  };
}

describe('a row of one field emptied by an edit', () => {
  it('is written as "" when it is the last row and nothing ends it', () => {
    const d = doc('a\nb');
    d.setValue(1, 0, '');
    const { text, reopened } = saveAndReopen(d);
    expect(text).toBe('a\n""');
    expect(values(reopened)).toEqual([['a'], ['']]);
  });

  it('is written as "" when it becomes the last row of a file with no final newline', () => {
    const d = doc('a\nb\nc');
    deleteRows(d, [2]);
    d.setValue(1, 0, '');
    const { text, reopened } = saveAndReopen(d);
    expect(text).toBe('a\n""');
    expect(values(reopened)).toEqual([['a'], ['']]);
  });

  it('is written as "" after a row that ends in a lone CR, when its own line ending is LF', () => {
    const d = doc('a\rb\nc\n');
    d.setValue(1, 0, '');
    const { text, reopened } = saveAndReopen(d);
    expect(text).toBe('a\r""\nc\n');
    expect(values(reopened)).toEqual([['a'], [''], ['c']]);
  });

  it('is written as "" in a re-encoded file too', () => {
    const d = doc('a\rb\nc');
    d.setValue(1, 0, '');
    d.setValue(2, 0, '');
    const { text, reopened } = saveAndReopen(d, { encoding: 'shift_jis', bom: 'keep', lineEnding: 'keep' });
    expect(text).toBe('a\r""\n""');
    expect(values(reopened)).toEqual([['a'], [''], ['']]);
  });

  it('stays an empty line wherever an empty line reads as a row', () => {
    const middle = doc('a\nb\nc\n');
    middle.setValue(1, 0, '');
    expect(saveAndReopen(middle).text).toBe('a\n\nc\n');
    const converted = doc('a\rb\nc\n');
    converted.setValue(1, 0, '');
    expect(saveAndReopen(converted, { encoding: 'keep', bom: 'keep', lineEnding: 'lf' }).text).toBe(
      'a\n\nc\n',
    );
  });

  it('leaves rows of more than one field as they were', () => {
    const d = doc('a,x\nb,y');
    d.setValue(1, 0, '');
    d.setValue(1, 1, '');
    expect(saveAndReopen(d).text).toBe('a,x\n,');
  });
});

describe('a numeric character reference in a ;-separated file', () => {
  it('quotes an edited field so the ; of the reference does not split it', () => {
    const d = doc('name;note\nx;y\n', { delimiter: ';' });
    d.setValue(1, 0, 'a😀b');
    const { text, reopened } = saveAndReopen(
      d,
      { encoding: 'shift_jis', bom: 'keep', lineEnding: 'keep' },
      true,
    );
    expect(text).toBe('name;note\n"a&#128512;b";y\n');
    expect(values(reopened)).toEqual([
      ['name', 'note'],
      ['a&#128512;b', 'y'],
    ]);
  });

  it('quotes an unedited field that gets a reference when the file is re-encoded', () => {
    const d = doc('😀x;y\n', { delimiter: ';' });
    const { text, reopened } = saveAndReopen(
      d,
      { encoding: 'euc-jp', bom: 'keep', lineEnding: 'keep' },
      true,
    );
    expect(text).toBe('"&#128512;x";y\n');
    expect(values(reopened)).toEqual([['&#128512;x', 'y']]);
  });

  it('leaves files with another delimiter as they were', () => {
    const d = doc('😀x,y\n');
    expect(saveAndReopen(d, { encoding: 'shift_jis', bom: 'keep', lineEnding: 'keep' }, true).text).toBe(
      '&#128512;x,y\n',
    );
  });
});

describe('removing the BOM', () => {
  it('leaves no BOM when the first value starts with BOM bytes too', () => {
    const d = doc(Uint8Array.from([...BOM, ...BOM, ...utf8('a,b\n')]));
    const { bytes, reopened } = saveAndReopen(d, { encoding: 'keep', bom: 'remove', lineEnding: 'keep' });
    expect(Array.from(bytes)).toEqual(Array.from(utf8('a,b\n')));
    expect(reopened.bomLength).toBe(0);
    expect(values(reopened)).toEqual(values(d));
  });

  it('removes every BOM in a row, and quotes a first value that then starts with a quote', () => {
    const d = doc(Uint8Array.from([...BOM, ...BOM, ...BOM, ...utf8('"q",b\n')]));
    const { text, reopened } = saveAndReopen(d, { encoding: 'keep', bom: 'remove', lineEnding: 'keep' });
    expect(text).toBe('"""q""",b\n');
    expect(reopened.bomLength).toBe(0);
    expect(values(reopened)).toEqual([['"q"', 'b']]);
  });

  it('writes an edit of the first value without the BOM bytes', () => {
    const d = doc(Uint8Array.from([...BOM, ...BOM, ...utf8('a,b\n')]));
    d.setValue(0, 0, 'z');
    expect(saveAndReopen(d, { encoding: 'keep', bom: 'remove', lineEnding: 'keep' }).text).toBe('z,b\n');
  });

  it('leaves no BOM when the new first row, after a deletion, starts with BOM bytes', () => {
    const d = doc(Uint8Array.from([...BOM, ...utf8('a\n'), ...BOM, ...utf8('b\n')]));
    deleteRows(d, [0]);
    const { bytes, reopened } = saveAndReopen(d, { encoding: 'keep', bom: 'remove', lineEnding: 'keep' });
    expect(Array.from(bytes)).toEqual(Array.from(utf8('b\n')));
    expect(reopened.bomLength).toBe(0);
  });
});

describe('a field that starts with BOM bytes, re-encoded', () => {
  it('quotes a value that would otherwise start with a quote', () => {
    const d = doc(Uint8Array.from([...utf8('x\r'), ...BOM, ...utf8('"\na')]));
    const before = values(d);
    const { reopened } = saveAndReopen(d, { encoding: 'euc-jp', bom: 'keep', lineEnding: 'keep' });
    expect(values(reopened)).toEqual(before);
  });

  it('keeps a row whose only field is BOM bytes', () => {
    const d = doc(Uint8Array.from([...utf8('x\r'), ...BOM]));
    const { text, reopened } = saveAndReopen(d, { encoding: 'shift_jis', bom: 'keep', lineEnding: 'keep' });
    expect(text).toBe('x\r""');
    expect(reopened.rowCount).toBe(2);
  });
});
