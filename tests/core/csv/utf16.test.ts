// SPDX-License-Identifier: MIT
// UTF-16 CSV and TSV files: told apart when opened, edited through the same
// engine as every other file, and saved with every unedited byte kept.
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  decodeBytes,
  detectEncoding,
  encodeText,
  encodingWithUnsafeRowEnds,
} from '../../../src/core/csv/encoding';
import { ByteCounter } from '../../../src/core/csv/import-check';
import type { LosslessDocument } from '../../../src/core/csv/lossless-document';
import { listCellChanges, saveEffect } from '../../../src/core/csv/save-preview';
import { KEEP_SAVE_OPTIONS, type SaveOptions } from '../../../src/core/csv/serializer';
import {
  tableBytesToUtf16,
  UTF16_BOMS,
  utf16ToTableBytes,
  type Utf16Encoding,
} from '../../../src/core/csv/utf16';
import { buildCsvExportBytes, DEFAULT_CSV_EXPORT_OPTIONS } from '../../../src/core/interchange/csv-export';
import { decodeTextFile, saveTextFile } from '../../../src/core/interchange/text-file';
import { concat, doc, saved, utf8 } from '../../support/helpers';

const BOTH: readonly Utf16Encoding[] = ['utf-16le', 'utf-16be'];

/** `text` as a UTF-16 file, with its BOM unless `bom` is false. */
const file = (text: string, encoding: Utf16Encoding, bom = true): Uint8Array =>
  concat(bom ? UTF16_BOMS[encoding] : new Uint8Array(0), encodeText(text, encoding));

describe.each(BOTH)('%s table bytes', (encoding) => {
  it('hold the same text as UTF-8, the BOM included', () => {
    const text = 'id\t名前\r\n1\t𠮷野家 😀\r\n';
    expect(utf16ToTableBytes(file(text, encoding), encoding)).toEqual(utf8(`\ufeff${text}`));
  });

  it('turn back into any file byte for byte, broken ones included', async () => {
    await fc.assert(
      fc.property(fc.uint8Array({ maxLength: 200 }), (bytes) => {
        expect(tableBytesToUtf16(utf16ToTableBytes(bytes, encoding), encoding)).toEqual(bytes);
      }),
      { numRuns: 500 },
    );
  });

  it('turn back surrogates without their pair and a cut-off last byte', () => {
    const units = [0xd800, 0x0061, 0xdc00, 0xd83d, 0xd83d, 0xde00, 0xdfff];
    const bytes = concat(encodeText(String.fromCharCode(...units), encoding), new Uint8Array([0x5b]));
    expect(tableBytesToUtf16(utf16ToTableBytes(bytes, encoding), encoding)).toEqual(bytes);
  });
});

describe('telling a UTF-16 file apart', () => {
  it.each(BOTH)('by its BOM, or by where its zero bytes are (%s)', (encoding) => {
    const text = '氏名\t番号\r\n山田\t12\r\n';
    expect(detectEncoding(file(text, encoding))).toEqual({
      encoding,
      hasBom: true,
      uncertain: false,
      unsupportedCandidate: null,
    });
    expect(detectEncoding(file(text, encoding, false))).toMatchObject({ encoding, hasBom: false });
  });

  it('leaves UTF-32 out, whose little-endian BOM starts with the UTF-16 one', () => {
    const utf32 = new Uint8Array([0xff, 0xfe, 0, 0, 0x61, 0, 0, 0]);
    expect(detectEncoding(utf32).unsupportedCandidate).toBe('UTF-32');
  });

  it('does not take UTF-8 text or scattered zero bytes for it', () => {
    expect(detectEncoding(utf8('a,b\n1,2\n')).encoding).toBe('utf-8');
    expect(detectEncoding(new Uint8Array([0, 0x0a, 0x0a, 0, 0, 0x41, 0x42, 0])).encoding).not.toMatch(
      /utf-16/,
    );
  });
});

