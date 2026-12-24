// SPDX-License-Identifier: MIT
/**
 * Routines in the saved-steps dialogs (knowledge/formats/csv-check-sheets.md,
 * decision 9): the part of Save as Steps that keeps the file's headings, a
 * check sheet and save settings with the steps, and the words the dialogs
 * use for a routine and for what a file does differently from it. Headings
 * and names are user data, shown as text, never as HTML.
 */
import { t } from '../../../app/i18n';
import type { CsvStepsRoutineChoice, CsvStepsRoutineOptions } from '../../../app/ports/ui-port';
import type { RoutineDifference } from '../../../core/csv/routine';
import type { CsvSteps, CsvStepsSaveSettings } from '../../../core/csv/steps';
import type { EncodingId } from '../../../core/csv/encoding';
import { callout } from '../../callout';
import { el } from '../../dom';
import { formCheck, formField, formGrid, formSection } from '../form-layout';

/** The most headings named in a line before the rest are counted. */
const HEADINGS_SHOWN = 8;

const LINE_ENDINGS: ReadonlyArray<CsvStepsSaveSettings['lineEndings']> = ['crlf', 'lf', 'cr'];

/** Each encoding a routine saves in, UTF-8 with and without a BOM apart, as one choice (`bom` is UTF-8's; UTF-16 always has one). */
const ENCODING_CHOICES: ReadonlyArray<{ value: string; encoding: EncodingId; bom: boolean }> = [
  { value: 'utf-8', encoding: 'utf-8', bom: false },
  { value: 'utf-8-bom', encoding: 'utf-8', bom: true },
  { value: 'shift_jis', encoding: 'shift_jis', bom: false },
  { value: 'euc-jp', encoding: 'euc-jp', bom: false },
  { value: 'utf-16le', encoding: 'utf-16le', bom: false },
  { value: 'utf-16be', encoding: 'utf-16be', bom: false },
];

const list = (items: readonly string[]): string => items.join(t('csvSteps.listSeparator'));

/** Headings as one line: the first few, quoted, and how many more. */
function headingsLine(headings: readonly string[]): string {
  const shown = list(headings.slice(0, HEADINGS_SHOWN).map((text) => t('csvSteps.quoted', { text })));
  return headings.length > HEADINGS_SHOWN
    ? t('csvSteps.routine.moreHeadings', { headings: shown, n: headings.length - HEADINGS_SHOWN })
    : shown;
}

function encodingLabel(encoding: EncodingId, bom: boolean): string {
  return bom
    ? t('csvSteps.routine.withBom', { encoding: t(`encoding.${encoding}`) })
    : t(`encoding.${encoding}`);
}

/** Save settings in words: the encoding (with its BOM) and the line endings. */
export function saveSettingsLabel(save: CsvStepsSaveSettings): string {
  return t('csvSteps.routine.saveValue', {
    encoding: encodingLabel(save.encoding, save.bom),
    lineEndings: save.lineEndings.toUpperCase(),
  });
}

/** What a routine keeps besides its steps, as "label: value" lines (none for plain steps). */
export function routineLines(steps: CsvSteps, setting: (label: string, value: string) => string): string[] {
  const lines: string[] = [];
  if (steps.match) {
    lines.push(setting(t('csvSteps.routine.match'), headingsLine(steps.match.headings)));
  }
  if (steps.check) {
    lines.push(setting(t('csvSteps.routine.check'), t('csvSteps.routine.checkValue')));
  }
  if (steps.save) {
    lines.push(setting(t('csvSteps.routine.save'), saveSettingsLabel(steps.save)));
  }
  return lines;
}

/** One way a file differs from a routine, in words. */
export function differenceLines(difference: RoutineDifference): string[] {
  switch (difference.kind) {
    case 'headings': {
      if (difference.moved) {
        return [t('csvSteps.routine.diff.moved')];
      }
      const lines: string[] = [];
      if (difference.added.length > 0) {
        lines.push(t('csvSteps.routine.diff.added', { headings: headingsLine(difference.added) }));
      }
      if (difference.removed.length > 0) {
        lines.push(t('csvSteps.routine.diff.removed', { headings: headingsLine(difference.removed) }));
      }
      return lines;
    }
    case 'encoding':
      return [
        t('csvSteps.routine.diff.encoding', {
          actual: t(`encoding.${difference.actual}`),
          expected: t(`encoding.${difference.expected}`),
        }),
      ];
    case 'bom':
      return [
        t(difference.expected ? 'csvSteps.routine.diff.bomMissing' : 'csvSteps.routine.diff.bomPresent'),
      ];
    case 'lineEndings':
      return [
        t('csvSteps.routine.diff.lineEndings', {
          expected: difference.expected.toUpperCase(),
          n: difference.others.toLocaleString('en-US'),
        }),
      ];
  }
}

