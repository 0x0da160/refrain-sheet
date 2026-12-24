// SPDX-License-Identifier: MIT
/** The pieces that change an `.xlsx` file in place: the archive, its workbook part and its shared formulas. */
import { beforeAll, describe, expect, it } from 'vitest';
import { getRsfCodec, initCsvEngine } from '../../../../src/core/csv/engine';
import { shiftStoredFormula } from '../../../../src/core/interchange/xlsx/formula-shift';
import { recalculatedOnOpening } from '../../../../src/core/interchange/xlsx/patch/workbook';
import { buildZip } from '../../../../src/core/interchange/xlsx/zip';
import { canPatchZip, patchZip } from '../../../../src/core/interchange/xlsx/patch/zip';
import { partsOf } from '../../../support/xlsx-edits';

beforeAll(() => initCsvEngine());

const bytesOf = (text: string): Uint8Array => new TextEncoder().encode(text);
const join = (...pieces: Uint8Array[]): Uint8Array => new Uint8Array(pieces.flatMap((piece) => [...piece]));

interface RawEntry {
  name: string;
  data: string;
  flags?: number;
  /** Between the entry's data and what follows it. */
  gap?: Uint8Array;
  extra?: Uint8Array;
  comment?: string;
}

/** An archive of stored entries the way other programs write them: in any order, with anything in between. */
function rawZip(entries: readonly RawEntry[], order = entries, comment = ''): Uint8Array {
  const locals = new Map<RawEntry, number>();
  let body: Uint8Array = new Uint8Array(0);
  const fields = ({ name, data, flags = 0, extra }: RawEntry, at: number, size: number): Uint8Array => {
    const head = new Uint8Array(size);
    const view = new DataView(head.buffer);
    const content = bytesOf(data);
    const streamed = (flags & 8) !== 0 && size === 30; // the sizes come after the data
    view.setUint16(at, 20, true);
    view.setUint16(at + 2, flags, true);
    view.setUint32(at + 6, 0x5a21_6000, true);
    view.setUint32(at + 10, streamed ? 0 : getRsfCodec().crc32(content), true);
    view.setUint32(at + 14, streamed ? 0 : content.length, true);
    view.setUint32(at + 18, streamed ? 0 : content.length, true);
    view.setUint16(at + 22, bytesOf(name).length, true);
    view.setUint16(at + 24, extra?.length ?? 0, true);
    return head;
  };
  for (const entry of order) {
    const head = fields(entry, 4, 30);
    new DataView(head.buffer).setUint32(0, 0x0403_4b50, true);
    locals.set(entry, body.length);
    const none = new Uint8Array(0);
    body = join(body, head, bytesOf(entry.name), entry.extra ?? none, bytesOf(entry.data), entry.gap ?? none);
  }
  const from = body.length;
  for (const entry of entries) {
    const head = fields(entry, 6, 46);
    const view = new DataView(head.buffer);
    const note = bytesOf(entry.comment ?? '');
    view.setUint32(0, 0x0201_4b50, true);
    view.setUint16(4, 0x0314, true); // made on Unix
    view.setUint16(32, note.length, true);
    view.setUint32(38, 0x81a4_0000, true);
    view.setUint32(42, locals.get(entry)!, true);
    body = join(body, head, bytesOf(entry.name), entry.extra ?? new Uint8Array(0), note);
  }
  const end = new Uint8Array(22);
  const view = new DataView(end.buffer);
  view.setUint32(0, 0x0605_4b50, true);
  view.setUint16(8, entries.length, true);
  view.setUint16(10, entries.length, true);
  view.setUint32(12, body.length - from, true);
  view.setUint32(16, from, true);
  view.setUint16(20, bytesOf(comment).length, true);
  return join(body, end, bytesOf(comment));
}

