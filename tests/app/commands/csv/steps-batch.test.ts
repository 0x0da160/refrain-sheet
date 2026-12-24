// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Run Steps on Several Files through the command layer
 * (`src/app/commands/csv/steps-batch.ts`; knowledge/formats/csv-check-sheets.md,
 * decision 10): the files picked are never changed, each result is a new
 * file in the folder chosen (one already there is skipped, never replaced,
 * and the folder the files came from is refused) or a download, and every
 * file is listed with what happened to it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands } from '../../../../src/app/commands';
import { CsvStepsBatchCommands } from '../../../../src/app/commands/csv/steps-batch';
import { saveCsvSteps } from '../../../../src/app/saved-csv-steps';
import { AppState } from '../../../../src/app/state';
import type {
  CsvStepsBatchChoice,
  CsvStepsBatchDialogInput,
  CsvStepsBatchResultInput,
} from '../../../../src/app/ports/ui-port';
import type { CsvSteps } from '../../../../src/core/csv/steps';
import { utf8 } from '../../../support/helpers';
import { stubUi } from '../../../support/stub-ui';

const STEPS: CsvSteps = {
  name: 'Monthly',
  headerRow: true,
  steps: [
    { tool: 'trim', columns: [{ heading: 'name' }] },
    { tool: 'zeroPad', digits: 4, columns: [{ heading: 'id' }] },
  ],
};

/** A picked folder in memory: its files by name, and what was written into it. */
function memoryFolder(name: string, files: Record<string, string>) {
  const entries = new Map(Object.entries(files).map(([file, text]) => [file, utf8(text)]));
  const written = new Map<string, string>();
  const folder = {
    name,
    async *values() {
      yield { kind: 'directory' as const, name: 'old.csv' };
      for (const file of entries.keys()) {
        yield { kind: 'file' as const, name: file };
      }
    },
    async getFileHandle(file: string, options?: { create?: boolean }) {
      const bytes = entries.get(file);
      if (bytes) {
        return { getFile: async () => new File([bytes.slice()], file) } as unknown as FileSystemFileHandle;
      }
      if (file === 'old.csv') {
        throw new DOMException('a folder', 'TypeMismatchError');
      }
      if (!options?.create) {
        throw new DOMException('not found', 'NotFoundError');
      }
      return {
        createWritable: async () => ({
          write: async (data: Uint8Array) => {
            written.set(file, new TextDecoder().decode(data));
            entries.set(file, new Uint8Array(data));
          },
          close: async () => undefined,
        }),
      } as unknown as FileSystemFileHandle;
    },
    isSameEntry: async (other: unknown) => other === folder,
  };
  return { folder, written, entries };
}

/** A UI that answers the batch dialog with `choices` in turn, recording each input. */
function answering(choices: CsvStepsBatchChoice[]) {
  const inputs: CsvStepsBatchDialogInput[] = [];
  let result: CsvStepsBatchResultInput | null = null;
  const ui = stubUi({
    chooseCsvStepsForFiles: vi.fn(async (input: CsvStepsBatchDialogInput) => {
      inputs.push(input);
      return choices.shift() ?? null;
    }),
    showCsvStepsBatchResult: vi.fn(async (input: CsvStepsBatchResultInput) => {
      result = input;
    }),
  });
  return { ui, inputs, result: () => result! };
}

const GOOD = 'id,name\r\n7, Ann \r\n';
const MISSING = 'id,full name\r\n7,Ann\r\n';

