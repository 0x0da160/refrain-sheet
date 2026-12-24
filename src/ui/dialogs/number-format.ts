// SPDX-License-Identifier: MIT
/**
 * Format > Number Format…: how the numbers and dates of the selection show.
 * A popover like the colors (design system D-53).
 *
 * The first four kinds are chosen with fields of their own (decimal places,
 * a currency symbol, a date from a list). The last one is a format code
 * (`#,##0;[Red]-#,##0`), for what the fields cannot say: it is how a cell
 * from a spreadsheet file keeps its look, and how a person changes it.
 */
import type { NumberFormatDatePreview, NumberFormatDialogResult } from '../../app/commands';
import { localCurrency } from '../../app/currency';
import { getLocale, t } from '../../app/i18n';
import {
  MAX_FORMAT_CODE_LENGTH,
  type FormatCode,
  readFormatCode,
  tidyFormatCode,
} from '../../core/formula/format-code';
import { drawWithCode, showsDay } from '../../core/formula/format-draw';
import { partsToSerial } from '../../core/formula/date';
import { numberFormatCode, readNumberFormat } from '../../core/interchange/xlsx/number-format';
import { DATE_FORMAT_PRESETS, formatCellNumber } from '../../core/workbook/cell-number-format';
import {
  MAX_CURRENCY_SYMBOL_LENGTH,
  MAX_NUMBER_FORMAT_DECIMALS,
  normalizeNumberFormat,
  NUMBER_FORMAT_KINDS,
  type NumberFormat,
  type NumberFormatKind,
} from '../../core/workbook/cell-style';
import { DEFAULT_DISPLAY_LANGUAGE, type DisplayLanguageId } from '../../core/workbook/display-language';
import { openFormPopover, popoverPlacement } from '../anchored-popover';
import { textButton } from '../components/button';
import { el } from '../dom';
import { fillerNode } from '../grid/cell-paint';
import { formCheck, formField, formFieldWithStatus, formGrid, formSection } from './form-layout';
import { atStart, submitOnEnter } from './shared';

/** The kinds offered: the stored ones, a date (a number kind with a date code) and any code. */
type NumberFormatChoice = NumberFormatKind | 'date' | 'code';

const KIND_LABEL_KEY: Record<NumberFormatChoice, string> = {
  number: 'dialog.numberFormat.kind.number',
  percent: 'dialog.numberFormat.kind.percent',
  currency: 'dialog.numberFormat.kind.currency',
  date: 'dialog.numberFormat.kind.date',
  code: 'dialog.numberFormat.kind.code',
};

/** Codes to start from, each with a value that shows what it does. */
const CODE_EXAMPLES: Readonly<Record<'en' | 'ja', ReadonlyArray<readonly [code: string, value: number]>>> = {
  en: [
    ['#,##0;[Red]-#,##0', -1234],
    ['#,##0;(#,##0)', -1234],
    ['#,##0" pcs"', 1234],
    ['#,##0,"K"', 1234567],
    ['00000', 42],
    ['0.00E+00', 12345],
    ['# ?/?', 1.25],
    ['[h]:mm', 1.125],
    ['mmm d, yyyy', 46023],
  ],
  ja: [
    ['#,##0;[Red]-#,##0', -1234],
    ['#,##0;"△ "#,##0', -1234],
    ['#,##0"円"', 1234],
    ['#,##0,"千円"', 1234567],
    ['00000', 42],
    ['0.00E+00', 12345],
    ['# ?/?', 1.25],
    ['[h]:mm', 1.125],
    ['[$-411]ggge"年"m"月"d"日"', 46023],
  ],
};

/** The date code a new date format starts with: the one each display language writes most. */
function localDateFormat(): string {
  return getLocale() === 'ja' ? 'yyyy/mm/dd' : 'yyyy-mm-dd';
}

/** Today's date serial on this computer's calendar, for the date preview when the cell holds no date. */
function todayOnThisComputer(): number {
  const now = new Date();
  return partsToSerial(now.getFullYear(), now.getMonth() + 1, now.getDate()) ?? 0;
}

/** The kind list, `selected` chosen. */
function kindSelectOf(selected: NumberFormatChoice): HTMLSelectElement {
  const select = el('select', {
    attrs: { id: 'format-number-kind', 'data-autofocus': 'true' },
  }) as HTMLSelectElement;
  for (const kind of [...NUMBER_FORMAT_KINDS, 'date', 'code'] as const) {
    const option = el('option', {
      text: t(KIND_LABEL_KEY[kind]),
      attrs: { value: kind },
    }) as HTMLOptionElement;
    option.selected = kind === selected;
    select.append(option);
  }
  return select;
}

