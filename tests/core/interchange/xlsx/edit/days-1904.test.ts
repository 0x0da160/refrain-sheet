// SPDX-License-Identifier: MIT
/**
 * Files that count their days from 1904, changed and saved back: a number that
 * stands for a day is 1,462 less there than in the app, and any other number
 * is the same.
 */
import { describe, expect, it } from 'vitest';
import type { CompareRule, ConditionalFormatRule } from '../../../../../src/core/workbook/conditional/rule';
import type { ChartSpec } from '../../../../../src/core/workbook/sheet/charts';
import { OpenXlsx, type SavedXlsx } from '../../../../support/xlsx-edits';
import { rowsXml, type TestBook, xlsxFile } from '../../../../support/xlsx-files';

/** Formats: 1 a day, 2 a time of day, 3 a duration, 4 a day and a time, 5 a number. */
const STYLES =
  '<numFmts count="1"><numFmt numFmtId="170" formatCode="[h]:mm"/></numFmts>' +
  '<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellXfs count="6">' +
  ['0', '14', '20', '170', '22', '2']
    .map((id) => `<xf numFmtId="${id}" fontId="0" fillId="0" borderId="0"/>`)
    .join('') +
  '</cellXfs>';
const BOOK = 'xl/workbook.xml';

const cell = (style: number, value: number, formula = ''): string =>
  `<c s="${style}">${formula && `<f>${formula}</f>`}<v>${value}</v></c>`;

/** 2026-01-05 as each of the two counts it. */
const [DAY, OWN] = [46027, 44565];

const file = (rows: string[][], more: Partial<TestBook> = {}, beside = ''): Promise<Uint8Array> =>
  xlsxFile({
    sheets: [{ name: 'S', xml: rowsXml(rows) + beside }],
    styles: STYLES,
    before: '<workbookPr date1904="1"/>',
    ...more,
  });
const open = async (...args: Parameters<typeof file>): Promise<OpenXlsx> =>
  OpenXlsx.open(await file(...args));

/** The number stored for each cell of the first worksheet, as the file has it. */
const stored = (saved: SavedXlsx): Record<string, string> =>
  Object.fromEntries(
    [...saved.cells().matchAll(/<c r="([A-Z]+\d+)"[^>]*>(?:<f[^>]*>[^<]*<\/f>)?<v>([^<]*)<\/v>/g)].map(
      ([, at, value]) => [at, value],
    ),
  );