describe('running steps on several files', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it('is in the menu and runs with no file open', async () => {
    const { ui } = answering([]);
    const commands = new Commands(new AppState(), ui, document);
    expect(commands.isEnabled('data.runStepsOnFiles')).toBe(true);
    await commands.run('data.runStepsOnFiles');
    expect(ui.chooseCsvStepsForFiles).toHaveBeenCalledOnce();
  });

  it('runs on the CSV files of a folder and saves each result as a new file in another', async () => {
    saveCsvSteps(STEPS);
    const source = memoryFolder('in', { 'b.csv': MISSING, 'a.csv': GOOD, 'c.csv': GOOD, 'notes.txt': 'x' });
    const target = memoryFolder('out', { 'c.csv': 'kept' });
    const pickers = [source.folder, target.folder];
    vi.stubGlobal(
      'showDirectoryPicker',
      vi.fn(async () => pickers.shift()),
    );
    const selected = { source: 'device' as const, name: 'Monthly' };
    const { ui, inputs, result } = answering([
      { action: 'pickFolder', selected },
      { action: 'pickOutput', selected },
      { action: 'run', steps: STEPS },
    ]);
    const rows = await new CsvStepsBatchCommands(ui, document).open();

    expect(inputs[0]).toMatchObject({ files: [], output: null, folders: true, selected: null });
    expect(inputs[1]).toMatchObject({ files: ['a.csv', 'b.csv', 'c.csv'], output: null, selected });
    expect(inputs[2]).toMatchObject({ output: 'out' });
    expect(target.written).toEqual(new Map([['a.csv', 'id,name\r\n0007,Ann\r\n']]));
    expect(new TextDecoder().decode(target.entries.get('c.csv'))).toBe('kept');
    expect(new TextDecoder().decode(source.entries.get('a.csv'))).toBe(GOOD);
    expect(rows).toEqual(result().files);
    expect(result()).toMatchObject({ name: 'Monthly', output: 'out' });
    expect(result().files.map((file) => [file.name, file.savedAs, file.problem?.kind ?? null])).toEqual([
      ['a.csv', 'a.csv', null],
      ['b.csv', null, 'columns'],
      ['c.csv', null, 'exists'],
    ]);
    expect(result().files[1].problem).toEqual({ kind: 'columns', columns: [{ heading: 'name' }] });
    expect(result().files[0].counts).toEqual([1, 1]);
    expect(ui.setBusy).toHaveBeenLastCalledWith(null);
  });

  it('refuses the folder the files came from as the place for the results', async () => {
    const source = memoryFolder('in', { 'a.csv': GOOD });
    const pickers = [source.folder, source.folder];
    vi.stubGlobal(
      'showDirectoryPicker',
      vi.fn(async () => pickers.shift()),
    );
    const { ui, inputs } = answering([
      { action: 'pickFolder', selected: null },
      { action: 'pickOutput', selected: null },
    ]);
    await new CsvStepsBatchCommands(ui, document).open();
    expect(ui.notify).toHaveBeenCalledWith(expect.stringContaining('cannot go in the folder'), 'warn');
    expect(inputs[2].output).toBeNull();
  });

  it('downloads each result where the browser cannot pick a folder', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:fake');
    URL.revokeObjectURL = vi.fn();
    vi.stubGlobal(
      'showOpenFilePicker',
      vi.fn(async () => [
        { getFile: async () => new File([GOOD], 'a.csv') },
        { getFile: async () => new File(['id,name\r\n1,"x\r\n'], 'broken.csv') },
      ]),
    );
    const { ui, inputs, result } = answering([
      { action: 'pickFiles', selected: null },
      { action: 'run', steps: STEPS },
    ]);
    await new CsvStepsBatchCommands(ui, document).open();
    expect(inputs[0].folders).toBe(false);
    expect(inputs[1].files).toEqual(['a.csv', 'broken.csv']);
    expect(URL.createObjectURL).toHaveBeenCalledOnce();
    expect(result().output).toBeNull();
    expect(result().files.map((file) => [file.savedAs, file.problem?.kind ?? null])).toEqual([
      ['a.csv', null],
      [null, 'problems'],
    ]);
  });

  it('says so when a folder holds no CSV files', async () => {
    const source = memoryFolder('in', { 'notes.txt': 'x' });
    vi.stubGlobal(
      'showDirectoryPicker',
      vi.fn(async () => source.folder),
    );
    const { ui } = answering([{ action: 'pickFolder', selected: null }]);
    await new CsvStepsBatchCommands(ui, document).open();
    expect(ui.notify).toHaveBeenCalledWith(expect.stringContaining('has no CSV files'), 'warn');
  });
});
