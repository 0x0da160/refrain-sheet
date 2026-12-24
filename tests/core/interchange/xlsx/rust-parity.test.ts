// SPDX-License-Identifier: MIT
/**
 * The Rust core and TypeScript read and write the same `.xlsx` cells. The
 * other tests check that both do so rightly; these put cells of every kind
 * side by side, more than a chunk of them, and compare the two.
 */
import { describe, expect, it } from 'vitest';
import {
  buildXlsxExport,
  exportWorkbook,
  type XlsxExportOptions,
} from '../../../../src/core/interchange/xlsx/export';
import type { CellStyle } from '../../../../src/core/workbook/cell/style';
import { RsfDocument } from '../../../../src/core/rsf/document';
import { FINER_LOOKS } from '../../../support/finer-looks';
import { exportBothWays, importBothWays, readBook, rowsXml } from '../../../support/xlsx-files';

/** The same numbers from 0 up to 1 every time (mulberry32). */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A number of any size, with few digits or all of them. */
function anyNumber(next: () => number): number {
  const value = (next() - 0.5) * 10 ** Math.floor(next() * 40 - 15);
  return next() < 0.5 ? value : Number(value.toPrecision(1 + Math.floor(next() * 16)));
}

const NUMBERS =
  '0|-0|+5|5.|.5|1.50|007|1e3|1E-7|-1.5e+300|1e999|0x1F|0b101|0o17|0X1ffffffffffffffffffff|-0x1|1_000|1,000|' +
  'Infinity|NaN| 12 |\u300012|12\ufeff|12\u00a0|0.1234567890123456|123456789012345678901|0.30000000000000004|' +
  '9007199254740993';

const WORDS =
  "=|= |'5|TRUE|#N/A| |  two  spaces|tab\there|two\nlines|cr\rlf\r\n|\u3000全角|" +
  '<a href="x">&amp;</a>|_x000D_|_x00zz_|_|\u0000\u000b\u001f|\ufffe\uffff|\ud83d|\ude00x|x\ud83d|' +
  '😀😀|𠮷野家|ｶﾅ|한국어|é|Ω';

const TYPED = [
  ...NUMBERS.split('|'),
  ...WORDS.split('|'),
  '長い文'.repeat(70),
  'x'.repeat(181),
  'a\n'.repeat(40),
  '1'.repeat(400),
];

const LOOKS: Array<CellStyle | null> = [
  null,
  { bold: true },
  { fontSize: 8 },
  { fontSize: 20, fontFamily: 'Meiryo' },
  { numberFormat: { kind: 'number', decimals: 2, thousands: true } },
  { numberFormat: { kind: 'percent', decimals: 0, thousands: false }, fontSize: 14 },
  { numberFormat: { kind: 'currency', decimals: 0, thousands: true, currencySymbol: '¥' } },
  { numberFormat: { kind: 'number', decimals: 0, thousands: false, dateFormat: 'yyyy/mm/dd' } },
  { numberFormat: { kind: 'number', decimals: 0, thousands: false, dateFormat: 'dddd' }, italic: true },
  { wrap: true },
  { wrap: true, fontSize: 16, indent: 2 },
  { wrap: false },
  { rotation: 60, script: 'super' },
  { rotation: 'stacked' },
  ...FINER_LOOKS,
];

const FORMULAS = [
  (r: number) => `=A${r}*2`,
  (r: number) => `=$A$1&" <"&A${r}&">"`,
  (r: number) => `=IF(ISNUMBER(A${r}),A${r}>0,"")`,
  (r: number) => `=SUM(A${r}:B${r + 3})/'It''s 2'!A${r}`,
  (r: number) => `=XLOOKUP(A${r},A:A,A:A,"なし")`,
  (r: number) => (r % 97 === 0 ? `=A${r}+1` : `=A${r}+10+${r}:${r}`),
  (r: number) => `=UNKNOWN(A${r})`,
  (r: number) => `="${String(r).padStart(5, '0')}"`,
  (r: number) => (r % 5 === 0 ? 'plain' : `=DATE(2026,1,A${r})&""`),
  (r: number) => `=IFS(A${r}>0,1/0,TRUE,"2026/12/0${(r % 9) + 1}")`,
];

/** A workbook of `rows` rows with typed values, formulas and looks of every kind. */
function everything(rows: number, seed: number): RsfDocument {
  const next = random(seed);
  const cells = Array.from({ length: rows }, (_, r) => [
    next() < 0.5 ? String(anyNumber(next)) : TYPED[Math.floor(next() * TYPED.length)],
    next() < 0.3 ? '' : TYPED[Math.floor(next() * TYPED.length)],
    ...FORMULAS.map((formula) => (next() < 0.02 ? '' : formula(r + 1))),
  ]);
  cells[3][1] = 'ab';
  const doc = RsfDocument.fromSheetValues(
    'book.rsf',
    [
      { name: 'Data', rows: cells, columnCount: 2 + FORMULAS.length },
      { name: "It's 2", rows: TYPED.map((text) => [text, text]), columnCount: 2 },
    ],
    'ja',
  );
  const [first] = doc.sheets;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < first.columnCount; c++) {
      // Whole columns look alike in places, and every cell is different in others.
      first.setStyle(r, c, LOOKS[Math.floor(r / 40) % 2 === 0 ? c % 9 : Math.floor(next() * LOOKS.length)]);
    }
  }
  first.setStyle(3, 1, { runs: [{ text: 'a' }, { text: 'b', bold: true }] });
  first.rowHeights = new Map([
    [2, 40],
    [5, 21.3],
  ]);
  return doc;
}

