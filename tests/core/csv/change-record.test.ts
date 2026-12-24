// SPDX-License-Identifier: MIT
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CHANGE_RECORD_MAX_BYTES,
  CHANGE_RECORD_MAX_CHANGES,
  CHANGE_RECORD_NOTE_MAX,
  changeRecordChanges,
  changeRecordFileName,
  changeRecordJson,
  describeCsvFile,
  localTimestamp,
  readChangeRecord,
  sha256Hex,
  tooManyChangesForRecord,
  type ChangeRecord,
} from '../../../src/core/csv/change-record';
import { LosslessDocument } from '../../../src/core/csv/lossless-document';
import { deleteRows, doc, enc, saved, utf8 } from '../../support/helpers';

const nodeSha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

function sampleRecord(overrides: Partial<ChangeRecord> = {}): ChangeRecord {
  const file = {
    sha256: 'a'.repeat(64),
    bytes: 120,
    encoding: 'utf-8' as const,
    bom: false,
    lineEndings: 'crlf' as const,
    rows: 4,
  };
  return {
    file: 'members.csv',
    made: '2026-12-16T17:40:00+09:00',
    app: '0.10.19',
    before: file,
    after: { ...file, sha256: 'b'.repeat(64), rows: 3 },
    values: true,
    cells: [{ row: 1, col: 1, heading: 'name', before: ' Yamada ', after: 'Yamada' }],
    deletedRows: [{ row: 3, values: ['3', 'Sato'] }],
    steps: [{ tool: 'trim' }],
    check: { sheet: 'Members', rules: 0, cells: 0 },
    note: 'Ticket 42',
    ...overrides,
  };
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
    const file = await describeCsvFile(doc(bytes));
    expect(file).toEqual({
      sha256: nodeSha256(bytes),
      bytes: bytes.length,
      encoding: 'utf-8',
      bom: true,
      lineEndings: 'crlf',
      rows: 3,
    });
  });

  it('names mixed line endings, a lone row without one, and the encoding', async () => {
    expect((await describeCsvFile(doc('a\r\nb\nc\r'))).lineEndings).toBe('mixed');
    expect((await describeCsvFile(doc('a,b'))).lineEndings).toBe('none');
    expect((await describeCsvFile(doc('a\nb\n'))).lineEndings).toBe('lf');
    expect((await describeCsvFile(doc('a\rb\r'))).lineEndings).toBe('cr');
    const sjis = doc(enc('氏名,住所\r\n山田,東京\r\n', 'shift_jis'), { encoding: 'shift_jis' });
    expect(await describeCsvFile(sjis)).toMatchObject({ encoding: 'shift_jis', bom: false, rows: 2 });
  });

  it('describes the file before while edits and deletions wait, and the file after once saved', async () => {
    const bytes = utf8('id,name\n1, a \n2,b\n3,c\n');
    const document = doc(bytes);
    document.setValue(1, 1, 'a');
    deleteRows(document, [2]);
    const before = await describeCsvFile(document);
    expect(before).toMatchObject({ sha256: nodeSha256(bytes), bytes: bytes.length, rows: 4 });
    const written = saved(document);
    const after = await describeCsvFile(LosslessDocument.fromBytes(written));
    expect(after).toMatchObject({ sha256: nodeSha256(written), bytes: written.length, rows: 3 });
    expect(after.sha256).not.toBe(before.sha256);
  });
});

