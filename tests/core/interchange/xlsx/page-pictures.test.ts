// SPDX-License-Identifier: MIT
/** The pictures above and below the cells of a printed page: read from `.xlsx` files, and written into new ones. */
import { beforeAll, describe, expect, it } from 'vitest';
import { initCsvEngine, setCsvEngineForTesting } from '../../../../src/core/csv/engine';
import { exportWorkbook } from '../../../../src/core/interchange/xlsx/export';
import { importXlsx } from '../../../../src/core/interchange/xlsx/import';
import { RsfDocument } from '../../../../src/core/rsf/document';
import type { PagePicture } from '../../../../src/core/workbook/page-pictures';
import { png } from '../../../support/xlsx-drawings';
import { OpenXlsx } from '../../../support/xlsx-edits';
import {
  exportBothWays,
  opened,
  readBook,
  type ReadBook,
  relsXml,
  rowsXml,
  type TestBook,
  TYPES,
  typesXml,
  xlsxFile,
} from '../../../support/xlsx-files';

beforeAll(async () => {
  await initCsvEngine();
  setCsvEngineForTesting('wasm');
});

const SHAPES = 'xl/drawings/vmlDrawing1.vml';
const SIZE = 'width:24pt;height:12pt';

/** The shapes of a file by their names, each with its style and what its picture says beside its relationship. */
const shapes = (own: Readonly<Record<string, readonly [style: string, look?: string]>>): string =>
  '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">' +
  Object.entries(own)
    .map(
      ([name, [style, look = '']], i) =>
        `<v:shape id="${name}" o:spid="_x0000_s${1025 + i}" type="#_x0000_t75" style='position:absolute;${style}'>` +
        `<v:imagedata o:relid="rId${i + 1}" o:title="own" ${look}/></v:shape>`,
    )
    .join('') +
  '</xml>';

/** A worksheet with these texts and shapes, whose pictures are PNG files 1, 2, … wide unless `media` has others. */
function book(texts: string, own: Parameters<typeof shapes>[0], media: readonly Uint8Array[] = []): TestBook {
  const names = Object.keys(own).map((_, i) => `image${i + 1}.png`);
  return {
    sheets: [
      {
        name: 'S',
        xml:
          rowsXml([['<c><v>1</v></c>']]) +
          `<headerFooter differentFirst="1" differentOddEven="1">${texts}</headerFooter><legacyDrawingHF r:id="rId7"/>`,
        rels: [['rId7', 'vmlDrawing', '../drawings/vmlDrawing1.vml']],
      },
    ],
    parts: {
      [SHAPES]: shapes(own),
      'xl/drawings/_rels/vmlDrawing1.vml.rels': relsXml(
        names.map((name, i) => [`rId${i + 1}`, 'image', `../media/${name}`]),
      ),
      ...Object.fromEntries(names.map((name, i) => [`xl/media/${name}`, media[i] ?? png(i + 1)])),
      [TYPES]: typesXml(1).replace(
        '<Default',
        '<Default Extension="png" ContentType="image/png"/><Default Extension="vml" ' +
          'ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/><Default',
      ),
    },
  };
}

/** The pictures of the first worksheet, with the files they are in place of their ids. */
const picturesOf = ({ doc, first }: Pick<ReadBook, 'doc' | 'first'>): unknown[] =>
  (first.pageSetup?.pictures ?? []).map(({ image, ...own }) => ({
    ...own,
    file: [1, 2, 3, 4].find((width) => String(doc.images.get(image)?.bytes) === String(png(width))),
  }));

