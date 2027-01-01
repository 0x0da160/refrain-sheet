// SPDX-License-Identifier: MIT
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CHANGE_RECORD_MAX_BYTES,
  CHANGE_RECORD_MAX_CHANGES,
  CHANGE_RECORD_NOTE_MAX,
  changeRecordFileName,
  changeRecordJson,
  changesOfSave,
  describeCsvFile,
  localTimestamp,
  readChangeRecord,
  sha256Hex,
  tooManyChangesForRecord,
  withSavedValues,
  type ChangeRecord,
  type ChangeRecordChanges,
} from '../../../src/core/csv/change-record';
import { LosslessDocument } from '../../../src/core/csv/lossless-document';
import { makeRowsReady } from '../../../src/core/csv/row-insertion';
import { runAtOnce } from '../../../src/core/paced-work';
import { deleteRows, doc, enc, saved, utf8 } from '../../support/helpers';

const nodeSha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

const NO_COUNTS: ChangeRecordChanges['counts'] = {
  cells: 0,
  restyledCells: 0,
  addedRows: 0,
  deletedRows: 0,
  movedRows: 0,
  movedColumns: 0,
  notes: 0,
};

function sampleRecord(overrides: Partial<ChangeRecord> = {}): ChangeRecord {
  const file = {
    name: 'members.csv',
    sha256: 'a'.repeat(64),
    bytes: 120,
    encoding: 'utf-8' as const,
    bom: false,
    lineEndings: 'crlf' as const,
    rows: 4,
  };
  return {
    of: 'save',
    made: '2026-12-16T17:40:00+09:00',
    app: '0.10.19',
    before: file,
    after: { ...file, sha256: 'b'.repeat(64), rows: 3 },
    matching: null,
    leftOut: [],
    values: true,
    counts: { ...NO_COUNTS, cells: 1, deletedRows: 1 },
    cells: [
      { row: 1, col: 1, beforeRow: 1, beforeCol: 1, heading: 'name', before: ' Yamada ', after: 'Yamada' },
    ],
    addedRows: [],
    deletedRows: [{ row: 3, values: ['3', 'Sato'] }],
    columns: { added: [], deleted: [], renamed: [] },
    moved: [],
    writing: [],
    steps: [{ tool: 'trim' }],
    check: { sheet: 'Members', rules: 0, cells: 0 },
    note: 'Ticket 42',
    ...overrides,
  };
}

/** A record of two files that uses every key a save has no use for. */
const comparisonRecord = (): ChangeRecord =>
  sampleRecord({
    of: 'comparison',
    after: { ...sampleRecord().after, name: 'book.xlsx', sheet: 'Members', encoding: null, bom: null },
    matching: { by: 'columns', columns: [{ col: 0, heading: 'id' }], repeated: 2 },
    leftOut: [{ col: 4, heading: 'updated' }],
    counts: {
      ...NO_COUNTS,
      cells: 1,
      restyledCells: 1,
      addedRows: 1,
      movedRows: 3,
      movedColumns: 1,
      notes: 1,
    },
    cells: [
      {
        ...{ row: 2, col: 1, beforeRow: 1, beforeCol: 2, heading: 'name', key: ['7'] },
        ...{ before: 'Ito', after: 'Sato' },
      },
      {
        ...{ row: 3, col: 1, beforeRow: 2, beforeCol: 2, heading: 'name', key: ['8'] },
        ...{ before: 'Abe ', after: 'Abe', style: 'spaces' },
      },
    ],
    addedRows: [{ row: 5, values: ['9', 'Mori'] }],
    deletedRows: [],
    columns: {
      added: [{ col: 3, heading: 'area' }],
      deleted: [{ col: 1, heading: 'kana' }],
      renamed: [{ col: 0, beforeCol: 0, before: 'no', after: 'id' }],
    },
    moved: [{ col: 2, heading: 'address', rows: 194, offset: -1 }],
    writing: [
      { kind: 'encoding', before: 'shift_jis', after: 'utf-8', count: 0 },
      { kind: 'quotes', before: 944, after: 0, count: 944 },
    ],
    steps: [],
  });

/** Two files whose bytes were not looked at, as of a workbook that is open. */
function comparisonWithoutHashes(): ChangeRecord {
  const record = comparisonRecord();
  const unknown = { sha256: null, bytes: null, encoding: null, bom: null, lineEndings: null };
  return { ...record, before: { ...record.before, ...unknown }, after: { ...record.after, ...unknown } };
}