/** One code in a list, after what it makes of an example. */
const codeOption = (example: string, code: string): HTMLOptionElement =>
  el('option', {
    text: t('dialog.numberFormat.dateOption', { example, code }),
    attrs: { value: code },
  }) as HTMLOptionElement;

/**
 * The date codes, each listed as the date it draws (`example`, a serial) with
 * the code after it. `current` is chosen, and kept as a choice when the list
 * does not offer it (a hand-edited file); without one, the display language's
 * usual code is.
 */
function dateFormatSelect(
  current: string | undefined,
  example: number,
  language: DisplayLanguageId,
): HTMLSelectElement {
  const select = el('select', { attrs: { id: 'format-number-date' } }) as HTMLSelectElement;
  const codes =
    current === undefined || DATE_FORMAT_PRESETS.includes(current)
      ? DATE_FORMAT_PRESETS
      : [...DATE_FORMAT_PRESETS, current];
  for (const code of codes) {
    const format = { kind: 'number', decimals: 0, thousands: false, dateFormat: code } as const;
    const option = codeOption(formatCellNumber(example, format, language), code);
    option.selected = code === (current ?? localDateFormat());
    select.append(option);
  }
  return select;
}

/** The number the preview shows when the selected cell holds none. */
function exampleNumber(kind: NumberFormatKind): number {
  return kind === 'percent' ? 0.125 : 1234.5;
}

/** Early afternoon, so that a time has two digits and an AM or PM to show. */
const EXAMPLE_TIME = 0.5625;

/** What a code's preview draws: the cell's own value, or one that shows what the code does. */
function codeSamples(
  code: string,
  { numbers }: FormatCode,
  number: number | null,
  { sample: date, text }: NumberFormatDatePreview,
): { own: boolean; values: Array<number | string> } {
  if (numbers.length === 0) {
    return { own: !!text, values: [text || t('dialog.numberFormat.exampleText')] };
  }
  if (numbers[0].kind === 'date') {
    const today = todayOnThisComputer() + (showsDay(code) ? 0 : EXAMPLE_TIME);
    return { own: date !== null, values: [date ?? today] };
  }
  const value = number ?? exampleNumber('number');
  // A code with more sections looks different below 0 and at 0: show those as well.
  const signs = numbers.length === 1 ? [value] : [Math.abs(value) || 1, -(Math.abs(value) || 1), 0];
  return { own: number !== null, values: signs };
}