describe('the pictures at the edge of a page, in an .xlsx file', () => {
  it('stand where the texts have a place for one', async () => {
    const texts =
      '<oddHeader>&amp;L&amp;G&amp;RP&amp;g</oddHeader><oddFooter>&amp;Cno &amp;&amp;G</oddFooter>' +
      '<evenFooter>&amp;G</evenFooter><firstHeader>&amp;R&amp;G</firstHeader>';
    const own = await readBook(
      book(texts, {
        LH: [SIZE],
        CFEVEN: ['height: 0.5in; width:36px'],
        RHFIRST: ['width:20mm;height:1cm'],
        CF: [SIZE],
      }),
    );
    expect(own.losses).toEqual([]);
    expect(picturesOf(own)).toEqual([
      { text: 'header', part: 'left', width: 24, height: 12, file: 1 },
      { text: 'firstHeader', part: 'right', width: 56.69, height: 28.35, file: 3 },
      { text: 'evenFooter', part: 'center', width: 27, height: 36, file: 2 },
    ]);
  });

  it('are cut, and pale as ones behind the cells are', async () => {
    const texts = '<oddHeader>&amp;L&amp;G&amp;C&amp;G&amp;R&amp;G</oddHeader>';
    const own = await readBook(
      book(texts, {
        LH: [SIZE, 'croptop="16384f" cropleft=".1"'],
        CH: [SIZE, 'gain="19661f" blacklevel="22938f"'],
        // Pale in a way that is not that of the paper, which the app does not draw.
        RH: [SIZE, 'gain="19661f" blacklevel="0"'],
      }),
    );
    expect(own.losses).toEqual(['pictureDetail: 1 at S']);
    expect(picturesOf(own)).toMatchObject([
      { crop: { top: 25, right: 0, bottom: 0, left: 10 } },
      { opacity: 0.3 },
      { part: 'right' },
    ]);
    expect(own.first.pageSetup?.pictures?.[2]).not.toHaveProperty('opacity');
  });

  it('are left out, and said to be, when a browser cannot show them', async () => {
    const texts = '<oddHeader>&amp;L&amp;G&amp;C&amp;G&amp;R&amp;G</oddHeader>';
    const metafile = new Uint8Array([1, 0, 0, 0, 0x6c, 0, 0, 0]);
    const own = await readBook(book(texts, { LH: [SIZE], CH: ['width:0'] }, [metafile]));
    expect(own.losses).toEqual(['headerPicture: 2 at S']);
    expect(own.first.pageSetup).not.toHaveProperty('pictures');
  });

  it('come back from a file that is written, on each worksheet that has them', async () => {
    const image = { type: 'image/png', bytes: png(1) } as const;
    const doc = RsfDocument.empty('b.rsf', 3, 3, 'S');
    doc.setCell(0, 0, 'x');
    const id = doc.images.add(image);
    const pictures: PagePicture[] = [
      { text: 'header', part: 'center', image: id, width: 300, height: 200.5, opacity: 0.3 },
      {
        ...{ text: 'evenFooter', part: 'right', image: id, width: 12, height: 20 },
        crop: { top: 0, right: 12.5, bottom: 25, left: 0 },
      },
    ];
    const setup = { header: '&C&G', even: { header: '', footer: '&R&G&P' }, pictures };
    doc.setPageSetupOn(undefined, setup);
    doc.activeSheet.setComment(0, 0, 'note');
    const made = await exportBothWays(() =>
      exportWorkbook(doc, {
        ...{ font: 'Arial', values: false },
        look: () => ({ wrap: false, gridlines: true, font: null }),
      }),
    );
    expect(made?.losses).toEqual([]);
    const back = opened(await importXlsx(made!.bytes, 'b.xlsx', 'ja'));
    expect(back.losses).toEqual([]);
    expect(back.first.pageSetup).toMatchObject(setup);
    expect(back.first.getComment(0, 0)).toBe('note');
  });

  it('stay as they are when the rest of the worksheet is changed', async () => {
    const texts = '<oddHeader>&amp;L&amp;G</oddHeader>';
    const own = { LH: [SIZE, 'grayscale="t"'] } as const;
    const file = await OpenXlsx.open(await xlsxFile(book(texts, own)));
    file.type({ A1: 'x' });
    const saved = await file.save();
    expect(saved.part(SHAPES)).toBe(shapes(own));
    expect(saved.sheet()).toContain('<legacyDrawingHF r:id="rId7"/>');
    expect(picturesOf(await saved.back())).toMatchObject([{ text: 'header', part: 'left', file: 1 }]);
  });
});
