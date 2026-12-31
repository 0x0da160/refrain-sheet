// SPDX-License-Identifier: MIT
/**
 * The saved-steps dialogs (knowledge/formats/csv-steps.md): Data > Clean Up
 * Values > Save as Steps… and Run Steps…, and what a run did. Every step is
 * shown in full before it is saved or run: its tool, each setting (a search
 * text or pattern exactly as written) and its columns. The command layer
 * reads, keeps and runs the steps (`src/app/commands/csv/steps.ts`); these
 * dialogs only show them and collect the choices. Names, headings and search
 * text are user data, shown as text, never as HTML.
 */
import { t } from '../../../app/i18n';
import type {
  CsvStepsResultInput,
  CsvStepsRunChoice,
  CsvStepsRunDialogInput,
  CsvStepsSaveChoice,
  CsvStepsSaveDialogInput,
  CsvStepsSelection,
} from '../../../app/ports/ui-port';
import {
  cleanStepsName,
  CSV_STEPS_MAX_STEPS,
  CSV_STEPS_NAME_MAX,
  joinSteps,
  type ColumnLookup,
  type CsvStep,
  type CsvSteps,
  type StepColumn,
} from '../../../core/csv/steps';
import { columnLabel } from '../../../core/formula';
import { callout } from '../../callout';
import { Undo2 } from 'lucide';
import { el } from '../../dom';
import { tFormatted } from '../../formatted-text';
import { differencesSection, routineLines, routineSaveSection, saveSettingsLabel } from './routine';
import { formField, formSection } from '../form-layout';
import { atStart, dialogButton, helpDetails, openDialog, submitOnEnter } from '../shared';
import { textButton } from '../../components/button';
import { emptyState } from '../../components/empty-state';

const number = (n: number): string => n.toLocaleString('en-US');

const UNSAVABLE: Record<'range' | 'filtered' | 'fixedCells' | 'columns' | 'tooLarge', string> = {
  range: 'csvSteps.save.unsavable.range',
  filtered: 'csvSteps.save.unsavable.filtered',
  fixedCells: 'csvSteps.save.unsavable.fixedCells',
  columns: 'csvSteps.save.unsavable.columns',
  tooLarge: 'csvSteps.save.unsavable.tooLarge',
};

function quoted(text: string): string {
  return t('csvSteps.quoted', { text });
}

export function setting(label: string, value: string): string {
  return t('csvSteps.setting', { label, value });
}

function onOff(on: boolean): string {
  return on ? t('csvSteps.on') : t('csvSteps.off');
}

/** A column as a step names it: its heading, or its position as a letter. */
export function columnName(column: StepColumn): string {
  return 'heading' in column
    ? quoted(column.heading)
    : t('csvSteps.columnAt', { letter: columnLabel(column.index) });
}

/** A step's tool, as the menu names it. */
function stepTitle(step: CsvStep): string {
  switch (step.tool) {
    case 'trim':
      return t('cleanUp.trim.title');
    case 'width':
      return t('cleanUp.width.title');
    case 'case':
      return t('cleanUp.case.title');
    case 'lineBreaks':
      return t('cleanUp.lineBreaks.title');
    case 'zeroPad':
      return t('cleanUp.zeroPad.title');
    case 'replace':
      return t('cleanUp.replace.title');
    case 'removeDuplicateRows':
      return t('removeDuplicates.title');
    case 'removeLeadingNotes':
      return t('leadingNotes.title');
  }
}

const WIDTH: Record<'keep' | 'half' | 'full', string> = {
  keep: 'cleanUp.width.keep',
  half: 'cleanUp.width.half',
  full: 'cleanUp.width.full',
};

