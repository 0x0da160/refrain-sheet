// SPDX-License-Identifier: MIT
// Small texts and files made to cost far more to read than their size: long
// runs that a pattern tries in every split, nesting without end, and a few
// bytes that name a million cells or the same part thousands of times. Each
// one here once held the page for seconds to minutes. The limit is far above
// what reading one takes now and far below what it took, so a slow machine
// does not fail the test and the old behaviour does.
import { afterEach, beforeEach, describe, expect, it, TestRunner } from 'vitest';
import { sheetLook } from '../../src/app/state/shown-look';
import { removeLineBreaks } from '../../src/core/clean-up';
import { initCsvEngine, setCsvEngineForTesting } from '../../src/core/csv/engine';
import { yamlTree } from '../../src/core/source/data-tree';
import { parseJsonWorkbook } from '../../src/core/interchange/json-import';
import { importXlsx, type XlsxImportResult } from '../../src/core/interchange/xlsx/import';
import { MAX_QUOTE_DEPTH, parseMarkdown } from '../../src/core/markdown';
import { validateJson, validateYaml } from '../../src/core/source/validation';
import { MAX_SHEET_OBJECTS } from '../../src/core/workbook/sheet/objects';
import { imageSize, sniffImageType } from '../../src/core/workbook/sheet/images';
import { setObjects } from '../support/xlsx-drawings';
import { OpenXlsx } from '../support/xlsx-edits';
import {
  opened,
  readCellsInScript,
  REL_NS,
  relsXml,
  rowsXml,
  type TestBook,
  type TestSheet,
  xlsxFile,
} from '../support/xlsx-files';

/**
 * 4 seconds of the 5 that Vitest gives a test. `npm run test:coverage` gives a
 * test more, because counting what runs makes this code three to five times
 * slower, and the limit grows with it.
 */
const limitMs = (): number => 0.8 * TestRunner.getCurrentTest()!.timeout;

async function inTime<T>(work: () => T | Promise<T>): Promise<T> {
  const start = performance.now();
  const result = await work();
  expect(performance.now() - start).toBeLessThan(limitMs());
  return result;
}

const RUN = 80_000;
const spaces = ' '.repeat(RUN);

describe('Markdown', () => {
  const TEXTS: Record<string, string> = {
    'brackets that open no link': '['.repeat(RUN),
    'brackets before one bracket that closes': `${'['.repeat(RUN)}](`,
    'brackets between emphasis': '[*a*'.repeat(RUN / 4),
    'a table row of spaces': `a|b\n---${spaces}x`,
    'a table row of cells': `a|b\n|${'-|'.repeat(RUN)}x`,
    'a heading of spaces': `# a${spaces}\u2028x`,
    'a list item of spaces': `-${spaces}\u2028x`,
    'a fence of backticks': `${'`'.repeat(RUN)} a b`,
    'a fence and spaces': `\`\`\`${spaces}a b`,
  };
  it.each(Object.keys(TEXTS))('reads %s', async (name) => {
    expect((await inTime(() => parseMarkdown(TEXTS[name]))).length).toBeGreaterThan(0);
  });

  it('nests quotes as deep as a person would, and shows deeper ones as text', async () => {
    const [block] = await inTime(() => parseMarkdown('>'.repeat(RUN)));
    let depth = 0;
    let at = block;
    while (at.type === 'blockquote') {
      depth += 1;
      at = at.children[0];
    }
    expect(depth).toBe(MAX_QUOTE_DEPTH);
    expect(at).toEqual({
      type: 'paragraph',
      children: [{ type: 'text', text: '>'.repeat(RUN - MAX_QUOTE_DEPTH) }],
    });
  });
});

