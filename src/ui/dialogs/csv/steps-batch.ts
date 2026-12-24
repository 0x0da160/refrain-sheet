// SPDX-License-Identifier: MIT
/**
 * Run Steps on Several Files (knowledge/formats/csv-check-sheets.md,
 * decision 10): a set of saved steps shown in full, the files to run it on and where
 * the results go, then what happened to each file. The command layer picks
 * the files, runs the steps and writes the results
 * (`src/app/commands/csv/steps-batch.ts`); these dialogs only show them and
 * collect the choices. File names, headings and search text are user data,
 * shown as text, never as HTML.
 */
import { t } from '../../../app/i18n';
import type {
  CsvStepsBatchChoice,
  CsvStepsBatchDialogInput,
  CsvStepsBatchFile,
  CsvStepsBatchResultInput,
} from '../../../app/ports/ui-port';
import type { CsvStep } from '../../../core/csv/steps';
import { callout } from '../../callout';
import { el } from '../../dom';
import { tFormatted } from '../../formatted-text';
import { differenceLines, routineLines } from './routine';
import {
  columnName,
  firstRowLine,
  listedIndex,
  listedSets,
  setting,
  settingsList,
  smallButton,
  stepList,
} from './steps';
import { formField, formSection } from '../form-layout';
import { dialogButton, helpDetails, openDialog } from '../shared';
import { emptyState } from '../../components/empty-state';

const number = (n: number): string => n.toLocaleString('en-US');

/** The most file names listed before the rest are counted. */
const FILES_SHOWN = 10;

const deletesRows = (step: CsvStep): boolean =>
  step.tool === 'removeDuplicateRows' || step.tool === 'removeLeadingNotes';

/**
 * Run Steps on Several Files: a set kept on this device or read from a
 * steps file, the files to run it on, and the folder the results are saved
 * in (or the browser's downloads). Run stays off until there are both.
 * Picking files, a folder or a steps file closes the dialog with that
 * action; the command layer opens it again afterwards.
 */
export function chooseCsvStepsForFiles(input: CsvStepsBatchDialogInput): Promise<CsvStepsBatchChoice | null> {
  return openDialog<CsvStepsBatchChoice | null>(
    t('csvSteps.batch.title'),
    null,
    (body, buttons, close) => {
      const listed = listedSets(input);
      const picker = el(
        'select',
        {},
        listed.map((item, i) => el('option', { text: item.label, attrs: { value: String(i) } })),
      );
      picker.value = String(listedIndex(listed, input.selected));
      const current = () => listed[Number(picker.value)] ?? null;
      const selected = () => current()?.selection ?? null;

      const content = el('div');
      const openFile = smallButton(t('csvSteps.run.openFile'), () =>
        close({ action: 'openFile', selected: selected() }),
      );
      const pickFiles = smallButton(t('csvSteps.batch.pickFiles'), () =>
        close({ action: 'pickFiles', selected: selected() }),
      );
      const pickFolder = smallButton(t('csvSteps.batch.pickFolder'), () =>
        close({ action: 'pickFolder', selected: selected() }),
      );
      const pickOutput = smallButton(t('csvSteps.batch.pickOutput'), () =>
        close({ action: 'pickOutput', selected: selected() }),
      );
      const fileNames = input.files.slice(0, FILES_SHOWN);
      const files =
        input.files.length === 0
          ? el('p', { className: 'dialog-note', text: t('csvSteps.batch.noFiles') })
          : el(
              'ul',
              { className: 'csv-steps-settings', attrs: { 'aria-label': t('csvSteps.batch.files') } },
              [
                ...fileNames.map((name) => el('li', { text: name })),
                ...(input.files.length > FILES_SHOWN
                  ? [
                      el('li', {
                        text: t('csvSteps.batch.moreFiles', { n: number(input.files.length - FILES_SHOWN) }),
                      }),
                    ]
                  : []),
              ],
            );
      const status = el('p', {
        className: 'form-status csv-steps-status',
        attrs: { role: 'status', 'aria-live': 'polite' },
      });
      const run = dialogButton(t('csvSteps.batch.run'), true, false, () => {
        const item = current();
        if (item && input.files.length > 0) {
          close({ action: 'run', steps: item.steps });
        }
      });

      body.append(el('p', { text: t('csvSteps.batch.intro') }));
      if (listed.length === 0) {
        body.append(emptyState(t('csvSteps.run.empty')));
      } else {
        body.append(formField(t('csvSteps.run.steps'), picker));
      }
      body.append(el('div', { className: 'form-inline' }, [openFile]));
      if (!input.keptOnDevice) {
        body.append(callout('warning', tFormatted('csvSteps.notKept')));
      }
      if (listed.length > 0) {
        body.append(formSection(t('csvSteps.run.content'), [content]));
      }
      body.append(
        formSection(t('csvSteps.batch.files'), [
          el('div', { className: 'form-inline' }, input.folders ? [pickFiles, pickFolder] : [pickFiles]),
          files,
          el('p', { className: 'dialog-note', text: t('csvSteps.batch.columnsNote') }),
        ]),
        formSection(t('csvSteps.batch.output'), [
          el('p', {
            text:
              input.output !== null
                ? t('csvSteps.batch.outputFolder', { name: input.output })
                : t('csvSteps.batch.outputDownloads'),
          }),
          ...(input.folders ? [el('div', { className: 'form-inline' }, [pickOutput])] : []),
          el('p', { className: 'dialog-note', text: t('csvSteps.batch.neverReplaced') }),
        ]),
        status,
        helpDetails(tFormatted('csvSteps.batch.help')),
      );

      const show = (): void => {
        const item = current();
        content.replaceChildren();
        if (item) {
          content.append(
            settingsList([firstRowLine(item.steps.headerRow), ...routineLines(item.steps, setting)]),
            stepList(item.steps.steps, t('csvSteps.run.content')),
          );
        }
        run.disabled = !item || input.files.length === 0;
        status.textContent = !item
          ? ''
          : input.files.length === 0
            ? t('csvSteps.batch.chooseFiles')
            : t('csvSteps.batch.ready', { n: number(input.files.length) });
      };

      picker.addEventListener('change', show);
      (listed.length > 0 ? picker : openFile).setAttribute('data-autofocus', 'true');
      buttons.append(
        dialogButton(t('csvSteps.run.cancel'), false, false, () => close(null)),
        run,
      );
      show();
    },
    'lg',
  );
}