/** Each setting of a step as "label: value", its columns last. */
function stepSettings(step: CsvStep): string[] {
  if (step.tool === 'removeLeadingNotes') {
    return [setting(t('csvSteps.notes.rows'), t('csvSteps.notes.rowsValue'))];
  }
  const lines: string[] = [];
  switch (step.tool) {
    case 'width':
      lines.push(
        setting(t('cleanUp.width.alphanumeric'), t(WIDTH[step.alphanumeric])),
        setting(t('cleanUp.width.katakana'), t(WIDTH[step.katakana])),
      );
      break;
    case 'case':
      lines.push(
        setting(
          t('cleanUp.case.to'),
          step.to === 'upper' ? t('cleanUp.case.upper') : t('cleanUp.case.lower'),
        ),
      );
      break;
    case 'lineBreaks':
      lines.push(
        setting(
          t('cleanUp.lineBreaks.joinWith'),
          step.joinWith === 'space' ? t('cleanUp.lineBreaks.space') : t('cleanUp.lineBreaks.none'),
        ),
      );
      break;
    case 'zeroPad':
      lines.push(setting(t('cleanUp.zeroPad.digits'), String(step.digits)));
      break;
    case 'replace':
      lines.push(
        setting(t('cleanUp.replace.find'), quoted(step.find)),
        setting(t('cleanUp.replace.with'), quoted(step.replacement)),
        setting(t('find.matchCase'), onOff(step.matchCase)),
        setting(t('find.regex'), onOff(step.regex)),
      );
      break;
    case 'trim':
    case 'removeDuplicateRows':
      break;
  }
  const label = step.tool === 'removeDuplicateRows' ? t('removeDuplicates.columns') : t('csvSteps.columns');
  lines.push(setting(label, step.columns.map(columnName).join(t('csvSteps.listSeparator'))));
  return lines;
}

/** Whether row 1 is left alone and names the columns, as a line of settings. */
export function firstRowLine(headerRow: boolean): string {
  return setting(
    t('csvSteps.firstRow'),
    headerRow ? t('csvSteps.firstRow.headings') : t('csvSteps.firstRow.values'),
  );
}

export function settingsList(lines: string[]): HTMLUListElement {
  return el(
    'ul',
    { className: 'csv-steps-settings' },
    lines.map((text) => el('li', { text })),
  );
}

/** Steps in order, each its tool and then its settings; Fix Cells lists its tools this way too. */
export function stepList(steps: readonly CsvStep[], label: string): HTMLOListElement {
  return el(
    'ol',
    { className: 'csv-steps-list', attrs: { 'aria-label': label } },
    steps.map((step) =>
      el('li', {}, [
        el('span', { className: 'csv-steps-title', text: stepTitle(step) }),
        settingsList(stepSettings(step)),
      ]),
    ),
  );
}

function checkbox(checked: boolean): HTMLInputElement {
  const box = el('input', { attrs: { type: 'checkbox' } });
  box.checked = checked;
  return box;
}

export function smallButton(label: string, onClick: () => void): HTMLButtonElement {
  const button = textButton({ label: label });
  button.addEventListener('click', onClick);
  return button;
}

/**
 * Save as Steps: the steps done to the open file, each with a checkbox
 * (those that cannot be saved say why), and a name. Resolves with where to
 * save the checked steps, or null when cancelled.
 */
