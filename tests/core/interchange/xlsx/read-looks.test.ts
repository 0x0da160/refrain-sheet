// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';
import type { CellStyle } from '../../../../src/core/workbook/cell/style';
import { readBook, rowsXml, type TestBook } from '../../../support/xlsx-files';

/** The styles of one row of cells, each using the cell format of its place in `xfs`. */
async function stylesOf(
  parts: { fonts?: string; fills?: string; borders?: string; more?: string },
  xfs: string[],
  book: Partial<TestBook> = {},
): Promise<{ styles: Array<CellStyle | null>; losses: string[] }> {
  const styles =
    `<fonts><font><sz val="11"/><name val="Calibri"/></font>${parts.fonts ?? ''}</fonts>` +
    `<fills><fill><patternFill patternType="none"/></fill>${parts.fills ?? ''}</fills>` +
    `<borders><border/>${parts.borders ?? ''}</borders>` +
    `<cellXfs>${xfs.join('')}</cellXfs>${parts.more ?? ''}`;
  const cells = xfs.map((_, i) => `<c s="${i}"><v>1</v></c>`);
  const read = await readBook({ sheets: [{ name: 'S', xml: rowsXml([cells]) }], styles, ...book });
  return { styles: xfs.map((_, i) => read.first.getStyle(0, i)), losses: read.losses };
}