const options = (wrap: boolean, values: boolean): XlsxExportOptions => ({
  font: 'Arial',
  values,
  look: () => ({ wrap, gridlines: true, font: null, colWidths: [60, 104, 200] }),
});

describe('an exported file', () => {
  for (const [wrap, values] of [
    [false, false],
    [true, false],
    [false, true],
  ]) {
    it(`is the same from both, and reads the same (wrap: ${wrap}, values: ${values})`, async () => {
      const doc = everything(700, wrap ? 1 : 2);
      const made = await exportBothWays(() => exportWorkbook(doc, options(wrap, values)));
      expect((await importBothWays(made!.bytes)).ok).toBe(true);
    });
  }

  it('is the same from a table of text', async () => {
    const next = random(3);
    const rows = Array.from({ length: 3000 }, (_, r) => [
      String(r),
      String(anyNumber(next)),
      TYPED[r % TYPED.length],
      ...(r % 3 === 0 ? ['x'.repeat(40_000)].slice(r === 0 ? 0 : 1) : ['']),
    ]);
    for (const wrap of [false, true]) {
      const made = await exportBothWays(() => buildXlsxExport([{ name: 'T', rows }], { wrap }));
      expect(made!.losses.map(({ kind, count }) => [kind, count])).toEqual([['longText', 1]]);
    }
  });
});

describe('an imported file', () => {
  it('spells numbers as JavaScript does', async () => {
    const next = random(4);
    const values = Array.from({ length: 6000 }, () => anyNumber(next));
    const spell = [
      String,
      (n: number) => n.toExponential(),
      (n: number) => n.toPrecision(17),
      (n: number) => `${n}0`,
    ];
    const xml = rowsXml(values.map((value, i) => [`<c><v>${spell[i % spell.length](value)}</v></c>`]));
    const { first } = await readBook({ sheets: [{ name: 'S', xml }] });
    expect(first.getValue(0, 0)).toBe(String(values[0]));
  });

  it('is the same however its cells are written', async () => {
    const next = random(5);
    const pick = (list: readonly string[]): string => list[Math.floor(next() * list.length)];
    const cells = [
      '<c/>',
      '<c s="1"/>',
      '<c><v/></c>',
      '<c><v>5</v></c>',
      '<c t="n" s="1"><v> 5 </v></c>',
      '<c t="s"><v>0</v></c>',
      '<c t="s"><v>1</v></c>',
      '<c t="s" s="2"><v>2</v></c>',
      '<c t="b"><v>1</v></c>',
      '<c t="e"><v>#REF!</v></c>',
      '<c t="str"><v>a&amp;b</v></c>',
      '<c t="inlineStr"><is><t xml:space="preserve"> in&#x20;line </t></is></c>',
      '<c t="d"><v>2026-12-22</v></c>',
      '<c><f>A1+1</f><v>2</v></c>',
      '<c><f>A1&amp;"x"</f></c>',
      '<c t="str"><f>"a"</f><v>a</v></c>',
      '<c><!-- note --><v>7</v></c>',
      '<c><v><![CDATA[8]]></v></c>',
      '<c cm="1" foo:bar="x"><v>9</v></c>',
      '<c r="A1" t="s" t="b" s="1" s="2"><v>1</v></c>',
      '<c><f t="normal" t="shared" si="0">A1+2</f><v>3</v></c>',
      '<c><v>1</v><extLst><ext><v>2</v></ext></extLst></c>',
    ];
    const rows = Array.from({ length: 2500 }, (_, r) => [
      ...Array.from({ length: 6 }, () => pick(cells)),
      `<c><f>A${r + 1}*2+$B$1</f><v>${r}</v></c>`,
      r === 0
        ? '<c><f t="shared" ref="H1:H2500" si="0">_xlfn.ARABIC(A1)</f><v>1</v></c>'
        : '<c><f t="shared" si="0"/><v>1</v></c>',
    ]);
    const { doc } = await readBook({
      sheets: [{ name: 'S', xml: rowsXml(rows) }],
      strings:
        '<si><t>text</t></si><si><r><t>two </t></r><r><rPr><b/></rPr><t>parts</t></r></si><si><t>007</t></si>',
      styles:
        '<numFmts count="1"><numFmt numFmtId="170" formatCode="yyyy/mm/dd"/></numFmts><fonts count="1"><font/></fonts>' +
        '<cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="170"/><xf numFmtId="4"/></cellXfs>',
    });
    expect(doc.sheets[0].rowCount).toBe(2500);
  });
});
