// SPDX-License-Identifier: MIT
/** How a file says its texts are read aloud (furigana): kept, written again, and given by `PHONETIC`. */
import { beforeAll, describe, expect, it } from 'vitest';
import { initCsvEngine } from '../../../../src/core/csv/engine';
import type { TextReading } from '../../../../src/core/formula/text-reading';
import { OpenXlsx, partsOf } from '../../../support/xlsx-edits';
import {
  importBothWays,
  opened,
  readBook,
  rowsXml,
  writtenAnew,
  xlsxFile,
} from '../../../support/xlsx-files';

const STRINGS = 'xl/sharedStrings.xml';
beforeAll(initCsvEngine);

/** 東京タワー with a reading for its first two characters. */
const TOWER = '<si><t>東京タワー</t><rPh sb="0" eb="2"><t>トウキョウ</t></rPh><phoneticPr fontId="1"/></si>';
const shared = (...cells: number[]): string[] => cells.map((i) => `<c t="s"><v>${i}</v></c>`);

const bookOf = (strings: string, ...rows: string[][]) => ({
  sheets: [{ name: 'S', xml: rowsXml(rows) }],
  strings,
});
const readingOf = async (item: string): Promise<readonly TextReading[] | undefined> =>
  (await readBook(bookOf(item, shared(0)))).first.getStyle(0, 0)?.reading;

describe('the reading of a text in a file', () => {
  it('is read with the parts of the text it is of', async () => {
    expect(await readingOf(TOWER)).toEqual([{ text: '東京', reading: 'トウキョウ' }, { text: 'タワー' }]);
    expect(
      await readingOf(
        '<si><r><t>山</t></r><r><rPr><b/></rPr><t>の上</t></r><rPh sb="0" eb="1"><t>ヤマ</t></rPh>' +
          '<rPh sb="2" eb="3"><t>ウエ</t></rPh></si>',
      ),
    ).toEqual([{ text: '山', reading: 'ヤマ' }, { text: 'の' }, { text: '上', reading: 'ウエ' }]);
  });

  it('is in the kana the file shows it in', async () => {
    const read = async (reading: string, type: string) =>
      (await readingOf(
        `<si><t>画</t><rPh sb="0" eb="1"><t>${reading}</t></rPh><phoneticPr fontId="1"${type}/></si>`,
      ))![0].reading;
    expect(await read('がぞう', '')).toBe('ガゾウ');
    expect(await read('ｶﾞｿﾞｳ', ' type="fullwidthKatakana"')).toBe('ガゾウ');
    expect(await read('ガゾウ', ' type="Hiragana"')).toBe('がぞう');
    expect(await read('ガゾウ', ' type="halfwidthKatakana"')).toBe('ｶﾞｿﾞｳ');
    expect(await read('がゾｳ', ' type="noConversion"')).toBe('がゾｳ');
  });

  it('leaves out what is no reading of the text', async () => {
    const guide = (sb: string, eb: string, text = 'ア') => `<rPh sb="${sb}" eb="${eb}"><t>${text}</t></rPh>`;
    const read = (...guides: string[]) => readingOf(`<si><t>一二三</t>${guides.join('')}</si>`);
    expect(
      await read(guide('0', '9'), guide('2', '1'), guide('x', '1'), guide('0', '1', '')),
    ).toBeUndefined();
    expect(await read(guide('0', '2'), guide('1', '3'), guide('2', '3', 'サン'))).toEqual([
      { text: '一二', reading: 'ア' },
      { text: '三', reading: 'サン' },
    ]);
    expect(await read('<rPh sb="0" eb="1"/>')).toBeUndefined();
  });

  it('is read of a text in the cell itself', async () => {
    const cell = `<c t="inlineStr"><is><t>東京</t><rPh sb="0" eb="2"><t>トウキョウ</t></rPh></is></c>`;
    const book = await readBook(bookOf('', [cell]));
    expect(book.first.getStyle(0, 0)?.reading).toEqual([{ text: '東京', reading: 'トウキョウ' }]);
  });

  it('gives cells of one string and one format the same style', async () => {
    const book = await readBook(bookOf(TOWER, shared(0, 0), shared(0)));
    const styles = [book.first.getStyle(0, 0), book.first.getStyle(0, 1), book.first.getStyle(1, 0)];
    expect(new Set(styles).size).toBe(1);
  });
});