describe('changeRecordChanges', () => {
  function edited(): LosslessDocument {
    const document = doc('id,name,city\n1, Yamada ,Tokyo\n2,Sato,Osaka\n3,Ito,Nagoya\n');
    deleteRows(document, [2]);
    // After the deletion, row 3 (from 1) of the sheet is the file's fourth row.
    document.setValue(1, 1, 'Yamada');
    document.setValue(2, 2, '');
    return document;
  }

  it('lists edited cells by their row after the save and deleted rows by their row before it', () => {
    expect(changeRecordChanges(edited(), { values: true, headingRow: true })).toEqual({
      cells: [
        { row: 1, col: 1, heading: 'name', before: ' Yamada ', after: 'Yamada' },
        { row: 2, col: 2, heading: 'city', before: 'Nagoya', after: '' },
      ],
      deletedRows: [{ row: 2, values: ['2', 'Sato', 'Osaka'] }],
    });
  });

  it('leaves out headings without a heading row, and every value when asked', () => {
    const withoutHeadings = changeRecordChanges(edited(), { values: true, headingRow: false });
    expect(withoutHeadings.cells[0]).toEqual({ row: 1, col: 1, before: ' Yamada ', after: 'Yamada' });
    expect(withoutHeadings.cells[0]).not.toHaveProperty('heading');
    expect(changeRecordChanges(edited(), { values: false, headingRow: true })).toEqual({
      cells: [
        { row: 1, col: 1 },
        { row: 2, col: 2 },
      ],
      deletedRows: [{ row: 2 }],
    });
  });

  it('gives no heading to a cell in row 1 itself', () => {
    const document = doc('id,name\n1,a\n');
    document.setValue(0, 1, 'Name');
    expect(changeRecordChanges(document, { values: true, headingRow: true }).cells).toEqual([
      { row: 0, col: 1, before: 'name', after: 'Name' },
    ]);
  });

  it('reads a deleted row as the file holds it, an earlier edit in it left out', () => {
    const document = doc('a,"b\r\nc"\nd,e\n');
    document.setValue(0, 0, 'edited');
    deleteRows(document, [0]);
    expect(changeRecordChanges(document, { values: true, headingRow: false }).deletedRows).toEqual([
      { row: 0, values: ['a', 'b\r\nc'] },
    ]);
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
      'file',
      'made',
      'app',
      'before',
      'after',
      'values',
      'cells',
      'deletedRows',
      'steps',
      'check',
      'note',
    ]);
    expect(json).toMatchObject({ type: 'refrain-sheet.change-record', version: 1 });
  });

  it('reads back what it writes, with or without values', () => {
    for (const record of [
      sampleRecord(),
      sampleRecord({
        cells: [{ row: 0, col: 0, before: 'a', after: 'b' }],
        check: null,
        note: '',
        steps: [],
      }),
      sampleRecord({ values: false, cells: [{ row: 1, col: 1 }], deletedRows: [{ row: 3 }] }),
    ]) {
      expect(readChangeRecord(JSON.stringify(changeRecordJson(record)))).toEqual({ record });
    }
  });

  it('drops the values when they are left out, whatever the record holds', () => {
    const json = changeRecordJson(sampleRecord({ values: false }));
    expect(json.cells).toEqual([{ row: 1, col: 1 }]);
    expect(json.deletedRows).toEqual([{ row: 3 }]);
  });

  it('keeps lone surrogates and controls exactly through the JSON', () => {
    const odd = 'a\u0000\ud800b\u202e\r\n';
    const record = sampleRecord({ cells: [{ row: 1, col: 0, before: odd, after: `${odd}!` }] });
    const back = readChangeRecord(JSON.stringify(changeRecordJson(record)));
    expect(back).toEqual({ record });
  });

  function readWith(change: (json: Record<string, unknown>) => void): unknown {
    const json = JSON.parse(JSON.stringify(changeRecordJson(sampleRecord()))) as Record<string, unknown>;
    change(json);
    const result = readChangeRecord(JSON.stringify(json));
    return 'problem' in result ? result.problem : 'read';
  }

  it('refuses another file, a newer version, and text that is not JSON or too large', () => {
    expect(readChangeRecord('not json')).toEqual({ problem: 'not-json' });
    expect(readChangeRecord('[]')).toEqual({ problem: 'not-record' });
    expect(readWith((json) => (json.type = 'refrain-sheet.csv-steps'))).toBe('not-record');
    expect(readWith((json) => (json.version = 2))).toBe('newer-version');
    expect(readWith((json) => (json.version = 0))).toBe('not-record');
    expect(readWith((json) => (json.version = '1'))).toBe('not-record');
    expect(readChangeRecord(' '.repeat(CHANGE_RECORD_MAX_BYTES + 1))).toEqual({ problem: 'too-large' });
  });

  it('refuses the whole record for anything unknown, malformed or over a limit', () => {
    const cases: Array<(json: Record<string, unknown>) => void> = [
      (json) => (json.extra = true),
      (json) => delete json.note,
      (json) => (json.file = ''),
      (json) => (json.made = '2026-12-16 17:40'),
      (json) => (json.note = 'x'.repeat(CHANGE_RECORD_NOTE_MAX + 1)),
      (json) => ((json.before as Record<string, unknown>).sha256 = 'A'.repeat(64)),
      (json) => ((json.before as Record<string, unknown>).sha256 = 'a'.repeat(63)),
      (json) => ((json.after as Record<string, unknown>).encoding = 'utf-16'),
      (json) => ((json.after as Record<string, unknown>).lineEndings = 'crlf\n'),
      (json) => ((json.after as Record<string, unknown>).bytes = -1),
      (json) => ((json.after as Record<string, unknown>).rows = 1.5),
      (json) => ((json.after as Record<string, unknown>).extra = 1),
      (json) => (json.cells = [{ row: 0, col: 0, before: 'a' }]),
      (json) => (json.cells = [{ row: 0, col: 0, before: 'a', after: 1 }]),
      (json) => (json.cells = [{ row: -1, col: 0, before: 'a', after: 'b' }]),
      (json) => (json.cells = [{ row: 0, col: 0, before: 'a', after: 'b', html: '<b>' }]),
      (json) => (json.deletedRows = [{ row: 0, values: [1] }]),
      (json) => (json.deletedRows = [{ row: 0 }]),
      (json) => (json.steps = [{ tool: 'trim()' }]),
      (json) => (json.steps = [{ tool: 'trim', columns: [] }]),
      (json) => (json.check = { sheet: 'Members', rules: 0 }),
      (json) => (json.values = 'yes'),
      (json) => {
        json.values = false;
        json.cells = [{ row: 0, col: 0, before: 'a', after: 'b' }];
      },
      (json) => {
        json.values = false;
        json.cells = [];
        json.deletedRows = [{ row: 1, values: ['a'] }];
      },
      (json) =>
        (json.cells = Array.from({ length: CHANGE_RECORD_MAX_CHANGES }, () => ({
          row: 0,
          col: 0,
          before: '',
          after: '',
        }))),
    ];
    for (const change of cases) {
      expect(readWith(change), change.toString()).toBe('malformed');
    }
  });
});