describe('YAML and JSON', () => {
  it.each(['[', '{', '- ', '? ', '[? '])('gives up on "%s" nested without end', async (opening) => {
    const text = opening.repeat(20_000);
    const problem = await inTime(() => validateYaml(text));
    expect(problem?.detail).toEqual({ kind: 'reason', reason: 'yamlTooDeep' });
    expect(await inTime(() => yamlTree(text))).toBeNull();
  });

  it('checks lists nested deeper than any real file', () => {
    expect(validateYaml(`${'['.repeat(400)}${']'.repeat(400)}`)).toBeNull();
  });

  it('checks a line with thousands of errors, and thousands of aliases', async () => {
    expect((await inTime(() => validateYaml('"a" '.repeat(RUN))))?.count).toBeGreaterThan(1);
    expect(await inTime(() => validateYaml(`- &a 1\n${'- *a\n'.repeat(RUN / 4)}`))).toBeNull();
    const unknown = await inTime(() => validateYaml('- *a\n- &a 1\n'));
    expect(unknown?.detail).toEqual({ kind: 'unknownAlias', name: 'a' });
  });

  it('checks JSON nested without end', async () => {
    expect((await inTime(() => validateJson('['.repeat(RUN))))?.detail).toMatchObject({
      reason: 'jsonUnexpectedEnd',
    });
  });

  it('refuses a table whose objects each have keys of their own', async () => {
    const objects = Array.from({ length: 20_000 }, (_, i) => ({ [`k${i}`]: 1 }));
    const bytes = new TextEncoder().encode(JSON.stringify(objects));
    expect(await inTime(() => parseJsonWorkbook(bytes))).toEqual({ ok: false, error: 'too-large' });
  });
});

describe('cell text and pictures', () => {
  it('removes a run of line breaks inside a text', async () => {
    expect(await inTime(() => removeLineBreaks(`a${'\r\n'.repeat(RUN)}b\r\n`, ' '))).toBe('a b');
  });

  it('reads the size of an SVG file of opening tags', async () => {
    const image = { type: 'image/svg+xml', bytes: new TextEncoder().encode('<svg '.repeat(RUN)) } as const;
    expect(sniffImageType(image.bytes)).toBe('image/svg+xml');
    expect(await inTime(() => imageSize(image))).toBeNull();
  });
});

