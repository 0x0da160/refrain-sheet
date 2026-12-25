// SPDX-License-Identifier: MIT
/**
 * The `.rsf` codec (#602): a skippable Zstandard frame carrying the "RSF2"
 * identifier, length, and CRC-32, then one standard Zstandard frame holding
 * the workbook as JSON. Round trips, the defaults the writer leaves out, the
 * readable JSON layout, strict validation of hand-edited files, container
 * failures, and both engines (WASM compresses; the JS fallback writes Raw
 * blocks and cannot read compressed blocks).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getRsfCodec, initCsvEngine, setCsvEngineForTesting } from '../../../src/core/csv/engine';
import {
  decodeRsfHistorySnapshot,
  decodeRsfWorkbook,
  encodeRsfWorkbook,
  MAX_RSF_BODY_BYTES,
  MAX_RSF_HISTORY_SNAPSHOTS,
  packRsfJsonText,
  rsfContent,
  rsfJsonText,
  unpackRsfJsonText,
  type RsfWorkbookData,
  type RsfWorksheetData,
} from '../../../src/core/rsf/codec';
import { RsfDocument } from '../../../src/core/rsf/document';
import { readSimpleZstdFrame, writeRawZstdFrame } from '../../../src/core/rsf/zstd-frame';
import { stylesOf, versionOf, versionsOf } from '../../support/rsf-data';
import { rsfFromTree, rsfTree } from '../../support/rsf-single-sheet';
import type { CellValidation } from '../../../src/core/workbook/validation/rule';

const sheet: RsfWorksheetData = {
  id: 's1',
  name: 'Sheet1',
  rowCount: 3,
  columnCount: 3,
  cells: [
    [0, 0, 'name'],
    [0, 2, '=A1&"!"'],
    [2, 1, 'multi\nline'],
  ],
};

const book: RsfWorkbookData = { delimiter: ',', activeSheetId: 's1', sheets: [sheet] };

function decodeTree(tree: unknown) {
  return decodeRsfWorkbook(rsfFromTree(tree));
}

describe('.rsf codec: round trips', () => {
  it('round-trips a workbook', () => {
    const decoded = decodeRsfWorkbook(encodeRsfWorkbook(book));
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.data).toMatchObject(book);
  });

  it('round-trips workbook metadata', () => {
    const data: RsfWorkbookData = {
      ...book,
      appName: 'Refrain Sheet',
      appVersion: '1.2.3',
      docId: 'abc',
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_360_000,
      timezone: 'Asia/Tokyo',
      displayLanguage: 'ja',
      autoFormatSource: true,
      historyEnabled: false,
      historyMaxOverride: null,
    };
    const decoded = decodeRsfWorkbook(encodeRsfWorkbook(data));
    expect(decoded.ok && decoded.data).toMatchObject(data);
  });

  it.each(['markdown', 'json', 'yaml', 'text'] as const)('round-trips a %s worksheet', (kind) => {
    const text = '# a\n\nb: [1, 2]\n';
    const data: RsfWorkbookData = {
      delimiter: ',',
      sheets: [
        { id: 'x', name: 'X', kind, rowCount: 1, columnCount: 1, cells: [[0, 0, text]], locked: true },
      ],
    };
    const decoded = decodeRsfWorkbook(encodeRsfWorkbook(data));
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.data.sheets[0]).toMatchObject({ kind, cells: [[0, 0, text]], locked: true });
  });

  it('round-trips a worksheet tab color, stored lowercase', () => {
    const decoded = decodeRsfWorkbook(
      encodeRsfWorkbook({ ...book, sheets: [{ ...sheet, tabColor: '#287ccf' }] }),
    );
    expect(decoded.ok && decoded.data.sheets[0].tabColor).toBe('#287ccf');
    const t = rsfTree(encodeRsfWorkbook(book));
    t.sheets[0].tabColor = '#1B9247';
    const hand = decodeTree(t);
    expect(hand.ok && hand.data.sheets[0].tabColor).toBe('#1b9247');
    expect(rsfTree(encodeRsfWorkbook(book)).sheets[0].tabColor).toBeUndefined();
  });

  it('round-trips nested sheet folders and each worksheet’s folder', () => {
    const data: RsfWorkbookData = {
      ...book,
      folders: [
        { id: 'f1', name: 'Sales' },
        { id: 'f2', name: '2026', parentId: 'f1' },
      ],
      sheets: [{ ...sheet, folderId: 'f2' }],
    };
    const decoded = decodeRsfWorkbook(encodeRsfWorkbook(data));
    expect(decoded.ok && decoded.data.folders).toEqual(data.folders);
    expect(decoded.ok && decoded.data.sheets[0].folderId).toBe('f2');
    const t = rsfTree(encodeRsfWorkbook(data));
    expect(t.folders).toEqual([
      { id: 'f1', name: 'Sales' },
      { id: 'f2', name: '2026', parent: 'f1' },
    ]);
    expect(t.sheets[0].folder).toBe('f2');
    // No folders: neither key is written.
    const plain = rsfTree(encodeRsfWorkbook(book));
    expect(plain.folders).toBeUndefined();
    expect(plain.sheets[0].folder).toBeUndefined();
  });

  it('round-trips data-validation rules as A1 ranges', () => {
    const validations: CellValidation[] = [
      { top: 0, left: 0, bottom: 1, right: 0, rule: { kind: 'list', values: ['a', 'b'] } },
      {
        top: 0,
        left: 1,
        bottom: 0,
        right: 1,
        rule: { kind: 'number', operator: 'lessThanOrEqual', value1: '9.5' },
      },
    ];
    const data: RsfWorkbookData = { ...book, sheets: [{ ...sheet, validations }] };
    const decoded = decodeRsfWorkbook(encodeRsfWorkbook(data));
    expect(decoded.ok && decoded.data.sheets[0].validations).toEqual(validations);
    const t = rsfTree(encodeRsfWorkbook(data));
    expect(t.sheets[0].validations).toEqual([
      { range: 'A1:A2', list: ['a', 'b'] },
      { range: 'B1:B1', max: 9.5 },
    ]);
    expect(rsfTree(encodeRsfWorkbook(book)).sheets[0].validations).toBeUndefined();
  });

  it('round-trips column-schema rules: whole numbers, text length, dates, required, to the end', () => {
    const validations: CellValidation[] = [
      {
        top: 1,
        left: 0,
        bottom: 2,
        right: 0,
        rule: { kind: 'integer', operator: 'greaterThanOrEqual', value1: '0' },
        toEnd: true,
      },
      {
        top: 0,
        left: 1,
        bottom: 2,
        right: 1,
        rule: { kind: 'textLength', operator: 'between', value1: '1', value2: '8' },
        required: true,
      },
      {
        top: 0,
        left: 2,
        bottom: 0,
        right: 2,
        rule: { kind: 'date', operator: 'greaterThanOrEqual', value1: '2026-01-01' },
      },
      { top: 1, left: 2, bottom: 1, right: 2, rule: { kind: 'number' } },
    ];
    const data: RsfWorkbookData = { ...book, sheets: [{ ...sheet, validations }] };
    const decoded = decodeRsfWorkbook(encodeRsfWorkbook(data));
    expect(decoded.ok && decoded.data.sheets[0].validations).toEqual(validations);
    expect(rsfTree(encodeRsfWorkbook(data)).sheets[0].validations).toEqual([
      { range: 'A2:A3', min: 0, integer: true, toEnd: true },
      { range: 'B1:B3', type: 'textLength', min: 1, max: 8, required: true },
      { range: 'C1:C1', type: 'date', min: '2026-01-01' },
      { range: 'C2:C2' },
    ]);
  });

  it.each([
    ['a lowercase range', { range: 'a1:A1', list: ['x'] }],
    ['a range outside the worksheet', { range: 'A1:Z99', list: ['x'] }],
    ['a reversed range', { range: 'A2:A1', list: ['x'] }],
    ['an empty list value', { range: 'A1:A1', list: [''] }],
    ['a list and a bound', { range: 'A1:A1', list: ['x'], min: 1 }],
    ['min above max', { range: 'A1:A1', min: 2, max: 1 }],
    ['a text bound', { range: 'A1:A1', min: '1' }],
    ['an unknown type', { range: 'A1:A1', type: 'time' }],
    ['a list with a type', { range: 'A1:A1', list: ['x'], type: 'date' }],
    ['a text length with no bound', { range: 'A1:A1', type: 'textLength' }],
    ['a fractional text length', { range: 'A1:A1', type: 'textLength', max: 1.5 }],
    ['integer on a text length', { range: 'A1:A1', type: 'textLength', max: 3, integer: true }],
    ['integer on a list', { range: 'A1:A1', list: ['x'], integer: true }],
    ['a date that does not exist', { range: 'A1:A1', type: 'date', min: '2026-02-30' }],
    ['a numeric date', { range: 'A1:A1', type: 'date', min: 20260101 }],
    ['required set to false', { range: 'A1:A1', list: ['x'], required: false }],
    ['toEnd given as a string', { range: 'A1:A1', list: ['x'], toEnd: 'yes' }],
  ])('rejects a validation with %s', (_, rule) => {
    const t = rsfTree(encodeRsfWorkbook(book));
    t.sheets[0].validations = [rule];
    expect(decodeTree(t)).toMatchObject({ ok: false, error: 'bad-shape' });
  });

  it('rejects validations on a source worksheet', () => {
    const t = rsfTree(
      encodeRsfWorkbook({
        delimiter: ',',
        sheets: [{ id: 'm', name: 'M', kind: 'markdown', rowCount: 1, columnCount: 1, cells: [] }],
      }),
    );
    t.sheets[0].validations = [{ range: 'A1:A1', list: ['x'] }];
    expect(decodeTree(t)).toMatchObject({ ok: false, error: 'bad-shape' });
  });

  it('round-trips version history snapshots, which decode on their own', () => {
    const snapshot = versionOf(1_700_000_000_000, book);
    const decoded = decodeRsfWorkbook(
      encodeRsfWorkbook({ ...book, history: [snapshot], historyMaxOverride: 3 }),
    );
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.data.historyMaxOverride).toBe(3);
    expect(decoded.data.history).toHaveLength(1);
    expect(decoded.data.history?.[0].timestamp).toBe(snapshot.timestamp);
    const restored = decodeRsfHistorySnapshot(decoded.data.history![0]);
    expect(restored.ok && restored.data.sheets[0].cells).toEqual(sheet.cells);
  });

  it('stores history as deltas and rebuilds every snapshot byte-for-byte', () => {
    const v1: RsfWorkbookData = { ...book, updatedAt: 1_700_000_000_000 };
    const v2: RsfWorkbookData = {
      ...v1,
      timezone: 'Asia/Tokyo', // a key added in the middle of the object
      sheets: [{ ...sheet, cells: [...sheet.cells, [1, 1, 'edited']] }],
    };
    const v3: RsfWorkbookData = {
      ...v2,
      sheets: [
        {
          ...sheet,
          rowCount: 4,
          cells: [
            [0, 0, 'name'],
            [1, 0, 'inserted'],
            [2, 1, 'edited'],
            [3, 1, 'multi\nline'],
          ],
        },
        { id: 's2', name: 'Two', rowCount: 1, columnCount: 1, cells: [[0, 0, 'new sheet']] },
      ],
    };
    const history = [v1, v2, v3].map((v, i) => versionOf(1_700_000_000_000 + i, v));
    const encoded = encodeRsfWorkbook({ ...v3, history });
    const stored = rsfTree(encoded).history as { deltas: unknown[]; snapshots?: unknown };
    expect(stored.snapshots).toBeUndefined();
    expect(stored.deltas).toHaveLength(3);
    const decoded = decodeRsfWorkbook(encoded);
    expect(decoded.ok && JSON.stringify(versionsOf(decoded.data.history))).toBe(
      JSON.stringify(versionsOf(history)),
    );
  });

  it('opens a file whose version further back does not fit, and fails only that version', () => {
    const t = rsfTree(
      encodeRsfWorkbook({ ...book, history: [1, 2, 3].map((n) => versionOf(1_700_000_000_000 + n, book)) }),
    );
    t.history.deltas[0].delta = { o: { sheets: { a: [[5, { v: 1 }]] } } };
    const decoded = decodeTree(t);
    if (!decoded.ok) throw new Error(decoded.error);
    expect(decoded.data.history!.map((version) => decodeRsfHistorySnapshot(version).ok)).toEqual([
      false,
      true,
      true,
    ]);
  });

  it('keeps a long history small: each save adds only what changed', () => {
    const rows = Array.from({ length: 500 }, (_, r): [number, number, string] => [r, 0, `row ${r}`]);
    const big: RsfWorksheetData = { id: 's1', name: 'S', rowCount: 500, columnCount: 1, cells: rows };
    const history = Array.from({ length: 20 }, (_, i) =>
      versionOf(1_700_000_000_000 + i, {
        delimiter: ',',
        sheets: [{ ...big, cells: [...rows, [499, 0, `save ${i}`]] }],
      }),
    );
    const withHistory = rsfJsonText({ delimiter: ',', sheets: [big], history }).length;
    const without = rsfJsonText({ delimiter: ',', sheets: [big] }).length;
    // Twenty full copies would add about 150 KB; twenty deltas add about 2.4 KB.
    expect(withHistory - without).toBeLessThan(4_000);
  });

  it('reads full-copy snapshots, as earlier releases wrote them', () => {
    const t = JSON.parse(rsfJsonText(book)) as Record<string, unknown>;
    const workbook = JSON.parse(JSON.stringify(rsfContent(book))) as unknown;
    t.history = { enabled: true, snapshots: [{ at: '2023-11-14T22:13:20.000Z', workbook }] };
    const decoded = decodeTree(t);
    expect(decoded.ok && versionsOf(decoded.data.history)).toEqual([
      { timestamp: 1_700_000_000_000, workbook },
    ]);
  });

  it('keeps hostile-looking text as plain strings', () => {
    const data: RsfWorkbookData = {
      delimiter: ',',
      sheets: [{ ...sheet, cells: [[0, 0, '<script>alert(1)</script>']], name: '"},{"x":1' }],
    };
    const decoded = decodeRsfWorkbook(encodeRsfWorkbook(data));
    expect(decoded.ok && decoded.data.sheets[0]).toMatchObject({
      name: '"},{"x":1',
      cells: [[0, 0, '<script>alert(1)</script>']],
    });
  });
});

describe('.rsf codec: compact JSON', () => {
  it('writes compact JSON with no whitespace and trims trailing empty cells', () => {
    const text = rsfJsonText(book);
    expect(text).toContain('"cells":[["name","","=A1&\\"!\\""],[],["","multi\\nline"]]');
    expect(text).not.toMatch(/\n|": /);
  });

  it('writes a source worksheet as one array element per line of text', () => {
    const text = rsfJsonText({
      delimiter: ',',
      sheets: [
        { id: 'm', name: 'M', kind: 'markdown', rowCount: 1, columnCount: 1, cells: [[0, 0, '# T\nbody']] },
      ],
    });
    expect(text).toContain('"lines":["# T","body"]');
  });

  it('still reads a pretty-printed file, as earlier releases wrote', () => {
    const pretty = JSON.stringify(JSON.parse(rsfJsonText(book)), null, 2);
    expect(decodeRsfWorkbook(packRsfJsonText(pretty))).toMatchObject({ ok: true, data: book });
  });

  it('leaves the defaults out: UTC, English, history on with no snapshots, grid-only fields', () => {
    const tree = rsfTree(
      encodeRsfWorkbook({
        ...book,
        timezone: 'UTC',
        displayLanguage: 'en',
        historyEnabled: true,
        history: [],
      }),
    );
    expect(tree.timezone).toBeUndefined();
    expect(tree.language).toBeUndefined();
    expect(tree.history).toBeUndefined();
    expect(tree.sheets[0].locked).toBeUndefined();
    expect(tree.sheets[0].lines).toBeUndefined();
  });

  it('says a style once, with the cells that have it, and keys comments by A1 reference', () => {
    const tree = rsfTree(
      encodeRsfWorkbook({
        ...book,
        sheets: [{ ...sheet, styles: stylesOf([[2, 1, { bold: true }]]), comments: [[0, 2, 'note']] }],
      }),
    );
    expect(tree.version).toBe(2);
    expect(tree.sheets[0].looks).toEqual([{ cells: ['B3'], style: { bold: true } }]);
    expect(tree.sheets[0].styles).toBeUndefined();
    expect(tree.sheets[0].comments).toEqual({ C1: 'note' });
  });
});

describe('.rsf codec: validation of hand-edited files', () => {
  const tree = () => rsfTree(encodeRsfWorkbook(book));

  it('ignores unknown keys', () => {
    const t = tree();
    t.futureFeature = { a: 1 };
    t.sheets[0].another = true;
    expect(decodeTree(t).ok).toBe(true);
  });

  it('rejects a missing or wrong format name as bad-shape', () => {
    const t = tree();
    t.format = 'something-else';
    expect(decodeTree(t)).toEqual({ ok: false, error: 'bad-shape' });
  });

  it('rejects an unknown document version as bad-version', () => {
    const t = tree();
    t.version = 3;
    expect(decodeTree(t)).toEqual({ ok: false, error: 'bad-version' });
  });

  it.each([
    ['a number as a cell', (t: ReturnType<typeof tree>) => (t.sheets[0].cells[0][0] = 5)],
    ['a row wider than the sheet', (t: ReturnType<typeof tree>) => t.sheets[0].cells[0].push('a', 'b')],
    ['more rows than the sheet', (t: ReturnType<typeof tree>) => t.sheets[0].cells.push([], [], [])],
    ['no sheets', (t: ReturnType<typeof tree>) => (t.sheets = [])],
    ['an unknown worksheet kind', (t: ReturnType<typeof tree>) => (t.sheets[0].kind = 'chart')],
    [
      'a style on a cell outside the sheet',
      (t: ReturnType<typeof tree>) => (t.sheets[0].styles = { Z9: {} }),
    ],
    ['a malformed A1 key', (t: ReturnType<typeof tree>) => (t.sheets[0].comments = { a1: 'x' })],
    [
      'a color that is not hex',
      (t: ReturnType<typeof tree>) => (t.sheets[0].styles = { A1: { textColor: 'red' } }),
    ],
    ['duplicate worksheet ids', (t: ReturnType<typeof tree>) => t.sheets.push({ ...t.sheets[0], name: 'B' })],
    ['a non-boolean flag', (t: ReturnType<typeof tree>) => (t.sheets[0].locked = 'yes')],
    ['a tab color that is not hex', (t: ReturnType<typeof tree>) => (t.sheets[0].tabColor = 'blue')],
    ['a tab color that is not a string', (t: ReturnType<typeof tree>) => (t.sheets[0].tabColor = 5)],
    ['a worksheet in an unknown folder', (t: ReturnType<typeof tree>) => (t.sheets[0].folder = 'f9')],
    [
      'a folder whose parent is unknown',
      (t: ReturnType<typeof tree>) => (t.folders = [{ id: 'f1', name: 'A', parent: 'f9' }]),
    ],
    [
      'folders inside each other',
      (t: ReturnType<typeof tree>) =>
        (t.folders = [
          { id: 'f1', name: 'A', parent: 'f2' },
          { id: 'f2', name: 'B', parent: 'f1' },
        ]),
    ],
    [
      'duplicate folder ids',
      (t: ReturnType<typeof tree>) =>
        (t.folders = [
          { id: 'f1', name: 'A' },
          { id: 'f1', name: 'B' },
        ]),
    ],
    ['a folder with an empty name', (t: ReturnType<typeof tree>) => (t.folders = [{ id: 'f1', name: ' ' }])],
    ['folders that are not a list', (t: ReturnType<typeof tree>) => (t.folders = { id: 'f1' })],
    ['a history limit of 0', (t: ReturnType<typeof tree>) => (t.history = { limit: 0 })],
    [
      'a snapshot without a time',
      (t: ReturnType<typeof tree>) => (t.history = { snapshots: [{ workbook: {} }] }),
    ],
    [
      'both full snapshots and deltas',
      (t: ReturnType<typeof tree>) => (t.history = { snapshots: [], deltas: [] }),
    ],
    [
      'a delta that does not fit the document',
      (t: ReturnType<typeof tree>) =>
        (t.history = {
          deltas: [{ at: '2025-01-01T00:00:00Z', delta: { o: { sheets: { a: [[5, { v: 1 }]] } } } }],
        }),
    ],
    [
      'a delta of an unknown form',
      (t: ReturnType<typeof tree>) =>
        (t.history = { deltas: [{ at: '2025-01-01T00:00:00Z', delta: { x: 1 } }] }),
    ],
    [
      'a delta that yields no workbook object',
      (t: ReturnType<typeof tree>) =>
        (t.history = { deltas: [{ at: '2025-01-01T00:00:00Z', delta: { v: [] } }] }),
    ],
  ])('rejects %s as bad-shape', (_label, edit) => {
    const t = tree();
    edit(t);
    expect(decodeTree(t)).toEqual({ ok: false, error: 'bad-shape' });
  });

  it.each([
    ['a sheet over the row limit', (t: ReturnType<typeof tree>) => (t.sheets[0].rows = 2_000_001)],
    [
      'more snapshots than the hard ceiling',
      (t: ReturnType<typeof tree>) =>
        (t.history = {
          snapshots: Array.from({ length: MAX_RSF_HISTORY_SNAPSHOTS + 1 }, () => ({
            at: '2025-01-01T00:00:00Z',
            workbook: {},
          })),
        }),
    ],
  ])('rejects %s as too-large', (_label, edit) => {
    const t = tree();
    edit(t);
    expect(decodeTree(t)).toEqual({ ok: false, error: 'too-large' });
  });

  it('falls back to the first worksheet when the active one does not exist', () => {
    const t = tree();
    t.activeSheet = 'missing';
    const decoded = decodeTree(t);
    expect(decoded.ok && decoded.data.activeSheetId).toBe('s1');
  });

  it('rejects text that is not JSON as bad-shape', () => {
    expect(decodeRsfWorkbook(packRsfJsonText('{"format": "refrain-sheet",'))).toEqual({
      ok: false,
      error: 'bad-shape',
    });
  });
});

describe('.rsf codec: the container', () => {
  it('rejects non-RSF bytes as bad-magic', () => {
    for (const bytes of [
      new Uint8Array(0),
      new Uint8Array([1, 2, 3]),
      new Uint8Array(40),
      writeRawZstdFrame(new Uint8Array(4)),
    ]) {
      expect(decodeRsfWorkbook(bytes)).toEqual({ ok: false, error: 'bad-magic' });
    }
  });

  it('refuses the binary format of earlier releases as legacy-format', () => {
    for (const magic of [
      [0x52, 0x53, 0x46, 0x31],
      [0x52, 0x43, 0x53, 0x56],
    ]) {
      const bytes = new Uint8Array(40);
      bytes.set(magic, 0);
      expect(decodeRsfWorkbook(bytes)).toEqual({ ok: false, error: 'legacy-format' });
    }
  });

  it('rejects a checksum mismatch', () => {
    const bytes = encodeRsfWorkbook(book);
    bytes[16] ^= 0xff; // the stored CRC-32
    expect(decodeRsfWorkbook(bytes)).toEqual({ ok: false, error: 'checksum' });
  });

  it('rejects a declared length over the ceiling as too-large, before decompressing anything', () => {
    const bytes = encodeRsfWorkbook(book);
    new DataView(bytes.buffer).setUint32(12, MAX_RSF_BODY_BYTES + 1, true);
    expect(decodeRsfWorkbook(bytes)).toEqual({ ok: false, error: 'too-large' });
  });

  it('rejects a frame that decompresses to a different length (a bomb or a truncation) as bad-shape', () => {
    const bytes = encodeRsfWorkbook(book);
    const view = new DataView(bytes.buffer);
    view.setUint32(12, view.getUint32(12, true) - 1, true);
    expect(decodeRsfWorkbook(bytes)).toEqual({ ok: false, error: 'bad-shape' });
    expect(decodeRsfWorkbook(encodeRsfWorkbook(book).subarray(0, 30))).toEqual({
      ok: false,
      error: 'bad-shape',
    });
  });

  it('unpackRsfJsonText returns the JSON text, or null for an invalid container', () => {
    expect(unpackRsfJsonText(encodeRsfWorkbook(book))).toBe(rsfJsonText(book));
    expect(unpackRsfJsonText(new Uint8Array(3))).toBeNull();
  });
});

describe('.rsf codec: Raw-block Zstandard frames (JS fallback)', () => {
  it('splits a large body into 128 KiB Raw blocks and reads it back', () => {
    const body = new Uint8Array(300_000).map((_, i) => i % 251);
    const frame = writeRawZstdFrame(body);
    expect(readSimpleZstdFrame(frame, body.length)).toEqual(body);
    expect(readSimpleZstdFrame(frame, body.length - 1)).toBeNull();
  });

  it('writes an empty body as a single empty last block', () => {
    const frame = writeRawZstdFrame(new Uint8Array(0));
    expect(readSimpleZstdFrame(frame, 0)).toEqual(new Uint8Array(0));
  });
});

describe('.rsf codec: WASM engine', () => {
  beforeAll(async () => {
    await initCsvEngine();
    setCsvEngineForTesting('wasm');
  });
  afterAll(() => setCsvEngineForTesting('js'));

  it('compresses, and still reads what the JS fallback wrote', () => {
    const big: RsfWorkbookData = {
      delimiter: ',',
      sheets: [
        {
          ...sheet,
          rowCount: 500,
          cells: Array.from({ length: 500 }, (_, r): [number, number, string] => [
            r,
            0,
            `row ${r} repeated text`,
          ]),
        },
      ],
    };
    const compressed = encodeRsfWorkbook(big);
    expect(getRsfCodec().compresses).toBe(true);
    expect(compressed.length).toBeLessThan(new TextEncoder().encode(rsfJsonText(big)).length / 3);
    expect(decodeRsfWorkbook(compressed).ok).toBe(true);

    setCsvEngineForTesting('js');
    const raw = encodeRsfWorkbook(big);
    const underJs = decodeRsfWorkbook(compressed);
    setCsvEngineForTesting('wasm');
    expect(underJs).toEqual({ ok: false, error: 'unsupported-compression' });
    expect(decodeRsfWorkbook(raw).ok).toBe(true);
  });

  it('detects a corrupted compressed frame', () => {
    const bytes = encodeRsfWorkbook(book);
    // Inside the compressed data (the frame's last 4 bytes are its own
    // XXH64 checksum, which the container's CRC-32 makes redundant).
    bytes[Math.floor((20 + bytes.length) / 2)] ^= 0x55;
    const decoded = decodeRsfWorkbook(bytes);
    expect(decoded.ok).toBe(false);
    if (!decoded.ok) expect(['checksum', 'bad-shape']).toContain(decoded.error);
  });

  it('RsfDocument saves and reopens through the compressed format', () => {
    const doc = RsfDocument.empty('b.rsf', 3, 3);
    doc.setCell(1, 1, '=1+2');
    const reopened = RsfDocument.fromBytes(doc.toBytes(), 'b.rsf');
    expect(reopened.ok && reopened.doc.getDisplayValue(1, 1)).toBe('3');
  });
});
