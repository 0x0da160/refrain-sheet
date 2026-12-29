// SPDX-License-Identifier: MIT
/**
 * Frozen `.rsf` compatibility corpus.
 *
 * Every other RSF test builds its bytes with the *current* encoder, so an
 * encoder and decoder that drift together still pass. These fixtures are
 * committed bytes (tests/fixtures/rsf/), checked two ways:
 *
 *  1. **Decode (the compatibility guarantee).** The committed bytes of every
 *     document version (`v1/`, `v2/`, …) must still decode to the input they
 *     were written from. A fixture is never rewritten: a file saved by a
 *     release must open in every later release that reads its version.
 *  2. **Encode (output stability).** Encoding the same input must still
 *     reproduce the fixture of the versions this release writes (`v2/` and later)
 *     byte-for-byte — for the compressed fixtures this also pins the embedded
 *     WASM codec's output (src/generated/). An intentional output change fails
 *     here: keep the old fixture (its decode check stays), mark its `encodes`
 *     as `false`, and add a new fixture.
 *
 * The files directly in tests/fixtures/rsf/ are the binary format releases
 * up to 0.8.x wrote. That format is no longer read (#602); they stay, never
 * edited, to prove such a file is refused with `legacy-format` rather than
 * misread.
 *
 * To add a fixture, add a case below and run
 * `RSF_FIXTURES_WRITE=1 npx vitest run tests/core/rsf/fixtures.test.ts`, which
 * writes only fixture files that do not exist yet — never an existing one.
 * See knowledge/formats/rsf/compatibility.md.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname } from 'path';
import { fileURLToPath } from 'url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { initCsvEngine, setCsvEngineForTesting, type CsvEngineName } from '../../../src/core/csv/engine';
import {
  decodeRsfWorkbook,
  encodeRsfWorkbook,
  type RsfWorkbookData,
  type RsfWorksheetData,
} from '../../../src/core/rsf/codec';
import { stylesOf, versionOf, versionsOf } from '../../support/rsf-data';
import type { CellStyle } from '../../../src/core/workbook/cell/style';
import type { ValidationRule } from '../../../src/core/workbook/validation/rule';
import type { ChartSpec } from '../../../src/core/workbook/sheet/charts';
import type { SheetObject } from '../../../src/core/workbook/sheet/objects';

/** A GIF of one red pixel, and a BMP of one red pixel. */
const FIXTURE_GIF = new Uint8Array([
  ...[0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0, 0x80, 0, 0, 0xff, 0, 0, 0, 0, 0],
  ...[0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0, 0x3b],
]);
const FIXTURE_BMP = new Uint8Array([
  ...[0x42, 0x4d, 58, 0, 0, 0, 0, 0, 0, 0, 54, 0, 0, 0, 40, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 24, 0],
  ...[0, 0, 0, 0, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0],
]);
/** A 2 × 1 PNG (a red and a blue pixel). */
const FIXTURE_PNG = new Uint8Array([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 2, 0, 0, 0, 1, 8, 2, 0, 0, 0, 123,
  64, 232, 221, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 207, 0, 4, 255, 1, 7, 0, 1, 255, 226, 35, 158,
  89, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
]);

const LEGACY_DIR = new URL('../../fixtures/rsf/', import.meta.url);
const WRITE_MISSING = import.meta.env.RSF_FIXTURES_WRITE === '1';

/** Charts with what came to them with those of .xlsx files. */
const CHART_LOOKS: ChartSpec[] = [
  {
    type: 'line',
    data: {
      categories: ['2026-01', '2026-02', ''],
      series: [
        { name: 'Sales', values: [10, 1000, null] },
        { name: 'Plan', values: [20, 900, 5] },
      ],
      dates: [46023, 46054, null],
      dateFormat: { kind: 'number', decimals: 0, thousands: false, dateFormat: 'yyyy-mm' },
    },
    dataLabels: true,
    labels: { place: 'below' },
    blanks: 'span',
    legendAlways: true,
    unlisted: [1, 2],
    xAxis: { dates: true, lines: true },
    yAxis: { minorLines: true, log: 10, unit: 1000 },
    links: { highLow: true, upDown: true, up: '#00ff00', down: '#ff0000', drop: true },
    trends: [
      [
        { kind: 'polynomial', order: 3, forward: 1.5, start: 0, equation: true, fit: true },
        { kind: 'average', period: 2, name: 'Mean', color: '#123456', dash: 'dot', width: 2.25 },
      ],
    ],
    errors: [
      null,
      [
        {
          side: 'plus',
          kind: 'own',
          plus: { sheetId: 's1', top: 1, left: 0, bottom: 2, right: 0 },
          minus: [1, 2.5],
          noCaps: true,
          color: '#7f7f7f',
        },
      ],
    ],
    points: [[{ at: 1, color: '#ff0000', label: 'Record' }], [{ at: 0, label: false }]],
    card: {
      fill: 'none',
      line: '#7f7f7f',
      plot: '#eeeeee',
      ink: '#102030',
      text: 10.5,
      heading: 18,
    },
  },
  {
    type: 'bubble',
    data: {
      categories: ['1', '2'],
      series: [{ name: null, values: [3, 4], x: [1, 2], sizes: [10, null] }],
    },
    errors: [[{ along: 'x', kind: 'percent', amount: 5 }]],
    bubbles: { scale: 50, byWidth: true },
    clear: 40,
  },
  {
    type: 'radar',
    source: { sheetId: 's1', top: 0, left: 0, bottom: 2, right: 0 },
    filled: true,
    unpainted: [0],
  },
  {
    type: 'bar',
    source: { sheetId: 's1', top: 0, left: 0, bottom: 2, right: 0 },
    varied: true,
    depth: true,
    bars: { gap: 50, overlap: -20 },
  },
  {
    type: 'doughnut',
    source: { sheetId: 's1', top: 0, left: 0, bottom: 2, right: 0 },
    slices: { start: 90, hole: 70, apart: [0, 25] },
  },
];

const grid: RsfWorksheetData = {
  id: 's1',
  name: 'Sheet1',
  rowCount: 4,
  columnCount: 3,
  cells: [
    [0, 0, 'id'],
    [0, 1, 'name'],
    [1, 0, '1'],
    [1, 1, 'multi\nline — ünïcödé 日本語'],
    [2, 2, '=SUM(A2:A3)'],
    [3, 0, '"quoted", comma'],
  ],
};

const SHAPES: ReadonlyArray<Partial<SheetObject>> = [
  { shape: 'cloud' },
  { shape: 'rightArrow', handles: [60_000, 25_000], flipH: true },
  {
    outline: [
      { d: 'M0 0L1 0.25C1 0.5 0.5 1 0 1Z', fill: 'lighten' },
      { d: 'M0 0L1 1', fill: 'none', stroke: false },
    ],
    flipV: true,
  },
  {
    fill: '#ff0000',
    fillGradient: {
      angle: 45,
      stops: [
        { at: 0, color: '#ff0000' },
        { at: 0.5, color: '#ffff00' },
        { at: 1, color: '#0000ff' },
      ],
    },
    dash: 'dash',
  },
  {
    kind: 'ellipse',
    fill: '#ffffff',
    fillGradient: {
      center: { x: 0.5, y: 0.25 },
      stops: [
        { at: 0, color: '#ffffff' },
        { at: 1, color: '#336699' },
      ],
    },
  },
  { kind: 'line', shape: 'curvedConnector3', dash: 'dashDot' },
  { kind: 'arrow', shape: 'bentConnector3', handles: [20_000], startHead: 'oval', endHead: 'none' },
  { kind: 'arrow', dash: 'dot', startHead: 'triangle', endHead: 'stealth' },
  {
    kind: 'text',
    text: 'down',
    fontFamily: 'Yu Gothic',
    underline: true,
    strike: true,
    textDirection: 'vertical',
  },
  {
    text: 'E = mc2\nand more',
    runs: [
      { text: 'E = mc', bold: true, textColor: '#cc0000' },
      { text: '2', script: 'super' },
      { text: '\nand more', fontSize: 9, underline: true, doubleUnderline: true },
    ],
    noWrap: true,
    textInsets: [0, 1.5, 0, 20],
  },
];

