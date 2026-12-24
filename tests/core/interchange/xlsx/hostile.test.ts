// SPDX-License-Identifier: MIT
/** Files that are damaged, or made to harm: none may throw, hang, or reach outside itself. */
import { describe, expect, it, vi } from 'vitest';
import { SheetBuilder } from '../../../../src/core/interchange/xlsx/sheet/build';
import {
  decodeXString,
  escapeXString,
  parseXml,
  XmlScanner,
} from '../../../../src/core/interchange/xlsx/xml';
import { buildZip, ZipArchive } from '../../../../src/core/interchange/xlsx/zip';
import { importBothWays, readBook, rowsXml, type TestBook, xlsxFile } from '../../../support/xlsx-files';

const ONE = rowsXml([['<c><v>1</v></c>']]);
const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const read = (book: Partial<TestBook>) => readBook({ sheets: [{ name: 'S', xml: ONE }], ...book });

describe('the container', () => {
  it('names an older or encrypted file as what it is', async () => {
    const bytes = new Uint8Array(1024);
    bytes.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    expect(await importBothWays(bytes, 'x.rsf')).toEqual({ ok: false, error: 'compound-file' });
  });

  it('finds its parts whatever their case', async () => {
    const zip = await buildZip([
      { name: 'xl/B.xml', data: encode('b') },
      { name: 'a.txt', data: encode('a') },
    ]);
    const archive = ZipArchive.open(zip)!;
    expect(archive.has('XL/b.XML')).toBe(true);
    expect(archive.read('nope')).toEqual({ ok: false, error: 'missing' });
    expect([...archive.names()].sort()).toEqual(['a.txt', 'xl/b.xml']);
  });

  it('decompresses no more than 2 GB of one file in all, whoever does it', async () => {
    const zip = await buildZip([{ name: 'a.xml', data: encode('a') }]);
    const view = new DataView(zip.buffer, zip.byteOffset, zip.length);
    const directory = view.getUint32(zip.length - 22 + 16, true);
    view.setUint32(directory + 24, 512 * 1024 * 1024, true); // the length the entry says it has
    const archive = ZipArchive.open(zip)!;
    for (let i = 0; i < 4; i++) {
      expect(archive.data('a.xml')).not.toBeNull();
    }
    expect(archive.data('a.xml')).toBeNull();
    expect(archive.read('a.xml')).toEqual({ ok: false, error: 'too-large' });
  });

  it('stops at the cell where the file holds more than can be kept', async () => {
    const full = vi.spyOn(SheetBuilder.prototype, 'full', 'get').mockReturnValue(true);
    const result = await importBothWays(await xlsxFile({ sheets: [{ name: 'S', xml: ONE }] }));
    full.mockRestore();
    expect(result).toEqual({ ok: false, error: 'too-large' });
  });

  it('never throws on a file cut short or changed at any place', async () => {
    const good = await xlsxFile({ sheets: [{ name: 'S', xml: ONE }] });
    for (let i = 0; i < good.length; i += 41) {
      const cut = good.slice(0, i);
      const changed = good.slice();
      changed[i] ^= 0xff;
      for (const bytes of [cut, changed]) {
        const result = await importBothWays(bytes, 'x.rsf');
        expect(typeof result.ok).toBe('boolean');
      }
    }
  });
});

