// SPDX-License-Identifier: MIT
/** The picture behind the cells of a worksheet of an `.xlsx` file: read, changed in the file, and written into a new one. */
import { beforeEach, describe, expect, it } from 'vitest';
import { importXlsx } from '../../../../src/core/interchange/xlsx/import';
import { png } from '../../../support/xlsx-drawings';
import { OpenXlsx, partsOf } from '../../../support/xlsx-edits';
import {
  importBothWays,
  opened,
  rowsXml,
  type TestBook,
  TYPES,
  typesXml,
  writtenAnew,
  xlsxFile,
} from '../../../support/xlsx-files';

const CELLS = rowsXml([['<c r="A1"><v>1</v></c>']]);
const SHEET_RELS = 'xl/worksheets/_rels/sheet1.xml.rels';
const PICTURE = '<picture r:id="rId7"/>';
const book = (own = PICTURE, parts: TestBook['parts'] = { 'xl/media/image1.png': png(40) }): TestBook => ({
  sheets: [{ name: 'S', xml: `${CELLS}${own}`, rels: [['rId7', 'image', '../media/image1.png']] }],
  parts: {
    [TYPES]: typesXml(1).replace('<Default', '<Default Extension="png" ContentType="image/png"/><Default'),
    ...parts,
  },
});
const bytesOf = ({ doc }: Pick<OpenXlsx, 'doc'>): Uint8Array | undefined => {
  const { background } = doc.sheets[0];
  return background === undefined ? undefined : doc.images.get(background)?.bytes;
};

/** Have the first worksheet show a picture `width` pixels wide behind its cells, or none. */
function setPicture({ state, tab, doc }: OpenXlsx, width: number | null): void {
  const image = width === null ? undefined : doc.images.add({ bytes: png(width), type: 'image/png' });
  state.setSheetBackground(tab, doc.sheets[0].id, image);
}

describe('the picture behind the cells of an .xlsx worksheet', () => {
  let file: OpenXlsx;
  beforeEach(async () => {
    file = await OpenXlsx.open(await xlsxFile(book()));
  });

  it('is read, and the import tells of nothing', async () => {
    const { losses, doc } = opened(await importBothWays(await xlsxFile(book())));
    expect(losses).toEqual([]);
    expect(bytesOf({ doc })).toEqual(png(40));
  });

  it('is told of when the app cannot show it', async () => {
    const { losses, first } = opened(
      await importXlsx(
        await xlsxFile(book(PICTURE, { 'xl/media/image1.png': 'not a picture' })),
        'b.xlsx',
        'ja',
      ),
    );
    expect(losses).toEqual(['background: 1 at S']);
    expect(first.background).toBeUndefined();
  });

  it('stays as it is when a cell is changed', async () => {
    const saved = await file.type({ A1: '2' }).save();
    expect(saved.changed()).not.toContain(SHEET_RELS);
    expect(saved.sheet()).toContain(PICTURE);
    expect(bytesOf(await saved.back())).toEqual(png(40));
  });

  it('is another one in the file, and goes from it', async () => {
    setPicture(file, 50);
    expect(await file.losses()).toEqual([]);
    const other = await file.save();
    expect(other.sheet().match(/<picture /g)).toHaveLength(1);
    expect(bytesOf(await other.back())).toEqual(png(50));
    // Undone, it is the picture that the file had, whose part is still there.
    file.state.undo(file.tab);
    expect(bytesOf(await (await file.save()).back())).toEqual(png(40));
    setPicture(file, null);
    const none = await file.save();
    expect(none.sheet()).not.toContain('<picture');
    expect((await none.back()).first.background).toBeUndefined();
  });

  it('comes before the tables of a worksheet that had none', async () => {
    const plain = await OpenXlsx.open(await xlsxFile(book('<tableParts count="0"/>', {})));
    setPicture(plain, 20);
    const saved = await plain.save();
    expect(saved.sheet()).toMatch(/<picture r:id="[^"]+"\/><tableParts/);
    expect(bytesOf(await saved.back())).toEqual(png(20));
    expect(saved.part(TYPES)).toContain('Extension="png"');
  });

  it('is written into a new file and read from it', async () => {
    const { bytes, losses } = await writtenAnew(file.doc);
    expect(losses).toEqual([]);
    expect(partsOf(bytes)['xl/worksheets/sheet1.xml']).toMatch(/<picture r:id="[^"]+"\/><\/worksheet>$/);
    const back = opened(await importBothWays(bytes));
    expect(back.losses).toEqual([]);
    expect(bytesOf(back)).toEqual(png(40));
  });
});
