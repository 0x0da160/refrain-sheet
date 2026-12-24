// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Routines in the saved-steps dialogs (`src/ui/dialogs/csv/routine.ts`,
 * `src/app/commands/csv/steps.ts`, `src/app/commands/csv/steps-batch.ts`): Save as
 * Steps keeps the headings, a check sheet and save settings only when chosen; Run Steps
 * shows what a routine keeps and what differs from last time; the result offers to save
 * in the routine's settings; and Run Steps on Several Files waits for files,
 * then lists what happened to each.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getLocale, setLocale } from '../../../../src/app/i18n';
import type {
  CsvStepsBatchDialogInput,
  CsvStepsRunDialogInput,
  CsvStepsSaveDialogInput,
} from '../../../../src/app/ports/ui-port';
import { lookUpColumns, type CsvSteps } from '../../../../src/core/csv/steps';
import { Dialogs } from '../../../../src/ui/dialogs';
import { shimDialogElement } from '../../../support/dialog-shim';

function openDialog(): HTMLDialogElement {
  const dialogs = document.querySelectorAll('dialog');
  return dialogs[dialogs.length - 1];
}

function button(root: Element, label: string): HTMLButtonElement {
  const found = Array.from(root.querySelectorAll('button')).find((b) => b.textContent === label);
  if (!found) throw new Error(`button ${label} not found`);
  return found;
}

function texts(root: Element, selector: string): string[] {
  return Array.from(root.querySelectorAll(selector)).map((node) => node.textContent ?? '');
}

function check(root: Element, label: string): HTMLInputElement {
  const found = Array.from(root.querySelectorAll('label.form-check')).find((l) => l.textContent === label);
  if (!found) throw new Error(`checkbox ${label} not found`);
  return found.querySelector('input')!;
}

const ROUTINE: CsvSteps = {
  name: 'Monthly',
  headerRow: true,
  steps: [{ tool: 'trim', columns: [{ heading: 'name' }] }],
  match: { headings: ['id', 'name'] },
  check: { name: 'Monthly', headerRow: true, file: {}, columns: [] },
  save: { encoding: 'shift_jis', bom: false, lineEndings: 'crlf' },
};

function saveInput(overrides: Partial<CsvStepsSaveDialogInput['routine']> = {}): CsvStepsSaveDialogInput {
  return {
    items: [
      { step: { tool: 'trim', columns: [{ heading: 'name' }] }, headerRow: true, unsavable: null },
      { step: { tool: 'trim', columns: [{ index: 1 }] }, headerRow: false, unsavable: null },
    ],
    defaultName: 'members',
    savedNames: [],
    keptOnDevice: true,
    routine: {
      headings: ['id', 'name'],
      checkSheets: ['Import A', 'Import B'],
      save: { encoding: 'utf-8', bom: true, lineEndings: 'lf' },
      ...overrides,
    },
  };
}

function batchInput(overrides: Partial<CsvStepsBatchDialogInput> = {}): CsvStepsBatchDialogInput {
  return {
    saved: [ROUTINE],
    fromFile: null,
    selected: null,
    files: [],
    output: null,
    folders: true,
    keptOnDevice: true,
    ...overrides,
  };
}

