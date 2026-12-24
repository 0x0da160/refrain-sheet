// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The saved-steps dialogs (`src/ui/dialogs/csv/steps.ts`): Save as Steps
 * lists the steps done with every setting and says why one cannot be
 * saved; Run Steps shows a set in full, matches its columns and stays off
 * until every column has one; the result lists what each step did.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getLocale, setLocale } from '../../../../src/app/i18n';
import type { CsvStepsRunDialogInput, CsvStepsSaveDialogInput } from '../../../../src/app/ports/ui-port';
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

const MONTHLY: CsvSteps = {
  name: 'Monthly',
  headerRow: true,
  steps: [
    { tool: 'zeroPad', digits: 6, columns: [{ heading: 'id' }] },
    {
      tool: 'replace',
      find: '^(\\d+)-',
      replacement: '$1',
      matchCase: true,
      regex: true,
      columns: [{ heading: 'code' }, { index: 3 }],
    },
    { tool: 'removeDuplicateRows', columns: [{ heading: 'id' }] },
  ],
};

function saveInput(overrides: Partial<CsvStepsSaveDialogInput> = {}): CsvStepsSaveDialogInput {
  return {
    items: [
      { step: { tool: 'trim', columns: [{ heading: 'name' }] }, headerRow: true, unsavable: null },
      { step: { tool: 'case', to: 'lower', columns: [{ index: 1 }] }, headerRow: true, unsavable: 'range' },
      { step: { tool: 'removeDuplicateRows', columns: [{ index: 0 }] }, headerRow: false, unsavable: null },
    ],
    defaultName: 'staff',
    savedNames: ['Monthly'],
    keptOnDevice: true,
    routine: {
      headings: ['id', 'name'],
      checkSheets: [],
      save: { encoding: 'utf-8', bom: false, lineEndings: 'crlf' },
    },
    ...overrides,
  };
}

function runInput(
  headings: string[],
  overrides: Partial<CsvStepsRunDialogInput> = {},
): CsvStepsRunDialogInput {
  return {
    saved: [MONTHLY],
    fromFile: null,
    selected: null,
    columns: () => headings.map((heading, i) => ({ letter: String.fromCharCode(65 + i), heading })),
    keptOnDevice: true,
    lookUp: (steps) => lookUpColumns(steps, headings),
    differences: () => [],
    ...overrides,
  };
}