describe('sha256Hex', () => {
  it('gives the standard digests as lowercase hexadecimal', async () => {
    expect(await sha256Hex(utf8(''))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(await sha256Hex(utf8('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('hashes only the bytes of a view into a larger buffer', async () => {
    const buffer = utf8('xxabcxx');
    expect(await sha256Hex(buffer.subarray(2, 5))).toBe(nodeSha256(utf8('abc')));
  });

  it('says it needs WebCrypto when the page has none', async () => {
    await expect(sha256Hex(utf8('abc'), null)).rejects.toThrow('needs-webcrypto');
  });
});

describe('describeCsvFile', () => {
  it('describes the bytes as opened: hash, size, encoding, BOM, line endings and rows', async () => {
    const bytes = utf8('\ufeffid,name\r\n1,a\r\n2,b\r\n');
    const file = await describeCsvFile(doc(bytes), 'members.csv');
    expect(file).toEqual({
      name: 'members.csv',
      sha256: nodeSha256(bytes),
      bytes: bytes.length,
      encoding: 'utf-8',
      bom: true,
      lineEndings: 'crlf',
      rows: 3,
    });
  });

  it('names mixed line endings, a lone row without one, and the encoding', async () => {
    const endingsOf = async (text: string): Promise<unknown> =>
      (await describeCsvFile(doc(text), 'a.csv')).lineEndings;
    expect(await endingsOf('a\r\nb\nc\r')).toBe('mixed');
    expect(await endingsOf('a,b')).toBe('none');
    expect(await endingsOf('a\nb\n')).toBe('lf');
    expect(await endingsOf('a\rb\r')).toBe('cr');
    const sjis = doc(enc('氏名,住所\r\n山田,東京\r\n', 'shift_jis'), { encoding: 'shift_jis' });
    expect(await describeCsvFile(sjis, 'a.csv')).toMatchObject({
      ...{ encoding: 'shift_jis', bom: false, rows: 2 },
    });
  });

  it('describes the file before while edits and deletions wait, and the file after once saved', async () => {
    const bytes = utf8('id,name\n1, a \n2,b\n3,c\n');
    const document = doc(bytes);
    document.setValue(1, 1, 'a');
    deleteRows(document, [2]);
    const before = await describeCsvFile(document, 'members.csv');
    expect(before).toMatchObject({ sha256: nodeSha256(bytes), bytes: bytes.length, rows: 4 });
    const written = saved(document);
    const after = await describeCsvFile(LosslessDocument.fromBytes(written), 'members.csv');
    expect(after).toMatchObject({ sha256: nodeSha256(written), bytes: written.length, rows: 3 });
    expect(after.sha256).not.toBe(before.sha256);
  });
});

describe('changesOfSave', () => {
  function edited(): LosslessDocument {
    const document = doc('id,name,city\n1, Yamada ,Tokyo\n2,Sato,Osaka\n3,Ito,Nagoya\n');
    deleteRows(document, [2]);
    // After the deletion, row 3 (from 1) of the sheet is the file's fourth row.
    document.setValue(1, 1, 'Yamada');
    document.setValue(2, 2, '');
    return document;
  }

  it('lists an edited cell by its place in both files and a deleted row by its row before the save', () => {
    const changes = changesOfSave(edited(), true);
    expect(changes.counts).toEqual({ ...NO_COUNTS, cells: 2, deletedRows: 1 });
    expect(changes.cells).toEqual([
      { row: 1, col: 1, beforeRow: 1, beforeCol: 1, heading: 'name', before: ' Yamada ', after: 'Yamada' },
      { row: 2, col: 2, beforeRow: 3, beforeCol: 2, heading: 'city', before: 'Nagoya', after: '' },
    ]);
    expect(changes.deletedRows).toEqual([{ row: 2, values: ['2', 'Sato', 'Osaka'] }]);
    expect(changes.addedRows).toEqual([]);
  });

  it('leaves out headings without a heading row', () => {
    const [first] = changesOfSave(edited(), false).cells;
    expect(first).toEqual({
      ...{ row: 1, col: 1, beforeRow: 1, beforeCol: 1 },
      ...{ before: ' Yamada ', after: 'Yamada' },
    });
  });

  it('gives no heading to a cell of the heading row itself', () => {
    const document = doc('id,name\n1,a\n');
    document.setValue(0, 1, 'Name');
    const [cell] = changesOfSave(document, true).cells;
    expect(cell).toMatchObject({ row: 0, col: 1, before: 'name', after: 'Name' });
    expect(cell).not.toHaveProperty('heading');
  });

  it('reads a deleted row as the file holds it, an earlier edit in it left out', () => {
    const document = doc('a,"b\r\nc"\nd,e\n');
    document.setValue(0, 0, 'edited');
    deleteRows(document, [0]);
    const { deletedRows } = changesOfSave(document, false);
    expect(deletedRows).toEqual([{ row: 0, values: ['a', 'b\r\nc'] }]);
  });

  it('lists an added row with its values, and its cells nowhere else', () => {
    const ready = runAtOnce(
      makeRowsReady(doc('id,name\n1,a\n2,b\n'), { at: 2, count: 1, values: () => ['9', 'new'] }),
    );
    const document = ready!.doc;
    document.restoreRecords(ready!.records);
    document.setValue(3, 1, 'B');
    const changes = changesOfSave(document, true);
    expect(changes.addedRows).toEqual([{ row: 2, values: ['9', 'new'] }]);
    expect(changes.cells).toEqual([
      { row: 3, col: 1, beforeRow: 2, beforeCol: 1, heading: 'name', before: 'b', after: 'B' },
    ]);
    expect(changes.counts).toEqual({ ...NO_COUNTS, cells: 1, addedRows: 1 });
  });

  it('gives each value after the save as the saved file holds it', () => {
    const document = doc('id,name\n1,a\n');
    document.setValue(1, 1, 'b');
    const changes = withSavedValues(changesOfSave(document, true), doc('id,name\n1,&#128512;\n'));
    expect(changes.cells[0]).toMatchObject({ before: 'a', after: '&#128512;' });
  });

  it('says when a change is too large for a record', () => {
    const rows = CHANGE_RECORD_MAX_CHANGES + 1;
    const document = doc('x\n'.repeat(rows));
    for (let row = 0; row < CHANGE_RECORD_MAX_CHANGES; row++) document.setValue(row, 0, 'y');
    expect(tooManyChangesForRecord(document)).toBe(false);
    document.setValue(CHANGE_RECORD_MAX_CHANGES, 0, 'y');
    expect(tooManyChangesForRecord(document)).toBe(true);
  });
});

describe('localTimestamp and changeRecordFileName', () => {
  it('writes local time with its offset', () => {
    const ms = Date.UTC(2026, 11, 16, 8, 40, 5);
    expect(localTimestamp(ms, 540)).toBe('2026-12-16T17:40:05+09:00');
    expect(localTimestamp(ms, 0)).toBe('2026-12-16T08:40:05+00:00');
    expect(localTimestamp(ms, -570)).toBe('2026-12-15T23:10:05-09:30');
  });

  it('offers the record under the file name with .change.html', () => {
    expect(changeRecordFileName('members.csv')).toBe('members.change.html');
    expect(changeRecordFileName('data.TSV')).toBe('data.change.html');
    expect(changeRecordFileName('notes')).toBe('notes.change.html');
  });
});

describe('the record JSON', () => {
  it('writes the known keys in a fixed order, with its type and version', () => {
    const json = changeRecordJson(sampleRecord());
    expect(Object.keys(json)).toEqual([
      'type',
      'version',
      'of',
      'made',
      'app',
      'before',
      'after',
      'matching',
      'leftOut',
      'values',
      'counts',
      'cells',
      'addedRows',
      'deletedRows',
      'columns',
      'moved',
      'writing',
      'steps',
      'check',
      'note',
    ]);
    expect(json).toMatchObject({ type: 'refrain-sheet.change-record', version: 2, of: 'save' });
  });

  it('reads back what it writes, of a save and of two files', () => {
    for (const record of [
      sampleRecord(),
      sampleRecord({
        cells: [{ row: 0, col: 0, beforeRow: 0, beforeCol: 0, before: 'a', after: 'b' }],
        check: null,
        note: '',
        steps: [],
      }),
      comparisonRecord(),
      comparisonWithoutHashes(),
    ]) {
      expect(readChangeRecord(JSON.stringify(changeRecordJson(record)))).toEqual({ record });
    }
  });

  it('drops the values when they are left out, whatever the record holds', () => {
    const json = changeRecordJson({ ...comparisonRecord(), values: false });
    expect(json.cells).toEqual([
      { row: 2, col: 1, beforeRow: 1, beforeCol: 2, heading: 'name' },
      { row: 3, col: 1, beforeRow: 2, beforeCol: 2, heading: 'name', style: 'spaces' },
    ]);
    expect(json.addedRows).toEqual([{ row: 5 }]);
    expect(changeRecordJson(sampleRecord({ values: false })).deletedRows).toEqual([{ row: 3 }]);
    expect(readChangeRecord(JSON.stringify(json))).toHaveProperty('record');
  });

  it('keeps lone surrogates and controls exactly through the JSON', () => {
    const odd = 'a\u0000\ud800b\u202e\r\n';
    const place = { row: 1, col: 0, beforeRow: 1, beforeCol: 0 };
    const record = sampleRecord({ cells: [{ ...place, before: odd, after: `${odd}!` }] });
    const back = readChangeRecord(JSON.stringify(changeRecordJson(record)));
    expect(back).toEqual({ record });
  });

  function readWith(change: (json: Record<string, unknown>) => void): unknown {
    const json = JSON.parse(JSON.stringify(changeRecordJson(sampleRecord()))) as Record<string, unknown>;
    change(json);
    const result = readChangeRecord(JSON.stringify(json));
    return 'problem' in result ? result.problem : 'read';
  }

  it('refuses another file, another version, and text that is not JSON or too large', () => {
    expect(readChangeRecord('not json')).toEqual({ problem: 'not-json' });
    expect(readChangeRecord('[]')).toEqual({ problem: 'not-record' });
    expect(readWith((json) => (json.type = 'refrain-sheet.csv-steps'))).toBe('not-record');
    for (const version of [1, 3, 0, '2', null]) {
      expect(readWith((json) => (json.version = version))).toBe('other-version');
    }
    expect(readChangeRecord(' '.repeat(CHANGE_RECORD_MAX_BYTES + 1))).toEqual({ problem: 'too-large' });
  });

  const PLACE = { row: 0, col: 0, beforeRow: 0, beforeCol: 0 };

  it('refuses the whole record for anything unknown, malformed or over a limit', () => {
    const cases: Array<(json: Record<string, unknown>) => void> = [
      (json) => (json.extra = true),
      (json) => delete json.note,
      (json) => (json.of = 'edit'),
      (json) => ((json.before as Record<string, unknown>).name = ''),
      (json) => ((json.before as Record<string, unknown>).sheet = 1),
      (json) => (json.made = '2026-12-16 17:40'),
      (json) => (json.note = 'x'.repeat(CHANGE_RECORD_NOTE_MAX + 1)),
      (json) => ((json.before as Record<string, unknown>).sha256 = 'A'.repeat(64)),
      (json) => ((json.before as Record<string, unknown>).sha256 = 'a'.repeat(63)),
      (json) => ((json.after as Record<string, unknown>).encoding = 'utf-16'),
      (json) => ((json.after as Record<string, unknown>).lineEndings = 'crlf\n'),
      (json) => ((json.after as Record<string, unknown>).bytes = -1),
      (json) => ((json.after as Record<string, unknown>).rows = 1.5),
      (json) => ((json.after as Record<string, unknown>).extra = 1),
      (json) => (json.cells = [{ ...PLACE, before: 'a' }]),
      (json) => (json.cells = [{ ...PLACE, before: 'a', after: 1 }]),
      (json) => (json.cells = [{ row: 0, col: 0, before: 'a', after: 'b' }]),
      (json) => (json.cells = [{ ...PLACE, row: -1, before: 'a', after: 'b' }]),
      (json) => (json.cells = [{ ...PLACE, before: 'a', after: 'b', html: '<b>' }]),
      (json) => (json.cells = [{ ...PLACE, before: 'a', after: 'b', style: 'colour' }]),
      (json) => (json.cells = [{ ...PLACE, before: 'a', after: 'b', key: [1] }]),
      (json) => (json.addedRows = [{ row: 0 }]),
      (json) => (json.matching = { by: 'guess', columns: [], repeated: 0 }),
      (json) => (json.leftOut = [{ col: 0 }]),
      (json) => delete (json.counts as Record<string, unknown>).notes,
      (json) => (json.columns = { added: [], deleted: [] }),
      (json) => (json.moved = [{ col: 0, heading: '', rows: 3, offset: 0.5 }]),
      (json) => (json.writing = [{ kind: 'font', before: 0, after: 1, count: 0 }]),
      (json) => (json.writing = [{ kind: 'quotes', before: -1, after: 1, count: 0 }]),
      (json) => (json.deletedRows = [{ row: 0, values: [1] }]),
      (json) => (json.deletedRows = [{ row: 0 }]),
      (json) => (json.steps = [{ tool: 'trim()' }]),
      (json) => (json.steps = [{ tool: 'trim', columns: [] }]),
      (json) => (json.check = { sheet: 'Members', rules: 0 }),
      (json) => (json.values = 'yes'),
      (json) => {
        json.values = false;
        json.cells = [{ ...PLACE, before: 'a', after: 'b' }];
      },
      (json) => {
        json.values = false;
        json.cells = [];
        json.deletedRows = [{ row: 1, values: ['a'] }];
      },
      (json) =>
        (json.cells = Array.from({ length: CHANGE_RECORD_MAX_CHANGES }, () => ({
          ...PLACE,
          before: '',
          after: '',
        }))),
    ];
    for (const change of cases) {
      expect(readWith(change), change.toString()).toBe('malformed');
    }
  });
});
