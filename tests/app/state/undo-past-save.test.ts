// SPDX-License-Identifier: MIT
// Undo and redo across saves (knowledge/domains/undo-redo-and-history.md):
// the table goes back step by step, "unsaved" says exactly whether it differs
// from the file, and going all the way back gives the very bytes that were opened.
import * as fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { AppState, type Tab } from '../../../src/app/state';
import { initCsvEngine } from '../../../src/core/csv/engine';
import { LosslessDocument } from '../../../src/core/csv/lossless-document';
import { KEEP_SAVE_OPTIONS, type SaveOptions } from '../../../src/core/csv/serializer';
import { asCsv, concat, doc as csv, docInPieces, saved, savedAndRead, utf8 } from '../../support/helpers';

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

const rowsOf = (doc: LosslessDocument): string[][] =>
  Array.from({ length: doc.rowCount }, (_, row) =>
    Array.from({ length: doc.fieldCount(row) }, (_, col) => doc.getValue(row, col)),
  );

/** A table in the app, and the file it is saved in. */
class Open {
  readonly state = new AppState();
  readonly tab: Tab;
  file: Uint8Array;

  constructor(doc: LosslessDocument, name = 'test.csv') {
    this.tab = this.state.addTab(name, doc, null);
    this.file = doc.bytes;
  }

  get doc(): LosslessDocument {
    return asCsv(this.tab.doc);
  }

  /** What a save now would write. */
  get now(): string {
    return text(saved(this.doc));
  }

  edit(row: number, col: number, value: string): this {
    this.state.editCell(this.tab, row, col, value);
    return this;
  }

  deleteRow(row: number): this {
    this.state.deleteRows(this.tab, row, 1);
    return this;
  }

  save(options: SaveOptions = KEEP_SAVE_OPTIONS): this {
    return this.beginSave(options)();
  }

  /** Begin a save as the app does (`FileIoCommands`). The file is written when what this returns is called. */
  beginSave(options: SaveOptions = KEEP_SAVE_OPTIONS): () => this {
    const { doc, state, tab } = this;
    const [then, done, revision] = [doc.copy(), [...tab.history.entries], doc.revisionCounter];
    const { bytes, after } = savedAndRead(then, options);
    return () => {
      const isEdited = doc.revisionCounter !== revision;
      const next = after(isEdited ? doc : null);
      this.file = bytes;
      if (isEdited && !next.goesOn) {
        doc.markUnsaved();
      } else {
        state.tableSaved(tab, next, null, done);
      }
      return this;
    };
  }

  undo(times = 1): this {
    for (let i = 0; i < times; i++) expect(this.state.undo(this.tab)).not.toBeNull();
    return this;
  }

  redo(times = 1): this {
    for (let i = 0; i < times; i++) expect(this.state.redo(this.tab)).not.toBeNull();
    return this;
  }
}

const open = (source: string): Open => new Open(csv(source));

function openJson(source: string, format: 'json' | 'jsonl' = 'json'): Open {
  const read = LosslessDocument.fromRecords(utf8(source), format);
  if (!read.ok) throw new Error('not read');
  return new Open(read.doc, `test.${format}`);
}

beforeAll(initCsvEngine);