describe('the cells of a file that counts its days from 1904', () => {
  it('are read as the same days, times and durations', async () => {
    const book = await open([
      [cell(1, OWN), cell(2, 0.25), cell(3, 1.5), cell(4, OWN + 0.5), cell(5, 40000)],
    ]);
    const { doc } = book;
    expect([0, 1, 2, 3, 4].map((col) => doc.getDisplayValue(0, col))).toEqual([
      ...['2026/1/5', '6:00', '36:00', '2026/1/5 12:00', '40000.00'],
    ]);
    // A time of day is no day, so what is computed from it is right too.
    book.type({ F1: '=B1*24', G1: '=A1+B1' });
    expect([doc.getDisplayValue(0, 5), doc.evaluateInSheet(doc.activeSheet, 0, 6)]).toEqual([
      '6',
      { type: 'number', value: DAY + 0.25 },
    ]);
  });

  it('get days as the file counts them, typed or computed', async () => {
    const book = await open([
      [cell(1, OWN), cell(1, OWN + 1, 'A1+1'), cell(5, OWN - 100), cell(2, 0.25), cell(1, 7)],
      [cell(1, OWN), cell(1, OWN), cell(4, OWN), cell(3, 1), cell(1, OWN)],
    ]);
    book.type({ A1: '2026/1/7', D1: '12:00', A2: String(DAY + 3), C2: '2026/1/5 6:00', D2: '30:00' });
    book.type({ B2: '=DATE(2026,1,9)', E2: '=A9', C1: '5' });
    const saved = await book.save();
    expect(stored(saved)).toEqual({
      ...{ A1: String(OWN + 2), B1: String(OWN + 3), C1: '5', D1: '0.5', E1: '7' },
      ...{ A2: String(OWN + 3), B2: String(OWN + 4), C2: String(OWN + 0.25), D2: '1.25', E2: '0' },
    });
    expect(saved.part(BOOK)).toContain('date1904="1"');
    const { first } = await saved.back();
    expect(first.getValue(0, 0)).toBe(String(DAY + 2));
  });

  it('are written again when their format shows the day now, or no longer does', async () => {
    const book = await open([
      [cell(1, OWN), cell(5, 44000), cell(5, 3, '1+2'), cell(1, OWN, 'A1'), cell(2, 0.5)],
    ]);
    const { state, tab, doc } = book;
    const format = (col: number, dateFormat: string | null): void => {
      const before = doc.activeSheet.getStyle(0, col);
      const kind = { kind: 'number', decimals: 0, thousands: false } as const;
      const after = { ...before, numberFormat: dateFormat === null ? kind : { ...kind, dateFormat } };
      state.pushEntry(tab, {
        label: 'x',
        ops: [{ type: 'styles', changes: [{ row: 0, col, before, after }] }],
      });
    };
    format(0, null);
    format(1, 'yyyy-mm-dd');
    format(3, null);
    format(4, 'h:mm:ss');
    const shown = [0, 1, 2, 3, 4].map((col) => doc.getDisplayValue(0, col));
    const saved = await book.save();
    expect(stored(saved)).toEqual({
      A1: String(DAY),
      B1: String(44000 - 1462),
      C1: '3',
      D1: String(DAY),
      E1: '0.5',
    });
    const back = await saved.back();
    expect([0, 1, 2, 3, 4].map((col) => back.doc.getDisplayValue(0, col))).toEqual(shown);
  });

  it('keep a day before the first one of the file as text, and say so', async () => {
    const book = await open([[cell(1, OWN), cell(1, OWN), cell(1, OWN), cell(5, 1)]]);
    book.type({ A1: '1903/12/31', B1: '1904/1/1', C1: '100', D1: '100' });
    expect(await book.losses()).toEqual(['earlyDate: 2 at S!A1']);
    const cells = (await book.save()).cells();
    expect(cells).toContain('<t>1903/12/31</t>');
    expect(cells).toContain('<t>1900/4/9</t>');
    expect(cells).toMatch(/r="B1"[^>]*><v>0<\/v>.*r="D1"[^>]*><v>100<\/v>/);
  });

  it('are not written when nothing about them changed', async () => {
    const date = '<c s="1" t="d"><v>2026-01-05</v></c>';
    const book = await open([[date, cell(1, OWN + 0.123456789), cell(1, OWN, 'A1'), cell(5, 1)]]);
    book.type({ D1: '2' });
    const before = stored(await new Promise<SavedXlsx>((done) => void book.save().then(done)));
    expect(before).toEqual({ A1: '2026-01-05', B1: String(OWN + 0.123456789), C1: String(OWN), D1: '2' });
  });
});