/** Run Steps' section on how the open file differs from the routine shown: hidden when it does not. */
export function differencesSection(): { element: HTMLElement; show(differences: RoutineDifference[]): void } {
  const list = el('ul', { className: 'csv-steps-settings' });
  const element = formSection(t('csvSteps.routine.differences'), [
    callout('warning', t('csvSteps.routine.differencesIntro')),
    list,
  ]);
  element.hidden = true;
  return {
    element,
    show: (differences) => {
      const lines = differences.flatMap(differenceLines);
      element.hidden = lines.length === 0;
      list.replaceChildren(...lines.map((text) => el('li', { text })));
    },
  };
}

/** The Save as Steps section that makes the steps a routine. */
export interface RoutineSaveSection {
  element: HTMLElement;
  /** What to keep with the steps, as the fields stand. */
  choice(): CsvStepsRoutineChoice;
  /** Row 1 holds the headings in the steps picked: only then can the headings be kept. */
  setHeaderRow(headerRow: boolean): void;
}

function option(value: string, text: string): HTMLOptionElement {
  return el('option', { text, attrs: { value } });
}

/**
 * Keep as a Routine: the headings to offer the steps for, a check sheet kept
 * on this device to check the result against, and the settings to save it
 * in. Each is off until chosen, so steps saved without a look stay plain.
 */
export function routineSaveSection(options: CsvStepsRoutineOptions): RoutineSaveSection {
  const match = el('input', { attrs: { type: 'checkbox' } });
  const matchNote = el('p', { className: 'dialog-note' });
  const check = el('select', {}, [
    option('', t('csvSteps.routine.noCheck')),
    ...options.checkSheets.map((name) => option(name, name)),
  ]);
  const save = el('input', { attrs: { type: 'checkbox' } });
  const encoding = el(
    'select',
    {},
    ENCODING_CHOICES.map((choice) => option(choice.value, encodingLabel(choice.encoding, choice.bom))),
  );
  encoding.value =
    ENCODING_CHOICES.find(
      (choice) => choice.encoding === options.save.encoding && choice.bom === options.save.bom,
    )?.value ?? 'utf-8';
  const lineEndings = el(
    'select',
    {},
    LINE_ENDINGS.map((ending) => option(ending, ending.toUpperCase())),
  );
  lineEndings.value = options.save.lineEndings;
  const settings = formGrid([
    formField(t('dialog.saveOptions.encoding'), encoding),
    formField(t('dialog.saveOptions.lineEnding'), lineEndings),
  ]);
  const syncSave = (): void => {
    encoding.disabled = !save.checked;
    lineEndings.disabled = !save.checked;
  };
  save.addEventListener('change', syncSave);
  syncSave();

  const element = formSection(t('csvSteps.routine.title'), [
    el('p', { className: 'dialog-note', text: t('csvSteps.routine.intro') }),
    formCheck(match, t('csvSteps.routine.matchLabel')),
    matchNote,
    options.checkSheets.length > 0
      ? formField(t('csvSteps.routine.checkLabel'), check)
      : el('p', { className: 'dialog-note', text: t('csvSteps.routine.noCheckSheets') }),
    formCheck(save, t('csvSteps.routine.saveLabel')),
    settings,
  ]);

  return {
    element,
    choice: () => {
      const picked =
        ENCODING_CHOICES.find((choice) => choice.value === encoding.value) ?? ENCODING_CHOICES[0];
      const ending = LINE_ENDINGS.find((value) => value === lineEndings.value) ?? 'crlf';
      return {
        match: match.checked && !match.disabled,
        check: check.value === '' ? null : check.value,
        save: save.checked ? { encoding: picked.encoding, bom: picked.bom, lineEndings: ending } : null,
      };
    },
    setHeaderRow: (headerRow) => {
      match.disabled = !headerRow || options.headings === null;
      matchNote.textContent = !headerRow
        ? t('csvSteps.routine.matchNoHeaderRow')
        : options.headings === null
          ? t('csvSteps.routine.matchNone')
          : headingsLine(options.headings);
    },
  };
}