describe('undo past a save of a CSV file', () => {
  it('takes back an edit made before the save, and marks the file unsaved until it is redone', () => {
    const book = open('a,b\n1,2\n').edit(1, 0, '9').save();
    expect(book.doc.isDirty).toBe(false);
    book.undo();
    expect(rowsOf(book.doc)).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect([book.doc.isDirty, book.doc.isEdited(1, 0), book.doc.editCount]).toEqual([true, true, 1]);
    book.redo();
    expect([book.doc.isDirty, book.doc.getValue(1, 0)]).toEqual([false, '9']);
  });

  it('writes the bytes the file had, whatever the edit made of them', () => {
    const source = ' "a" ,b\r\n1,"2"x\r\n';
    const book = open(source).edit(0, 0, 'q"').edit(0, 1, 'x,y').edit(1, 1, '').save();
    expect(book.now).toBe(' "q""" ,"x,y"\r\n1,""\r\n');
    book.undo(3).save();
    expect(text(book.file)).toBe(source);
  });

  it('gives back bytes that the encoding cannot read', () => {
    const source = concat(utf8('a,'), Uint8Array.of(0xff, 0xfe), utf8('\n'));
    const book = new Open(csv(source));
    book.edit(0, 1, 'x').save().undo().save();
    expect(book.file).toEqual(source);
  });

  it('goes back through several saves, and forward again', () => {
    const book = open('a\n').edit(0, 0, 'b').save().edit(0, 0, 'c').save().edit(0, 0, 'd').save();
    const seen = [1, 2, 3].map(() => book.undo().now);
    expect(seen).toEqual(['c\n', 'b\n', 'a\n']);
    expect([1, 2, 3].map(() => book.redo().now)).toEqual(['b\n', 'c\n', 'd\n']);
    expect(book.doc.isDirty).toBe(false);
  });

  it('saves what was undone, and can still redo it', () => {
    const book = open('a,b\n').edit(0, 0, 'x').edit(0, 1, 'y').save().undo(2).save();
    expect([text(book.file), book.doc.isDirty]).toEqual(['a,b\n', false]);
    expect([book.redo().now, book.redo().now]).toEqual(['x,b\n', 'x,y\n']);
  });

  it('brings back rows deleted before the save, where they were', () => {
    const source = '# note\r\nh,i\r\n1,"2"\r\n3,4';
    const book = open(source).edit(3, 1, '5').deleteRow(3).deleteRow(0).save();
    expect([book.now, book.doc.deletedRowCount, book.doc.fileRowCount]).toEqual(['h,i\r\n1,"2"', 0, 2]);
    book.undo();
    expect([book.doc.isDirty, book.doc.restoredRowCount, book.doc.editCount]).toEqual([true, 1, 0]);
    expect(book.now).toBe('# note\r\nh,i\r\n1,"2"');
    expect(book.undo().now).toBe('# note\r\nh,i\r\n1,"2"\r\n3,5');
    expect(book.undo().save().now).toBe(source);
    expect(book.redo(3).now).toBe('h,i\r\n1,"2"');
  });

  it('takes Discard All Edits as going back to the file as last saved', () => {
    const book = open('a\nb\nc\n').deleteRow(1).edit(0, 0, 'x').save().undo(2).edit(2, 0, 'z').deleteRow(0);
    expect([book.now, book.doc.restoredRowCount, book.doc.deletedRowCount]).toEqual(['b\nz\n', 1, 1]);
    book.state.revertAll(book.tab);
    expect([book.now, book.doc.isDirty]).toEqual(['x\nc\n', false]);
    expect([book.undo().now, book.undo(2).now]).toEqual(['b\nz\n', 'a\nb\nc\n']);
  });

  it('counts the fields of each row against the first row of the file, not against one that is gone', () => {
    const book = open('title\na,b\n1,2\n3\n').deleteRow(0).save();
    const wrong = (): unknown => book.doc.diagnostics.map(({ row, expected }) => [row, expected]);
    expect(wrong()).toEqual([[3, 2]]);
    expect(book.doc.diagnosticCount).toBe(1);
    book.undo();
    expect(book.doc.diagnostics.map(({ row, reference }) => [row, reference])).toEqual([[4, 2]]);
  });

  it('knows the notes above the table again when Undo brings them back', () => {
    const book = open('# a\n# b\nx,y\n1,2\n').deleteRow(0).deleteRow(0).save();
    expect(book.doc.leadingNoteRows).toBe(0);
    expect(book.undo(2).doc.leadingNoteRows).toBe(2);
    // A row above the notes that went makes them notes.
    const above = open('x\n# a\nb,c\n').deleteRow(0).save();
    expect(above.doc.leadingNoteRows).toBe(1);
  });

  it('gives the values back in the encoding the file was saved in since', () => {
    const doc = csv(concat(utf8('a,'), Uint8Array.of(0x82, 0xa0), utf8('\n')), { encoding: 'shift_jis' });
    const book = new Open(doc).edit(0, 1, 'い').deleteRow(0);
    expect(book.doc.rowCount).toBe(1); // The only row is never deleted.
    book.save({ encoding: 'utf-8', bom: 'keep', lineEnding: 'keep' });
    expect([book.now, book.undo().now, book.doc.encoding]).toEqual(['a,い\n', 'a,あ\n', 'utf-8']);
  });

  it('writes the file when Undo brings a row that ends in a lone CR back in front of an emptied one', () => {
    // Without the quotes, the CR and the LF of the emptied row would read as one line ending.
    const back = (): Open => open('\r\r\na\nb\n').deleteRow(1).edit(1, 0, '').deleteRow(0).save().undo();
    const book = back();
    expect([rowsOf(book.doc), book.now]).toEqual([[[''], [''], ['b']], '\r""\nb\n']);
    // In another encoding or with other line endings, the file is written as a whole.
    const save = (options: Partial<SaveOptions>): string =>
      text(saved(back().doc, { ...KEEP_SAVE_OPTIONS, ...options }));
    expect(save({ encoding: 'shift_jis' })).toBe('\r""\nb\n');
    expect(save({ lineEnding: 'lf' })).toBe('\n\nb\n');
    expect([book.save().doc.isDirty, book.now]).toEqual([false, '\r""\nb\n']);
    // Other rows can still be deleted, and everything undone.
    expect(book.deleteRow(2).save().now).toBe('\r""\n');
    expect(book.undo(3).save().now).toBe('\r\r\na\nb\n');
  });

  it('gives back an empty line as one, when a save after Undo made it the last row', () => {
    // It is saved as the empty line it was, as it would be had nobody typed in it.
    const book = open('a\n\nend').edit(1, 0, 'x').save().undo().deleteRow(2).save();
    expect(rowsOf(book.doc)).toEqual([['a'], ['']]);
    expect([text(book.file), book.doc.isDirty]).toEqual(['a\n\n', false]);
    expect(book.undo().now).toBe('a\n\nend');
    expect(book.redo().now).toBe('a\n\n');
    // A row emptied by hand has no empty line to go back to.
    expect(text(open('a\nx\nend').edit(1, 0, '').deleteRow(2).save().file)).toBe('a\n""');
  });

  it('gives back an empty line as one, when a save after Undo put it behind a lone CR', () => {
    const book = open('\r\r\n\nb').edit(2, 0, 'x').save().undo().deleteRow(1).save();
    expect(rowsOf(book.doc)).toEqual([[''], [''], ['b']]);
    expect([text(book.file), book.doc.isDirty]).toEqual(['\r""\nb', false]);
    expect(book.undo().save().now).toBe('\r\r\n\nb');
    expect(book.redo().save().now).toBe('\r""\nb');
  });

  it('starts anew when the file is read another way', () => {
    const book = open('a,b\n').edit(0, 0, 'x').save();
    book.state.setBaseline(book.tab, book.doc.reinterpret({ encoding: 'shift_jis' }));
    expect([book.tab.history.canUndo, book.doc.isDirty]).toEqual([false, false]);
  });
});