/** A larger, repetitive sheet so the compressed fixture actually compresses. */
const bulk: RsfWorksheetData = {
  id: 'bulk',
  name: 'Bulk',
  rowCount: 200,
  columnCount: 4,
  cells: Array.from({ length: 200 }, (_, r) =>
    Array.from({ length: 4 }, (_, c): [number, number, string] => [
      r,
      c,
      `row ${r} col ${c} ${'x'.repeat(c)}`,
    ]),
  ).flat(),
};

interface FixtureCase {
  file: string;
  data: RsfWorkbookData;
  /** The engine the fixture is written with: `wasm` compresses, `js` writes Raw blocks. */
  engine: CsvEngineName;
  /** False once the encoder intentionally stops producing these bytes. */
  encodes: boolean;
}

const prettyCases: FixtureCase[] = [
  {
    file: 'features.rsf',
    engine: 'wasm',
    encodes: false, // pretty-printed, full-copy history: what releases before compact JSON wrote
    data: {
      delimiter: ';',
      appName: 'Refrain Sheet',
      appVersion: '0.9.0',
      docId: 'doc-1',
      createdAt: 1_758_585_600_000,
      updatedAt: 1_758_589_200_000,
      timezone: 'Asia/Tokyo',
      displayLanguage: 'ja',
      activeSheetId: 's1',
      sheets: [
        {
          ...grid,
          locked: true,
          display: { zoom: 125, colWidths: [[1, 240]], wrap: true },
          filter: {
            top: 0,
            left: 0,
            bottom: 3,
            right: 2,
            headerRow: true,
            columns: [
              {
                col: 0,
                join: 'or',
                conditions: [
                  { kind: 'text', op: 'contains', value: 'a' },
                  { kind: 'number', op: 'numBetween', value: 1, value2: 9 },
                ],
                values: ['1'],
              },
            ],
          },
          styles: stylesOf([
            [1, 1, { bold: true, italic: true, textColor: '#c0392b', backgroundColor: '#fdf2e9' }],
            [1, 0, { numberFormat: { kind: 'currency', decimals: 2, thousands: true, currencySymbol: '¥' } }],
            [2, 2, { borderTop: '#000000', borderTopStyle: 'dashed', borderTopWidth: 'thick' }],
          ]),
          comments: [[1, 1, 'a note — ünïcödé']],
        },
      ],
    },
  },
  {
    file: 'source-sheets.rsf',
    engine: 'wasm',
    encodes: false, // pretty-printed, full-copy history: what releases before compact JSON wrote
    data: {
      delimiter: ',',
      autoFormatSource: true,
      activeSheetId: 'md',
      sheets: [
        {
          id: 'md',
          name: 'Notes',
          kind: 'markdown',
          rowCount: 1,
          columnCount: 1,
          cells: [[0, 0, '# Title\n\nBody']],
        },
        { id: 'js', name: 'Data', kind: 'json', rowCount: 1, columnCount: 1, cells: [[0, 0, '{"a":[1,2]}']] },
        {
          id: 'ym',
          name: 'Config',
          kind: 'yaml',
          rowCount: 1,
          columnCount: 1,
          cells: [[0, 0, 'a: 1\nb: [2, 3]\n']],
        },
        {
          id: 'tx',
          name: 'Plain',
          kind: 'text',
          rowCount: 1,
          columnCount: 1,
          cells: [[0, 0, 'line one\nline two']],
        },
      ],
    },
  },
  {
    file: 'history.rsf',
    engine: 'wasm',
    encodes: false, // pretty-printed, full-copy history: what releases before compact JSON wrote
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [grid],
      historyMaxOverride: 7,
      history: [
        versionOf(1_758_585_600_000, {
          delimiter: ',',
          activeSheetId: 's1',
          sheets: [{ ...grid, cells: [[0, 0, 'old']] }],
        }),
      ],
    },
  },
  {
    file: 'bulk-zstd.rsf',
    engine: 'wasm',
    encodes: false, // pretty-printed, full-copy history: what releases before compact JSON wrote
    data: { delimiter: ',', activeSheetId: 'bulk', sheets: [bulk] },
  },
  {
    // What the JavaScript fallback writes: a Zstandard frame of Raw blocks.
    file: 'raw-blocks.rsf',
    engine: 'js',
    encodes: false, // pretty-printed, full-copy history: what releases before compact JSON wrote
    data: { delimiter: ',', activeSheetId: 's1', sheets: [grid] },
  },
];

/** A version history of several saves, stored as deltas. */
const historyDeltas: RsfWorkbookData = {
  delimiter: ',',
  activeSheetId: 's1',
  sheets: [
    { ...grid, cells: [...grid.cells, [3, 2, 'third save']] },
    { ...bulk, rowCount: 201 },
  ],
  history: [
    versionOf(1_758_585_600_000, { delimiter: ',', activeSheetId: 's1', sheets: [grid] }),
    versionOf(1_758_589_200_000, { delimiter: ',', activeSheetId: 's1', sheets: [grid, bulk] }),
    versionOf(1_758_592_800_000, {
      delimiter: ',',
      activeSheetId: 's1',
      timezone: 'Asia/Tokyo',
      sheets: [{ ...grid, cells: [...grid.cells, [3, 2, 'third save']] }, bulk],
    }),
  ],
};

/**
 * Compact JSON with history stored as deltas, as this release writes: the
 * same inputs as the pretty-printed fixtures, plus a longer history.
 */
