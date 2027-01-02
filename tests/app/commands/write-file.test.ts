// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The files the app writes besides the file of a tab (src/app/commands/write-file.ts):
 * exports, and files made beside an open one, such as steps or a picture. When
 * one cannot be written, the user is asked what to do, and nothing is
 * downloaded that they did not choose.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../../src/app/commands';
import { ComparisonRun } from '../../../src/app/commands/compare/run';
import { exportChangeList } from '../../../src/app/commands/csv/change-export';
import { writeCopy } from '../../../src/app/commands/write-file';
import { saveCsvCheckFile } from '../../../src/app/csv-check-file';
import { logStep } from '../../../src/app/csv-step-log';
import { setLocale } from '../../../src/app/i18n';
import { setMarkdownThemeId } from '../../../src/app/markdown-theme';
import type { AfterFailedSave, FailedSave } from '../../../src/app/ports/ui-port';
import { AppState, type Tab } from '../../../src/app/state';
import type { CsvCheckSheet } from '../../../src/core/csv/check';
import { initCsvEngine } from '../../../src/core/csv/engine';
import type { CsvStep } from '../../../src/core/csv/steps';
import { RsfDocument } from '../../../src/core/rsf/document';
import type { SheetObject } from '../../../src/core/workbook/sheet/objects';
import { Disk, refusal, takeDownloads, withSaveDialog } from '../../support/disk';
import { doc, utf8 } from '../../support/helpers';
import { PLAIN_CSV_EXPORT, stubUi } from '../../support/stub-ui';

let downloads: string[];

beforeAll(async () => {
  await initCsvEngine();
});