describe('PHONETIC', () => {
  const formula = (text: string): string => `<c><f>${text}</f></c>`;

  it('gives the readings of the texts it names, one after the other', async () => {
    const book = await readBook(
      bookOf(
        `${TOWER}<si><t>ひがし</t></si>`,
        [...shared(0, 1), '<c><v>5</v></c>', '<c t="str"><f>"東"</f><v>東</v></c>'],
        [
          formula('PHONETIC(A1)'),
          formula('PHONETIC(A1:D1)'),
          formula('PHONETIC(C1)'),
          formula('PHONETIC(D1)'),
        ],
        [formula('PHONETIC((A1,B1))'), formula('PHONETIC(S!B1)')],
      ),
    );
    expect(['A2', 'B2', 'C2', 'D2', 'A3', 'B3'].map(book.shown)).toEqual([
      'トウキョウタワー',
      'トウキョウタワーヒガシ',
      '',
      '',
      '#N/A',
      'ヒガシ',
    ]);
  });

  it('writes a part without a reading in the kana of the others', async () => {
    const item =
      '<si><t>お茶とカメラ</t><rPh sb="1" eb="2"><t>チャ</t></rPh><phoneticPr fontId="1" type="Hiragana"/></si>';
    const book = await readBook(bookOf(item, [...shared(0), formula('PHONETIC(A1)')]));
    expect(book.shown('B1')).toBe('おちゃとかめら');
  });

  it('has no reading once the text is another one', async () => {
    const book = await OpenXlsx.open(await xlsxFile(bookOf(TOWER, [...shared(0), formula('PHONETIC(A1)')])));
    const shown = () => book.doc.getSheetDisplayValue(book.doc.activeSheet.id, 0, 1);
    expect(shown()).toBe('トウキョウタワー');
    book.type({ A1: '東京' });
    expect(shown()).toBe('東京');
    book.state.undo(book.tab);
    expect(shown()).toBe('トウキョウタワー');
  });
});

describe('a reading that is saved', () => {
  it('is in a new .xlsx file as it was in the old one', async () => {
    const items = [
      TOWER,
      '<si><r><t>山</t></r><r><rPr><b/></rPr><t>の上</t></r><rPh sb="0" eb="1"><t>ヤマ</t></rPh></si>',
      '<si><t>画</t><rPh sb="0" eb="1"><t>が</t></rPh><phoneticPr fontId="1" type="Hiragana"/></si>',
      '<si><t>像</t><rPh sb="0" eb="1"><t>ｿﾞｳ</t></rPh><phoneticPr fontId="1" type="halfwidthKatakana"/></si>',
      '<si><t>山 </t><rPh sb="0" eb="1"><t>やマ</t></rPh><phoneticPr fontId="1" type="noConversion"/></si>',
    ];
    const book = await readBook(bookOf(items.join(''), shared(0, 1, 2, 3, 4), shared(0)));
    const written = await writtenAnew(book.doc);
    const strings = partsOf(written.bytes)[STRINGS];
    expect(strings).toContain(
      '<si><t>東京タワー</t><rPh sb="0" eb="2"><t>トウキョウ</t></rPh><phoneticPr fontId="0"/></si>',
    );
    expect(strings.match(/<phoneticPr[^>]*>/g)).toEqual([
      '<phoneticPr fontId="0"/>',
      '<phoneticPr fontId="0"/>',
      '<phoneticPr fontId="0" type="Hiragana"/>',
      '<phoneticPr fontId="0" type="halfwidthKatakana"/>',
      '<phoneticPr fontId="0" type="noConversion"/>',
    ]);
    const back = opened(await importBothWays(written.bytes));
    for (let col = 0; col < items.length; col++) {
      expect(back.first.getStyle(0, col)?.reading).toEqual(book.first.getStyle(0, col)?.reading);
    }
    expect(back.first.getStyle(0, 1)?.runs).toEqual(book.first.getStyle(0, 1)?.runs);
  });

  it('stays in the file it came from, and goes with the text when that is moved', async () => {
    const book = await OpenXlsx.open(await xlsxFile(bookOf(TOWER, shared(0), ['<c><v>1</v></c>'])));
    book.type({ A2: '2' });
    const saved = await book.save();
    expect(saved.changed()).not.toContain(STRINGS);
    expect(saved.cells()).toContain('<c r="A1" t="s"><v>0</v></c>');
    const style = book.doc.activeSheet.getStyle(0, 0);
    book.type({ B2: '東京タワー' });
    const changes = [{ row: 1, col: 1, before: null, after: style }];
    book.state.pushEntry(book.tab, { label: 'x', ops: [{ type: 'styles', changes }] });
    const moved = await book.save();
    expect(moved.cells()).toContain(
      '<is><t>東京タワー</t><rPh sb="0" eb="2"><t>トウキョウ</t></rPh><phoneticPr fontId="0"/></is>',
    );
    expect((await moved.back()).first.getStyle(1, 1)?.reading).toEqual(style!.reading);
  });

  it('is not of a text typed in its place', async () => {
    const book = await OpenXlsx.open(await xlsxFile(bookOf(TOWER, shared(0, 0))));
    book.type({ A1: '大阪' });
    const saved = await book.save();
    expect(saved.cells()).toContain('<is><t>大阪</t></is>');
    expect((await saved.back()).first.getStyle(0, 0)?.reading).toBeUndefined();
    expect((await saved.back()).first.getStyle(0, 1)?.reading).toBeDefined();
  });
});