describe('the parts', () => {
  it('does not expand entities a file defines, or read what they name', async () => {
    const bomb =
      '<!DOCTYPE sst [<!ENTITY a "lol"><!ENTITY b "&a;&a;&a;"><!ENTITY f SYSTEM "file:///etc/passwd">]>' +
      '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>&b;&f;x</t></si></sst>';
    const book = await read({
      sheets: [{ name: 'S', xml: rowsXml([['<c t="s"><v>0</v></c>']]) }],
      parts: { 'xl/sharedStrings.xml': bomb },
    });
    expect(book.shown('A1')).toBe('&b;&f;x');
  });

  it('gives up on a tree nested without end', () => {
    expect(parseXml('<a>'.repeat(100_000) + '</a>'.repeat(100_000))).toBeNull();
    expect(parseXml('<a'.repeat(100_000))).toBeNull();
    const scan = new XmlScanner('<!-- <a> --><![CDATA[<b>]]><?x <c>?><d e="1>2" f=\'"\'/>');
    expect(scan.next()).toBe(true);
    expect([scan.name, scan.attr('e'), scan.attr('f'), scan.empty]).toEqual(['d', '1>2', '"', true]);
    expect(scan.next()).toBe(false);
  });

  it('does not leave the archive or follow links out of it', async () => {
    const book = await readBook({
      sheets: [
        {
          name: 'S',
          xml: `${ONE}<drawing r:id="rId1"/>`,
          rels: [
            ['rId1', 'drawing', 'https://example.com/drawing.xml', true],
            ['rId2', 'comments', '../../../../../../etc/passwd'],
          ],
        },
      ],
    });
    expect(book.first.objects).toEqual([]);
    expect(book.first.collectComments()).toEqual([]);
  });

  it('reads a file whose elements have prefixes, and one in UTF-16', async () => {
    const prefixed =
      '<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData>' +
      '<x:row r="1"><x:c r="A1" t="inlineStr"><x:is><x:t>りんご</x:t></x:is></x:c></x:row></x:sheetData></x:worksheet>';
    const wide = `\ufeff<?xml version="1.0" encoding="UTF-16"?>${prefixed}`;
    const utf16 = new Uint8Array(wide.length * 2);
    [...wide].forEach((ch, i) => {
      utf16[i * 2] = ch.charCodeAt(0) & 0xff;
      utf16[i * 2 + 1] = ch.charCodeAt(0) >> 8;
    });
    for (const part of [prefixed, utf16]) {
      expect((await read({ parts: { 'xl/worksheets/sheet1.xml': part } })).shown('A1')).toBe('りんご');
    }
  });

  it('stops counting where a file claims more than it holds', async () => {
    const book = await read({
      sheets: [
        {
          name: 'S',
          xml:
            '<dimension ref="A1:XFD1048576"/><cols><col min="1" max="16384" width="9"/></cols>' +
            `${ONE}<mergeCells count="4000000000"><mergeCell ref="A1:XFD1048576"/></mergeCells>` +
            '<conditionalFormatting sqref="A1:XFD1048576"><cfRule type="duplicateValues" dxfId="7" priority="1"/></conditionalFormatting>' +
            '<dataValidations><dataValidation type="whole" sqref="A1:XFD1048576"><formula1>1</formula1><formula2>2</formula2></dataValidation></dataValidations>',
        },
      ],
    });
    expect(book.shown('A1')).toBe('1');
    expect(book.first.rowCount * book.first.columnCount).toBeLessThan(2_000_000);
  });

  it('refuses a cell past the last row, and names that name each other come to nothing', async () => {
    const far = '<sheetData><row r="9999999"><c r="A9999999"><v>1</v></c></row></sheetData>';
    expect((await importBothWays(await xlsxFile({ sheets: [{ name: 'S', xml: far }] }), 'x.rsf')).ok).toBe(
      false,
    );
    const book = await read({
      sheets: [{ name: 'S', xml: rowsXml([['<c><f>Ping</f><v>8</v></c>']]) }],
      after:
        '<definedNames><definedName name="Ping">Pong+Pong</definedName><definedName name="Pong">Ping+Ping</definedName></definedNames>',
    });
    expect(book.input('A1')).toBe('8');
  });

  it('keeps names safe: cell text is never markup, and a worksheet gets a name of its own', async () => {
    const book = await readBook({
      sheets: [
        { name: '&lt;img src=x&gt;', xml: ONE },
        { name: '&lt;img src=x&gt;', xml: ONE },
      ],
    });
    const names = book.doc.sheets.map((sheet) => sheet.name);
    expect(new Set(names).size).toBe(2);
  });
});

describe('escaped characters in text', () => {
  it('come back as they were', () => {
    for (const text of [
      'plain',
      '_x0041_',
      '__x000D__',
      'a\u0001b\u001f',
      '<&>"',
      'tab\tline\n',
      '_xZZZZ_',
    ]) {
      const written = escapeXString(text);
      const scan = parseXml(`<t>${written}</t>`)!;
      expect(decodeXString(scan.text)).toBe(text);
    }
  });
});