describe('changing entries of an archive', () => {
  const descriptor = Uint8Array.of(0x50, 0x4b, 7, 8, 1, 2, 3, 4, 5, 0, 0, 0, 5, 0, 0, 0);
  const a: RawEntry = { name: 'a.xml', data: 'aaaaa', flags: 8, gap: descriptor };
  const b: RawEntry = {
    name: 'B.xml',
    data: 'bbbbb',
    extra: Uint8Array.of(1, 0, 2, 0, 9, 9),
    comment: 'note',
  };
  const c: RawEntry = { name: 'c.bin', data: 'ccccc', gap: Uint8Array.of(0, 0, 0) };
  const zip = rawZip([a, b, c], [c, a, b], 'the end');

  it('keeps every byte of the others, their order and what stands between them', async () => {
    const out = (await patchZip(zip, new Map([['b.xml', bytesOf('new')]])))!;
    const before = zip.indexOf(0x42) - 30; // where the entry of B.xml starts: it is the last one
    expect(out.subarray(0, before)).toEqual(zip.subarray(0, before));
    expect(Object.entries(partsOf(out))).toEqual([
      ['a.xml', 'aaaaa'],
      ['B.xml', 'new'],
      ['c.bin', 'ccccc'],
    ]);
    const text = new TextDecoder('latin1').decode(out);
    expect(text.endsWith('the end')).toBe(true);
    expect(text).toContain('note');
    // The time and the permissions of the changed entry stay as well.
    expect(text.split('\x00\x60\x21\x5a')).toHaveLength(7);
    expect(text.split('\xa4\x81')).toHaveLength(4);
  });

  it('gives the same archive when nothing changes, and can be changed again', async () => {
    expect(await patchZip(zip, new Map())).toEqual(zip);
    const twice = await patchZip(
      (await patchZip(zip, new Map([['a.xml', bytesOf('1')]])))!,
      new Map([['c.bin', null]]),
    );
    expect(partsOf(twice!)).toEqual({ 'a.xml': '1', 'B.xml': 'bbbbb' });
  });

  it('turns down an archive it could damage', async () => {
    const [x, y] = [
      { name: 'x', data: 'xx' },
      { name: 'X', data: 'yy' },
    ];
    expect(canPatchZip(zip)).toBe(true);
    expect(canPatchZip(rawZip([x, y]))).toBe(false); // which one is meant?
    expect(canPatchZip(rawZip([{ ...x, flags: 1 }]))).toBe(false); // encrypted
    expect(canPatchZip(rawZip([]))).toBe(false);
    expect(canPatchZip(bytesOf('not an archive'))).toBe(false);
    const overlapping = rawZip([a, c]);
    const view = new DataView(overlapping.buffer);
    const records = view.getUint32(overlapping.length - 6, true);
    view.setUint32(records + 46 + 5 + 42, 0, true); // both start at the same place
    expect(canPatchZip(overlapping)).toBe(false);
    const large = rawZip([a]);
    new DataView(large.buffer).setUint32(large.length - 6, 0xffff_ffff, true); // the place is written elsewhere
    expect(canPatchZip(large)).toBe(false);
    expect(await patchZip(large, new Map())).toBeNull();
  });

  it('changes an archive the app made', async () => {
    const made = await buildZip([
      { name: 'large.xml', data: bytesOf('<c/>'.repeat(5000)) },
      { name: 'small.xml', data: bytesOf('s') },
    ]);
    const out = await patchZip(made, new Map([['large.xml', bytesOf('<d/>'.repeat(6000))]]));
    expect(partsOf(out!)).toEqual({ 'large.xml': '<d/>'.repeat(6000), 'small.xml': 's' });
  });
});

describe('asking for a recalculation', () => {
  const book = (inside: string): string => `<workbook xmlns="x">${inside}</workbook>`;

  it.each([
    ['<sheets/>', '<sheets/><calcPr fullCalcOnLoad="1"/>'],
    [
      '<sheets><sheet/></sheets><definedNames><definedName>1</definedName></definedNames><extLst/>',
      '<sheets><sheet/></sheets><definedNames><definedName>1</definedName></definedNames><calcPr fullCalcOnLoad="1"/><extLst/>',
    ],
    ['<sheets/><calcPr calcId="1"/>', '<sheets/><calcPr calcId="1" fullCalcOnLoad="1"/>'],
    ['<sheets/><calcPr calcId="1"></calcPr>', '<sheets/><calcPr calcId="1" fullCalcOnLoad="1"></calcPr>'],
    [
      "<sheets/><calcPr fullCalcOnLoad = '0' calcId='1'/>",
      `<sheets/><calcPr fullCalcOnLoad="1" calcId='1'/>`,
    ],
  ])('%s', (before, after) => {
    expect(recalculatedOnOpening(book(before))).toBe(book(after));
  });

  it('keeps the prefix of the workbook, and gives up without worksheets', () => {
    expect(recalculatedOnOpening('<x:workbook xmlns:x="x"><x:sheets/></x:workbook>')).toBe(
      '<x:workbook xmlns:x="x"><x:sheets/><x:calcPr fullCalcOnLoad="1"/></x:workbook>',
    );
    expect(recalculatedOnOpening(book(''))).toBeNull();
  });
});

describe('a shared formula written out for another cell', () => {
  it.each([
    ['A1+$B$2+C$3+$D4', 'B3+$B$2+D$3+$D6'],
    ['SUM(A:B,$C:D,1:2,$3:4)', 'SUM(B:C,$C:E,3:4,$3:6)'],
    ["'A1 [x]'!A1&Q1!B2", "'A1 [x]'!B3&Q1!C4"],
    ['"A1 ""B2"""&A1', '"A1 ""B2"""&B3'],
    ['Table1[[#This Row],[A1]]*A1', 'Table1[[#This Row],[A1]]*B3'],
    ["T[a'[A1]+A1", "T[a'[A1]+B3"],
    ['LOG10(A1)+_xlfn.XLOOKUP(A1,1.5E3,TAX2021_)', 'LOG10(B3)+_xlfn.XLOOKUP(B3,1.5E3,TAX2021_)'],
    ['A1:INDEX(B:B,2)', 'B3:INDEX(C:C,2)'],
  ])('%s', (src, expected) => {
    expect(shiftStoredFormula(src, 2, 1)).toBe(expected);
  });

  it('comes back in at the other side of the worksheet', () => {
    expect(shiftStoredFormula('A1+XFD1048576', -1, -1)).toBe('XFD1048576+XFC1048575');
    expect(shiftStoredFormula('A1+XFD1048576', 1, 1)).toBe('B2+A1');
  });
});