describe.each(BOTH)('a %s file', (encoding) => {
  const text = 'id\t名前\tメモ\r\n1\t田中\t"a\tb"\r\n2\t😀\t\r\n';
  const open = (): LosslessDocument => doc(file(text, encoding));
  const textOf = (bytes: Uint8Array): string => decodeBytes(bytes, encoding);

  it('opens as a table, with its delimiter, rows and values', () => {
    const table = open();
    expect(table.encoding).toBe(encoding);
    expect(table.delimiter).toBe('\t');
    expect(table.bomLength).toBeGreaterThan(0);
    expect(table.rowCount).toBe(3);
    expect(table.lineEndings).toMatchObject({ crlf: 3, lf: 0, cr: 0 });
    expect(table.getValue(1, 2)).toBe('a\tb');
    expect(table.getValue(2, 1)).toBe('😀');
    expect(table.diagnostics).toEqual([]);
  });

  it('is written back as the same bytes when nothing was edited', () => {
    const bytes = file(text, encoding);
    expect(saved(doc(bytes))).toBe(bytes);
  });

  it('changes only the edited cell', () => {
    const table = open();
    table.setValue(2, 1, '𠮷\t野');
    expect(saved(table)).toEqual(file(text.replace('😀', '"𠮷\t野"'), encoding));
    expect(listCellChanges(table, 10).changes).toEqual([{ row: 2, col: 1, before: '😀', after: '𠮷\t野' }]);
  });

  it('deletes rows without touching the others', () => {
    const table = open();
    table.deleteRecords(Uint32Array.of(1));
    expect(saved(table)).toEqual(file('id\t名前\tメモ\r\n2\t😀\t\r\n', encoding));
  });

  it('keeps bytes it cannot read when another cell is edited', () => {
    const broken = encodeText('a\ud800\tb\n', encoding);
    const table = doc(concat(UTF16_BOMS[encoding], broken, new Uint8Array([0x39])));
    expect(table.getValue(0, 0)).toMatch(/^a\ufffd+$/);
    expect(table.getField(0, 0)?.hasUndecodable).toBe(true);
    table.setValue(0, 1, 'c');
    const expected = concat(
      UTF16_BOMS[encoding],
      encodeText('a\ud800\tc\n', encoding),
      new Uint8Array([0x39]),
    );
    expect(saved(table)).toEqual(expected);
  });

  it('keeps its BOM, or its lack of one, whatever the UTF-8 BOM option says', () => {
    for (const bom of ['add', 'remove'] as const) {
      for (const hasBom of [true, false]) {
        const table = doc(file('a\tb\nc\td\n', encoding, hasBom), { encoding });
        table.setValue(1, 1, 'e');
        const options: SaveOptions = { ...KEEP_SAVE_OPTIONS, bom };
        expect(saved(table, options)).toEqual(file('a\tb\nc\te\n', encoding, hasBom));
        expect(saveEffect(table, options).bom).toEqual({ from: hasBom, to: hasBom });
      }
    }
  });

  it('changes the line endings only', () => {
    expect(saved(open(), { ...KEEP_SAVE_OPTIONS, lineEnding: 'lf' })).toEqual(
      file(text.replaceAll('\r\n', '\n'), encoding),
    );
  });

  it('is saved in another encoding, and another file in this one', () => {
    const table = open();
    expect(saved(table, { ...KEEP_SAVE_OPTIONS, encoding: 'utf-8' })).toEqual(utf8(`\ufeff${text}`));
    expect(saved(table, { ...KEEP_SAVE_OPTIONS, encoding: 'utf-8', bom: 'remove' })).toEqual(utf8(text));
    const options: SaveOptions = { ...KEEP_SAVE_OPTIONS, encoding };
    const plain = doc(utf8(text));
    expect(saved(plain, options)).toEqual(file(text, encoding));
    expect(saveEffect(plain, options)).toMatchObject({ bom: { from: false, to: true } });
  });

  it('saves edits and deletions as the UTF-8 file with the same text does', async () => {
    const char = fc.constantFrom('a', '"', '\t', ' ', '\r\n', '\n', 'あ', '😀', '7');
    const content = fc.array(char, { minLength: 1, maxLength: 60 }).map((chars) => chars.join(''));
    await fc.assert(
      fc.property(content, char, fc.nat(), fc.nat(), fc.boolean(), (body, value, at, gone, deletes) => {
        const as = { delimiter: '\t' as const };
        const wide = doc(file(body, encoding), { encoding, ...as });
        const narrow = doc(utf8(`\ufeff${body}`), as);
        for (const table of [wide, narrow]) {
          table.setValue(at % table.rowCount, 0, value);
          const row = gone % table.rowCount;
          const check = table.checkRowDeletion([row]);
          if (deletes && check.ok) {
            table.deleteRecords(check.records);
          }
        }
        expect(textOf(saved(wide))).toBe(decodeBytes(saved(narrow), 'utf-8'));
      }),
      { numRuns: 300 },
    );
  });
});

describe('UTF-16 elsewhere', () => {
  it('lets rows be deleted only when the file is open in it', () => {
    const bytes = file('a\nb\n', 'utf-16le');
    expect(encodingWithUnsafeRowEnds(bytes, 'utf-16le')).toBeNull();
    expect(encodingWithUnsafeRowEnds(bytes, 'shift_jis')).toBe('UTF-16');
    expect(encodingWithUnsafeRowEnds(utf8('a\nb\n'), 'utf-8')).toBeNull();
  });

  it('counts the bytes a value takes in it', () => {
    expect(new ByteCounter('utf-16le').count('aあ😀')).toBe(8);
  });

  it('is exported with a BOM, whatever the UTF-8 BOM option says', () => {
    const rows = [['名前', 'a\tb']];
    const options = { ...DEFAULT_CSV_EXPORT_OPTIONS, encoding: 'utf-16le' as const };
    expect(buildCsvExportBytes(rows, '\t', options)).toEqual(file('名前\t"a\tb"\n', 'utf-16le'));
  });

  it('keeps a text file in it, BOM and line endings included', () => {
    const bytes = file('メモ\r\n二行目\r\n', 'utf-16be');
    const { text, format } = decodeTextFile(bytes, 'text');
    expect(text).toBe('メモ\n二行目\n');
    expect(saveTextFile(text, format).encode()).toBe(bytes);
    expect(saveTextFile('メモ\n三行目\n', format).encode()).toEqual(file('メモ\r\n三行目\r\n', 'utf-16be'));
  });
});