describe('a CSV file edited while a save of it is under way', () => {
  it('has only what was done since the save began left to save', () => {
    const book = open('a,b\n1,2\n3,4\n').edit(0, 0, 'x').edit(1, 1, '9');
    const finish = book.beginSave();
    book.edit(1, 1, '8').edit(2, 0, 'y').deleteRow(0);
    finish();
    expect(text(book.file)).toBe('x,b\n1,9\n3,4\n');
    expect(book.doc.listEdits()).toEqual([
      { row: 0, col: 1, value: '8' },
      { row: 1, col: 0, value: 'y' },
    ]);
    expect([book.now, book.doc.deletedRowCount]).toEqual(['1,8\ny,4\n', 1]);
    const steps = [1, 2, 3, 4, 5].map(() => [book.undo().now, book.doc.isDirty]);
    expect(steps).toEqual([
      ['x,b\n1,8\ny,4\n', true],
      ['x,b\n1,8\n3,4\n', true],
      ['x,b\n1,9\n3,4\n', false],
      ['x,b\n1,2\n3,4\n', true],
      ['a,b\n1,2\n3,4\n', true],
    ]);
    expect([book.redo(2).doc.isDirty, book.redo(3).now]).toEqual([false, '1,8\ny,4\n']);
  });

  it('is unsaved when an edit the save writes was undone meanwhile, and saved again when it is redone', () => {
    const source = '"a",b\r\n';
    const book = open(source).edit(0, 0, 'x').edit(0, 1, 'y');
    const finish = book.beginSave();
    finish.call(book.undo(2));
    expect([text(book.file), book.now, book.doc.isDirty]).toEqual(['"x",y\r\n', source, true]);
    expect(book.redo(2).doc.isDirty).toBe(false);
    expect(book.undo(2).save().now).toBe(source);
  });

  it('is as saved when what was done meanwhile was taken back', () => {
    const book = open('a\nb\n').edit(0, 0, 'x');
    const finish = book.beginSave();
    finish.call(book.edit(1, 0, 'y').undo());
    expect([book.doc.isDirty, book.now, book.redo().now]).toEqual([false, 'x\nb\n', 'x\ny\n']);
  });

  it('keeps the rows deleted or brought back meanwhile as they are now', () => {
    const book = open('a\nb\nc\nd\n').deleteRow(1).save().deleteRow(2);
    expect(book.now).toBe('a\nc\n');
    const finish = book.beginSave();
    book.undo(2).edit(1, 0, 'B').deleteRow(0);
    finish();
    expect([text(book.file), book.now]).toEqual(['a\nc\n', 'B\nc\nd\n']);
    expect([book.doc.restoredRowCount, book.doc.deletedRowCount]).toEqual([2, 1]);
    expect([book.save().now, book.undo(2).now]).toEqual(['B\nc\nd\n', 'a\nb\nc\nd\n']);
  });

  it('gives the edits back in the encoding the save wrote', () => {
    const doc = csv(concat(utf8('a,'), Uint8Array.of(0x82, 0xa0), utf8('\n')), { encoding: 'shift_jis' });
    const book = new Open(doc).edit(0, 1, 'い');
    const finish = book.beginSave({ encoding: 'utf-8', bom: 'keep', lineEnding: 'keep' });
    finish.call(book.undo().edit(0, 0, 'う'));
    expect([text(book.file), book.now, book.doc.encoding]).toEqual(['a,い\n', 'う,あ\n', 'utf-8']);
    expect(book.undo().save().now).toBe('a,あ\n');
  });

  it('has the values of JSON records left to save, and not those that were written', () => {
    const book = openJson('[{"n":1.50,"s":"a"},{"n":2}]').edit(1, 0, '7').edit(1, 1, 'b');
    const finish = book.beginSave();
    finish.call(book.undo().edit(2, 1, 'new'));
    expect(text(book.file)).toBe('[{"n":7,"s":"b"},{"n":2}]');
    expect(book.now).toBe('[{"n":7,"s":"a"},{"n":2,"s":"new"}]');
    expect(book.undo(2).save().now).toBe('[{"n":1.50,"s":"a"},{"n":2}]');
  });
});