/** What the steps changed in one file: the cells and the rows, or that nothing changed. */
function changesLine(steps: readonly CsvStep[], counts: readonly number[]): string {
  let cells = 0;
  let rows = 0;
  steps.forEach((step, i) => {
    if (deletesRows(step)) {
      rows += counts[i] ?? 0;
    } else {
      cells += counts[i] ?? 0;
    }
  });
  if (cells === 0 && rows === 0) {
    return t('csvSteps.batch.unchanged');
  }
  if (rows === 0) {
    return t('csvSteps.result.cells', { n: number(cells) });
  }
  if (cells === 0) {
    return t('csvSteps.result.rows', { n: number(rows) });
  }
  return t('csvSteps.batch.cellsAndRows', { cells: number(cells), rows: number(rows) });
}

/** Why the steps did not run on a file, or its result was not written. */
function problemLine(problem: NonNullable<CsvStepsBatchFile['problem']>, steps: readonly CsvStep[]): string {
  switch (problem.kind) {
    case 'problems':
      return t('csvSteps.batch.problem.problems', { n: number(problem.count) });
    case 'columns':
      return problem.columns.length > 0
        ? t('csvSteps.batch.problem.columns', {
            columns: problem.columns.map(columnName).join(t('csvSteps.listSeparator')),
          })
        : t('csvSteps.batch.problem.columnsNone');
    case 'refused':
      return t('csvSteps.batch.problem.refused', { n: problem.step + 1, steps: steps.length });
    case 'tooSlow':
      return t('csvSteps.batch.problem.tooSlow', { n: problem.step + 1, steps: steps.length });
    case 'unrepresentable':
      return t('csvSteps.batch.problem.unrepresentable', { n: number(problem.cells) });
    case 'tooLarge':
      return t('csvSteps.batch.problem.tooLarge');
    case 'exists':
      return t('csvSteps.batch.problem.exists');
    case 'failed':
    case 'writeFailed':
      return t('csvSteps.batch.problem.failed', { error: problem.message });
  }
}

/** One file's lines: what changed, how it differs from last time, its check, and what became of it. */
function fileLines(file: CsvStepsBatchFile, steps: readonly CsvStep[], output: string | null): string[] {
  const lines: string[] = [];
  if (file.counts.length > 0) {
    lines.push(setting(t('csvSteps.batch.changes'), changesLine(steps, file.counts)));
  }
  for (const line of file.differences.flatMap(differenceLines)) {
    lines.push(setting(t('csvSteps.routine.differences'), line));
  }
  if (file.check) {
    lines.push(
      setting(
        t('csvSteps.batch.check'),
        file.check.rules === 0
          ? t('csvSteps.batch.checkPassed')
          : t('csvSteps.batch.checkFailed', {
              rules: number(file.check.rules),
              cells: number(file.check.cells),
            }),
      ),
    );
  }
  lines.push(
    setting(
      t('csvSteps.batch.result'),
      file.savedAs !== null
        ? output !== null
          ? t('csvSteps.batch.saved', { name: file.savedAs })
          : t('csvSteps.batch.downloaded', { name: file.savedAs })
        : file.problem
          ? problemLine(file.problem, steps)
          : t('csvSteps.batch.notSaved'),
    ),
  );
  return lines;
}

/** What a run on several files did: how many results were written, then each file in turn. */
export function showCsvStepsBatchResult(input: CsvStepsBatchResultInput): Promise<void> {
  return openDialog<void>(
    t('csvSteps.batchResult.title'),
    undefined,
    (body, buttons, close) => {
      const saved = input.files.filter((file) => file.savedAs !== null).length;
      const failedCheck = input.files.filter((file) => file.check !== null && file.check.rules > 0).length;
      body.append(
        el('p', {
          text:
            input.output !== null
              ? t('csvSteps.batchResult.introFolder', {
                  name: input.name,
                  saved: number(saved),
                  n: number(input.files.length),
                  folder: input.output,
                })
              : t('csvSteps.batchResult.introDownloads', {
                  name: input.name,
                  saved: number(saved),
                  n: number(input.files.length),
                }),
        }),
      );
      if (failedCheck > 0) {
        body.append(callout('warning', t('csvSteps.batchResult.checkFailed', { n: number(failedCheck) })));
      }
      body.append(
        el(
          'ol',
          { className: 'csv-steps-list', attrs: { 'aria-label': t('csvSteps.batch.files') } },
          input.files.map((file) =>
            el('li', {}, [
              el('span', { className: 'csv-steps-title', text: file.name }),
              settingsList(fileLines(file, input.steps, input.output)),
            ]),
          ),
        ),
        el('p', { className: 'dialog-note', text: t('csvSteps.batchResult.note') }),
      );
      buttons.append(dialogButton(t('csvSteps.result.close'), true, true, () => close(undefined)));
    },
    'lg',
  );
}
