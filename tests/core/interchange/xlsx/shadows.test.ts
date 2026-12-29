// SPDX-License-Identifier: MIT
/** The shadows of the shapes and pictures of an `.xlsx` file: read, changed in the file, and written into a new one. */
import { describe, expect, it } from 'vitest';
import type { ObjectShadow } from '../../../../src/core/workbook/sheet/object-shadow';
import {
  DRAWING,
  drawingFile,
  looksOf,
  oneCell,
  openDrawing,
  picture,
  RED,
  sameObjects,
  setObject,
  shape,
} from '../../../support/xlsx-drawings';
import type { OpenXlsx } from '../../../support/xlsx-edits';
import { importBothWays, opened, writtenAnew } from '../../../support/xlsx-files';

const effects = (own: string): string => `<a:effectLst>${own}</a:effectLst>`;
const outer = (attrs: string, color = '<a:srgbClr val="112233"><a:alpha val="40000"/></a:srgbClr>'): string =>
  `<a:outerShdw ${attrs}>${color}</a:outerShdw>`;
const PLACE = 'blurRad="50800" dist="38100" dir="2700000" algn="tl" rotWithShape="0"';
const SOFT: ObjectShadow = { color: '#112233', clear: 60, blur: 5.33, distance: 4, angle: 45 };

const drawn = (look: string): string => oneCell(shape('Box', RED + look));
const shadowIn = ({ doc }: OpenXlsx): ObjectShadow | undefined => doc.sheets[0].objects[0].shadow;
const lossesOf = async (anchors: string): Promise<string[]> =>
  opened(await importBothWays(await drawingFile(anchors))).losses;

describe('the shadow of a shape or a picture in an .xlsx file', () => {
  it('has a color, a soft edge, a distance and a direction', async () => {
    const own = drawn(effects(outer(PLACE)));
    expect(shadowIn(await openDrawing(own))).toEqual(SOFT);
    expect(await lossesOf(own)).toEqual([]);
    const pic = oneCell(picture('Pic').replace('</a:prstGeom>', `</a:prstGeom>${effects(outer(PLACE))}`));
    expect(shadowIn(await openDrawing(pic))).toEqual(SOFT);
    expect(await lossesOf(pic)).toEqual([]);
  });

  it('turns with the object unless the file says otherwise, and stays within what the app has', async () => {
    const far = drawn(effects(outer('blurRad="99999999" dist="99999999" dir="-5400000"')));
    expect(shadowIn(await openDrawing(far))).toEqual({
      ...{ color: '#112233', clear: 60, blur: 133, distance: 267, angle: 270, turns: true },
    });
  });

  it.each([
    ['larger than the object', effects(outer('sx="110000" sy="110000"'))],
    ['slanted', effects(outer('kx="1200000"'))],
    ['beside a glow', effects(`<a:glow rad="1"/>${outer(PLACE)}`)],
    ['inside', effects('<a:innerShdw blurRad="1"><a:srgbClr val="000000"/></a:innerShdw>')],
  ])('that is %s looks different, which the import says', async (_, look) => {
    expect(await lossesOf(drawn(look))).toEqual(['shapeDetail: 1 at S!B3']);
  });

  it('changes in the file, which keeps what the app does not know of it', async () => {
    const book = await openDrawing(drawn(effects(`<a:glow rad="1"/>${outer(PLACE)}`)));
    setObject(book, 'Box', { shadow: { ...SOFT, distance: 8 } });
    expect(await book.losses()).toEqual([]);
    const file = await book.save();
    await sameObjects(book, file);
    expect(file.changed()).toEqual([DRAWING]);
    expect(file.part(DRAWING)).toContain(
      effects(`<a:glow rad="1"/>${outer(PLACE.replace('38100', '76200'))}`),
    );
    setObject(book, 'Box', { shadow: { ...SOFT, distance: 8, color: '#445566', clear: 0 } });
    const colored = await book.save();
    await sameObjects(book, colored);
    expect(colored.part(DRAWING)).toContain('algn="tl" rotWithShape="0"><a:srgbClr val="445566"/>');
  });

  it('goes, and leaves a list that says that there is none', async () => {
    const book = await openDrawing(drawn(effects(outer(PLACE))));
    setObject(book, 'Box', { shadow: undefined });
    const file = await book.save();
    await sameObjects(book, file);
    expect(file.part(DRAWING)).toContain(`${RED}<a:effectLst/>`);
  });

  it('comes to one that had none', async () => {
    const book = await openDrawing(drawn('') + oneCell(picture('Pic')));
    setObject(book, 'Box', { shadow: SOFT });
    setObject(book, 'Pic', { shadow: { ...SOFT, turns: true } });
    expect(await book.losses()).toEqual([]);
    const file = await book.save();
    await sameObjects(book, file);
    expect(file.part(DRAWING).match(/<a:outerShdw /g)).toHaveLength(2);
  });

  it('is written into a new file and read from it', async () => {
    const book = await openDrawing(drawn('') + oneCell(picture('Pic')));
    setObject(book, 'Box', { shadow: SOFT });
    setObject(book, 'Pic', { shadow: { ...SOFT, blur: 0, turns: true } });
    const made = await writtenAnew(book.doc);
    const { doc, losses } = opened(await importBothWays(made.bytes));
    expect([...made.losses, ...losses]).toEqual([]);
    expect(looksOf(doc.sheets[0], doc)).toEqual(looksOf(book.doc.sheets[0], book.doc));
  });
});