describe('cell looks read from an .xlsx file', () => {
  it('reads fonts, and leaves out what is the default', async () => {
    const { styles, losses } = await stylesOf(
      {
        fonts:
          '<font><b/><i val="1"/><u/><sz val="14"/><color rgb="FFFF0000"/><name val="Meiryo"/></font>' +
          '<font><b val="0"/><sz val="11"/><name val="Calibri"/></font>' +
          '<font><strike/><u val="doubleAccounting"/><vertAlign val="superscript"/><sz val="11"/><name val="Calibri"/></font>',
      },
      ['<xf/>', '<xf fontId="1"/>', '<xf fontId="2"/>', '<xf fontId="3"/>'],
    );
    expect(styles).toEqual([
      null,
      { bold: true, italic: true, underline: true, fontSize: 14, textColor: '#ff0000', fontFamily: 'Meiryo' },
      null,
      { strike: true, underline: true, doubleUnderline: true, script: 'super' },
    ]);
    expect(losses).toEqual([]);
  });

  it('reads theme, tinted, indexed and custom palette colors', async () => {
    const fill = (color: string): string =>
      `<fill><patternFill patternType="solid"><fgColor ${color}/></patternFill></fill>`;
    const { styles } = await stylesOf(
      {
        fills: [
          fill('theme="4"'),
          fill('theme="4" tint="0.5"'),
          fill('theme="0" tint="-0.5"'),
          fill('indexed="10"'),
          fill('indexed="8"'),
          // With two colors, the one of the theme counts.
          fill('theme="4" rgb="FFFFFF"'),
        ].join(''),
        more: '<colors><indexedColors><rgbColor rgb="FF123456"/></indexedColors></colors>',
      },
      [1, 2, 3, 4, 6].map((id) => `<xf fillId="${id}"/>`),
    );
    const colors = styles.map((style) => style?.backgroundColor);
    expect(colors[0]).toMatch(/^#[0-9a-f]{6}$/);
    expect(colors[1]).not.toBe(colors[0]);
    // White made 50 % darker.
    expect(colors[2]).toMatch(/^#(7f7f7f|808080)$/);
    expect(colors[3]).toMatch(/^#[0-9a-f]{6}$/);
    expect(colors[4]).toBe(colors[0]);
  });

  it('reads border lines, the finer ones and the diagonal too', async () => {
    const { styles, losses } = await stylesOf(
      {
        borders:
          '<border><left style="thin"><color auto="1"/></left><right style="mediumDashed"><color rgb="FF00FF00"/></right>' +
          '<top style="double"><color indexed="64"/></top><bottom style="hair"/></border>' +
          '<border diagonalUp="1"><diagonal style="mediumDashDot"/></border>' +
          '<border><diagonal style="thin"/></border>',
      },
      ['<xf borderId="1"/>', '<xf borderId="2"/>', '<xf borderId="3"/>'],
    );
    expect(styles[0]).toMatchObject({
      borderLeft: '#000000',
      borderRight: '#00ff00',
      borderRightStyle: 'dashed',
      borderRightWidth: 'medium',
      borderTop: '#000000',
      borderTopStyle: 'double',
      borderBottom: '#000000',
      borderBottomStyle: 'dotted',
      borderBottomDash: 'hair',
    });
    expect(styles[1]).toEqual({
      borderDiagonal: '#000000',
      borderDiagonalStyle: 'dashed',
      borderDiagonalWidth: 'medium',
      borderDiagonalDash: 'dashDot',
      diagonal: 'up',
    });
    expect(styles[2]).toBeNull(); // goes to no corner
    expect(losses).toEqual([]);
  });

  it('says for the whole file that its cells do not wrap, but those that say so', async () => {
    const wrapped = '<xf applyAlignment="1"><alignment wrapText="1"/></xf>';
    const { doc } = await readBook({
      sheets: [{ name: 'S', xml: rowsXml([['<c s="1"><v>1</v></c>', '<c><v>1</v></c>']]) }],
      styles: `<cellXfs><xf/>${wrapped}</cellXfs>`,
    });
    expect([doc.fileWrap, doc.sheets[0].displayWrap]).toEqual([false, undefined]);
    expect([doc.getStyle(0, 0), doc.getStyle(0, 1)]).toEqual([{ wrap: true }, null]);
  });

  it('reads alignment, and leaves out a placement the app uses anyway', async () => {
    const { styles, losses } = await stylesOf({}, [
      '<xf><alignment horizontal="center" vertical="top"/></xf>',
      '<xf><alignment vertical="center"/></xf>',
      '<xf><alignment textRotation="90"/></xf>',
      '<xf><alignment horizontal="left" indent="2"/></xf>',
      '<xf><alignment textRotation="135" shrinkToFit="1"/></xf>',
      '<xf><alignment textRotation="255" wrapText="1" shrinkToFit="1"/></xf>',
      '<xf><alignment horizontal="centerContinuous" indent="1"/></xf>',
      '<xf><alignment horizontal="distributed" vertical="distributed" wrapText="1" indent="1"/></xf>',
    ]);
    expect(styles[0]).toEqual({ horizontalAlign: 'center', verticalAlign: 'top' });
    expect(styles[1]).toBeNull();
    expect(styles[2]).toEqual({ rotation: 90 });
    expect(styles[3]).toEqual({ horizontalAlign: 'left', indent: 2 });
    expect(styles[4]).toEqual({ rotation: -45, shrink: true });
    expect(styles[5]).toEqual({ rotation: 'stacked', wrap: true });
    expect(styles[6]).toEqual({ horizontalAlign: 'center', spread: 'across' });
    expect(styles[7]).toEqual({ horizontalAlign: 'center', spread: 'distributed', indent: 1, wrap: true });
    // The lines of the last one are as far apart as ever.
    expect(losses).toEqual(['textLayout: 1 at S!H1']);
  });

  it('says that text is at the bottom of its cell in the rows that likely grow with their text', async () => {
    const cell = (text: string, style = 0): string =>
      `<c s="${style}" t="inlineStr"><is><t>${text}</t></is></c>`;
    const cols = '<cols><col min="1" max="2" width="20" customWidth="1"/></cols>';
    const read = async (xml: string): Promise<unknown[]> => {
      const styles =
        '<fonts><font><sz val="11"/></font><font><sz val="24"/></font></fonts><cellXfs><xf/>' +
        '<xf applyAlignment="1"><alignment wrapText="1"/></xf><xf><alignment textRotation="90"/></xf>' +
        '<xf fontId="1" applyFont="1"/></cellXfs>';
      const { first } = await readBook({ sheets: [{ name: 'S', xml: cols + xml }], styles });
      return [0, 1].map((col) => first.getStyle(0, col)?.verticalAlign);
    };
    const long = 'a text that takes several lines in its cell';
    expect(await read(rowsXml([[cell(long, 1), cell('x')]]))).toEqual(['bottom', 'bottom']);
    expect(await read(rowsXml([[cell('long 長い文は二つ分の幅を取る', 1), cell('x')]]))).toEqual([
      'bottom',
      'bottom',
    ]);
    expect(await read(rowsXml([[cell('two\nlines', 1), cell('x')]]))).toEqual(['bottom', 'bottom']);
    expect(await read(rowsXml([[cell('turned', 2), cell('x')]]))).toEqual(['bottom', 'bottom']);
    expect(await read(rowsXml([[cell('large', 3), cell('x')]]))).toEqual(['bottom', 'bottom']);
    // One line of the usual height, in the middle of its row as ever.
    expect(await read(rowsXml([[cell('short', 1), cell('x')]]))).toEqual([undefined, undefined]);
    expect(await read(rowsXml([[cell(long), cell('x')]]))).toEqual([undefined, undefined]);
  });

  it('reads patterns and gradients, with the nearest single color', async () => {
    const { styles, losses } = await stylesOf(
      {
        fills:
          '<fill><patternFill patternType="lightGray"><fgColor rgb="FF000000"/><bgColor rgb="FFFFFFFF"/></patternFill></fill>' +
          '<fill><gradientFill><stop position="0"><color rgb="FFFF0000"/></stop><stop position="1"><color rgb="FF0000FF"/></stop></gradientFill></fill>' +
          '<fill><gradientFill type="path" left="0.5" right="0.5" top="1" bottom="1"><stop position="0"><color rgb="FFFF0000"/></stop></gradientFill></fill>',
      },
      ['<xf fillId="1"/>', '<xf fillId="2"/>', '<xf fillId="3"/>'],
    );
    const red = { at: 0, color: '#ff0000' };
    expect(styles).toEqual([
      { backgroundColor: '#ffffff', fillPattern: 'lightGray', patternColor: '#000000' },
      {
        backgroundColor: '#ff0000',
        fillGradient: { angle: 0, stops: [red, { at: 1, color: '#0000ff' }] },
      },
      {
        backgroundColor: '#ff0000',
        fillGradient: { center: { x: 0.5, y: 1 }, stops: [red, { ...red, at: 1 }] },
      },
    ]);
    expect(losses).toEqual([]);
  });

  it('gives blank cells the fill of their row or column', async () => {
    const read = await readBook({
      sheets: [
        {
          name: 'S',
          xml:
            '<cols><col min="2" max="2" width="9" style="1"/></cols><sheetData>' +
            '<row r="1"><c r="A1"><v>1</v></c><c r="C1"><v>1</v></c></row>' +
            '<row r="2" s="1" customFormat="1"><c r="A2"><v>1</v></c></row></sheetData>',
        },
      ],
      styles:
        '<fills><fill/><fill><patternFill patternType="solid"><fgColor rgb="FFFFFF00"/></patternFill></fill></fills>' +
        '<cellXfs><xf/><xf fillId="1"/></cellXfs>',
    });
    const fill = (row: number, col: number) => read.first.getStyle(row, col)?.backgroundColor;
    expect([fill(0, 0), fill(0, 1), fill(1, 0), fill(1, 1), fill(1, 2)]).toEqual([
      undefined,
      '#ffff00',
      undefined,
      '#ffff00',
      '#ffff00',
    ]);
  });
});

describe('rules read from an .xlsx file', () => {
  const values = rowsXml([
    ['<c t="inlineStr"><is><t>h</t></is></c>'],
    ...[1, 2, 3, 4].map((v) => [`<c><v>${v}</v></c>`]),
  ]);
  const read = (more: string, dxfs = '') =>
    readBook({
      sheets: [{ name: 'S', xml: values + more }],
      styles:
        '<cellXfs><xf/></cellXfs><dxfs><dxf><font><color rgb="FF9C0006"/></font>' +
        `<fill><patternFill><bgColor rgb="FFFFC7CE"/></patternFill></fill></dxf>${dxfs}</dxfs>`,
    });
  const RED = { textColor: '#9c0006', backgroundColor: '#ffc7ce' };

  it('reads conditional formats the app has the like of', async () => {
    const book = await read(
      '<conditionalFormatting sqref="A2:A5">' +
        '<cfRule type="cellIs" dxfId="0" priority="1" operator="greaterThan"><formula>2</formula></cfRule>' +
        '<cfRule type="cellIs" dxfId="0" priority="2" operator="between"><formula>1</formula><formula>3</formula></cfRule>' +
        '<cfRule type="duplicateValues" dxfId="0" priority="3"/>' +
        '<cfRule type="containsText" dxfId="0" priority="4" operator="containsText" text="x"><formula>NOT(ISERROR(SEARCH("x",A2)))</formula></cfRule>' +
        '<cfRule type="colorScale" priority="5"><colorScale><cfvo type="min"/><cfvo type="max"/><color rgb="FFFFFFFF"/><color rgb="FF63BE7B"/></colorScale></cfRule>' +
        '</conditionalFormatting>',
    );
    // The app gives the last rule of a list the last word, the file the one of the first priority.
    expect(book.first.conditionalFormats.map((f) => f.rule).reverse()).toEqual([
      { kind: 'compare', operator: 'greaterThan', value1: '2', style: RED },
      { kind: 'compare', operator: 'between', value1: '1', value2: '3', style: RED },
      { kind: 'repeat', which: 'duplicate', style: RED },
      { kind: 'text', operator: 'contains', text: 'x', style: RED },
      {
        kind: 'colorScale',
        stops: [
          { type: 'min', color: '#ffffff' },
          { type: 'max', color: '#63be7b' },
        ],
      },
    ]);
    expect(book.losses).toEqual([]);
  });

  it('reports conditional formats it has nothing for', async () => {
    const book = await read(
      '<conditionalFormatting sqref="A2:A5"><cfRule type="expression" dxfId="0" priority="1"><formula>[1]Sheet1!A2=0</formula></cfRule>' +
        '<cfRule type="iconSet" priority="2"><iconSet><cfvo type="percent" val="0"/></iconSet></cfRule></conditionalFormatting>',
    );
    expect(book.first.conditionalFormats).toEqual([]);
    expect(book.losses).toEqual(['conditionalFormat: 2 at S!A2']);
  });

  it('reads data validation', async () => {
    const book = await read(
      '<dataValidations count="4">' +
        '<dataValidation type="list" allowBlank="1" showErrorMessage="1" sqref="A2:A3"><formula1>"a,b, c"</formula1></dataValidation>' +
        '<dataValidation type="whole" operator="between" allowBlank="1" showErrorMessage="1" sqref="A4"><formula1>1</formula1><formula2>9</formula2></dataValidation>' +
        '<dataValidation type="date" operator="greaterThanOrEqual" allowBlank="1" showErrorMessage="1" sqref="A5"><formula1>46023</formula1></dataValidation>' +
        '<dataValidation type="custom" allowBlank="1" showErrorMessage="1" sqref="A2"><formula1>A2&gt;B2</formula1></dataValidation></dataValidations>',
    );
    expect(book.first.validations.map((v) => v.rule)).toEqual([
      { kind: 'list', values: ['a', 'b', 'c'] },
      { kind: 'integer', operator: 'between', value1: '1', value2: '9' },
      { kind: 'date', operator: 'greaterThanOrEqual', value1: '2026-01-01' },
      { kind: 'formula', formula: '=A2>B2' },
    ]);
    expect(book.losses).toEqual([]);
  });

  it('reads a filter with its hidden rows', async () => {
    const book = await readBook({
      sheets: [
        {
          name: 'S',
          xml:
            values
              .replace('<row r="2">', '<row r="2" hidden="1">')
              .replace('<row r="3">', '<row r="3" hidden="1">') +
            '<autoFilter ref="A1:A5"><filterColumn colId="0"><customFilters><customFilter operator="greaterThan" val="2"/></customFilters></filterColumn></autoFilter>',
        },
      ],
    });
    expect(book.first.filter).toMatchObject({
      top: 0,
      bottom: 4,
      headerRow: true,
      columns: [{ col: 0, conditions: [{ kind: 'number', op: 'numGreater', value: 2 }] }],
    });
    expect(book.losses).toEqual([]);
  });
});
