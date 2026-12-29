// SPDX-License-Identifier: MIT
/** Changes made to an opened `.xlsx` file and saved back into it, for tests of what becomes of the file. */
import { xlsxShown } from '../../src/app/commands/xlsx-look';
import { AppState, type Tab } from '../../src/app/state';
import { initCsvEngine } from '../../src/core/csv/engine';
import { editableXlsx, planXlsxEdit, type XlsxOriginal } from '../../src/core/interchange/xlsx/edit';
import { importXlsx } from '../../src/core/interchange/xlsx/import';
import { readDirectory, ZipArchive } from '../../src/core/interchange/xlsx/zip';
import type { RsfDocument } from '../../src/core/rsf/document';
import { opened, type ReadBook } from './xlsx-files';

/** The text of every part of an archive, by path. */
export function partsOf(bytes: Uint8Array): Record<string, string> {
  const archive = ZipArchive.open(bytes);
  const directory = readDirectory(bytes);
  if (!archive || !directory) {
    throw new Error('not an archive');
  }
  return Object.fromEntries(
    directory.records.map(({ name }) => {
      const read = archive.read(name);
      return [name, read.ok ? new TextDecoder().decode(read.bytes) : read.error];
    }),
  );
}

export const place = (cell: string): [row: number, col: number] => {
  const [, letters, digits] = /^([A-Z]+)(\d+)$/.exec(cell)!;
  return [Number(digits) - 1, [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1];
};

/** Numbers from 0 to `below`, the same ones for the same seed (mulberry32). */
export function numbers(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
  };
}

/** An `.xlsx` file open in the app. */
export class OpenXlsx {
  /** Draws the pictures the format has no type for. */
  toPng: Parameters<typeof planXlsxEdit>[4];

  private constructor(
    readonly state: AppState,
    readonly tab: Tab,
    readonly doc: RsfDocument,
    public original: XlsxOriginal,
  ) {}

  static async open(bytes: Uint8Array): Promise<OpenXlsx> {
    await initCsvEngine();
    const read = await importXlsx(bytes, 'book.xlsx', 'ja');
    const { doc } = opened(read);
    const original = read.ok ? editableXlsx(bytes, read, xlsxShown(doc, null)) : null;
    if (!original) {
      throw new Error('the file cannot be saved into');
    }
    const state = new AppState();
    const tab = state.addTab('book.xlsx', doc, null);
    tab.xlsx = {
      ...{ original, encryption: null, hasPassword: false, notCarried: [] },
      ...{ accepted: new Set(), zoomed: new Set() },
    };
    state.setTabFreeze(tab, doc.activeSheet.view.freeze);
    return new OpenXlsx(state, tab, doc, original);
  }

  /** Type into cells of the worksheet shown, which grows to have them. */
  type(cells: Record<string, string>): this {
    const { state, tab, doc } = this;
    for (const [cell, input] of Object.entries(cells)) {
      const [row, col] = place(cell);
      if (row >= doc.rowCount) state.insertRows(tab, doc.rowCount, row + 1 - doc.rowCount);
      if (col >= doc.columnCount) state.insertCols(tab, doc.columnCount, col + 1 - doc.columnCount);
      state.editCell(tab, row, col, input);
    }
    return this;
  }

  /** Select the worksheet at `index`. */
  select(index: number): this {
    this.state.setActiveSheet(this.tab, this.doc.sheets[index].id);
    return this;
  }

  private plan(): ReturnType<typeof planXlsxEdit> {
    const { original, doc, tab } = this;
    return planXlsxEdit(original, doc, tab.history.changesSinceSave, xlsxShown(doc, tab), this.toPng);
  }

  /** What saving would lose, as `kind: count at place`; `blocked` first when nothing can be written. */
  async losses(): Promise<string[]> {
    const edit = await this.plan();
    if (!edit) {
      return ['unwritable'];
    }
    const list = edit.losses.map(({ kind, count, sheet, cell }) =>
      [`${kind}: ${count}`, sheet && ` at ${sheet}`, cell && `!${cell}`].filter(Boolean).join(''),
    );
    return edit.possible ? list : ['blocked', ...list];
  }

  async save(): Promise<SavedXlsx> {
    const edit = await this.plan();
    const made = edit && (await edit.write());
    if (!made) {
      throw new Error('nothing was written');
    }
    const before = this.original.bytes;
    this.original = made;
    this.state.markTabSaved(this.tab);
    return new SavedXlsx(before, made.bytes);
  }
}

export class SavedXlsx {
  constructor(
    readonly old: Uint8Array,
    readonly bytes: Uint8Array,
  ) {}

  /** The paths of the parts that are not what they were. */
  changed(): string[] {
    const [before, after] = [partsOf(this.old), partsOf(this.bytes)];
    return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
      (path) => before[path] !== after[path],
    );
  }

  part(path: string): string {
    return partsOf(this.bytes)[path];
  }

  /** What is inside `<sheetData>` of a worksheet, by its number. */
  cells(sheet = 1): string {
    return /<(?:\w+:)?sheetData[^>]*>(.*)<\/(?:\w+:)?sheetData>/s.exec(this.sheet(sheet))![1];
  }

  sheet(sheet = 1): string {
    return this.part(`xl/worksheets/sheet${sheet}.xml`);
  }

  /** The file opened again. */
  async back(): Promise<ReadBook> {
    return opened(await importXlsx(this.bytes, 'book.xlsx', 'ja'));
  }
}