describe('routines in the saved-steps dialogs', () => {
  const locale = getLocale();
  beforeEach(() => {
    document.body.textContent = '';
    setLocale('en');
    shimDialogElement();
  });
  afterEach(() => setLocale(locale));

  it('Save as Steps keeps nothing more until chosen, and then the headings, check sheet and settings', async () => {
    const choice = new Dialogs().chooseCsvStepsToSave(saveInput());
    const dialog = openDialog();
    const steps = Array.from(dialog.querySelectorAll<HTMLInputElement>('.csv-steps-list input'));
    // Steps that disagree about row 1: the headings cannot be offered until one is left.
    const match = check(dialog, 'Offer these steps when a file with these headings is opened');
    expect(match.disabled).toBe(true);
    steps[1].checked = false;
    steps[1].dispatchEvent(new Event('change'));
    expect(match.disabled).toBe(false);
    expect(dialog.textContent).toContain('"id", "name"');
    const selects = Array.from(dialog.querySelectorAll<HTMLSelectElement>('select'));
    expect(selects.map((select) => select.value)).toEqual(['', 'utf-8-bom', 'lf']);
    expect(selects[1].disabled).toBe(true);
    match.checked = true;
    selects[0].value = 'Import B';
    const save = check(dialog, 'Offer to save the result in');
    save.checked = true;
    save.dispatchEvent(new Event('change'));
    expect(selects[1].disabled).toBe(false);
    selects[1].value = 'shift_jis';
    selects[2].value = 'crlf';
    button(dialog, 'Save on This Device').click();
    await expect(choice).resolves.toEqual({
      to: 'device',
      name: 'members',
      picks: [0],
      routine: {
        match: true,
        check: 'Import B',
        save: { encoding: 'shift_jis', bom: false, lineEndings: 'crlf' },
      },
    });
  });

  it('Save as Steps says why the headings or a check sheet cannot be kept', () => {
    void new Dialogs().chooseCsvStepsToSave(saveInput({ headings: null, checkSheets: [] }));
    const dialog = openDialog();
    const steps = Array.from(dialog.querySelectorAll<HTMLInputElement>('.csv-steps-list input'));
    steps[1].checked = false;
    steps[1].dispatchEvent(new Event('change'));
    expect(dialog.textContent).toContain('has no headings a steps file can hold');
    expect(dialog.textContent).toContain('No check sheets are kept on this device');
  });

  it('Run Steps shows what a routine keeps and what differs from last time', () => {
    const input: CsvStepsRunDialogInput = {
      saved: [ROUTINE, { name: 'Plain', headerRow: true, steps: ROUTINE.steps }],
      fromFile: null,
      selected: null,
      columns: () => [
        { letter: 'A', heading: 'id' },
        { letter: 'B', heading: 'name' },
      ],
      keptOnDevice: true,
      lookUp: (steps) => lookUpColumns(steps, ['id', 'name']),
      differences: (steps) =>
        steps.match
          ? [
              { kind: 'headings', added: ['phone'], removed: [], moved: false },
              { kind: 'encoding', expected: 'shift_jis', actual: 'utf-8' },
            ]
          : [],
    };
    void new Dialogs().chooseCsvStepsToRun(input);
    const dialog = openDialog();
    const settings = texts(dialog, '.csv-steps-settings');
    expect(settings[0]).toContain('Offered for files with the headings: "id", "name"');
    expect(settings[0]).toContain('Check sheet: Checks the result after running');
    expect(settings[0]).toContain('Save settings: Shift_JIS / CP932, line endings CRLF');
    const differences = dialog.querySelector('.callout-warning')!.closest('section')!;
    expect(differences.hidden).toBe(false);
    expect(differences.textContent).toContain('New headings: "phone"');
    expect(differences.textContent).toContain(
      'The encoding is UTF-8; the routine saves in Shift_JIS / CP932.',
    );
    const picker = dialog.querySelector<HTMLSelectElement>('select')!;
    picker.value = '1';
    picker.dispatchEvent(new Event('change'));
    expect(differences.hidden).toBe(true);
  });

  it('the result of a routine offers to save in its settings and says Check Import comes next', async () => {
    const shown = new Dialogs().showCsvStepsResult({
      name: 'Monthly',
      steps: ROUTINE.steps,
      counts: [2],
      save: ROUTINE.save!,
      check: true,
    });
    const dialog = openDialog();
    expect(dialog.textContent).toContain('Check Import opens next');
    button(dialog, 'Save in Shift_JIS / CP932, line endings CRLF').click();
    await expect(shown).resolves.toBe(true);
  });

  it('Run Steps on Several Files waits for files, then runs the set shown', async () => {
    void new Dialogs().chooseCsvStepsForFiles(batchInput());
    let dialog = openDialog();
    expect(button(dialog, 'Run on Files').disabled).toBe(true);
    expect(dialog.textContent).toContain("This browser's downloads");
    expect(button(dialog, 'Choose Folder…')).toBeTruthy();
    const pick = new Dialogs().chooseCsvStepsForFiles(batchInput());
    dialog = openDialog();
    button(dialog, 'Choose Files…').click();
    await expect(pick).resolves.toEqual({
      action: 'pickFiles',
      selected: { source: 'device', name: 'Monthly' },
    });

    const files = Array.from({ length: 12 }, (_, i) => `m${i + 1}.csv`);
    const run = new Dialogs().chooseCsvStepsForFiles(batchInput({ files, output: 'out', folders: false }));
    dialog = openDialog();
    expect(dialog.textContent).toContain('The folder "out"');
    expect(dialog.textContent).toContain('and 2 more');
    expect(() => button(dialog, 'Choose Folder…')).toThrow();
    expect(dialog.querySelector('[role="status"]')!.textContent).toBe('Files to run the steps on: 12');
    button(dialog, 'Run on Files').click();
    await expect(run).resolves.toEqual({ action: 'run', steps: ROUTINE });
  });

  it('lists what happened to each file', () => {
    void new Dialogs().showCsvStepsBatchResult({
      name: 'Monthly',
      steps: [...ROUTINE.steps, { tool: 'removeDuplicateRows', columns: [{ heading: 'id' }] }],
      output: 'out',
      files: [
        {
          name: 'a.csv',
          differences: [{ kind: 'headings', added: [], removed: [], moved: true }],
          counts: [3, 1],
          check: { rules: 0, cells: 0 },
          savedAs: 'a.csv',
          problem: null,
        },
        {
          name: 'b.csv',
          differences: [],
          counts: [0, 0],
          check: { rules: 2, cells: 5 },
          savedAs: null,
          problem: { kind: 'exists' },
        },
        {
          name: 'c.csv',
          differences: [],
          counts: [],
          check: null,
          savedAs: null,
          problem: { kind: 'columns', columns: [{ heading: 'name' }] },
        },
      ],
    });
    const dialog = openDialog();
    expect(dialog.textContent).toContain(
      'Ran the steps "Monthly" on 3 file(s). 1 result(s) saved in the folder "out".',
    );
    expect(dialog.querySelector('.callout-warning')!.textContent).toContain('1 result(s) do not meet');
    expect(texts(dialog, '.csv-steps-title')).toEqual(['a.csv', 'b.csv', 'c.csv']);
    expect(texts(dialog, '.csv-steps-settings li')).toEqual([
      'Changes: 3 cell(s) changed, 1 row(s) deleted',
      'Different from last time: The headings are the same but in another order.',
      'Check: Meets every rule',
      'Result: Saved as a.csv',
      'Changes: Nothing changed',
      'Check: 2 rule(s) not met, 5 cell(s) to fix',
      'Result: Not saved: a file of this name is already in the folder, and it is never replaced.',
      'Result: Not run: not found, or found more than once: "name"',
    ]);
  });
});
