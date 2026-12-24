// SPDX-License-Identifier: MIT
/**
 * Data > Clean Up Values > Run Steps on Several Files…
 * (knowledge/formats/csv-check-sheets.md, decision 10): saved steps, or a
 * routine, run on several CSV files at once, away from any open tab. Each
 * file is read as opening it would read it, and the steps run on it only
 * when every column they name is found (no one is there to choose); the
 * result is checked against the routine's check sheet and written in its
 * save settings (`src/core/csv/routine-run.ts`).
 *
 * The files picked are never changed. Each result is a new file of the
 * same name, in a folder the user picks (a file already there is skipped,
 * never replaced, and the folder the files were read from is refused) or,
 * where the browser cannot pick a folder, downloaded. A table lists what
 * happened to every file.
 */
import { initCsvEngine } from '../../../core/csv/engine';
import { runStepsOnBytes } from '../../../core/csv/routine-run';
import type { CsvSteps } from '../../../core/csv/steps';
import { pickFiles, saveBytes } from '../../file-access';
import {
  csvFilesIn,
  folderPickerAvailable,
  pickFolder,
  writeNewFile,
  type BatchInputFile,
  type PickedFolder,
} from '../../folder-access';
import { t } from '../../i18n';
import { getSavedCsvSteps, savedCsvStepsPersist } from '../../saved-csv-steps';
import { getMaxFileSize } from '../../settings';
import type { CsvStepsBatchFile, CsvStepsSelection, NotifyPort, RangeDialogsPort } from '../../ports/ui-port';
import { readStepsFile } from './steps';
import { nextPaint, pct } from '../shared';

/** The files Open offers as CSV. */
const CSV_FILE_TYPES = '.csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain';

export class CsvStepsBatchCommands {
  constructor(
    private readonly ui: NotifyPort & RangeDialogsPort,
    private readonly dom: Document,
  ) {}

  /**
   * Choose a set, the files and where the results go, then run. Resolves
   * with what happened to each file, or null when nothing was run.
   */
  async open(): Promise<CsvStepsBatchFile[] | null> {
    let fromFile: CsvSteps | null = null;
    let selected: CsvStepsSelection | null = null;
    let files: BatchInputFile[] = [];
    let source: PickedFolder | null = null;
    let output: PickedFolder | null = null;
    for (;;) {
      const choice = await this.ui.chooseCsvStepsForFiles({
        saved: getSavedCsvSteps(),
        fromFile,
        selected,
        files: files.map((file) => file.name),
        output: output?.name ?? null,
        folders: folderPickerAvailable(),
        keptOnDevice: savedCsvStepsPersist(),
      });
      if (!choice) {
        return null;
      }
      if (choice.action === 'run') {
        return this.run(choice.steps, files, output);
      }
      selected = choice.selected;
      try {
        switch (choice.action) {
          case 'openFile': {
            const read = await readStepsFile(this.dom, this.ui);
            if (read) {
              fromFile = read;
              selected = { source: 'file' };
            }
            break;
          }
          case 'pickFiles': {
            const picked = await pickFiles(this.dom, getMaxFileSize(), CSV_FILE_TYPES);
            if (picked.length > 0) {
              files = picked.map((file) => ({
                name: file.name,
                read: async () => (file.tooLarge ? 'tooLarge' : file.bytes),
              }));
              source = null;
            }
            break;
          }
          case 'pickFolder': {
            const folder = await pickFolder('read');
            if (folder) {
              files = await csvFilesIn(folder, getMaxFileSize());
              source = folder;
              if (files.length === 0) {
                this.ui.notify(t('csvSteps.batch.noCsvFiles', { name: folder.name }), 'warn');
              }
            }
            break;
          }
          case 'pickOutput': {
            const folder = await pickFolder('readwrite');
            if (folder && source && (await folder.isSameEntry(source))) {
              this.ui.notify(t('csvSteps.batch.sameFolder'), 'warn');
            } else if (folder) {
              output = folder;
            }
            break;
          }
        }
      } catch (err) {
        this.ui.notify(
          t('csvSteps.batch.pickFailed', { error: err instanceof Error ? err.message : String(err) }),
          'error',
        );
      }
    }
  }

  /** Run `steps` on each file in turn, write each result, and list what happened. */
  async run(
    steps: CsvSteps,
    files: readonly BatchInputFile[],
    output: PickedFolder | null,
  ): Promise<CsvStepsBatchFile[]> {
    const results: CsvStepsBatchFile[] = [];
    try {
      await initCsvEngine();
      for (const [index, file] of files.entries()) {
        const label = t('loading.runStepsOnFiles', { done: index + 1, total: files.length });
        this.ui.setBusy(label, pct(index, files.length));
        await nextPaint();
        results.push(await this.runOne(steps, file, output));
      }
    } finally {
      this.ui.setBusy(null);
    }
    await this.ui.showCsvStepsBatchResult({
      name: steps.name,
      steps: steps.steps,
      output: output?.name ?? null,
      files: results,
    });
    return results;
  }

  private async runOne(
    steps: CsvSteps,
    file: BatchInputFile,
    output: PickedFolder | null,
  ): Promise<CsvStepsBatchFile> {
    const row: CsvStepsBatchFile = {
      name: file.name,
      differences: [],
      counts: [],
      check: null,
      savedAs: null,
      problem: null,
    };
    try {
      const bytes = await file.read();
      if (bytes === 'tooLarge') {
        return { ...row, problem: { kind: 'tooLarge' } };
      }
      const result = await runStepsOnBytes(bytes, steps);
      Object.assign(row, {
        differences: result.differences,
        counts: result.counts,
        check: result.check,
        problem: result.problem,
      });
      if (!result.output) {
        return row;
      }
      if (output) {
        if ((await writeNewFile(output, file.name, result.output)) === 'exists') {
          return { ...row, problem: { kind: 'exists' } };
        }
      } else {
        await saveBytes(this.dom, file.name, result.output, null);
      }
      return { ...row, savedAs: file.name };
    } catch (err) {
      return {
        ...row,
        problem: { kind: 'writeFailed', message: err instanceof Error ? err.message : String(err) },
      };
    }
  }
}