const writtenCases: FixtureCase[] = [
  ...prettyCases,
  ...prettyCases.map((c) => ({ ...c, file: c.file.replace('.rsf', '-compact.rsf'), encodes: true })),
  { file: 'history-deltas.rsf', engine: 'wasm', encodes: true, data: historyDeltas },
  {
    // Worksheet tab colors (`tabColor`), added after the compact fixtures.
    file: 'tab-color.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        { ...grid, tabColor: '#287ccf' },
        { id: 's2', name: 'Sheet2', rowCount: 1, columnCount: 1, cells: [] },
      ],
    },
  },
  {
    // Nested sheet folders (`folders`, a worksheet's `folder`).
    file: 'sheet-folders.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      folders: [
        { id: 'f1', name: 'Sales' },
        { id: 'f2', name: '2026', parentId: 'f1' },
      ],
      sheets: [
        { ...grid, folderId: 'f2' },
        { id: 's2', name: 'Sheet2', rowCount: 1, columnCount: 1, cells: [], folderId: 'f1' },
        { id: 's3', name: 'Sheet3', rowCount: 1, columnCount: 1, cells: [] },
      ],
    },
  },
  {
    // Data-validation rules (a worksheet's `validations`).
    file: 'validations.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          ...grid,
          validations: [
            { top: 1, left: 1, bottom: 3, right: 1, rule: { kind: 'list', values: ['Yes', 'No', '保留'] } },
            {
              ...{ top: 1, left: 0, bottom: 3, right: 0 },
              rule: { kind: 'number', operator: 'greaterThanOrEqual', value1: '0' },
            },
          ],
        },
      ],
    },
  },
  {
    // Column-schema rules: whole numbers, text length, dates, required, to the last row.
    file: 'validation-schema.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          ...grid,
          validations: [
            {
              top: 1,
              left: 0,
              bottom: 3,
              right: 0,
              rule: { kind: 'integer', operator: 'greaterThanOrEqual', value1: '1' },
              required: true,
              toEnd: true,
            },
            {
              ...{ top: 1, left: 1, bottom: 3, right: 1 },
              rule: { kind: 'textLength', operator: 'lessThanOrEqual', value1: '40' },
            },
            {
              top: 0,
              left: 2,
              bottom: 3,
              right: 2,
              rule: { kind: 'date', operator: 'between', value1: '2026-01-01', value2: '2026-12-31' },
            },
          ],
        },
      ],
    },
  },
  {
    // A cell's own font and size, and a rich-text part's (`fontFamily`, `fontSize`).
    file: 'text-font.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          ...grid,
          styles: stylesOf([
            [0, 0, { fontFamily: 'Meiryo UI', fontSize: 10.5 }],
            [
              0,
              1,
              {
                bold: true,
                fontSize: 14,
                runs: [{ text: 'na' }, { text: 'me', fontFamily: 'Courier New', fontSize: 20, bold: false }],
              },
            ],
          ]),
        },
      ],
    },
  },
  {
    // Shapes over a worksheet (`objects`), bottom to top, with the two locks.
    file: 'objects.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          ...grid,
          objects: [
            { id: 'o1', name: 'Box', kind: 'rect', row: 1, col: 1, dx: 4, dy: 3, width: 120, height: 60 },
            {
              id: 'o2',
              name: 'Note',
              kind: 'text',
              row: 0,
              col: 2,
              dx: 0,
              dy: 0,
              width: 160,
              height: 48,
              rotation: 15,
              fill: '#fff2cc',
              stroke: 'none',
              text: 'Check\nthis',
              textColor: '#1f4e79',
              fontSize: 12,
              bold: true,
              align: 'center',
              valign: 'middle',
              lockEdit: true,
            },
            {
              id: 'o3',
              name: 'Arrow 1',
              kind: 'arrow',
              row: 3,
              col: 0,
              dx: 8,
              dy: 10,
              width: 128,
              height: 0,
              flipH: true,
              strokeWidth: 2.5,
              hidden: true,
              lockPosition: true,
            },
          ],
        },
      ],
    },
  },
  {
    // Figures (`shape`, `handles`, `outline`), the way and the heads of lines, and the looks of fills and text.
    file: 'shapes.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          ...grid,
          objects: SHAPES.map((own, i): SheetObject => ({
            ...{ id: `o${i + 1}`, name: `Shape ${i + 1}`, kind: 'rect', row: i % 4, col: i % 3 },
            ...{ dx: 0, dy: 0, width: 90, height: 60 },
            ...own,
          })),
        },
      ],
    },
  },
  {
    // Where objects lead (`link`): to a place in the file, with a note, and to an address.
    file: 'object-links.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          ...grid,
          objects: [
            { target: "#'売上 1'!B2:C3", tip: 'メモ "1"' },
            { target: 'https://example.com/?a=1&b=2#c' },
          ].map((link, i): SheetObject => ({
            ...{ id: `o${i + 1}`, name: `Link ${i + 1}`, kind: 'rect', row: i, col: 1 },
            ...{ dx: 0, dy: 0, width: 90, height: 60, link },
          })),
        },
      ],
    },
  },
  {
    // Pictures (`images`, stored once per file) and the image objects that show them.
    file: 'images.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          ...grid,
          objects: [
            {
              id: 'o1',
              name: 'Logo',
              kind: 'image',
              row: 1,
              col: 1,
              dx: 4,
              dy: 3,
              width: 120,
              height: 60,
              image: 'p1',
            },
            {
              id: 'o2',
              name: 'Logo copy',
              kind: 'image',
              row: 2,
              col: 0,
              dx: 0,
              dy: 0,
              width: 80,
              height: 60,
              rotation: 90,
              flipH: true,
              image: 'p1',
              crop: { top: 10, right: 0, bottom: 5, left: 12.5 },
              aspectFree: true,
            },
          ],
        },
      ],
      images: [{ id: 'p1', type: 'image/png', bytes: FIXTURE_PNG }],
    },
  },
  {
    // Object groups (`group` on objects that move and copy together).
    file: 'groups.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          ...grid,
          objects: [
            {
              id: 'o1',
              name: 'Box',
              kind: 'rect',
              row: 0,
              col: 0,
              dx: 0,
              dy: 0,
              width: 80,
              height: 40,
              group: 'g1',
            },
            {
              id: 'o2',
              name: 'Label',
              kind: 'text',
              row: 0,
              col: 0,
              dx: 8,
              dy: 8,
              width: 60,
              height: 20,
              text: 'Hi',
              group: 'g1',
            },
            { id: 'o3', name: 'Line', kind: 'line', row: 2, col: 1, dx: 0, dy: 0, width: 50, height: 0 },
          ],
        },
      ],
    },
  },
  {
    // A grid-paper sheet (`paper`: the square's side) with a text box on it.
    file: 'grid-paper.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's2',
      sheets: [
        grid,
        {
          id: 's2',
          name: 'Paper1',
          rowCount: 40,
          columnCount: 30,
          cells: [],
          paper: 20,
          objects: [
            {
              id: 'o1',
              name: 'Title',
              kind: 'text',
              row: 1,
              col: 2,
              dx: 0,
              dy: 0,
              width: 200,
              height: 40,
              text: '申込書',
            },
          ],
        },
      ],
    },
  },
  {
    // Charts (`chart` on a chart object): one showing a range of another
    // worksheet, one keeping its own data (its worksheet was deleted).
    file: 'charts.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        grid,
        {
          id: 's2',
          name: 'Charts',
          rowCount: 20,
          columnCount: 10,
          cells: [],
          objects: [
            {
              id: 'o1',
              name: 'Chart 1',
              kind: 'chart',
              row: 0,
              col: 0,
              dx: 0,
              dy: 0,
              width: 480,
              height: 300,
              chart: {
                type: 'bar',
                source: { sheetId: 's1', top: 0, left: 0, bottom: 2, right: 1 },
                seriesInRows: true,
                title: 'Totals',
                colors: ['#123456'],
              },
            },
            {
              id: 'o2',
              name: 'Chart 2',
              kind: 'chart',
              row: 16,
              col: 0,
              dx: 0,
              dy: 0,
              width: 300,
              height: 200,
              chart: {
                type: 'line',
                data: {
                  categories: ['Q1', 'Q2'],
                  series: [
                    { name: 'East', values: [1, null] },
                    { name: null, values: [2.5, -3] },
                  ],
                },
                legend: 'bottom',
                xTitle: 'Quarter',
                yTitle: 'Sales',
                dataLabels: true,
              },
            },
          ],
        },
      ],
    },
  },
  {
    // The types and the places of the legend that came later (`variant` and
    // `legendAt` beside `type` and `legend`), and how a chart is arranged
    // (`stacked`, `reverse`).
    file: 'chart-types.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          ...grid,
          objects: (
            [
              { type: 'horizontalBar', stacked: 'sum', reverse: true },
              { type: 'area', stacked: 'percent', legend: 'top' },
              { type: 'doughnut', legend: 'left', dataLabels: true },
            ] as const
          ).map((own, i) => ({
            id: `o${i + 1}`,
            name: `Chart ${i + 1}`,
            kind: 'chart',
            row: 0,
            col: 0,
            dx: 0,
            dy: 0,
            width: 300,
            height: 200,
            chart: { ...own, source: { sheetId: 's1', top: 0, left: 0, bottom: 2, right: 1 } },
          })),
        },
      ],
    },
  },
  {
    // Series with cells of their own (`series`, with their values in `data`
    // for releases without it), and of another type or value axis
    // (`seriesTypes`, `secondAxis`, `y2Title`).
    file: 'chart-series.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          ...grid,
          objects: [
            {
              id: 'o1',
              name: 'Chart 1',
              kind: 'chart',
              row: 0,
              col: 0,
              dx: 0,
              dy: 0,
              width: 480,
              height: 300,
              chart: {
                type: 'bar',
                series: [
                  {
                    name: { sheetId: 's1', top: 0, left: 1, bottom: 0, right: 1 },
                    categories: { sheetId: 's1', top: 1, left: 0, bottom: 2, right: 0 },
                    values: { sheetId: 's1', top: 1, left: 0, bottom: 2, right: 0 },
                  },
                  { name: 'Target', categories: ['a', 'b'], values: [0.5, null] },
                ],
                data: {
                  categories: ['1', ''],
                  series: [
                    { name: 'name', values: [1, null] },
                    { name: 'Target', values: [0.5, null] },
                  ],
                },
                seriesTypes: [null, 'line'],
                secondAxis: [1],
                y2Title: 'Rate',
              },
            },
          ],
        },
      ],
    },
  },
  {
    // How the axes of a chart run and are written, and what its labels say
    // (`xAxis`, `yAxis`, `y2Axis`, `labels`), and the number formats of the
    // data it keeps (`data.series[].format`).
    file: 'chart-axes.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          ...grid,
          objects: [
            {
              id: 'o1',
              name: 'Chart 1',
              kind: 'chart',
              row: 0,
              col: 0,
              dx: 0,
              dy: 0,
              width: 480,
              height: 300,
              chart: {
                type: 'bar',
                data: {
                  categories: ['a', 'b'],
                  series: [
                    {
                      name: 'Sales',
                      values: [1000, null],
                      format: { kind: 'currency', decimals: 0, thousands: true, currencySymbol: '¥' },
                    },
                    { name: 'Rate', values: [0.5, 0.25] },
                  ],
                },
                secondAxis: [1],
                dataLabels: true,
                labels: {
                  series: [1],
                  parts: ['series', 'value'],
                  format: { kind: 'percent', decimals: 1, thousands: false },
                },
                xAxis: {
                  hidden: true,
                  format: { kind: 'number', decimals: 0, thousands: false, dateFormat: 'yyyy-mm' },
                },
                yAxis: { min: -500, max: 2000, step: 250, format: null, noLines: true },
                y2Axis: {
                  max: 1,
                  format: { kind: 'percent', decimals: 0, thousands: false, code: '0%;[Red]-0%' },
                },
              },
            },
          ],
        },
      ],
    },
  },
  {
    // How the lines of a chart look (`lines`), and that it leaves out the
    // cells in hidden rows and columns (`shownOnly`).
    file: 'chart-lines.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          ...grid,
          objects: [
            {
              id: 'o1',
              name: 'Chart 1',
              kind: 'chart',
              row: 0,
              col: 0,
              dx: 0,
              dy: 0,
              width: 480,
              height: 300,
              chart: {
                type: 'line',
                source: { sheetId: 's1', top: 0, left: 0, bottom: 2, right: 0 },
                shownOnly: true,
                lines: [
                  { marker: 'diamond', dash: 'dashDot', width: 2.25, smooth: true },
                  null,
                  { marker: 'none', dash: 'none' },
                ],
              },
            },
          ],
        },
      ],
    },
  },
  {
    // Scatter charts (`variant: 'scatter'`): one of a range, with limits for
    // the axis of its places, and one that keeps them (`x`, `xFormat`).
    file: 'chart-scatter.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          ...grid,
          objects: [
            {
              id: 'o1',
              name: 'Chart 1',
              kind: 'chart',
              row: 0,
              col: 0,
              dx: 0,
              dy: 0,
              width: 480,
              height: 300,
              chart: {
                type: 'scatter',
                source: { sheetId: 's1', top: 0, left: 0, bottom: 2, right: 0 },
                xAxis: { min: -5, max: 45, step: 10, noLines: true },
                lines: [{ dash: 'solid', smooth: true }],
              },
            },
            {
              id: 'o2',
              name: 'Chart 2',
              kind: 'chart',
              row: 3,
              col: 0,
              dx: 0,
              dy: 0,
              width: 480,
              height: 300,
              chart: {
                type: 'scatter',
                data: {
                  categories: ['1', '2', '3'],
                  series: [
                    {
                      name: 'Trial',
                      values: [30, 10, 20],
                      x: [2.5, 10, null],
                      xFormat: { kind: 'number', decimals: 1, thousands: false },
                    },
                    { name: 'Check', values: [5, null, -5], x: [4, 6, 8] },
                  ],
                },
                secondAxis: [1],
              },
            },
          ],
        },
      ],
    },
  },
  {
    // What came to charts with those of .xlsx files: bubbles (`sizes`) and
    // radar charts, axes of days, powers and units, trend lines, errors,
    // what joins lines, values with looks of their own, and the looks of
    // bars, slices, the card and the legend.
    file: 'chart-looks.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          ...grid,
          objects: CHART_LOOKS.map((chart, i) => ({
            id: `o${i + 1}`,
            name: `Chart ${i + 1}`,
            kind: 'chart',
            row: i % 4,
            col: 0,
            dx: 0,
            dy: 0,
            width: 480,
            height: 300,
            chart,
          })),
        },
      ],
    },
  },
  {
    // Date formats (`numberFormat.dateFormat`: a serial, date text, a code
    // this release cannot draw) and conditional formats of every kind, two on
    // one range, in the order applied (`conditionalFormats`).
    file: 'date-and-conditional-formats.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          id: 's1',
          name: 'Orders',
          rowCount: 4,
          columnCount: 4,
          cells: [
            [0, 0, 'date'],
            [0, 1, 'amount'],
            [0, 2, 'code'],
            [0, 3, 'due'],
            [1, 0, '46372'],
            [1, 1, '120'],
            [1, 2, 'A-1'],
            [1, 3, '2026/12/16'],
            [2, 0, '=DATE(2026,12,17)'],
            [2, 1, '80'],
            [2, 2, 'A-1'],
            [2, 3, '2026年12月17日'],
            [3, 0, '46374'],
            [3, 1, '15'],
            [3, 2, 'B-2'],
            [3, 3, '2026-12-18'],
          ],
          styles: stylesOf([
            [
              1,
              0,
              {
                numberFormat: { kind: 'number', decimals: 0, thousands: false, dateFormat: 'yyyy/mm/dd ddd' },
              },
            ],
            [
              2,
              0,
              { numberFormat: { kind: 'number', decimals: 0, thousands: false, dateFormat: 'yyyy-mm-dd' } },
            ],
            [
              3,
              0,
              {
                numberFormat: { kind: 'number', decimals: 0, thousands: false, dateFormat: 'yyyy年mm月dd日' },
              },
            ],
            [
              1,
              3,
              {
                bold: true,
                numberFormat: { kind: 'number', decimals: 0, thousands: false, dateFormat: 'mm/dd' },
              },
            ],
          ]),
          conditionalFormats: [
            {
              top: 1,
              left: 1,
              bottom: 3,
              right: 1,
              stop: true,
              rule: {
                kind: 'compare',
                numbersOnly: true,
                operator: 'greaterThan',
                value1: '100',
                style: { backgroundColor: '#fde2e1' },
              },
            },
            {
              top: 1,
              left: 1,
              bottom: 3,
              right: 1,
              stop: true,
              rule: {
                kind: 'compare',
                numbersOnly: true,
                operator: 'between',
                value1: '10',
                value2: '20',
                style: { textColor: '#1d4ed8' },
              },
            },
            {
              top: 1,
              left: 2,
              bottom: 3,
              right: 2,
              stop: true,
              rule: {
                kind: 'repeat',
                which: 'duplicate',
                style: { backgroundColor: '#fff4cc', textColor: '#b42318' },
              },
            },
            {
              top: 0,
              left: 2,
              bottom: 0,
              right: 2,
              stop: true,
              rule: {
                kind: 'text',
                operator: 'contains',
                text: 'co',
                style: { textColor: '#047857' },
              },
            },
            {
              top: 1,
              left: 0,
              bottom: 3,
              right: 0,
              stop: true,
              rule: {
                kind: 'colorScale',
                stops: [
                  { type: 'min', color: '#ffffff' },
                  { type: 'max', color: '#2e7d32' },
                ],
              },
            },
          ],
        },
      ],
    },
  },
  {
    // The kinds of conditional format that came later, their looks, several
    // ranges for one rule, and rules that let the ones before them count.
    file: 'conditional-format-kinds.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          ...{ id: 's1', name: 'Rules', rowCount: 6, columnCount: 4 },
          cells: [
            [0, 0, '10'],
            [1, 1, '20'],
          ],
          conditionalFormats: [
            {
              ...{ top: 0, left: 0, bottom: 5, right: 3 },
              areas: [
                { top: 0, left: 0, bottom: 1, right: 0 },
                { top: 4, left: 2, bottom: 5, right: 3 },
              ],
              toEnd: true,
              rule: { kind: 'repeat', which: 'duplicate', style: { bold: false, strike: true } },
            },
            ...[
              {
                kind: 'compare',
                operator: 'notBetween',
                value1: '=B1',
                value2: '2026-01-01',
                style: {},
              } as const,
              {
                kind: 'compare',
                operator: 'greaterThan',
                value1: '5',
                style: { textColor: '#112233', borderTop: '#445566', borderTopWidth: 'medium' },
              } as const,
              { kind: 'text', operator: 'endsWith', text: '=$B$1', style: { italic: true } } as const,
              { kind: 'content', holds: 'notError', style: { fillPattern: 'gray125' } } as const,
              { kind: 'period', period: 'lastWeek', style: { backgroundColor: '#ffffff' } } as const,
              { kind: 'repeat', which: 'unique', style: { backgroundColor: '#ffffff' } } as const,
              { kind: 'rank', from: 'bottom', count: 10, percent: true, style: { underline: true } } as const,
              { kind: 'average', side: 'below', equal: true, style: { textColor: '#000000' } } as const,
              { kind: 'average', side: 'above', deviations: 2, style: { textColor: '#000000' } } as const,
              {
                kind: 'formula',
                formula: '=MOD(ROW(),2)=0',
                style: { numberFormat: { kind: 'percent', decimals: 1, thousands: false } },
              } as const,
            ].map((rule) => ({ top: 1, left: 1, bottom: 2, right: 2, rule })),
            {
              ...{ top: 1, left: 1, bottom: 2, right: 2 },
              rule: {
                kind: 'colorScale',
                stops: [
                  { type: 'min', color: '#ff0000' },
                  { type: 'percentile', value: '50', color: '#ffff00' },
                  { type: 'max', color: '#00ff00' },
                ],
              },
            },
            {
              ...{ top: 1, left: 1, bottom: 2, right: 2 },
              rule: {
                kind: 'dataBar',
                min: { type: 'auto' },
                max: { type: 'formula', value: '=$A$1' },
                color: '#0000ff',
              },
            },
            {
              ...{ top: 1, left: 1, bottom: 2, right: 2 },
              rule: {
                ...({
                  kind: 'dataBar',
                  min: { type: 'min' },
                  max: { type: 'max' },
                  color: '#0000ff',
                } as const),
                ...({
                  gradient: true,
                  border: '#000001',
                  negativeColor: '#000002',
                  negativeBorder: '#000003',
                } as const),
                ...({ axis: 'middle', axisColor: '#000004', fromRight: true, barOnly: true } as const),
                ...{ shortest: 10, longest: 90 },
              },
            },
            {
              ...{ top: 1, left: 1, bottom: 2, right: 2 },
              rule: {
                kind: 'iconSet',
                set: '3Arrows',
                limits: [
                  { type: 'percent', value: '33', above: true },
                  { type: 'number', value: '67' },
                ],
                reverse: true,
                iconOnly: true,
                icons: [null, { set: '5Boxes', index: 4 }, { set: '3Arrows', index: 2 }],
              },
            },
          ],
        },
      ],
    },
  },
  {
    // Every kind of data validation, with what a rule says beside it (`validationRules`).
    file: 'validation-rules.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          ...{ id: 's1', name: 'Rules', rowCount: 6, columnCount: 4 },
          cells: [
            [0, 3, 'x'],
            [1, 3, 'y'],
          ],
          validations: [
            {
              ...{ top: 0, left: 0, bottom: 5, right: 2 },
              areas: [
                { top: 0, left: 0, bottom: 1, right: 0 },
                { top: 4, left: 2, bottom: 5, right: 2 },
              ],
              toEnd: true,
              rule: { kind: 'source', formula: '=$D$1:$D$2' },
              reaction: 'warning',
              hidesList: true,
            },
            {
              ...{ top: 0, left: 1, bottom: 0, right: 1 },
              rule: { kind: 'any' },
              prompt: { title: 'コード', text: 'Two letters\nand a number' },
            },
            ...(
              [
                { kind: 'list', values: ['a, b', 'c'] },
                { kind: 'formula', formula: '=COUNTIF($B$1:$B$6,B2)=1' },
                { kind: 'number' },
                { kind: 'integer', operator: 'notBetween', value1: '=D1', value2: '9' },
                { kind: 'date', operator: 'greaterThan', value1: '=TODAY()' },
                { kind: 'time', operator: 'lessThan', value1: '17:30' },
                { kind: 'textLength', operator: 'notEqual', value1: '3' },
              ] satisfies ValidationRule[]
            ).map((rule) => ({
              ...{ top: 1, left: 1, bottom: 2, right: 1 },
              rule,
              required: true as const,
              reaction: 'information' as const,
              error: { text: 'Please check it' },
            })),
          ],
        },
      ],
    },
  },
  {
    // How the pages of a worksheet are made (`pageSetup`), every setting said.
    file: 'page-setup.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          ...{ id: 's1', name: 'Paper', rowCount: 20, columnCount: 6 },
          cells: [[0, 0, 'Item']],
          pageSetup: {
            ...{ paper: 'B5', landscape: true, fit: { across: 1 } },
            margins: { top: 10, header: 0 },
            ...{ gridlines: true, headings: true, centerAcross: true, centerDown: true, acrossFirst: true },
            titleRows: { from: 0, to: 1 },
            titleCols: { from: 0, to: 0 },
            rowBreaks: [5, 12],
            colBreaks: [2],
            rowsPerPage: 30,
            header: '&L&"Arial,Bold"売上&R&D',
            footer: '&P / &N',
            first: { header: '', footer: 'cover' },
            even: { header: 'even', footer: '' },
            ...{ textsKeepSize: true, textsKeepPlace: true, firstPage: 3, rowHeight: 20 },
          },
        },
        {
          ...{ id: 's2', name: 'Scale', rowCount: 3, columnCount: 2, cells: [] },
          pageSetup: { paper: 'Letter', scale: 65 },
        },
        { ...{ id: 's3', name: 'Usual', rowCount: 3, columnCount: 2, cells: [] }, pageSetup: {} },
      ],
    },
  },
  {
    // The pictures above and below the cells of a page (`pageSetup.pictures`), one with every setting.
    file: 'page-pictures.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          ...{ id: 's1', name: 'Logo', rowCount: 3, columnCount: 2 },
          cells: [[0, 0, 'Item']],
          pageSetup: {
            header: '&L&G',
            first: { header: '&C&G', footer: '' },
            pictures: [
              { text: 'header', part: 'left', image: 'logo', width: 24, height: 17.25 },
              {
                ...{ text: 'firstHeader', part: 'center', image: 'logo', width: 300, height: 200 },
                crop: { top: 0, right: 12.5, bottom: 25, left: 0 },
                opacity: 0.3,
              },
            ],
          },
        },
      ],
      images: [{ id: 'logo', type: 'image/png', bytes: FIXTURE_PNG }],
    },
  },
  {
    // The parts of a form over the cells (an object's `control`), one with every setting.
    file: 'controls.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          ...{ id: 's1', name: 'Form', rowCount: 8, columnCount: 4 },
          cells: [[0, 0, 'Item']],
          objects: [
            {
              ...{
                id: 'o1',
                name: 'Button',
                kind: 'rect',
                row: 1,
                col: 1,
                dx: 2,
                dy: 3,
                width: 90,
                height: 24,
              },
              ...{
                fill: '#f0f0f0',
                stroke: '#8c8c8c',
                text: 'Run',
                control: { type: 'button' },
                lockEdit: true,
              },
            },
            {
              ...{ id: 'o2', name: 'Yes', kind: 'rect', row: 3, col: 1, dx: 0, dy: 0, width: 90, height: 20 },
              ...{ fill: 'none', stroke: 'none', text: 'Yes' },
              control: { type: 'checkbox', state: 'mixed', unprinted: true },
            },
          ],
        },
      ],
    },
  },
  {
    // Sparklines (`sparklines`), one with every setting and one with none, on a
    // locked worksheet that shows no zeros (`hidesZeros`) and has cells to fill
    // in (`unlocked`).
    file: 'sparklines.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          ...{ id: 's1', name: '売上', rowCount: 6, columnCount: 6, locked: true },
          display: { look: { hidesZeros: true } },
          cells: [
            [0, 1, '10'],
            [0, 2, '0'],
            [0, 3, '-4'],
          ],
          styles: stylesOf([[0, 1, { unlocked: true, bold: true }]]),
          sparklines: [
            {
              ...{ top: 0, left: 4, bottom: 5, right: 4 },
              areas: [
                { top: 0, left: 4, bottom: 1, right: 4 },
                { top: 3, left: 4, bottom: 5, right: 4 },
              ],
              ...{ source: '=B1:D1', dates: "='売上'!$B$6:$D$6", kind: 'line', color: '#2a78d6', width: 1.5 },
              marks: {
                ...{ first: '#000001', last: '#000002', high: '#000003', low: '#000004' },
                ...{ negative: '#000005', all: '#000006' },
              },
              ...{ axis: '#808080', blanks: 'span', min: 'same', max: 12.5, withHidden: true, reverse: true },
            },
            {
              ...{ top: 0, left: 5, bottom: 0, right: 5 },
              source: '=B1:D1',
              kind: 'winLoss',
              color: '#111111',
            },
          ],
        },
      ],
    },
  },
  {
    // Merged cells (`mergedCells`: A1 text, top to bottom and left to right). A
    // covered cell keeps a value and a style of its own.
    file: 'merged-cells.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          id: 's1',
          name: '売上',
          rowCount: 6,
          columnCount: 4,
          cells: [
            [0, 0, '2026年度 売上報告'],
            [1, 0, '地区'],
            [1, 1, '上期'],
            [2, 1, '計画'],
            [2, 2, '実績'],
            [3, 0, '東日本'],
            [3, 1, '120'],
            [3, 2, '=B4*2'],
            [4, 0, 'covered'],
            [4, 1, '90'],
          ],
          styles: stylesOf([
            [0, 0, { bold: true, horizontalAlign: 'center' }],
            [0, 3, { borderRight: '#444444' }],
            [3, 0, { verticalAlign: 'middle' }],
          ]),
          mergedCells: [
            { top: 0, left: 0, bottom: 0, right: 3 },
            { top: 1, left: 0, bottom: 2, right: 0 },
            { top: 1, left: 1, bottom: 1, right: 2 },
            { top: 3, left: 0, bottom: 5, right: 0 },
          ],
        },
      ],
    },
  },
  {
    // What a person hid: rows and columns (`hiddenRows`, `hiddenColumns`: spans
    // of row numbers and column letters) and a worksheet (`hidden`). The cells
    // keep their values, and the formulas read them.
    file: 'hidden.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          id: 's1',
          name: '売上',
          rowCount: 9,
          columnCount: 30,
          cells: [
            [0, 0, '品目'],
            [0, 1, '原価'],
            [0, 3, '売上'],
            [2, 0, 'りんご'],
            [2, 1, '80'],
            [2, 3, "=B3*'税率'!A1"],
          ],
          hiddenRows: [
            { from: 1, to: 1 },
            { from: 4, to: 7 },
          ],
          hiddenColumns: [
            { from: 1, to: 2 },
            { from: 25, to: 27 },
          ],
        },
        { id: 's2', name: '税率', rowCount: 2, columnCount: 2, cells: [[0, 0, '1.1']], hidden: true },
      ],
    },
  },
  {
    // Where links lead (`links`): an address, with a note, and a place in the
    // file. The looks of the cells are their own (`styles`).
    file: 'links.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          id: 's1',
          name: '取引先',
          rowCount: 6,
          columnCount: 4,
          cells: [
            [0, 0, '会社'],
            [0, 1, 'サイト'],
            [1, 0, '青空商事'],
            [1, 1, 'トップページ'],
            [1, 2, '明細'],
          ],
          styles: stylesOf([[1, 1, { textColor: '#006ae5', underline: true }]]),
          links: [
            {
              top: 1,
              left: 1,
              bottom: 1,
              right: 1,
              target: 'https://example.com/?q=a&b=1',
              tip: '外部のサイト',
            },
            { top: 1, left: 2, bottom: 3, right: 3, target: "#'明細 1'!B2" },
          ],
        },
        { id: 's2', name: '明細 1', rowCount: 3, columnCount: 3, cells: [[1, 1, '12000']] },
      ],
    },
  },
  {
    // Whole number format codes (`numberFormat.code`): beside the nearest
    // number, currency and date format, for text, and one this release
    // cannot draw.
    file: 'number-format-codes.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          id: 's1',
          name: 'Codes',
          rowCount: 5,
          columnCount: 1,
          cells: [
            [0, 0, '-1234.5'],
            [1, 0, '1980'],
            [2, 0, '46380'],
            [3, 0, '山田'],
            [4, 0, '5'],
          ],
          styles: stylesOf([
            [
              0,
              0,
              { numberFormat: { kind: 'number', decimals: 0, thousands: true, code: '#,##0;[Red]-#,##0' } },
            ],
            [
              1,
              0,
              {
                bold: true,
                numberFormat: {
                  kind: 'currency',
                  decimals: 0,
                  thousands: true,
                  currencySymbol: '¥',
                  code: '_ "¥"* #,##0_ ;_ "¥"* -#,##0_ ;_ "¥"* "-"_ ;_ @_ ',
                },
              },
            ],
            [
              2,
              0,
              {
                numberFormat: {
                  kind: 'number',
                  decimals: 0,
                  thousands: false,
                  dateFormat: 'ggge"年"',
                  code: '[$-ja-JP-x-gannen]ggge"年";@',
                },
              },
            ],
            [3, 0, { numberFormat: { kind: 'number', decimals: 2, thousands: false, code: '@"様"' } }],
            [4, 0, { numberFormat: { kind: 'number', decimals: 2, thousands: false, code: '[Later]0' } }],
          ]),
        },
      ],
    },
  },
  {
    // Tables (`tables`): one with a look for its parts, bands of two rows and
    // lines between its rows, and one that is drawn like any other cells.
    file: 'tables.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          id: 's1',
          name: '売上',
          rowCount: 8,
          columnCount: 6,
          cells: [
            ...['品目', '個数', '金額'].map((name, col): [number, number, string] => [1, col, name]),
            [1, 4, '担当'],
            [2, 0, 'りんご'],
            [2, 1, '3'],
            [2, 2, '360'],
            [3, 0, 'みかん'],
            [3, 1, '10'],
            [3, 2, '500'],
            [4, 0, '合計'],
            [4, 2, '=SUM(C3:C4)'],
          ],
          styles: stylesOf([[2, 0, { backgroundColor: '#ffff99' }]]),
          tables: [
            {
              ...{ top: 1, left: 0, bottom: 4, right: 2 },
              name: '売上表',
              ...{ header: true, totals: true, rowBands: true, columnBands: false },
              ...{ firstColumn: true, lastColumn: false },
              look: {
                whole: {
                  style: {
                    ...{ textColor: '#1f3864', borderTop: '#4472c4', borderBottom: '#4472c4' },
                    ...{ borderBottomStyle: 'dashed', borderBottomWidth: 'medium' },
                  },
                  inside: { borderTop: '#d9e2f3' },
                },
                rowBand: { style: { backgroundColor: '#d9e2f3' }, size: 2 },
                firstColumn: { style: { bold: true } },
                header: { style: { bold: true, textColor: '#ffffff', backgroundColor: '#4472c4' } },
                totals: { style: { italic: true, underline: true } },
              },
            },
            {
              ...{ top: 1, left: 4, bottom: 3, right: 4 },
              ...{ header: false, totals: false, rowBands: false, columnBands: false },
              ...{ firstColumn: false, lastColumn: false },
              look: null,
            },
          ],
        },
      ],
    },
  },
];