export function chooseCsvStepsToSave(input: CsvStepsSaveDialogInput): Promise<CsvStepsSaveChoice | null> {
  return openDialog<CsvStepsSaveChoice | null>(
    t('csvSteps.save.title'),
    null,
    (body, buttons, close) => {
      const boxes = input.items.map((item) => {
        const box = checkbox(item.unsavable === null);
        box.disabled = item.unsavable !== null;
        return box;
      });
      const list = el(
        'ol',
        { className: 'csv-steps-list', attrs: { 'aria-label': t('csvSteps.save.steps') } },
        input.items.map((item, i) =>
          el('li', {}, [
            el('label', { className: 'form-check' }, [
              boxes[i],
              el('span', { className: 'csv-steps-title', text: stepTitle(item.step) }),
            ]),
            settingsList([
              // Remove Notes Above Table does not use row 1, so it does not say how.
              ...(item.step.tool === 'removeLeadingNotes' ? [] : [firstRowLine(item.headerRow)]),
              ...stepSettings(item.step),
            ]),
            ...(item.unsavable
              ? [el('p', { className: 'dialog-note', text: t(UNSAVABLE[item.unsavable]) })]
              : []),
          ]),
        ),
      );
      const name = el('input', {
        attrs: {
          type: 'text',
          maxlength: String(CSV_STEPS_NAME_MAX),
          autocomplete: 'off',
        },
      });
      name.value = cleanStepsName(input.defaultName);
      const status = el('p', {
        className: 'form-status csv-steps-status',
        attrs: { role: 'status', 'aria-live': 'polite' },
      });
      const routine = routineSaveSection(input.routine);
      const toDevice = dialogButton(t('csvSteps.save.toDevice'), true, false, () => commit('device'));
      const toFile = atStart(dialogButton(t('csvSteps.save.toFile'), false, false, () => commit('file')));

      body.append(el('p', { text: t('csvSteps.save.intro') }));
      if (!input.keptOnDevice) {
        body.append(callout('warning', tFormatted('csvSteps.notKept')));
      }
      body.append(
        formSection(t('csvSteps.save.steps'), [list]),
        formField(t('csvSteps.save.name'), name),
        routine.element,
        status,
        el('p', { className: 'dialog-note', text: t('csvSteps.save.private') }),
        helpDetails(tFormatted('csvSteps.save.help')),
      );

      const picks = (): number[] => boxes.flatMap((box, i) => (box.checked && !box.disabled ? [i] : []));

      /** What keeps the steps from being saved as they are on screen, or null. */
      const problem = (): string | null => {
        const chosen = picks();
        if (chosen.length === 0) {
          return t('csvSteps.save.noSteps');
        }
        if (chosen.length > CSV_STEPS_MAX_STEPS) {
          return t('csvSteps.save.tooMany', { max: CSV_STEPS_MAX_STEPS });
        }
        const joined = joinSteps(chosen.map((i) => input.items[i]));
        if ('problem' in joined) {
          return joined.problem === 'notesNotFirst'
            ? t('csvSteps.save.notesNotFirst')
            : t('csvSteps.save.mixedFirstRow');
        }
        if (cleanStepsName(name.value) === '') {
          return t('csvSteps.save.noName');
        }
        return null;
      };

      const refresh = (): void => {
        const chosen = picks();
        const joined = chosen.length > 0 ? joinSteps(chosen.map((i) => input.items[i])) : null;
        routine.setHeaderRow(joined !== null && 'headerRow' in joined && joined.headerRow);
        const found = problem();
        toDevice.disabled = found !== null;
        toFile.disabled = found !== null;
        if (found !== null) {
          status.classList.add('dialog-error');
          status.textContent = found;
        } else {
          status.classList.remove('dialog-error');
          status.textContent = input.savedNames.includes(cleanStepsName(name.value))
            ? t('csvSteps.save.replaces')
            : '';
        }
      };

      const commit = (to: 'device' | 'file'): void => {
        if (problem() === null) {
          close({ to, name: cleanStepsName(name.value), picks: picks(), routine: routine.choice() });
        }
      };

      for (const box of boxes) {
        box.addEventListener('change', refresh);
      }
      name.addEventListener('input', refresh);
      submitOnEnter(name, () => commit('device'));
      // The steps first, so the dialog opens at its top; the name comes after them.
      (boxes.find((box) => !box.disabled) ?? name).setAttribute('data-autofocus', 'true');
      buttons.append(
        toFile,
        dialogButton(t('csvSteps.save.cancel'), false, false, () => close(null)),
        toDevice,
      );
      refresh();
    },
    'lg',
  );
}

/** A set the Run Steps dialog lists: where it is, the steps, and its label. */
export interface Listed {
  selection: CsvStepsSelection;
  steps: CsvSteps;
  label: string;
}

/** Where a column a step names is, in words: by its heading or by its position. */
function lookupLabel(lookup: ColumnLookup): string {
  return 'heading' in lookup.column
    ? t('csvSteps.run.byHeading', { heading: lookup.column.heading })
    : t('csvSteps.run.byPosition', { letter: columnLabel(lookup.column.index) });
}

/** What the user must do about a column, or '' when it was found. */
function lookupHint(lookup: ColumnLookup): string {
  switch (lookup.status) {
    case 'found':
      return '';
    case 'missing':
      return 'heading' in lookup.column
        ? t('csvSteps.run.headingMissing')
        : t('csvSteps.run.positionMissing');
    case 'ambiguous':
      return t('csvSteps.run.headingTwice', {
        letters: lookup.candidates.map(columnLabel).join(t('csvSteps.listSeparator')),
      });
  }
}