describe('undo past a save of JSON records', () => {
  it('writes each value back as the file had it, and leaves out a key the record did not have', () => {
    const source = '[\n  { "n": 1.50, "s": "\\u3042", "o": { "x": 1 } },\n  { "n": 2 }\n]\n';
    const book = openJson(source).edit(1, 0, 'one').edit(1, 1, 'い').edit(1, 2, '').edit(2, 1, 'new').save();
    expect(book.now).toContain('{ "n": 2, "s": "new" }');
    expect(book.doc.listJsonlTypeChanges()).toEqual([]);
    book.undo(4);
    expect(book.doc.listJsonlTypeChanges()).toEqual([]);
    expect(book.save().now).toBe(source);
  });

  it('brings back the lines and the objects that were deleted', () => {
    const lines = '{"a":1}\r\n\r\n{"a":2,"b":3}\r\n{"a":4}';
    const file = openJson(lines, 'jsonl').deleteRow(2).edit(1, 0, '9').deleteRow(2).save();
    expect(file.now).toBe('{"a":9}\r\n');
    expect(file.undo(3).now).toBe(lines);
    const array = '[ {"a":1}, {"a":2},\n {"a":3} ]';
    const book = openJson(array).deleteRow(1).deleteRow(2).save();
    expect(book.now).toBe('[ {"a":2} ]');
    expect(book.undo(2).save().now).toBe(array);
  });

  it('takes a key out of a record wherever it stands', () => {
    const at = (key: string): string => {
      const book = openJson('[{},{"a":1,"b":2,"c":3}]')
        .edit(1, 0, 'x')
        .edit(1, 1, 'y')
        .edit(1, 2, 'z')
        .save();
      expect(book.now).toBe('[{"a":"x","b":"y","c":"z"},{"a":1,"b":2,"c":3}]');
      return book.undo('cba'.indexOf(key) + 1).now;
    };
    expect(['c', 'b', 'a'].map(at)).toEqual([
      '[{"a":"x","b":"y"},{"a":1,"b":2,"c":3}]',
      '[{"a":"x"},{"a":1,"b":2,"c":3}]',
      '[{},{"a":1,"b":2,"c":3}]',
    ]);
  });
});

/** One thing a person does; the numbers pick the cell or the row. */
const action = fc.oneof(
  { weight: 5, arbitrary: fc.tuple(fc.constant('edit'), fc.nat(99), fc.nat(9), fc.nat(5)) },
  { weight: 2, arbitrary: fc.tuple(fc.constant('delete'), fc.nat(99), fc.nat(2), fc.constant(0)) },
  {
    weight: 6,
    arbitrary: fc.tuple(
      fc.constantFrom('save', 'begin', 'undo', 'undo', 'redo', 'all'),
      fc.nat(3),
      fc.constant(0),
      fc.constant(0),
    ),
  },
);

const VALUES = ['', 'x', '1,2', ' q', '"', 'a\nb'];