/** The code field with the examples to start from, and what is wrong with the code. */
function codeFields(code: string): {
  section: HTMLElement;
  input: HTMLInputElement;
  say: (problem: string) => void;
} {
  const input = el('input', {
    attrs: {
      type: 'text',
      id: 'format-number-code',
      autocomplete: 'off',
      spellcheck: 'false',
      maxlength: String(MAX_FORMAT_CODE_LENGTH),
    },
  }) as HTMLInputElement;
  input.value = code;
  const examples = el('select', { attrs: { id: 'format-number-examples' } }, [
    el('option', { text: t('dialog.numberFormat.exampleChoose'), attrs: { value: '' } }),
    ...CODE_EXAMPLES[getLocale() === 'ja' ? 'ja' : 'en'].map(([example, value]) =>
      codeOption(drawWithCode(value, example, 'en')?.text.trim() ?? '', example),
    ),
  ]) as HTMLSelectElement;
  examples.addEventListener('change', () => {
    if (examples.value !== '') {
      input.value = examples.value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  const status = el('p', { className: 'dialog-error', attrs: { role: 'status', 'aria-live': 'polite' } });
  return {
    section: formSection(null, [
      formFieldWithStatus(t('dialog.numberFormat.code'), input, status, t('dialog.numberFormat.codeHint')),
      formField(t('dialog.numberFormat.examples'), examples),
    ]),
    input,
    say: (problem) => {
      status.textContent = problem;
      input.setAttribute('aria-invalid', String(problem !== ''));
    },
  };
}

/** The fields of the first four kinds. */
interface SimpleFields {
  /** The decimal places, which stand beside the kind. */
  decimals: HTMLElement;
  /** The other fields. */
  section: HTMLElement;
  inputs: HTMLElement[];
  /** The fields a person types in, where Enter applies. */
  typed: HTMLElement[];
  /** Only the fields `kind` uses can be changed. */
  use(kind: string): void;
  /** What the fields say for `kind`. */
  format(kind: string): NumberFormat;
}

function simpleFields(
  current: NumberFormat | null,
  exampleDate: number,
  language: DisplayLanguageId,
): SimpleFields {
  const date = current?.kind === 'number' ? current.dateFormat : undefined;
  const dateSelect = dateFormatSelect(date, exampleDate, language);
  const decimals = el('input', {
    attrs: {
      type: 'number',
      id: 'format-number-decimals',
      min: '0',
      max: String(MAX_NUMBER_FORMAT_DECIMALS),
      value: String(current?.decimals ?? 2),
    },
  }) as HTMLInputElement;
  const thousands = el('input', {
    attrs: { type: 'checkbox', id: 'format-number-thousands' },
  }) as HTMLInputElement;
  thousands.checked = current?.thousands ?? false;
  const symbol = el('input', {
    attrs: {
      type: 'text',
      id: 'format-number-symbol',
      maxlength: String(MAX_CURRENCY_SYMBOL_LENGTH),
      value: current?.currencySymbol ?? localCurrency().symbol,
    },
  }) as HTMLInputElement;
  return {
    decimals: formField(t('dialog.numberFormat.decimals'), decimals),
    section: formSection(null, [
      formCheck(thousands, t('dialog.numberFormat.thousands')),
      formField(t('dialog.numberFormat.currencySymbol'), symbol),
      formField(t('dialog.numberFormat.dateFormat'), dateSelect),
    ]),
    inputs: [decimals, thousands, symbol, dateSelect],
    typed: [decimals, symbol],
    use: (kind) => {
      symbol.disabled = kind !== 'currency';
      decimals.disabled = kind === 'date';
      thousands.disabled = kind === 'date';
      dateSelect.disabled = kind !== 'date';
    },
    format: (kind) => {
      const places = Number.parseInt(decimals.value, 10);
      return normalizeNumberFormat({
        kind: kind === 'date' ? 'number' : (kind as NumberFormatKind),
        decimals: Number.isFinite(places) ? places : 0,
        thousands: thousands.checked,
        currencySymbol: symbol.value,
        ...(kind === 'date' ? { dateFormat: dateSelect.value } : {}),
      });
    },
  };
}

/** The preview, read out politely as the fields change (an <output> is a status region). */
class Preview {
  private readonly output = el('output', {
    className: 'number-format-preview',
    attrs: { id: 'format-number-preview', 'aria-live': 'polite' },
  });
  private readonly label = el('label', {
    className: 'form-field-label',
    attrs: { for: 'format-number-preview' },
  });
  readonly field = el('div', { className: 'form-field' }, [this.label, this.output]);

  constructor(
    private readonly sample: number | null,
    private readonly dates: NumberFormatDatePreview,
    private readonly exampleDate: number,
  ) {}

  simple(format: NumberFormat): void {
    const isDate = format.dateFormat !== undefined;
    const own = (isDate ? this.dates.sample : this.sample) !== null;
    this.name(own ? 'preview' : isDate ? 'previewToday' : 'previewExample');
    const value = isDate ? this.exampleDate : (this.sample ?? exampleNumber(format.kind));
    this.output.textContent = formatCellNumber(value, format, this.dates.language);
  }

  /** `read` is null for a code that cannot be read, which shows nothing. */
  code(code: string, read: FormatCode | null): void {
    const samples = read && codeSamples(code, read, this.sample, this.dates);
    this.name(samples?.own === false ? 'previewExample' : 'preview');
    this.output.replaceChildren(...(samples?.values ?? []).map((value) => drawnLine(value, code)));
  }

  private name(key: 'preview' | 'previewToday' | 'previewExample'): void {
    this.label.textContent = t(`dialog.numberFormat.${key}`);
  }
}

/** The kind `format` is chosen with. */
const choiceOf = (format: NumberFormat | null): NumberFormatChoice =>
  format?.code !== undefined
    ? 'code'
    : format?.dateFormat !== undefined
      ? 'date'
      : (format?.kind ?? 'number');

/**
 * Choose a cell's number format: number, percent or currency with decimal
 * places, a thousands separator and a symbol, a date and how it is written
 * (`DATE_FORMAT_PRESETS`, each shown as an example), or a format code.
 * `current` preselects every field from the top-left selected cell's format
 * (a 2-decimal Number when there is none). "Clear" removes the format
 * ("General"), as the code `General` does; resolves null when closed with
 * Escape or a press outside, leaving the format untouched.
 *
 * A preview shows `sample` (the top-left selected cell's number) in the
 * chosen format as the fields change, or an example number when the cell
 * holds none. A date previews `dates.sample` (the cell's date, from its
 * number or its text), or today when it holds none, with weekday names in
 * `dates.language` (the workbook's). A code with formats for negative numbers
 * and zero previews all of them, and one for text the cell's text.
 */
export function chooseNumberFormat(
  current: NumberFormat | null,
  sample: number | null = null,
  dates: NumberFormatDatePreview = { sample, language: DEFAULT_DISPLAY_LANGUAGE },
): Promise<NumberFormatDialogResult | null> {
  return openFormPopover<NumberFormatDialogResult>({
    placement: popoverPlacement(),
    title: t('dialog.numberFormat.title'),
    className: 'number-format-popover',
    build: (body, buttons, apply) => {
      const kindSelect = kindSelectOf(choiceOf(current));
      const isCode = (): boolean => kindSelect.value === 'code';
      const exampleDate = dates.sample ?? todayOnThisComputer();
      const simple = simpleFields(current, exampleDate, dates.language);
      const code = codeFields(current?.code ?? '');
      const typedCode = (): string => tidyFormatCode(code.input.value);
      const preview = new Preview(sample, dates, exampleDate);

      const submit = (): void => {
        if (applyButton.disabled) {
          return;
        }
        apply(
          isCode()
            ? codeResult(typedCode(), dates)
            : { action: 'apply', format: simple.format(kindSelect.value) },
        );
      };
      const applyButton = textButton({
        label: t('dialog.numberFormat.apply'),
        primary: true,
        onClick: submit,
      });

      const update = (): void => {
        applyButton.disabled = false;
        if (!isCode()) {
          preview.simple(simple.format(kindSelect.value));
          return;
        }
        const typed = typedCode();
        const read = typed.length > MAX_FORMAT_CODE_LENGTH ? null : readFormatCode(typed);
        const problem = typed === '' ? 'codeMissing' : read ? '' : 'codeUnreadable';
        code.say(problem === '' ? '' : t(`dialog.numberFormat.${problem}`));
        applyButton.disabled = problem !== '';
        preview.code(typed, problem === '' ? read : null);
      };
      // A code needs none of the fields the other kinds have.
      const showFields = (): void => {
        simple.use(kindSelect.value);
        simple.decimals.hidden = isCode();
        simple.section.hidden = isCode();
        code.section.hidden = !isCode();
      };
      let lastKind = kindSelect.value;
      kindSelect.addEventListener('change', () => {
        if (isCode() && lastKind !== 'code' && current?.code === undefined) {
          code.input.value = numberFormatCode(simple.format(lastKind), dates.language); // go on from the fields
        }
        lastKind = kindSelect.value;
        showFields();
      });
      showFields();
      for (const field of [kindSelect, ...simple.inputs, code.input]) {
        field.addEventListener('input', update);
        field.addEventListener('change', update);
      }
      update();

      body.append(
        formSection(null, [
          formGrid([formField(t('dialog.numberFormat.kind'), kindSelect), simple.decimals]),
          simple.section,
          code.section,
          preview.field,
        ]),
      );
      for (const input of [...simple.typed, code.input]) {
        submitOnEnter(input, submit);
      }
      buttons.append(
        atStart(
          textButton({ label: t('dialog.numberFormat.clear'), onClick: () => apply({ action: 'clear' }) }),
        ),
        applyButton,
      );
    },
  });
}

/** One value as `code` draws it, on its own line of the preview. */
function drawnLine(value: number | string, code: string): HTMLElement {
  const drawn = drawWithCode(value, code, 'en');
  const line = el('span', { className: 'number-format-sample' }, [
    drawn?.fill ? fillerNode(drawn, drawn.fill) : (drawn?.text ?? String(value)),
  ]);
  line.style.color = drawn?.color ?? '';
  return line;
}

/** A readable code as the cell keeps it: as the simple format that says the same, when there is one. */
function codeResult(code: string, { language }: NumberFormatDatePreview): NumberFormatDialogResult {
  const { format, isText } = readNumberFormat(code, language);
  if (format) {
    return { action: 'apply', format };
  }
  return isText
    ? {
        action: 'apply',
        format: normalizeNumberFormat({ kind: 'number', decimals: 2, thousands: false, code }),
      }
    : { action: 'clear' };
}