/** The sets the Run Steps dialog lists: the one read from a file first, then those kept on this device. */
export function listedSets(input: Pick<CsvStepsRunDialogInput, 'saved' | 'fromFile'>): Listed[] {
  const listed: Listed[] = input.saved.map((steps) => ({
    selection: { source: 'device', name: steps.name },
    steps,
    label: steps.name,
  }));
  if (input.fromFile) {
    listed.unshift({
      selection: { source: 'file' },
      steps: input.fromFile,
      label: t('csvSteps.run.fromFile', { name: input.fromFile.name }),
    });
  }
  return listed;
}

/** Where `selected` is in `listed`, or 0 (the first) when it is not there. */
export function listedIndex(listed: readonly Listed[], selected: CsvStepsSelection | null): number {
  if (selected === null) {
    return 0;
  }
  const index = listed.findIndex(({ selection }) =>
    selection.source === 'file' || selected.source === 'file'
      ? selection.source === selected.source
      : selection.name === selected.name,
  );
  return Math.max(0, index);
}

/** A column a set names, with the field that matches it to a column of the open file. */
interface ColumnPicker {
  lookup: ColumnLookup;
  select: HTMLSelectElement;
  field: HTMLElement;
}

/** One field per column `steps` name: a column found starts chosen, any other is left for the user. */
function columnPickers(input: CsvStepsRunDialogInput, steps: CsvSteps, onChange: () => void): ColumnPicker[] {
  return input.lookUp(steps).map((lookup) => {
    const select = el('select', {}, [
      el('option', { text: t('csvSteps.run.chooseColumn'), attrs: { value: '' } }),
      ...input.columns(steps).map((column, index) =>
        el('option', {
          text:
            steps.headerRow && column.heading.trim() !== ''
              ? t('removeDuplicates.column', { letter: column.letter, heading: column.heading })
              : column.letter,
          attrs: { value: String(index) },
        }),
      ),
    ]);
    select.value = lookup.status === 'found' ? String(lookup.index) : '';
    select.addEventListener('change', onChange);
    return { lookup, select, field: formField(lookupLabel(lookup), select, lookupHint(lookup) || undefined) };
  });
}

/** Each column's key and the column chosen for it, or null while any is still to choose. */
function chosenColumns(pickers: readonly ColumnPicker[]): Map<string, number> | null {
  const map = new Map<string, number>();
  for (const { lookup, select } of pickers) {
    if (select.value === '') {
      return null;
    }
    map.set(lookup.key, Number(select.value));
  }
  return map;
}

/**
 * Run Steps: a set kept on this device or read from a steps file, shown in
 * full, and each column it names matched to a column of the open file. Run
 * stays off until every column has one. Opening a file, saving one, keeping
 * one on the device and deleting one close the dialog with that action; the
 * command layer opens it again afterwards.
 */