/** Cases of their own of version 2: how the cells look (`looks`), in the workbook and in its versions. */
const lookedSheet = (styles: Array<[number, number, CellStyle]>): RsfWorksheetData => ({
  id: 's1',
  name: 'Looks',
  rowCount: 40,
  columnCount: 6,
  cells: [
    [0, 0, 'Name'],
    [3, 2, 'Red and blue'],
  ],
  styles: stylesOf(styles),
});
/** A header row, a column of dates, and a table with a border around each cell. */
const looked: Array<[number, number, CellStyle]> = [
  ...[0, 1, 2, 3, 4, 5].map((col): [number, number, CellStyle] => [0, col, { bold: true, wrap: true }]),
  ...Array.from({ length: 39 }, (_, i): [number, number, CellStyle] => [
    i + 1,
    1,
    { numberFormat: { kind: 'number', decimals: 0, thousands: false, dateFormat: 'yyyy-mm-dd' } },
  ]),
  ...[20, 21, 22].flatMap((row) =>
    [3, 4].map((col): [number, number, CellStyle] => [
      row,
      col,
      { borderTop: '#000000', borderLeft: '#000000' },
    ]),
  ),
  [3, 2, { runs: [{ text: 'Red', textColor: '#ff0000' }, { text: ' and blue' }] }],
];
const newCases: FixtureCase[] = [
  {
    // The rows and columns of a pivot table that a file brought (`pivotBlocks`), and a formula that asks it.
    file: 'pivot-blocks.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          ...{ id: 's1', name: 'Pivot', rowCount: 6, columnCount: 5 },
          cells: [
            [0, 0, '=GETPIVOTDATA("Sales",A2,"Region","East","Date",1)'],
            [1, 1, 'Jan'],
            [2, 0, 'East'],
            [2, 1, '30'],
            [2, 2, '2'],
            [3, 0, 'Total'],
            [3, 1, '35'],
            [3, 2, '3'],
          ],
          pivotBlocks: [
            {
              ...{ top: 1, left: 0, bottom: 3, right: 2 },
              values: [['Sum of Sales', 'Sales'], ['Orders']],
              rowFields: [['Region']],
              columnFields: [['Date']],
              rows: [null, { items: ['East'] }, { items: [] }],
              columns: [null, { items: [['Jan', 1]], value: 0 }, { items: [['Jan', 1]], value: 1 }],
            },
          ],
        },
      ],
    },
  },
  {
    // What is there for listening: how a text is read aloud (`reading`) and what an object shows (`alt`),
    // and a chart whose text has a font of its own.
    file: 'spoken-texts.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          ...{ id: 's1', name: '名簿', rowCount: 3, columnCount: 2 },
          cells: [
            [0, 0, '東京タワー'],
            [1, 0, '山'],
            [1, 1, '10'],
          ],
          styles: stylesOf([
            [0, 0, { bold: true, reading: [{ text: '東京', reading: 'トウキョウ' }, { text: 'タワー' }] }],
            [1, 0, { runs: [{ text: '山', bold: true }], reading: [{ text: '山', reading: 'やま' }] }],
          ]),
          objects: [
            {
              ...{ id: 'o1', name: 'Chart 1', alt: '山の高さ。\nいちばん高いのは 10。', kind: 'chart' },
              ...{ row: 0, col: 0, dx: 0, dy: 0, width: 480, height: 300 },
              chart: {
                type: 'bar',
                source: { sheetId: 's1', top: 1, left: 0, bottom: 1, right: 1 },
                card: { font: 'Yu Gothic' },
              },
            },
          ],
        },
      ],
    },
  },
  {
    // What charts and shapes have in place of one color (`fills`, `cardFill`,
    // `plotFill`, `fillPattern`), their shadows, the table of a chart, labels
    // of one series, axes at the other side, and a picture behind the cells.
    file: 'drawn-looks.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          ...{ id: 's1', name: 'Looks', rowCount: 4, columnCount: 3 },
          cells: [
            [0, 1, 'East'],
            [0, 2, 'West'],
            [1, 0, 'Jan'],
            [1, 1, '10'],
            [1, 2, '20'],
          ],
          background: 'p1',
          objects: [
            {
              ...{ id: 'o1', name: 'Chart 1', kind: 'chart', row: 0, col: 0 },
              ...{ dx: 0, dy: 0, width: 480, height: 300 },
              chart: {
                type: 'bar',
                source: { sheetId: 's1', top: 0, left: 0, bottom: 1, right: 2 },
                colors: ['#2e75b6', '#ff0000'],
                fills: [
                  { pattern: 'wdUpDiag', back: '#ffffff' },
                  {
                    angle: 90,
                    stops: [
                      { at: 0, color: '#ff0000' },
                      { at: 1, color: '#0000ff' },
                    ],
                  },
                ],
                points: [
                  [{ at: 0, color: '#c55a11', fill: { pattern: 'pct50', back: '#ffff00' }, label: 'Peak' }],
                ],
                dataLabels: true,
                labels: { parts: ['value'], own: [null, { parts: ['series'], place: 'center' }] },
                xAxis: { opposite: true },
                yAxis: { reverse: true, opposite: true },
                card: { fill: '#ffeedd', plot: '#ff0000' },
                cardFill: { pattern: 'dotGrid', back: '#ffffff' },
                plotFill: {
                  center: { x: 0.5, y: 0.5 },
                  stops: [
                    { at: 0, color: '#ffffff' },
                    { at: 1, color: '#ff0000' },
                  ],
                },
                table: { rows: true, columns: true, outline: true, keys: true },
              },
            },
            {
              ...{ id: 'o2', name: 'Shape 1', kind: 'rect', row: 2, col: 1 },
              ...{ dx: 4, dy: 0, width: 80, height: 40 },
              fill: '#2e75b6',
              fillPattern: { pattern: 'weave', back: '#ffffff' },
              shadow: { color: '#000000', clear: 60, blur: 5.33, distance: 4, angle: 45, turns: true },
            },
          ],
        },
      ],
      images: [{ id: 'p1', type: 'image/png', bytes: FIXTURE_PNG }],
    },
  },
  {
    // Groups of rows and columns (`rowGroups`, `columnGroups`), one inside
    // another. The folded ones are among the hidden rows and columns too.
    file: 'line-groups.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          id: 's1',
          name: '内訳',
          rowCount: 12,
          columnCount: 8,
          cells: [
            [0, 0, '合計'],
            [0, 1, '=SUM(B2:B12)'],
            [1, 0, '東京'],
            [2, 1, '120'],
          ],
          hiddenRows: [{ from: 2, to: 4 }],
          hiddenColumns: [{ from: 3, to: 5 }],
          rowGroups: {
            levels: [
              { lines: [{ from: 1, to: 6 }], folded: [] },
              {
                lines: [
                  { from: 2, to: 4 },
                  { from: 6, to: 6 },
                ],
                folded: [{ from: 2, to: 4 }],
              },
            ],
            buttonBefore: true,
          },
          columnGroups: {
            levels: [{ lines: [{ from: 3, to: 5 }], folded: [{ from: 3, to: 5 }] }],
            buttonBefore: false,
          },
        },
      ],
    },
  },
  {
    file: 'looks.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [lookedSheet(looked)],
      history: [
        versionOf(1_798_000_000_000, {
          delimiter: ',',
          activeSheetId: 's1',
          sheets: [lookedSheet(looked.slice(0, 20))],
        }),
        versionOf(1_798_000_100_000, {
          delimiter: ',',
          activeSheetId: 's1',
          sheets: [lookedSheet([...looked, [39, 5, { italic: true }]])],
        }),
      ],
    },
  },
];