beforeEach(() => {
  localStorage.clear();
  setLocale('en');
  downloads = takeDownloads();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** An app whose failed writes are answered with `answers` in turn. */
function appThatAnswers(answers: AfterFailedSave[]) {
  const asked: FailedSave[] = [];
  const ui = stubUi({
    chooseAfterFailedSave: vi.fn(async (failed) => {
      asked.push(failed);
      return answers.shift() ?? 'keep';
    }),
  });
  const state = new AppState();
  return { asked, ui, state, commands: new Commands(state, ui, document) };
}

type App = ReturnType<typeof appThatAnswers>;

/** A CSV file with one change in it. */
async function editedCsv({ state, commands }: App): Promise<Tab> {
  const bytes = utf8('a,b\n1,2\n');
  await commands.openFiles([
    { name: 'a.csv', bytes, handle: new Disk('a.csv', bytes).handle, size: bytes.length },
  ]);
  const tab = state.activeTab!;
  state.setReadOnly(tab, false);
  state.editCell(tab, 1, 0, 'x');
  return tab;
}

interface FileMade {
  what: string;
  of: FailedSave['of'];
  /** The name the Save dialog suggests, and a download has. */
  name: string;
  /** Has the app write it, up to where it was written or left at that. */
  write: (app: App) => Promise<unknown>;
}

const FILES: FileMade[] = [
  {
    what: 'a CSV export',
    of: 'export',
    name: 'b.csv',
    write: async ({ ui, state, commands }) => {
      ui.chooseExportCsv = async () => ({ ...PLAIN_CSV_EXPORT });
      await commands.exportCsv(state.addTab('b.rsf', RsfDocument.empty('b.rsf', 1, 1, 'S'), null));
    },
  },
  {
    what: 'the changes between two files',
    of: 'export',
    name: 'b-diff.csv',
    write: async ({ state, commands }) => {
      const [left, right] = ['a', 'b'].map((name) => {
        const tab = state.addTab(`${name}.csv`, doc(`${name}\n`), null);
        return { tab, loaded: null, sheetId: null, read: null };
      });
      const comparison = state.comparisons.open(left, right);
      const result = await new ComparisonRun(comparison).run({ as: 'table' }, () => null);
      await commands.compare.exportCsv(comparison, result);
    },
  },
  {
    what: 'the list of edited cells',
    of: 'export',
    name: 'a-changes.csv',
    write: async (app) => {
      const said = await exportChangeList({ dom: document, ui: app.ui }, await editedCsv(app));
      // The list shows it; here, it is said as the others are.
      if (said !== null) app.ui.notify(said, 'info');
    },
  },
  {
    what: 'a Markdown theme',
    of: 'export',
    name: 'Book.mdtheme.json',
    write: async ({ state, commands }) => {
      state.addTab('n.md', RsfDocument.fromSourceText('n.md', 'markdown', '# n', 'n'), null);
      setMarkdownThemeId('book');
      await commands.run('markdown.exportTheme');
    },
  },
  {
    what: 'steps',
    of: 'extra',
    name: 'Monthly.steps.json',
    write: async (app) => {
      const tab = await editedCsv(app);
      const step = { tool: 'trim', columns: [{ heading: 'a' }] } as unknown as CsvStep;
      logStep(tab, tab.history.latest!, { step, headerRow: true, unsavable: null });
      app.ui.chooseCsvStepsToSave = async () => ({ to: 'file', name: 'Monthly', picks: [0] });
      await app.commands.run('data.saveSteps');
    },
  },
  {
    what: 'a check sheet',
    of: 'extra',
    name: 'Payroll.check.json',
    write: async ({ ui }) => {
      const sheet: CsvCheckSheet = {
        name: 'Payroll',
        headerRow: true,
        file: {},
        columns: [{ column: { heading: 'id' }, required: true, unique: false }],
      };
      const saved = await saveCsvCheckFile({ dom: document, ui }, sheet);
      if (saved) ui.notify(saved.message, 'info');
    },
  },
  {
    what: 'a picture of objects',
    of: 'extra',
    name: 'box.svg',
    write: async ({ state, commands }) => {
      const book = RsfDocument.empty('b.rsf', 5, 5, 'S');
      const box = { id: 'o', name: 'box', kind: 'rect', row: 0, col: 0, dx: 0, dy: 0, width: 9, height: 9 };
      book.setObjectsOn(undefined, [box as SheetObject]);
      const tab = state.addTab('b.rsf', book, null);
      commands.objectImages = { render: async () => utf8('<svg/>'), toPng: async () => null };
      state.objectSelection.select(tab, ['o']);
      await commands.run('object.saveAsSvg');
    },
  },
  {
    what: 'a change record',
    of: 'extra',
    name: 'a.change.html',
    write: async (app) => {
      const { ui, commands } = app;
      await editedCsv(app);
      ui.reviewCsvChanges = async () => ({ kind: 'record' });
      ui.askChangeRecord = async () => ({ note: '', values: true, headingRow: true });
      ui.offerChangeRecord = async (_name, _record, _after, write) => {
        const said = await write();
        if (said !== null) ui.notify(said, 'info');
      };
      await commands.run('file.reviewChanges');
    },
  },
];

/** What the app said last, or null when it said nothing of `names`. */
function lastSaid(ui: UiPort, ...names: string[]): string | null {
  const said = vi.mocked(ui.notify).mock.calls.map(([message]) => message);
  return said.reverse().find((message) => names.some((name) => message.includes(name))) ?? null;
}

describe.each(FILES)('$what', ({ of, name, write }) => {
  it('is written where the user picks, and is called by the name it got there', async () => {
    const picked = new Disk('for Ann');
    const dialog = withSaveDialog(picked);
    const app = appThatAnswers([]);
    await write(app);
    expect(dialog).toHaveBeenCalledOnce();
    expect(dialog.mock.calls[0][0].suggestedName).toBe(name);
    expect(picked.writes).toBe(1);
    expect(lastSaid(app.ui, name, 'for Ann')).toMatch(/^(Saved|Exported) .*for Ann/);
    expect(app.asked).toEqual([]);
    expect(downloads).toEqual([]);
  });

  it('is asked about when it cannot be written, and is not downloaded by itself', async () => {
    const picked = new Disk('for Ann');
    picked.errors = [refusal('NoModificationAllowedError', 'In the words of the browser.')];
    withSaveDialog(picked);
    const app = appThatAnswers(['keep']);
    await write(app);
    expect(app.asked).toEqual([
      {
        of,
        name: 'for Ann',
        reason: 'in-use-or-read-only',
        details: expect.stringContaining('In the words of the browser.'),
        original: null,
        next: ['retry', 'saveAs'],
      },
    ]);
    expect(downloads).toEqual([]);
    expect(lastSaid(app.ui, name, 'for Ann')).toBeNull();
  });

  it('is downloaded when that is the answer', async () => {
    const picked = new Disk('for Ann');
    picked.errors = [refusal('NotAllowedError')];
    withSaveDialog(picked);
    const app = appThatAnswers(['download']);
    await write(app);
    expect(downloads).toEqual([name]);
    expect(lastSaid(app.ui, name, 'for Ann')).toMatch(/^Started downloading /);
  });

  it('can still be put where the user wants when the browser did not open its Save dialog', async () => {
    const picked = new Disk('for Ann');
    withSaveDialog(refusal('SecurityError', 'Must be handling a user gesture.'), picked);
    const app = appThatAnswers(['saveAs']);
    await write(app);
    expect(app.asked).toMatchObject([{ of, name, reason: 'no-save-dialog', next: ['saveAs'] }]);
    expect(picked.writes).toBe(1);
    expect(lastSaid(app.ui, name, 'for Ann')).toMatch(/^(Saved|Exported) .*for Ann/);
    expect(downloads).toEqual([]);
  });

  it('is left alone when the user cancels', async () => {
    withSaveDialog(refusal('AbortError'));
    const app = appThatAnswers([]);
    await write(app);
    expect(app.asked).toEqual([]);
    expect(downloads).toEqual([]);
    expect(lastSaid(app.ui, name)).toBeNull();
  });
});

describe('a file the app makes', () => {
  const file = { name: 'x.csv', bytes: utf8('1\n'), of: 'export' } as const;
  const writeIt = ({ ui }: App) => writeCopy({ dom: document, ui }, file, 'csv');

  it('is downloaded at once in a browser that has no Save dialog', async () => {
    const app = appThatAnswers([]);
    expect(await writeIt(app)).toEqual({ mode: 'download', name: 'x.csv', isInstead: false });
    expect(downloads).toEqual(['x.csv']);
    expect(app.asked).toEqual([]);
  });

  it('is asked about when a download cannot start, which can be tried again', async () => {
    URL.createObjectURL = vi
      .fn(() => 'blob:fake')
      .mockImplementationOnce(() => {
        throw new Error('no memory');
      });
    const app = appThatAnswers(['retry']);
    expect(await writeIt(app)).toEqual({ mode: 'download', name: 'x.csv', isInstead: false });
    expect(app.asked).toEqual([
      {
        of: 'export',
        name: 'x.csv',
        reason: 'unknown',
        details: 'no memory',
        original: null,
        next: ['retry'],
      },
    ]);
    expect(downloads).toEqual(['x.csv']);
  });

  it('is written with the same bytes when it is tried again', async () => {
    const picked = new Disk('for Ann.csv');
    // The browser stops a write with the error it also gives for a cancelled Save dialog.
    picked.errors = [refusal('AbortError'), refusal('QuotaExceededError')];
    const dialog = withSaveDialog(picked);
    const app = appThatAnswers(['retry', 'retry']);
    expect(await writeIt(app)).toEqual({
      mode: 'overwrite',
      name: 'for Ann.csv',
      handle: picked.handle,
      stamp: { lastModified: 1, size: 2 },
      isChecked: false,
    });
    expect(app.asked.map(({ reason }) => reason)).toEqual(['stopped-while-writing', 'no-space']);
    expect(picked.text).toBe('1\n');
    expect(dialog).toHaveBeenCalledOnce();
  });

  it('is written in parts when it is large, and is whole', async () => {
    const picked = new Disk('large.csv');
    withSaveDialog(picked);
    const bytes = Uint8Array.from({ length: 20_000_000 }, (_, i) => (i * 7919) >>> 8);
    const { ui } = appThatAnswers([]);
    expect(await writeCopy({ dom: document, ui }, { ...file, bytes }, 'csv')).toMatchObject({
      mode: 'overwrite',
      stamp: { size: bytes.length },
    });
    expect([picked.writes, picked.parts, Buffer.compare(picked.bytes, bytes)]).toEqual([1, 3, 0]);
  });

  it('is asked about when it is not the size of what was written', async () => {
    const picked = new Disk('for Ann.csv');
    picked.afterWrite = () => picked.touch(picked.bytes.slice(0, 1));
    withSaveDialog(picked);
    const app = appThatAnswers(['keep']);
    expect(await writeIt(app)).toBeNull();
    expect(app.asked).toMatchObject([
      { of: 'export', name: 'for Ann.csv', reason: 'size-differs', original: null },
    ]);
  });

  it('is nowhere when the user cancels the Save dialog of another place', async () => {
    const picked = new Disk('for Ann.csv');
    picked.errors = [refusal('NotAllowedError')];
    withSaveDialog(picked, refusal('AbortError'));
    const app = appThatAnswers(['saveAs']);
    expect(await writeIt(app)).toBeNull();
    expect(app.asked).toHaveLength(1);
    expect(downloads).toEqual([]);
  });
});