export function chooseCsvStepsToRun(input: CsvStepsRunDialogInput): Promise<CsvStepsRunChoice | null> {
  return openDialog<CsvStepsRunChoice | null>(
    t('csvSteps.run.title'),
    null,
    (body, buttons, close) => {
      const listed = listedSets(input);
      const picker = el(
        'select',
        {},
        listed.map((item, i) => el('option', { text: item.label, attrs: { value: String(i) } })),
      );
      picker.value = String(listedIndex(listed, input.selected));
      const current = (): Listed | null => listed[Number(picker.value)] ?? null;

      const openFile = smallButton(t('csvSteps.run.openFile'), () =>
        close({ action: 'openFile', selected: current()?.selection ?? null }),
      );
      const saveToFile = smallButton(t('csvSteps.run.saveToFile'), () => {
        const item = current();
        if (item) close({ action: 'saveToFile', selected: item.selection, steps: item.steps });
      });
      const keepOrDelete = smallButton('', () => {
        const item = current();
        if (!item) return;
        close(
          item.selection.source === 'file'
            ? { action: 'keepOnDevice', steps: item.steps }
            : { action: 'delete', name: item.selection.name },
        );
      });
      const content = el('div');
      const differences = differencesSection();
      const columns = el('div', { className: 'form-section csv-steps-columns' });
      const status = el('p', {
        className: 'form-status csv-steps-status',
        attrs: { role: 'status', 'aria-live': 'polite' },
      });
      const run = dialogButton(t('csvSteps.run.apply'), true, false, () => commit());

      body.append(el('p', { text: t('csvSteps.run.intro') }));
      if (listed.length === 0) {
        body.append(emptyState(t('csvSteps.run.empty')));
      } else {
        body.append(formField(t('csvSteps.run.steps'), picker));
      }
      body.append(
        el(
          'div',
          { className: 'form-inline' },
          listed.length === 0 ? [openFile] : [openFile, saveToFile, keepOrDelete],
        ),
      );
      if (listed.length > 0) {
        body.append(el('p', { className: 'dialog-note', text: t('csvSteps.save.private') }));
      }
      if (!input.keptOnDevice) {
        body.append(callout('warning', tFormatted('csvSteps.notKept')));
      }
      if (listed.length > 0) {
        body.append(
          formSection(t('csvSteps.run.content'), [content]),
          differences.element,
          formSection(t('csvSteps.run.columns'), [columns]),
          status,
          callout('tip', tFormatted('csvSteps.run.undoNote'), Undo2),
        );
      }
      body.append(helpDetails(tFormatted('csvSteps.run.help'), tFormatted('csvSteps.run.helpFile')));

      let selects: ColumnPicker[] = [];

      const refreshRun = (): void => {
        const missing = selects.filter(({ select }) => select.value === '').length;
        run.disabled = current() === null || missing > 0;
        if (current() === null) {
          status.classList.remove('dialog-error');
          status.textContent = '';
        } else if (missing > 0) {
          status.classList.add('dialog-error');
          status.textContent = t('csvSteps.run.chooseColumns', { n: number(missing) });
        } else {
          status.classList.remove('dialog-error');
          status.textContent = t('csvSteps.run.ready', { n: number(current()!.steps.steps.length) });
        }
      };

      const show = (): void => {
        const item = current();
        content.replaceChildren();
        columns.replaceChildren();
        differences.show([]);
        selects = [];
        if (!item) {
          refreshRun();
          return;
        }
        keepOrDelete.textContent =
          item.selection.source === 'file' ? t('csvSteps.run.keep') : t('csvSteps.run.delete');
        content.append(
          settingsList([firstRowLine(item.steps.headerRow), ...routineLines(item.steps, setting)]),
          stepList(item.steps.steps, t('csvSteps.run.content')),
        );
        differences.show(input.differences(item.steps));
        selects = columnPickers(input, item.steps, refreshRun);
        columns.append(...selects.map(({ field }) => field));
        refreshRun();
      };

      const commit = (): void => {
        const item = current();
        const map = chosenColumns(selects);
        if (item && map) {
          close({ action: 'run', steps: item.steps, columns: map });
        }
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

/**
 * What a run did: per step, the cells it changed or the rows it deleted.
 * For a routine, a button saves the file in its settings (resolving true),
 * and a note says Check Import opens with its check sheet next.
 */
export function showCsvStepsResult(input: CsvStepsResultInput): Promise<boolean> {
  return openDialog<boolean>(
    t('csvSteps.result.title'),
    false,
    (body, buttons, close) => {
      body.append(
        el('p', { text: t('csvSteps.result.intro', { name: input.name, n: number(input.steps.length) }) }),
        el(
          'ol',
          { className: 'csv-steps-list', attrs: { 'aria-label': t('csvSteps.result.steps') } },
          input.steps.map((step, i) => {
            const count = input.counts[i] ?? 0;
            const outcome =
              count === 0
                ? t('csvSteps.result.unchanged')
                : step.tool === 'removeDuplicateRows' || step.tool === 'removeLeadingNotes'
                  ? t('csvSteps.result.rows', { n: number(count) })
                  : t('csvSteps.result.cells', { n: number(count) });
            return el('li', {}, [
              el('span', { className: 'csv-steps-title', text: stepTitle(step) }),
              settingsList([setting(t('csvSteps.result.outcome'), outcome)]),
            ]);
          }),
        ),
        callout('tip', tFormatted('csvSteps.result.note'), Undo2),
      );
      if (input.check) {
        body.append(el('p', { className: 'dialog-note', text: t('csvSteps.result.checkNext') }));
      }
      if (input.save) {
        const settings = saveSettingsLabel(input.save);
        body.append(el('p', { className: 'dialog-note', text: t('csvSteps.result.saveNote', { settings }) }));
        buttons.append(
          atStart(dialogButton(t('csvSteps.result.save', { settings }), false, false, () => close(true))),
        );
      }
      buttons.append(dialogButton(t('csvSteps.result.close'), true, true, () => close(false)));
    },
    'md',
  );
}