/**
 * ruzstd 0.9.1 changed the compressed bytes these cases produced. Each keeps its
 * 0.9.0 fixture, and a copy with the same data has the 0.9.1 bytes, under
 * v1/ruzstd-0-9-1/.
 */
const RUZSTD_091_CHANGED = new Set([
  'features-compact.rsf',
  'source-sheets-compact.rsf',
  'history-compact.rsf',
  'bulk-zstd-compact.rsf',
  'history-deltas.rsf',
  'tab-color.rsf',
  'sheet-folders.rsf',
  'validations.rsf',
  'validation-schema.rsf',
  'text-font.rsf',
  'images.rsf',
  'groups.rsf',
  'charts.rsf',
]);
const cases: FixtureCase[] = [
  // What earlier releases wrote.
  ...writtenCases.map((c) => ({ ...c, file: `v1/${c.file}`, encodes: false })),
  ...writtenCases
    .filter((c) => RUZSTD_091_CHANGED.has(c.file))
    .map((c) => ({ ...c, file: `v1/ruzstd-0-9-1/${c.file}`, encodes: false })),
  // The same data as this release writes it.
  ...writtenCases
    .filter((c) => c.encodes)
    .map((c) => ({ ...c, file: `v2/${c.file.replace('-compact', '')}` })),
  ...newCases.map((c) => ({ ...c, file: `v2/${c.file}` })),
  // The pictures only this version may have.
  {
    file: 'v3/pictures.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          ...{ id: 's1', name: 'Pictures', rowCount: 4, columnCount: 2 },
          cells: [
            [0, 0, 'Logo'],
            [0, 1, '=PICTURE("p1", "The logo")'],
            [1, 1, '=PICTURE("p2")'],
            [2, 1, '=B1'],
          ],
        },
      ],
      images: [
        { id: 'p1', type: 'image/gif', bytes: FIXTURE_GIF },
        { id: 'p2', type: 'image/bmp', bytes: FIXTURE_BMP },
      ],
    },
  },
  // Defined names, which the formulas of an earlier reader would not find.
  {
    file: 'v4/names.rsf',
    engine: 'wasm',
    encodes: true,
    data: {
      delimiter: ',',
      activeSheetId: 's1',
      sheets: [
        {
          ...{ id: 's1', name: 'Sales', rowCount: 4, columnCount: 3 },
          cells: [
            [0, 0, 'Amount'],
            [1, 0, '100'],
            [1, 1, '=SUM(Amounts)*(1+Tax)'],
            [2, 0, '250'],
            [2, 1, '=Above*2'],
          ],
        },
        {
          ...{ id: 's2', name: 'Plan', rowCount: 2, columnCount: 2 },
          cells: [
            [0, 0, '=Tax'],
            [1, 0, '=売上計(A1)'],
          ],
        },
      ],
      names: [
        { name: 'Amounts', formula: '=Sales!$A$2:$A$3', sheetId: null, comment: 'Without tax' },
        { name: 'Tax', formula: '=0.1', sheetId: null },
        { name: 'Tax', formula: '=0.08', sheetId: 's2' },
        { name: 'Above', formula: '=Sales!A1048576', sheetId: null },
        { name: '売上計', formula: '=LAMBDA(rate,SUM(Amounts)*rate)', sheetId: null },
        { name: 'kept_by_others', formula: '=#REF!', sheetId: null, hidden: true },
      ],
    },
  },
];

