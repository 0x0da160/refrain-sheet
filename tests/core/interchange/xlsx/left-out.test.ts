// SPDX-License-Identifier: MIT
/** What a file shows in other applications and the app has no place for is said when it is opened. */
import { describe, expect, it } from 'vitest';
import { importXlsx } from '../../../../src/core/interchange/xlsx/import';
import { drawingFile, oneCell, picture, SHADOW, shape, standIn } from '../../../support/xlsx-drawings';
import {
  opened,
  readBook,
  type ReadBook,
  rowsXml,
  type TestBook,
  type TestSheet,
} from '../../../support/xlsx-files';

const CELL = rowsXml([['<c><v>1</v></c>']]);

const read = (sheet: Partial<TestSheet>, more: Partial<TestBook> = {}): Promise<ReadBook> =>
  readBook({ sheets: [{ name: 'S', xml: CELL, ...sheet }], ...more });
const lossesOf = async (...args: Parameters<typeof read>): Promise<string[]> => (await read(...args)).losses;

const from = (col: number, row: number): string =>
  '<anchor xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing">' +
  `<from><xdr:col>${col}</xdr:col><xdr:row>${row}</xdr:row></from></anchor>`;
/** What a file says twice, for older applications. */
const twice = (own: string): string =>
  `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">` +
  `<mc:Choice Requires="x14">${own}</mc:Choice><mc:Fallback>${own}</mc:Fallback></mc:AlternateContent>`;

describe('what a worksheet has that the app does not show', () => {
  it('is said of buttons and other controls, each once', async () => {
    const control = (id: number): string =>
      `<control shapeId="${id}" r:id="rId${id}"><controlPr>${from(2, 3)}</controlPr></control>`;
    const list = twice(`<controls>${twice(control(1))}${twice(control(2))}</controls>`);
    expect(await lossesOf({ xml: CELL + list })).toEqual(['control: 2 at S!C4']);
  });

  it('is said of controls of the first versions of the format, and not of comments', async () => {
    const shape = (kind: string): string => `<v:shape><x:ClientData ObjectType="${kind}"/></v:shape>`;
    const shapes = `<xml>${['Button', 'Note', 'Checkbox', 'Note'].map(shape).join('')}</xml>`;
    const sheet: Partial<TestSheet> = {
      xml: `${CELL}<legacyDrawing r:id="rId1"/>`,
      rels: [['rId1', 'vmlDrawing', '../drawings/vmlDrawing1.vml']],
    };
    const parts = { 'xl/drawings/vmlDrawing1.vml': shapes };
    expect(await lossesOf(sheet, { parts })).toEqual(['control: 2 at S']);
    const notes = shapes.replace(/Button|Checkbox/g, 'Note');
    expect(await lossesOf(sheet, { parts: { 'xl/drawings/vmlDrawing1.vml': notes } })).toEqual([]);
  });

  it('is said of embedded files and of pictures behind the cells', async () => {
    const embedded = `<oleObject progId="Document" shapeId="7" r:id="rId3"><objectPr>${from(0, 9)}</objectPr></oleObject>`;
    const xml = `${CELL}<oleObjects>${twice(embedded)}</oleObjects>`;
    expect(await lossesOf({ xml })).toEqual(['embedded: 1 at S!A10']);
    expect(await lossesOf({ xml: `${CELL}<picture r:id="rId2"/>` })).toEqual(['background: 1 at S']);
  });

  it('is said of charts of newer kinds, which a file has something else stand in for', async () => {
    const newer = (own: string): string =>
      oneCell(standIn(shape('Not shown')).replace('</xdr:graphicFrame>', own + '$&'), 2, 4);
    const lossesOfDrawing = async (own: string): Promise<string[]> =>
      opened(await importXlsx(await drawingFile(newer(own)), 'book.rsf', 'ja')).losses;
    const chart =
      '<a:graphic><a:graphicData><cx:chart xmlns:cx="urn:cx" r:id="rId9"/></a:graphicData></a:graphic>';
    expect(await lossesOfDrawing(chart)).toEqual(['chart: 1 at S!C5']);
    expect(await lossesOfDrawing('')).toEqual([]);
  });

  it('is said of ways to show the cells', async () => {
    const seen = (attrs: string): Promise<string[]> =>
      lossesOf({ xml: `<sheetViews><sheetView workbookViewId="0" ${attrs}/></sheetViews>${CELL}` });
    expect(await seen('rightToLeft="1"')).toEqual(['sheetView: 1 at S']);
    expect(await seen('showFormulas="true"')).toEqual(['sheetView: 1 at S']);
    expect(await seen('showRowColHeaders="0"')).toEqual(['sheetView: 1 at S']);
    expect(await seen('rightToLeft="0" showFormulas="0" showRowColHeaders="1"')).toEqual([]);
  });

  it('is said of worksheets that may not be added, renamed or deleted', async () => {
    const locked = (attrs: string): Promise<string[]> =>
      lossesOf({}, { before: `<workbookProtection ${attrs}/>` });
    expect(await locked('lockStructure="1"')).toEqual(['protection: 1']);
    expect(await locked('lockWindows="1"')).toEqual([]);
  });

  it('is said of pictures in another form or with a glow, and not of one with a shadow or a plain look', async () => {
    const round = picture('Round').replace('prst="rect"', 'prst="ellipse"');
    const gray = picture('Gray').replace(
      '<a:blip r:embed="rId1"/>',
      '<a:blip r:embed="rId1"><a:grayscl/></a:blip>',
    );
    const shaded = picture('Shaded').replace('</a:prstGeom>', `</a:prstGeom>${SHADOW}`);
    const glowing = shaded.replaceAll('outerShdw', 'glow');
    const plain = picture('Plain').replace('</a:prstGeom>', '</a:prstGeom><a:effectLst/>');
    const pictures = [round, gray, glowing, shaded, plain].map((own) => oneCell(own)).join('');
    const { losses, first } = opened(await importXlsx(await drawingFile(pictures), 'book.xlsx', 'ja'));
    expect(losses).toEqual(['pictureDetail: 3 at S!B3']);
    expect(first.objects).toHaveLength(5);
  });
});