describe('what goes by the cells of a file that counts its days from 1904', () => {
  const days = [[cell(1, OWN)], [cell(1, OWN + 1)], [cell(1, OWN + 2)]];
  const numbers = [[cell(5, OWN)], [cell(5, OWN + 1)]];
  const rule = (inside: string, attributes: string): string =>
    `<conditionalFormatting sqref="A1:A3"><cfRule priority="1" ${attributes}>${inside}</cfRule></conditionalFormatting>`;
  const over = rule(`<formula>${OWN}</formula>`, 'type="cellIs" operator="greaterThan"');
  const scale = (type: string, value: number): string =>
    rule(
      `<colorScale><cfvo type="min"/><cfvo type="${type}" val="${value}"/><color rgb="FFFF0000"/><color rgb="FF00FF00"/></colorScale>`,
      'type="colorScale"',
    );
  const ruleOf = (book: OpenXlsx): ConditionalFormatRule => book.doc.activeSheet.conditionalFormats[0].rule;

  it('is a rule for their looks', async () => {
    expect(ruleOf(await open(days, {}, over))).toMatchObject({ value1: '2026-01-05' });
    expect(ruleOf(await open(numbers, {}, over))).toMatchObject({ value1: String(OWN) });
    expect(ruleOf(await open(days, {}, scale('num', OWN)))).toMatchObject({
      stops: [{}, { value: '2026-01-05' }],
    });
    expect(ruleOf(await open(days, {}, scale('percent', 50)))).toMatchObject({
      stops: [{}, { value: '50' }],
    });

    const written = async (own: Partial<CompareRule>): Promise<string[]> => {
      const book = await open(days);
      const rule: ConditionalFormatRule = {
        ...({ kind: 'compare', operator: 'between', value1: '2026-01-07', value2: '46028' } as const),
        ...own,
        style: { textColor: '#ff0000' },
      };
      book.state.setConditionalFormat(book.tab, { top: 0, left: 0, bottom: 2, right: 0, rule });
      const saved = await book.save();
      expect((await saved.back()).first.conditionalFormats[0].rule).toMatchObject({ value1: rule.value1 });
      return [...saved.sheet().matchAll(/<formula>([^<]*)<\/formula>/g)].map(([, text]) => text);
    };
    expect(await written({})).toEqual([String(OWN + 2), String(OWN + 1)]);
    expect(await written({ operator: 'notEqual', value2: undefined })).toEqual([String(OWN + 2)]);
    expect(await written({ operator: 'notEqual', value1: '=A2', value2: undefined })).toEqual(['A2']);
    // Earlier than any day the file can have in a cell, and still a day to compare with.
    expect(await written({ operator: 'greaterThan', value1: '1903-12-30', value2: undefined })).toEqual([
      '-2',
    ]);
    expect(await written({ numbersOnly: true, value1: '2026-01-06', value2: '46029' })).toEqual([
      `AND(ISNUMBER(A1),A1&gt;=${OWN + 1},A1&lt;=${OWN + 2})`,
    ]);
  });

  it('is a limit for what is typed into them', async () => {
    const limit = `<dataValidations count="1"><dataValidation type="date" operator="equal" sqref="A1"><formula1>${OWN}</formula1></dataValidation></dataValidations>`;
    const book = await open(days, {}, limit);
    const { state, tab, doc } = book;
    expect(doc.activeSheet.validations[0].rule).toMatchObject({ value1: '2026-01-05' });
    state.setValidation(tab, {
      ...{ top: 1, left: 0, bottom: 1, right: 0 },
      rule: { kind: 'date', operator: 'between', value1: '2026-01-06', value2: '2026-01-06 12:00' },
    });
    state.setValidation(tab, {
      ...{ top: 2, left: 0, bottom: 2, right: 0 },
      rule: { kind: 'number', operator: 'lessThan', value1: '50000' },
    });
    const saved = await book.save();
    const limits = [...saved.sheet().matchAll(/<formula\d>([^<]*)</g)].map(([, text]) => text);
    expect(limits).toEqual([String(OWN), String(OWN + 1), String(OWN + 1.5), '50000']);
  });

  it('is a filter', async () => {
    const filter = `<autoFilter ref="A1:A3"><filterColumn colId="0"><customFilters><customFilter operator="greaterThan" val="${OWN + 1}"/></customFilters></filterColumn></autoFilter>`;
    const rows = rowsXml(days).replace('<row r="2">', '<row r="2" hidden="1">');
    const book = await open([], { sheets: [{ name: 'S', xml: rows + filter }] });
    const { state, tab, doc } = book;
    const own = doc.activeSheet.filter!;
    expect(own.columns[0].conditions).toEqual([{ kind: 'number', op: 'numGreater', value: DAY + 1 }]);
    const conditions = [{ kind: 'number', op: 'numBetween', value: DAY, value2: DAY + 1 } as const];
    state.setFilter(tab, { ...own, columns: [{ ...own.columns[0], conditions }] });
    const xml = (await book.save()).sheet();
    expect(xml).toContain(`val="${OWN}"`);
    expect(xml).toContain(`val="${OWN + 1}"`);
  });

  it('is a chart: the days it keeps and the ends of its axes', async () => {
    const book = await open([
      [cell(1, OWN), cell(5, 3)],
      [cell(1, OWN + 1), cell(5, 4)],
    ]);
    const { state, tab, doc } = book;
    const sheetId = doc.activeSheet.id;
    const at = (left: number) => ({ sheetId, top: 0, left, bottom: 1, right: left });
    const chart: ChartSpec = {
      type: 'scatter',
      series: [{ categories: at(0), values: at(1) }],
      xAxis: {
        min: DAY,
        format: { kind: 'number', decimals: 0, thousands: false, dateFormat: 'yyyy-mm-dd' },
      },
    };
    const object = {
      id: 'c1',
      kind: 'chart' as const,
      row: 3,
      col: 0,
      dx: 0,
      dy: 0,
      name: 'Days',
      width: 300,
      height: 200,
      chart,
    };
    state.pushEntry(tab, {
      label: 'x',
      ops: [{ type: 'objects', before: [], after: [object] }],
    });
    const saved = await book.save();
    const part = saved.part('xl/charts/chart1.xml');
    expect(part).toMatch(/<c:chartSpace[^>]*><c:date1904 val="1"\/><c:roundedCorners/);
    expect(part).toContain(
      `<c:pt idx="0"><c:v>${OWN}</c:v></c:pt><c:pt idx="1"><c:v>${OWN + 1}</c:v></c:pt>`,
    );
    expect(part).toContain(`<c:min val="${OWN}"/>`);

    // Again, with a cell and the axis changed.
    book.type({ A2: String(DAY + 9) });
    const next = await book.save();
    expect(next.part('xl/charts/chart1.xml')).toBe(part.replace(`<c:v>${OWN + 1}<`, `<c:v>${OWN + 9}<`));
    const back = (await next.back()).first.objects[0].chart!;
    expect(back.xAxis).toMatchObject({ min: DAY });
  });
});