/**
 * Do `actions` on `book`, checking after each that Undo and Redo give the
 * table as it was then, and that it is unsaved exactly when a save would
 * write another file.
 */
function check(book: Open, actions: ReadonlyArray<readonly [string, number, number, number]>): void {
  const { state, tab } = book;
  let source = text(book.file);
  let past: string[] = [];
  let future: string[] = [];
  let finish: (() => unknown) | null = null; // ends the save that is under way
  const step = (changed: () => unknown): void => {
    const [before, latest] = [JSON.stringify(rowsOf(book.doc)), tab.history.latest];
    changed();
    if (tab.history.latest !== latest) {
      past.push(before);
      future = [];
    }
  };
  for (const [kind, a, b, c] of actions) {
    const shown = JSON.stringify(rowsOf(book.doc));
    if (kind === 'edit') {
      const row = a % book.doc.rowCount;
      step(() => state.editCell(tab, row, b % Math.max(1, book.doc.fieldCount(row)), VALUES[c]));
    } else if (kind === 'delete') {
      const row = a % book.doc.rowCount;
      if (book.doc.checkRowDeletion([row]).ok && !(book.doc.jsonl && row === 0)) {
        step(() => state.deleteRows(tab, row, 1));
      }
    } else if (kind === 'all') {
      if (a === 0) step(() => state.revertAll(tab));
      if (a === 0 && !book.doc.isInNoFile) expect(text(saved(book.doc))).toBe(text(book.file));
    } else if (kind === 'begin') {
      finish ??= book.beginSave();
    } else if (kind === 'save') {
      const hadPast = past.length > 0;
      if (finish !== null) finish();
      else expect(book.save().doc.isDirty).toBe(false);
      finish = null;
      if (hadPast && !tab.history.canUndo) {
        // Undo starts anew where a deleted row ended in a lone CR (`withLeftOutRows`).
        expect(source).toMatch(/\r(?!\n)/);
        source = text(book.file);
        [past, future] = [[], []];
      }
      expect(tab.history.canUndo).toBe(past.length > 0);
      expect(JSON.stringify(rowsOf(book.doc))).toBe(shown);
    } else if (kind === 'undo' && past.length > 0) {
      book.undo();
      future.push(shown);
      expect(JSON.stringify(rowsOf(book.doc))).toBe(past.pop());
    } else if (kind === 'redo' && future.length > 0) {
      book.redo();
      past.push(shown);
      expect(JSON.stringify(rowsOf(book.doc))).toBe(future.pop());
    }
    // A table whose later edits a save could not tell from the others is unsaved in any case.
    expect(book.doc.isDirty).toBe(text(saved(book.doc)) !== text(book.file) || book.doc.isInNoFile);
  }
  book.undo(past.length);
  expect([text(saved(book.doc)), tab.history.canUndo]).toEqual([source, false]);
}

describe('any edits, deletions, saves, undos and redos', () => {
  it('of a CSV file', async () => {
    const field = fc.constantFrom('', 'a', '12', '"q"', ' "r" ', '"s,t"', '"u"v', 'w x', '# n');
    const line = fc.tuple(
      fc.array(field, { minLength: 1, maxLength: 3 }),
      fc.constantFrom('\n', '\r\n', '\n', '\r'),
    );
    await fc.assert(
      fc.property(
        fc.array(line, { minLength: 1, maxLength: 7 }),
        fc.constantFrom('', 'end', 'e,"f"'),
        fc.integer({ min: 3, max: 60 }),
        fc.array(action, { maxLength: 25 }),
        (lines, last, piece, actions) => {
          const source = lines.map(([fields, end]) => fields.join(',') + end).join('') + last;
          check(new Open(docInPieces(source, piece)), actions);
        },
      ),
      { numRuns: 600 },
    );
  });

  it('of JSON records', async () => {
    const object = fc.dictionary(fc.constantFrom('a', 'b', 'c'), fc.jsonValue({ maxDepth: 1 }));
    await fc.assert(
      fc.property(
        fc
          .array(object, { minLength: 1, maxLength: 6 })
          .filter((list) => list.some((o) => Object.keys(o).length > 0)),
        fc.constantFrom('json', 'jsonl', 'pretty'),
        fc.array(action, { maxLength: 25 }),
        (objects, form, actions) => {
          const source =
            form === 'jsonl'
              ? objects.map((o) => JSON.stringify(o)).join('\n')
              : JSON.stringify(objects, null, form === 'pretty' ? 2 : 0);
          check(openJson(source, form === 'jsonl' ? 'jsonl' : 'json'), actions);
        },
      ),
      { numRuns: 300 },
    );
  });
});