describe('the saved-steps dialogs', () => {
  const locale = getLocale();
  beforeEach(() => {
    document.body.textContent = '';
    setLocale('en');
    shimDialogElement();
  });
  afterEach(() => setLocale(locale));

  it('Save as Steps lists each step with its settings, and leaves one done to a range unchecked and off', async () => {
    const choice = new Dialogs().chooseCsvStepsToSave(saveInput());
    const dialog = openDialog();
    expect(texts(dialog, '.csv-steps-title')).toEqual([
      'Trim Spaces',
      'Uppercase or Lowercase',
      'Remove Duplicate Rows',
    ]);
    expect(texts(dialog, '.csv-steps-settings')[1]).toContain('Change letters to: Lowercase (abc)');
    expect(texts(dialog, '.csv-steps-settings')[1]).toContain('Columns: column B');
    expect(dialog.textContent).toContain('This step was done to a selected range');
    const boxes = Array.from(
      dialog.querySelectorAll<HTMLInputElement>('.csv-steps-list input[type="checkbox"]'),
    );
    expect(boxes.map((box) => [box.checked, box.disabled])).toEqual([
      [true, false],
      [false, true],
      [true, false],
    ]);
    // Steps that disagree about row 1 cannot be saved together.
    const status = dialog.querySelector('[role="status"]')!;
    expect(status.textContent).toContain('left row 1 alone as headings and some did not');
    expect(button(dialog, 'Save on This Device').disabled).toBe(true);
    boxes[2].checked = false;
    boxes[2].dispatchEvent(new Event('change'));
    expect(button(dialog, 'Save on This Device').disabled).toBe(false);
    const name = dialog.querySelector<HTMLInputElement>('input[type="text"]')!;
    expect(name.value).toBe('staff');
    name.value = '  ';
    name.dispatchEvent(new Event('input'));
    expect(status.textContent).toBe('Enter a name for the steps.');
    expect(button(dialog, 'Save to File…').disabled).toBe(true);
    name.value = 'Monthly';
    name.dispatchEvent(new Event('input'));
    expect(status.textContent).toContain('Saving on this device replaces them');
    button(dialog, 'Save to File…').click();
    await expect(choice).resolves.toEqual({
      to: 'file',
      name: 'Monthly',
      picks: [0],
      routine: { match: false, check: null, save: null },
    });
  });

  it('Save as Steps says steps last only until closing when the app runs from a file', () => {
    void new Dialogs().chooseCsvStepsToSave(saveInput({ keptOnDevice: false }));
    expect(openDialog().querySelector('.callout-warning')?.textContent).toContain(
      'kept only until it is closed',
    );
  });

  it('Run Steps shows every setting of the set, a regular expression included, exactly as written', () => {
    void new Dialogs().chooseCsvStepsToRun(runInput(['id', 'code', 'name', 'note']));
    const dialog = openDialog();
    expect(texts(dialog, '.csv-steps-title')).toEqual([
      'Pad Numbers with Zeros',
      'Replace in Column',
      'Remove Duplicate Rows',
    ]);
    const replace = texts(dialog, '.csv-steps-settings')[2];
    expect(replace).toContain('Find: "^(\\d+)-"');
    expect(replace).toContain('Replace with: "$1"');
    expect(replace).toContain('Regular expression: On');
    expect(replace).toContain('Columns: "code", column D');
    expect(texts(dialog, '.csv-steps-settings')[0]).toContain('Row 1: Headings');
  });

  it('Run Steps keeps Run off until every column has one, then resolves with the columns chosen', async () => {
    const choice = new Dialogs().chooseCsvStepsToRun(runInput(['code', 'id', 'id', 'x']));
    const dialog = openDialog();
    const run = button(dialog, 'Run Steps');
    expect(run.disabled).toBe(true);
    expect(dialog.querySelector('[role="status"]')?.textContent).toBe(
      '1 column(s) not found: choose the column to use for each.',
    );
    expect(dialog.textContent).toContain('More than one column has this heading (B, C)');
    const selects = Array.from(dialog.querySelectorAll<HTMLSelectElement>('.csv-steps-columns select'));
    expect(selects.map((select) => select.value)).toEqual(['', '0', '3']);
    selects[0].value = '2';
    selects[0].dispatchEvent(new Event('change'));
    expect(run.disabled).toBe(false);
    run.click();
    await expect(choice).resolves.toEqual({
      action: 'run',
      steps: MONTHLY,
      columns: new Map([
        ['h:id', 2],
        ['h:code', 0],
        ['i:3', 3],
      ]),
    });
  });

  it('Run Steps lists a set read from a file first, and offers to keep it on this device', async () => {
    const fromFile: CsvSteps = { ...MONTHLY, name: 'Sent to me' };
    const choice = new Dialogs().chooseCsvStepsToRun(
      runInput(['id', 'code', 'name', 'note'], { fromFile, selected: { source: 'file' } }),
    );
    const dialog = openDialog();
    expect(texts(dialog, 'option').slice(0, 2)).toEqual(['Sent to me (from a file)', 'Monthly']);
    button(dialog, 'Save on This Device').click();
    await expect(choice).resolves.toEqual({ action: 'keepOnDevice', steps: fromFile });
  });

  it('Run Steps offers to delete a set kept on this device', async () => {
    const choice = new Dialogs().chooseCsvStepsToRun(runInput(['id', 'code', 'name', 'note']));
    button(openDialog(), 'Delete from This Device…').click();
    await expect(choice).resolves.toEqual({ action: 'delete', name: 'Monthly' });
  });

  it('Run Steps with nothing saved offers only to open a steps file', async () => {
    const choice = new Dialogs().chooseCsvStepsToRun(runInput(['id'], { saved: [] }));
    const dialog = openDialog();
    expect(dialog.textContent).toContain('No steps are saved on this device yet.');
    expect(dialog.querySelector('select')).toBeNull();
    expect(button(dialog, 'Run Steps').disabled).toBe(true);
    button(dialog, 'Open Steps File…').click();
    await expect(choice).resolves.toEqual({ action: 'openFile', selected: null });
  });

  it('the result lists what each step did', async () => {
    const shown = new Dialogs().showCsvStepsResult({
      name: 'Monthly',
      steps: MONTHLY.steps,
      counts: [12, 0, 3],
      save: null,
      check: false,
    });
    const dialog = openDialog();
    expect(dialog.textContent).toContain('Ran the steps "Monthly" on this file (3 in all).');
    expect(texts(dialog, '.csv-steps-settings')).toEqual([
      'Result: 12 cell(s) changed',
      'Result: Nothing changed',
      'Result: 3 row(s) deleted',
    ]);
    button(dialog, 'Close').click();
    await expect(shown).resolves.toBe(false);
  });

  it('shows names and headings as text, never as HTML', () => {
    const steps: CsvSteps = {
      name: '<img src=x onerror=alert(1)>',
      headerRow: true,
      steps: [{ tool: 'trim', columns: [{ heading: '<b>name</b>' }] }],
    };
    void new Dialogs().chooseCsvStepsToRun(runInput(['<b>name</b>'], { saved: [steps] }));
    const dialog = openDialog();
    expect(dialog.querySelector('img, b')).toBeNull();
    expect(dialog.textContent).toContain('"<b>name</b>"');
  });

  it('shows Remove Notes Above Table with the rows it deletes, and saves it only first', async () => {
    const notes = { step: { tool: 'removeLeadingNotes' as const }, headerRow: true, unsavable: null };
    const pad = {
      step: { tool: 'zeroPad' as const, digits: 3, columns: [{ index: 1 }] },
      headerRow: false,
      unsavable: null,
    };
    const choice = new Dialogs().chooseCsvStepsToSave(saveInput({ items: [pad, notes, pad] }));
    const dialog = openDialog();
    expect(texts(dialog, '.csv-steps-title')[1]).toBe('Remove Notes Above Table');
    // It does not use row 1, so it says nothing about it, and goes with steps done either way.
    expect(texts(dialog, '.csv-steps-settings')[1]).toBe(
      'Rows deleted: Every row starting with # above the table',
    );
    const status = dialog.querySelector('[role="status"]')!;
    expect(status.textContent).toContain('only when it was done before them');
    expect(button(dialog, 'Save on This Device').disabled).toBe(true);
    const boxes = Array.from(
      dialog.querySelectorAll<HTMLInputElement>('.csv-steps-list input[type="checkbox"]'),
    );
    boxes[0].checked = false;
    boxes[0].dispatchEvent(new Event('change'));
    expect(button(dialog, 'Save on This Device').disabled).toBe(false);
    button(dialog, 'Save on This Device').click();
    await expect(choice).resolves.toEqual({
      to: 'device',
      name: 'staff',
      picks: [1, 2],
      routine: { match: false, check: null, save: null },
    });
  });

  it('Run Steps names the file’s columns by the headings the set reads, and the result counts deleted notes', async () => {
    const steps: CsvSteps = {
      name: 'GA4',
      headerRow: true,
      steps: [{ tool: 'removeLeadingNotes' }, { tool: 'trim', columns: [{ heading: 'Event name' }] }],
    };
    void new Dialogs().chooseCsvStepsToRun(
      runInput(['# ----', ''], {
        saved: [steps],
        columns: (set) =>
          (set === steps ? ['Event name', 'Event count'] : []).map((heading, i) => ({
            letter: String.fromCharCode(65 + i),
            heading,
          })),
        lookUp: (set) => lookUpColumns(set, ['Event name', 'Event count']),
      }),
    );
    const dialog = openDialog();
    expect(texts(dialog, '.csv-steps-title')).toEqual(['Remove Notes Above Table', 'Trim Spaces']);
    expect(texts(dialog, '.csv-steps-columns option')).toEqual([
      'Choose a column',
      'A: Event name',
      'B: Event count',
    ]);
    expect(dialog.querySelector<HTMLSelectElement>('.csv-steps-columns select')?.value).toBe('0');

    const result = new Dialogs().showCsvStepsResult({
      name: 'GA4',
      steps: steps.steps,
      counts: [9, 0],
      save: null,
      check: false,
    });
    expect(texts(openDialog(), '.csv-steps-settings')).toEqual([
      'Result: 9 row(s) deleted',
      'Result: Nothing changed',
    ]);
    button(openDialog(), 'Close').click();
    await expect(result).resolves.toBe(false);
  });
});