function loadFixture(file: string, encode: () => Uint8Array): Uint8Array {
  const url = new URL(file, LEGACY_DIR);
  if (!existsSync(url)) {
    if (!WRITE_MISSING) throw new Error(`missing fixture ${file} (see this file's header to add one)`);
    mkdirSync(dirname(fileURLToPath(url)), { recursive: true });
    writeFileSync(url, encode());
  }
  return new Uint8Array(readFileSync(url));
}

function withEngine<T>(engine: CsvEngineName, run: () => T): T {
  setCsvEngineForTesting(engine);
  try {
    return run();
  } finally {
    setCsvEngineForTesting('wasm');
  }
}

describe('frozen .rsf fixtures (every document version)', () => {
  beforeAll(async () => {
    // Compressed fixtures need the embedded WASM codec engine.
    await initCsvEngine();
    setCsvEngineForTesting('wasm');
  });
  afterAll(() => setCsvEngineForTesting('js'));

  describe.each(cases)('$file', ({ file, data, engine, encodes }) => {
    const bytes = () => loadFixture(file, () => withEngine(engine, () => encodeRsfWorkbook(data)));

    it('decodes to the workbook it was written from', () => {
      const decoded = decodeRsfWorkbook(bytes());
      expect(decoded.ok).toBe(true);
      if (!decoded.ok) return;
      const { history, ...rest } = data;
      expect(decoded.data).toMatchObject(rest);
      expect(versionsOf(decoded.data.history)).toEqual(versionsOf(history));
    });

    it.runIf(encodes)('is still reproduced byte-for-byte by the encoder', () => {
      expect(withEngine(engine, () => encodeRsfWorkbook(data))).toEqual(bytes());
    });
  });

  it('reads the Raw-block fixture without the WASM engine too', () => {
    const decoded = withEngine('js', () => decodeRsfWorkbook(bytes('v1/raw-blocks.rsf')));
    expect(decoded.ok).toBe(true);
  });

  it('refuses a compressed fixture without the WASM engine, rather than misreading it', () => {
    const decoded = withEngine('js', () => decodeRsfWorkbook(bytes('v1/bulk-zstd.rsf')));
    expect(decoded).toEqual({ ok: false, error: 'unsupported-compression' });
  });
});

function bytes(file: string): Uint8Array {
  return new Uint8Array(readFileSync(new URL(file, LEGACY_DIR)));
}

describe('frozen binary-format files from releases up to 0.8.x', () => {
  const legacy = readdirSync(LEGACY_DIR).filter((name) => name.endsWith('.rsf'));

  it('the corpus is still present', () => {
    expect(legacy.length).toBeGreaterThan(20);
  });

  it.each(legacy)('%s is refused as legacy-format', (file) => {
    const decoded = decodeRsfWorkbook(new Uint8Array(readFileSync(new URL(file, LEGACY_DIR))));
    expect(decoded).toEqual({ ok: false, error: 'legacy-format' });
  });
});