describe.each(['the Rust core', 'TypeScript'])('XLSX, its cells read by %s', (reader) => {
  let restore = (): void => {};
  beforeEach(async () => {
    await initCsvEngine(); // the parts here are large enough to be compressed
    setCsvEngineForTesting('wasm');
    if (reader === 'TypeScript') {
      restore = readCellsInScript();
    }
  });
  afterEach(() => restore());

  const ONE = rowsXml([['<c><v>1</v></c>']]);
  const times = (n: number, write: (i: number) => string): string =>
    Array.from({ length: n }, (_, i) => write(i)).join('');
  const read = async (sheet: string | Partial<TestSheet>, book: Partial<TestBook> = {}) => {
    const own = typeof sheet === 'string' ? { xml: sheet } : sheet;
    const bytes = await xlsxFile({ sheets: [{ name: 'S', xml: ONE, ...own }], ...book });
    return inTime((): Promise<XlsxImportResult> => importXlsx(bytes, 'x.rsf'));
  };
  /** A drawing of `n` copies of `anchor` on the worksheet. */
  const drawn = (anchor: string, n: number, more: Record<string, string | Uint8Array> = {}) =>
    read(
      { xml: `${ONE}<drawing r:id="d"/>`, rels: [['d', 'drawing', '../drawings/d.xml']] },
      { parts: { 'xl/drawings/d.xml': `<wsDr>${anchor.repeat(n)}</wsDr>`, ...more } },
    );
  const FROM = '<from><col>0</col><row>0</row></from>';
  const TO_THE_END = '<to><col>16383</col><row>1048575</row></to>';

  it('steps over declarations without looking through the rest each time', async () => {
    const strings = `<sst>${'<!>'.repeat(400_000)}</sst>`;
    const { shown } = opened(await read(ONE, { parts: { 'xl/sharedStrings.xml': strings } }));
    expect(shown('A1')).toBe('1');
  });

  it('places thousands of shapes that span the whole worksheet, and keeps what it can hold', async () => {
    const { first, losses } = opened(
      await drawn(`<twoCellAnchor>${FROM}${TO_THE_END}<sp/></twoCellAnchor>`, 3000),
    );
    expect(first.objects).toHaveLength(MAX_SHEET_OBJECTS);
    // A figure is made up for those shown, and the others are left out.
    expect(losses).toEqual([
      `shape: ${3000 - MAX_SHEET_OBJECTS} at S`,
      `shapeDetail: ${MAX_SHEET_OBJECTS} at S!A1`,
    ]);
  });

  it('places thousands of shapes in groups and by pixels far down', async () => {
    const shape = '<sp><spPr><xfrm><off x="0" y="900000000"/><ext cx="9525" cy="9525"/></xfrm></spPr></sp>';
    const group = `<twoCellAnchor>${FROM}${TO_THE_END}<grpSp>${shape.repeat(20)}</grpSp></twoCellAnchor>`;
    expect(opened(await drawn(group, 200)).first.objects).toHaveLength(MAX_SHEET_OBJECTS);
    const absolute =
      '<absoluteAnchor><pos x="0" y="900000000"/><ext cx="9525" cy="9525"/><sp/></absoluteAnchor>';
    expect(opened(await drawn(absolute, 3000)).first.objects).toHaveLength(MAX_SHEET_OBJECTS);
  });

  it('reads a picture once however often it is shown', async () => {
    const png = new Uint8Array(8_000_000);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const picture = `<oneCellAnchor>${FROM}<ext cx="9525" cy="9525"/><pic><blipFill><blip r:embed="p"/></blipFill></pic></oneCellAnchor>`;
    const { doc, first } = opened(
      await drawn(picture, 900, {
        'xl/drawings/_rels/d.xml.rels': relsXml([['p', 'image', 'p.png']]),
        'xl/drawings/p.png': png,
      }),
    );
    expect(first.objects).toHaveLength(900);
    const ids = new Set(first.objects.map((object) => object.image!));
    expect(doc.images.entries(ids)).toHaveLength(1);
  });

  it('keeps the values of an array formula over more cells than the app can fill', async () => {
    const { first, shown, losses } = opened(
      await read(
        '<sheetData><row r="1"><c r="A1"><f t="array" ref="A1:S1048576">B1</f><v>7</v></c></row>' +
          '<row r="2"><c r="A2"><v>8</v></c></row></sheetData>',
      ),
    );
    expect([shown('A1'), shown('A2'), first.getValue(0, 0)]).toEqual(['7', '8', '7']);
    expect(losses).toEqual(['formulaDifferent: 1 at S!A1']);
  });

  it('finds the parts and links of thousands of relationships', async () => {
    const N = 30_000;
    const rels = Array.from({ length: N }, (_, i): [string, string, string, boolean] => [
      `r${i}`,
      'hyperlink',
      'https://example.com/',
      true,
    ]);
    const links = times(N, (i) => `<hyperlink ref="A1" r:id="r${N - 1 - i}"/>`);
    const { losses } = opened(await read({ xml: `${ONE}<hyperlinks>${links}</hyperlinks>`, rels }));
    // All of them are for one cell, which has one link.
    expect(losses).toEqual([`hyperlink: ${N - 1} at S!A1`]);

    const sheets = times(N, (i) => `<sheet name="S${i}" r:id="r${N - 1 - i}"/>`);
    const parts = times(
      N,
      (i) => `<Relationship Id="r${i}" Type="x/worksheet" Target="worksheets/s${i}.xml"/>`,
    );
    const missing = await read(ONE, {
      parts: {
        'xl/workbook.xml': `<workbook><sheets>${sheets}</sheets></workbook>`,
        'xl/_rels/workbook.xml.rels': `<Relationships>${parts}</Relationships>`,
      },
    });
    expect(missing).toEqual({ ok: false, error: 'corrupt-entry' });
  });

  it('refuses a file whose worksheets are all one part', async () => {
    const sheet = '<Relationship Id="r" Type="x/worksheet" Target="worksheets/sheet1.xml"/>';
    const result = await read(
      rowsXml(Array.from({ length: 5000 }, () => Array<string>(10).fill('<c><v>1</v></c>'))),
      {
        parts: {
          'xl/workbook.xml': `<workbook><sheets>${'<sheet name="S" r:id="r"/>'.repeat(255)}</sheets></workbook>`,
          'xl/_rels/workbook.xml.rels': `<Relationships>${sheet}</Relationships>`,
        },
      },
    );
    expect(result).toEqual({ ok: false, error: 'corrupt-entry' });
  });

  it('does not go through a million blank cells for each of many rules', async () => {
    const far = `<sheetData><row r="1000000"><c r="A1000000"><v>1</v></c></row></sheetData>`;
    const lists = times(
      5000,
      () => '<dataValidation type="list" sqref="A1"><formula1>$B$1:$B$999999</formula1></dataValidation>',
    );
    const rules = times(
      3000,
      () =>
        '<conditionalFormatting sqref="A1:A999999"><cfRule type="cellIs" dxfId="0" operator="lessThan">' +
        '<formula>-1</formula></cfRule></conditionalFormatting>',
    );
    const styles =
      '<dxfs><dxf><fill><patternFill><bgColor rgb="FFFF0000"/></patternFill></fill></dxf></dxfs>';
    const { losses } = opened(
      await read(`${far}${rules}<dataValidations>${lists}</dataValidations>`, { styles }),
    );
    expect(losses).toEqual(['conditionalFormat: 2000 at S!A1', 'validation: 4000 at S!A1']);
  });

  it('writes out names that stand for names once, and not without end', async () => {
    const names = times(
      8,
      (i) => `<definedName name="n_${i}">${`n_${i + 1}+`.repeat(300)}n_${i + 1}</definedName>`,
    );
    const after = `<definedNames>${names}<definedName name="n_8">1</definedName></definedNames>`;
    const cells = rowsXml(
      Array.from({ length: 300 }, () => ['<c><f>n_0</f><v>5</v></c>', '<c><f>n_7</f><v>301</v></c>']),
    );
    const { shown, losses } = opened(await read(cells, { after }));
    expect([shown('A1'), shown('B1')]).toEqual(['5', '301']);
    expect(losses).toContainEqual(expect.stringMatching(/^formulaUnsupported: 300 /));
  });

  it('draws tables over a million rows with thousands of them hidden', async () => {
    const COLUMNS = 15;
    const hidden = times(20_000, (i) => `<row r="${2 * i + 2}" hidden="1"/>`);
    const cells = `<sheetData>${hidden}<row r="1000000"><c r="A1000000"><v>1</v></c></row></sheetData>`;
    const parts = Object.fromEntries(
      Array.from({ length: COLUMNS }, (_, i) => {
        const col = String.fromCharCode(65 + i);
        const table = `<table id="${i + 1}" displayName="T${i}" ref="${col}1:${col}1000000"><tableStyleInfo name="TableStyleMedium2" showRowStripes="1"/></table>`;
        return [`xl/tables/t${i}.xml`, table];
      }),
    );
    const rels = Object.keys(parts).map((_, i): [string, string, string] => [
      `t${i}`,
      'table',
      `../tables/t${i}.xml`,
    ]);
    const { doc, first } = opened(await read({ xml: cells, rels }, { parts }));
    expect(first.tables).toHaveLength(COLUMNS);
    const look = await inTime(() => {
      const cell = sheetLook(doc, first);
      return Array.from({ length: COLUMNS }, (_, col) => cell(999_999, col));
    });
    expect(look.every((style) => style?.borderBottom !== undefined)).toBe(true);
  });

  it('reads a format once however many parts of a look have it', async () => {
    const N = 30_000;
    const styles =
      `<dxfs><dxf><border>${'<top style="thin"/>'.repeat(N)}</border></dxf></dxfs>` +
      `<tableStyles><tableStyle name="Own">${'<tableStyleElement type="headerRow" dxfId="0"/>'.repeat(N)}</tableStyle></tableStyles>`;
    const table = '<table id="1" displayName="T" ref="A1:B2"><tableStyleInfo name="Own"/></table>';
    const { first } = opened(
      await read(
        { rels: [['t', 'table', '../tables/t.xml']] },
        { styles, parts: { 'xl/tables/t.xml': table } },
      ),
    );
    expect(first.tables[0].look).toHaveProperty('header');
  });

  it('works out the fonts inside one long text once for all the cells that hold it', async () => {
    const run = '<r><rPr><b/></rPr><t>a</t></r>';
    const strings = `<si>${run.repeat(9000)}</si>`;
    const cells = rowsXml(Array.from({ length: 5000 }, () => ['<c t="s"><v>0</v></c>']));
    const { first } = opened(await read(cells, { strings }));
    expect(first.getStyle(4999, 0)?.runs).toHaveLength(9000);
  });

  it('saves a rule and a comment into a worksheet with tens of thousands of them', async () => {
    const COUNT = 30_000;
    const list = (make: (n: number) => string): string =>
      Array.from({ length: COUNT }, (_, i) => make(i + 1)).join('');
    const xml =
      rowsXml([['<c><v>1</v></c>', '<c><v>2</v></c>']]) +
      list(
        (n) =>
          `<conditionalFormatting sqref="A1"><cfRule type="cellIs" dxfId="0" priority="${n}" operator="equal"><formula>${n}</formula></cfRule></conditionalFormatting>`,
      ) +
      `<dataValidations count="${COUNT}">${list((n) => `<dataValidation type="whole" sqref="B${n}"><formula1>1</formula1><formula2>2</formula2></dataValidation>`)}</dataValidations>` +
      '<legacyDrawing r:id="rId2"/>';
    const notes = list((n) => `<comment ref="C${n}" authorId="0"><text><t>n</t></text></comment>`);
    const book = await inTime(async () =>
      OpenXlsx.open(
        await xlsxFile({
          sheets: [
            {
              name: 'S',
              xml,
              rels: [
                ['rId1', 'comments', '../comments1.xml'],
                ['rId2', 'vmlDrawing', '../drawings/vmlDrawing1.vml'],
              ],
            },
          ],
          styles: '<dxfs count="1"><dxf><font><color rgb="FF9C0006"/></font></dxf></dxfs>',
          parts: {
            'xl/comments1.xml': `<comments><authors><author>x</author></authors><commentList>${notes}</commentList></comments>`,
            'xl/drawings/vmlDrawing1.vml': `<xml>${'<o:idmap '.repeat(COUNT)}${'<v:shape >'.repeat(3 * COUNT)}</xml>`,
          },
        }),
      ),
    );
    const { state, tab, doc } = book;
    const area = { top: 0, left: 0, bottom: 0, right: 0 };
    state.setValidation(tab, { ...area, rule: { kind: 'number', operator: 'greaterThan', value1: '1' } });
    state.setConditionalFormat(tab, {
      ...area,
      rule: { kind: 'repeat', which: 'duplicate', style: { textColor: '#ff0000' } },
    });
    const changes = [{ row: 0, col: 0, before: doc.getComment(0, 0), after: 'new' }];
    state.pushEntry(tab, { label: 'x', ops: [{ type: 'comments', changes }] });
    const file = await inTime(() => book.save());
    expect(file.sheet()).toContain('type="duplicateValues"');
    expect(file.part('xl/comments1.xml')).toContain('new');
  });

  it('saves an object and a cell into a file with thousands of shapes and charts', async () => {
    const at = '<from><col>3</col><row>3</row></from><ext cx="952500" cy="952500"/>';
    const nested = '<grpSp>'.repeat(200) + '<sp/>'.repeat(20_000) + '</grpSp>'.repeat(200);
    const chart = `<oneCellAnchor>${at}<graphicFrame><graphic><graphicData><chart r:id="c"/></graphicData></graphic></graphicFrame></oneCellAnchor>`;
    const anchors = [
      `<oneCellAnchor>${at}<sp><nvSpPr><cNvPr id="2" name="Old"/></nvSpPr></sp></oneCellAnchor>`,
      `<oneCellAnchor>${at}${nested}</oneCellAnchor>`,
      `<oneCellAnchor>${at}<unknown/></oneCellAnchor>`.repeat(30_000),
      chart.repeat(500),
    ];
    const points = times(900, (i) => `<pt idx="${i}"><v>1</v></pt>`);
    const values = `<numRef><f>S!$A$1:$A$900</f><numCache><ptCount val="900"/>${points}</numCache></numRef>`;
    const series = `<ser><val>${values}</val></ser>`.repeat(200);
    const book = await inTime(async () =>
      OpenXlsx.open(
        await xlsxFile({
          sheets: [
            {
              name: 'S',
              xml: `${rowsXml(Array.from({ length: 900 }, () => ['<c><v>1</v></c>']))}<drawing r:id="d"/>`,
              rels: [['d', 'drawing', '../drawings/d.xml']],
            },
          ],
          parts: {
            'xl/drawings/d.xml': `<wsDr xmlns:r="${REL_NS}">${anchors.join('')}</wsDr>`,
            'xl/drawings/_rels/d.xml.rels': relsXml([['c', 'chart', 'c.xml']]),
            'xl/drawings/c.xml': `<chartSpace><chart><plotArea><barChart>${series}</barChart></plotArea></chart></chartSpace>`,
          },
        }),
      ),
    );
    book.type({ A5: '7' });
    setObjects(book, ([first, ...others]) => [{ ...first, name: 'New', dx: 9 }, ...others]);
    const file = await inTime(() => book.save());
    expect(file.part('xl/drawings/d.xml').includes('name="New"')).toBe(true);
    expect(file.part('xl/drawings/c.xml').includes('<pt idx="4"><v>7</v></pt>')).toBe(true);
  });

  it('saves a cell that hundreds of charts show', async () => {
    const at = '<from><col>3</col><row>3</row></from><ext cx="952500" cy="952500"/>';
    const chart = (i: number): string =>
      `<oneCellAnchor>${at}<graphicFrame><graphic><graphicData><chart r:id="c${i}"/></graphicData></graphic></graphicFrame></oneCellAnchor>`;
    const cols = ['A', 'B', 'C'];
    const points = times(300, (i) => `<pt idx="${i}"><v>1</v></pt>`);
    const cache = `<numCache><ptCount val="300"/>${points}</numCache>`;
    const series = cols.map(
      (col) => `<ser><val><numRef><f>S!$${col}$1:$${col}$300</f>${cache}</numRef></val></ser>`,
    );
    const part = `<chartSpace><chart><plotArea><barChart>${series.join('')}</barChart></plotArea></chart></chartSpace>`;
    const all = Array.from({ length: 300 }, (_, i) => i);
    const cells = Array.from({ length: 300 }, () => cols.map(() => '<c><v>1</v></c>'));
    const book = await inTime(async () =>
      OpenXlsx.open(
        await xlsxFile({
          sheets: [
            {
              name: 'S',
              xml: `${rowsXml(cells)}<drawing r:id="d"/>`,
              rels: [['d', 'drawing', '../drawings/d.xml']],
            },
          ],
          parts: {
            'xl/drawings/d.xml': `<wsDr xmlns:r="${REL_NS}">${all.map(chart).join('')}</wsDr>`,
            'xl/drawings/_rels/d.xml.rels': relsXml(all.map((i) => [`c${i}`, 'chart', `c${i}.xml`])),
            ...Object.fromEntries(all.map((i) => [`xl/drawings/c${i}.xml`, part])),
          },
        }),
      ),
    );
    expect(book.doc.objects).toHaveLength(300);
    book.type({ A5: '7' });
    const file = await inTime(() => book.save());
    const typed = part.replace('<pt idx="4"><v>1<', '<pt idx="4"><v>7<');
    expect(file.part('xl/drawings/c299.xml') === typed).toBe(true);
  });
});
