// SPDX-License-Identifier: MIT
import type {
  ApplyHandler,
  BordersDialogResult,
  ColorDialogResult,
  ConditionalFormatDialogInput,
  ConditionalFormatDialogResult,
  NumberFormatDatePreview,
  NumberFormatDialogResult,
} from '../../app/commands';
import { localCurrency } from '../../app/currency';
import { getLocale, t } from '../../app/i18n';
import {
  BORDER_LINE_STYLES,
  BORDER_SIDES,
  BORDER_WIDTHS,
  DEFAULT_BORDER_LINE_STYLE,
  DEFAULT_BORDER_WIDTH,
  isHexColor,
  MAX_CURRENCY_SYMBOL_LENGTH,
  MAX_NUMBER_FORMAT_DECIMALS,
  normalizeNumberFormat,
  NUMBER_FORMAT_KINDS,
  type BorderLineStyle,
  type BorderSide,
  type BorderWidth,
  type NumberFormat,
  type NumberFormatKind,
} from '../../core/workbook/cell-style';
import type {
  CellValueOperator,
  CellValueRule,
  ConditionalFormatRule,
  ConditionalFormatStyle,
} from '../../core/workbook/conditional-format';
import { Sparkles } from 'lucide';
import { el } from '../dom';
import { openFormPopover, popoverPlacement } from '../anchored-popover';
import { buildColorPicker, colorField } from '../color-picker';
import { installTooltips } from '../tooltip';
import { BORDER_PRESETS, type BorderPreset } from '../../core/workbook/border-presets';
import {
  CF_DEFAULT_BACKGROUND,
  CF_DEFAULT_SCALE_MAX_COLOR,
  CF_DEFAULT_SCALE_MIN_COLOR,
  CF_DEFAULT_TEXT,
} from '../document-colors';
import { atStart, dialogButton, popoverButton, submitOnEnter } from './shared';
import { formCheck, formField, formSection, formGrid } from './form-layout';
import { openSidePanel } from './side-panel';
import { DATE_FORMAT_PRESETS, formatCellNumber } from '../../core/workbook/cell-number-format';
import { DEFAULT_DISPLAY_LANGUAGE, type DisplayLanguageId } from '../../core/workbook/display-language';
import { partsToSerial } from '../../core/formula/date';
import { ruleListSection } from './conditional-format-rules';
import { svgNode } from '../svg';

const DEFAULT_COLOR = '#000000';

const CF_OPERATORS: readonly CellValueOperator[] = [
  'greaterThan',
  'lessThan',
  'between',
  'equal',
  'textContains',
];
const CF_OPERATOR_LABEL_KEY: Record<CellValueOperator, string> = {
  greaterThan: 'dialog.conditionalFormat.operator.greaterThan',
  lessThan: 'dialog.conditionalFormat.operator.lessThan',
  between: 'dialog.conditionalFormat.operator.between',
  equal: 'dialog.conditionalFormat.operator.equal',
  textContains: 'dialog.conditionalFormat.operator.textContains',
};

/**
 * The optional background/text color pair every conditional-format rule
 * style carries: a checkbox enables each color independently, mirroring the
 * Borders dialog's per-side checkbox pattern. `onChange` re-runs the
 * caller's live-validation refresh (a style with neither color enabled is
 * incomplete).
 */
function styleFields(
  idPrefix: string,
  initial: ConditionalFormatStyle,
  onChange: () => void,
): { row: HTMLElement; read: () => ConditionalFormatStyle } {
  const bgCheckbox = el('input', {
    attrs: { type: 'checkbox', id: `${idPrefix}-bg-enable` },
  }) as HTMLInputElement;
  bgCheckbox.checked = initial.backgroundColor !== undefined;
  const bgInput = colorField(
    `${idPrefix}-bg-color`,
    initial.backgroundColor ?? CF_DEFAULT_BACKGROUND,
    t('dialog.conditionalFormat.backgroundColor'),
  );
  const textCheckbox = el('input', {
    attrs: { type: 'checkbox', id: `${idPrefix}-text-enable` },
  }) as HTMLInputElement;
  textCheckbox.checked = initial.textColor !== undefined;
  const textInput = colorField(
    `${idPrefix}-text-color`,
    initial.textColor ?? DEFAULT_COLOR,
    t('dialog.conditionalFormat.textColor'),
  );
  for (const control of [bgCheckbox, bgInput, textCheckbox, textInput]) {
    control.addEventListener('change', onChange);
  }
  const row = el('div', { className: 'form-stack' }, [
    colorToggleRow(bgCheckbox, t('dialog.conditionalFormat.backgroundColor'), bgInput),
    colorToggleRow(textCheckbox, t('dialog.conditionalFormat.textColor'), textInput),
  ]);
  return {
    row,
    read: () => {
      const style: ConditionalFormatStyle = {};
      if (bgCheckbox.checked) {
        style.backgroundColor = bgInput.value.toLowerCase();
      }
      if (textCheckbox.checked) {
        style.textColor = textInput.value.toLowerCase();
      }
      return style;
    },
  };
}

/**
 * One optional color: a checkbox + label on the left enabling it, and its
 * swatch on the right, lined up with every other such row in the panel.
 */
function colorToggleRow(checkbox: HTMLInputElement, label: string, swatch: HTMLButtonElement): HTMLElement {
  return el('div', { className: 'form-inline form-inline-spread' }, [formCheck(checkbox, label), swatch]);
}

const BORDER_PRESET_LABEL_KEY: Record<BorderPreset, string> = {
  all: 'dialog.borders.preset.all',
  outside: 'dialog.borders.preset.outside',
  inside: 'dialog.borders.preset.inside',
  top: 'dialog.borders.preset.top',
  bottom: 'dialog.borders.preset.bottom',
  left: 'dialog.borders.preset.left',
  right: 'dialog.borders.preset.right',
  none: 'dialog.borders.preset.none',
};

/** The lines of a 2×2 block of cells, as [x1, y1, x2, y2] on a 16px square. */
const PRESET_ICON_LINES: Record<'top' | 'bottom' | 'left' | 'right' | 'midH' | 'midV', number[]> = {
  top: [2, 2, 14, 2],
  bottom: [2, 14, 14, 14],
  left: [2, 2, 2, 14],
  right: [14, 2, 14, 14],
  midH: [2, 8, 14, 8],
  midV: [8, 2, 8, 14],
};

const PRESET_ICON_DRAWN: Record<BorderPreset, Array<keyof typeof PRESET_ICON_LINES>> = {
  all: ['top', 'bottom', 'left', 'right', 'midH', 'midV'],
  outside: ['top', 'bottom', 'left', 'right'],
  inside: ['midH', 'midV'],
  top: ['top'],
  bottom: ['bottom'],
  left: ['left'],
  right: ['right'],
  none: [],
};

/**
 * A preset's icon: a 2×2 block of cells whose every line is shown faint and
 * dotted, with the lines the preset draws solid on top.
 */
function borderPresetIcon(preset: BorderPreset): SVGSVGElement {
  const svg = svgNode('svg', {
    viewBox: '0 0 16 16',
    width: 16,
    height: 16,
    'aria-hidden': 'true',
  }) as SVGSVGElement;
  svg.classList.add('format-borders-preset-icon');
  const drawn = new Set(PRESET_ICON_DRAWN[preset]);
  for (const [name, [x1, y1, x2, y2]] of Object.entries(PRESET_ICON_LINES)) {
    const line = svgNode('line', { x1, y1, x2, y2 });
    line.classList.add(drawn.has(name as keyof typeof PRESET_ICON_LINES) ? 'drawn' : 'faint');
    svg.append(line);
  }
  return svg;
}

const BORDER_LINE_STYLE_LABEL_KEY: Record<BorderLineStyle, string> = {
  solid: 'dialog.borders.lineStyle.solid',
  dashed: 'dialog.borders.lineStyle.dashed',
  dotted: 'dialog.borders.lineStyle.dotted',
  double: 'dialog.borders.lineStyle.double',
};

const BORDER_WIDTH_LABEL_KEY: Record<BorderWidth, string> = {
  thin: 'dialog.borders.width.thin',
  medium: 'dialog.borders.width.medium',
  thick: 'dialog.borders.width.thick',
};

/** The Number Format panel's kinds: the stored ones, and a date (a number kind with a date code). */
type NumberFormatChoice = NumberFormatKind | 'date';

const NUMBER_FORMAT_KIND_LABEL_KEY: Record<NumberFormatChoice, string> = {
  number: 'dialog.numberFormat.kind.number',
  percent: 'dialog.numberFormat.kind.percent',
  currency: 'dialog.numberFormat.kind.currency',
  date: 'dialog.numberFormat.kind.date',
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

/** The Number Format panel's kind list, `selected` chosen. */
function numberFormatKindSelect(selected: NumberFormatChoice): HTMLSelectElement {
  const select = el('select', {
    attrs: { id: 'format-number-kind', 'data-autofocus': 'true' },
  }) as HTMLSelectElement;
  for (const kind of [...NUMBER_FORMAT_KINDS, 'date'] as const) {
    const option = el('option', {
      text: t(NUMBER_FORMAT_KIND_LABEL_KEY[kind]),
      attrs: { value: kind },
    }) as HTMLOptionElement;
    option.selected = kind === selected;
    select.append(option);
  }
  return select;
}

/**
 * The Number Format panel's date codes, each listed as the date it draws
 * (`example`, a serial) with the code after it. `current` is chosen, and kept
 * as a choice when the list does not offer it (a hand-edited file); without
 * one, the display language's usual code is.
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
    const shown = formatCellNumber(
      example,
      { kind: 'number', decimals: 0, thousands: false, dateFormat: code },
      language,
    );
    const option = el('option', {
      text: t('dialog.numberFormat.dateOption', { example: shown, code }),
      attrs: { value: code },
    }) as HTMLOptionElement;
    option.selected = code === (current ?? localDateFormat());
    select.append(option);
  }
  return select;
}

/**
 * The Text Color / Background Color / Borders / Number Format dialogs for
 * cell formatting (Format menu). Extracted as a cohesive slice, mirroring
 * `SheetOpsDialogs` — `Dialogs` still implements the same `UiPort` surface,
 * delegating to an instance of this class.
 */
/** The number the Number Format preview shows when the selected cell holds none. */
function exampleNumber(kind: NumberFormatKind): number {
  return kind === 'percent' ? 0.125 : 1234.5;
}

export class FormatDialogs {
  /**
   * Text Color and Background Color: the shared color picker (see
   * color-picker.ts) in a popover (design system D-53) beside the toolbar
   * button or right-click menu that chose it, or under the active cell when
   * chosen from the menu bar, a shortcut or Search Actions. Picking a color
   * closes it and resolves with the choice; "No color" removes the color.
   * `current` preselects the selection's color.
   */
  private chooseColor(title: string, current: string | null): Promise<ColorDialogResult | null> {
    return openFormPopover<ColorDialogResult>({
      placement: popoverPlacement(),
      title,
      className: 'color-popover',
      build: (body, _buttons, done) => {
        const picker = buildColorPicker({
          current,
          noneLabel: t('colorPicker.none'),
          onPick: (color) => done(color === null ? { action: 'clear' } : { action: 'apply', color }),
        });
        picker.id = 'format-color-picker';
        body.append(picker);
      },
    });
  }

  chooseTextColor(current: string | null): Promise<ColorDialogResult | null> {
    return this.chooseColor(t('dialog.color.title.text'), current);
  }

  chooseBackgroundColor(current: string | null): Promise<ColorDialogResult | null> {
    return this.chooseColor(t('dialog.color.title.background'), current);
  }

  /**
   * Borders: a row of presets (all lines, outline, inside lines, one edge,
   * none) drawn across the selection as soon as one is pressed, with the
   * line's color, style and width chosen first. `current`/`currentLineStyle`/
   * `currentWidth` preselect the line from the selection's existing borders.
   * Opens as a popover (design system D-53), like the colors, and stays open
   * so presets combine (outline, then inside lines).
   */
  chooseBorders(
    current: Partial<Record<BorderSide, string>>,
    currentLineStyle: BorderLineStyle | null,
    currentWidth: BorderWidth | null,
    onApply?: ApplyHandler<BordersDialogResult>,
  ): Promise<BordersDialogResult | null> {
    const initialColor = BORDER_SIDES.map((side) => current[side]).find((c): c is string => c !== undefined);
    const build = (container: HTMLElement, apply: (result: BordersDialogResult) => void): void => {
      const colorInput = colorField(
        'format-borders-color',
        initialColor ?? DEFAULT_COLOR,
        t('dialog.borders.color'),
      );
      const lineStyleSelect = el('select', {
        attrs: { id: 'format-borders-line-style' },
      }) as HTMLSelectElement;
      for (const lineStyle of BORDER_LINE_STYLES) {
        const option = el('option', {
          text: t(BORDER_LINE_STYLE_LABEL_KEY[lineStyle]),
          attrs: { value: lineStyle },
        }) as HTMLOptionElement;
        option.selected = lineStyle === (currentLineStyle ?? DEFAULT_BORDER_LINE_STYLE);
        lineStyleSelect.append(option);
      }
      const widthSelect = el('select', { attrs: { id: 'format-borders-width' } }) as HTMLSelectElement;
      for (const width of BORDER_WIDTHS) {
        const option = el('option', {
          text: t(BORDER_WIDTH_LABEL_KEY[width]),
          attrs: { value: width },
        }) as HTMLOptionElement;
        option.selected = width === (currentWidth ?? DEFAULT_BORDER_WIDTH);
        widthSelect.append(option);
      }
      const presets = el(
        'div',
        {
          className: 'format-borders-presets',
          attrs: { role: 'group', 'aria-label': t('dialog.borders.presets') },
        },
        BORDER_PRESETS.map((preset) => {
          const label = t(BORDER_PRESET_LABEL_KEY[preset]);
          const button = el('button', {
            className: 'format-borders-preset',
            attrs: {
              type: 'button',
              id: `format-borders-preset-${preset}`,
              'aria-label': label,
              'data-tooltip': label,
            },
          });
          button.append(borderPresetIcon(preset));
          button.addEventListener('click', () =>
            apply({
              action: 'preset',
              preset,
              color: isHexColor(colorInput.value) ? colorInput.value.toLowerCase() : DEFAULT_COLOR,
              lineStyle: lineStyleSelect.value as BorderLineStyle,
              width: widthSelect.value as BorderWidth,
            }),
          );
          return button;
        }),
      );
      container.append(
        presets,
        el('div', { className: 'format-borders-line' }, [
          formField(t('dialog.borders.color'), colorInput),
          formField(t('dialog.borders.style'), lineStyleSelect),
          formField(t('dialog.borders.width'), widthSelect),
        ]),
        el('p', { className: 'dialog-note', text: t('dialog.borders.note') }),
      );
    };
    return openFormPopover<BordersDialogResult>({
      placement: popoverPlacement(),
      title: t('dialog.borders.title'),
      className: 'borders-popover',
      build: (body, _buttons, done) => {
        installTooltips(body);
        // With an in-place handler each preset is drawn at once and the
        // popover stays open, so presets combine (outline, then inside lines).
        build(body, (result) => (onApply ? void onApply(result) : done(result)));
      },
    });
  }

  /**
   * Choose a cell's numeric display format: kind (number/percent/currency/
   * date), decimal places, thousands separator, for currency a symbol, and
   * for a date how it is written (`DATE_FORMAT_PRESETS`, each shown as an
   * example). `current` preselects every field from the top-left selected
   * cell's existing format (falls back to a 2-decimal Number when there is
   * none). A popover like the colors (design system D-53). "Clear" removes
   * the format ("General"); resolves null when closed with Escape or a
   * press outside, leaving the format untouched.
   *
   * A preview shows `sample` (the top-left selected cell's number) in the
   * chosen format as the fields change, or an example number when the cell
   * holds none. A date previews `dates.sample` (the cell's date, from its
   * number or its text), or today when it holds none, with weekday names
   * in `dates.language` (the workbook's).
   */
  chooseNumberFormat(
    current: NumberFormat | null,
    sample: number | null = null,
    dates: NumberFormatDatePreview = { sample, language: DEFAULT_DISPLAY_LANGUAGE },
  ): Promise<NumberFormatDialogResult | null> {
    return openFormPopover<NumberFormatDialogResult>({
      placement: popoverPlacement(),
      title: t('dialog.numberFormat.title'),
      className: 'number-format-popover',
      build: (body, buttons, apply) => {
        const decimalsId = 'format-number-decimals';
        const thousandsId = 'format-number-thousands';
        const symbolId = 'format-number-symbol';

        const currentDate = current?.kind === 'number' ? current.dateFormat : undefined;
        const kindSelect = numberFormatKindSelect(
          currentDate !== undefined ? 'date' : (current?.kind ?? 'number'),
        );
        const isDate = (): boolean => kindSelect.value === 'date';
        const exampleDate = dates.sample ?? todayOnThisComputer();
        const dateSelect = dateFormatSelect(currentDate, exampleDate, dates.language);

        const decimalsInput = el('input', {
          attrs: {
            type: 'number',
            id: decimalsId,
            min: '0',
            max: String(MAX_NUMBER_FORMAT_DECIMALS),
            value: String(current?.decimals ?? 2),
          },
        }) as HTMLInputElement;

        const thousandsInput = el('input', {
          attrs: { type: 'checkbox', id: thousandsId },
        }) as HTMLInputElement;
        thousandsInput.checked = current?.thousands ?? false;

        const symbolInput = el('input', {
          attrs: {
            type: 'text',
            id: symbolId,
            maxlength: String(MAX_CURRENCY_SYMBOL_LENGTH),
            value: current?.currencySymbol ?? localCurrency().symbol,
          },
        }) as HTMLInputElement;
        // Only the fields the chosen kind uses can be changed.
        const updateEnabled = (): void => {
          symbolInput.disabled = kindSelect.value !== 'currency';
          decimalsInput.disabled = isDate();
          thousandsInput.disabled = isDate();
          dateSelect.disabled = !isDate();
        };
        kindSelect.addEventListener('change', updateEnabled);
        updateEnabled();

        const chosen = (): NumberFormat => {
          const decimals = Number.parseInt(decimalsInput.value, 10);
          return normalizeNumberFormat({
            kind: isDate() ? 'number' : (kindSelect.value as NumberFormatKind),
            decimals: Number.isFinite(decimals) ? decimals : 0,
            thousands: thousandsInput.checked,
            currencySymbol: symbolInput.value,
            ...(isDate() ? { dateFormat: dateSelect.value } : {}),
          });
        };
        // Read out politely as the fields change (an <output> is a status region).
        const preview = el('output', {
          className: 'number-format-preview',
          attrs: { 'aria-live': 'polite' },
        });
        const previewLabel = el('label', {
          className: 'form-field-label',
          attrs: { for: 'format-number-preview' },
        });
        preview.id = 'format-number-preview';
        const updatePreview = (): void => {
          const format = chosen();
          const own = isDate() ? dates.sample : sample;
          previewLabel.textContent = t(
            own !== null
              ? 'dialog.numberFormat.preview'
              : isDate()
                ? 'dialog.numberFormat.previewToday'
                : 'dialog.numberFormat.previewExample',
          );
          const value = isDate() ? exampleDate : (sample ?? exampleNumber(format.kind));
          preview.textContent = formatCellNumber(value, format, dates.language);
        };
        for (const field of [kindSelect, decimalsInput, thousandsInput, symbolInput, dateSelect]) {
          field.addEventListener('input', updatePreview);
          field.addEventListener('change', updatePreview);
        }
        updatePreview();

        body.append(
          formSection(null, [
            formGrid([
              formField(t('dialog.numberFormat.kind'), kindSelect),
              formField(t('dialog.numberFormat.decimals'), decimalsInput),
            ]),
            formCheck(thousandsInput, t('dialog.numberFormat.thousands')),
            formField(t('dialog.numberFormat.currencySymbol'), symbolInput),
            formField(t('dialog.numberFormat.dateFormat'), dateSelect),
            el('div', { className: 'form-field' }, [previewLabel, preview]),
          ]),
        );
        const submit = (): void => {
          apply({ action: 'apply', format: chosen() });
        };
        submitOnEnter(decimalsInput, submit);
        submitOnEnter(symbolInput, submit);

        buttons.append(
          atStart(popoverButton(t('dialog.numberFormat.clear'), false, () => apply({ action: 'clear' }))),
          popoverButton(t('dialog.numberFormat.apply'), true, submit),
        );
      },
    });
  }

  /**
   * The accessible conditional-formatting dialog for the selected range: a
   * rule kind (a value comparison, duplicate highlighting, or a two-color
   * scale) and its parameters. Mirrors `SheetOpsDialogs.chooseDataValidation`'s
   * live-validation pattern: the Apply button stays disabled, with an inline
   * explanation, until the current fields describe a usable rule. Resolves
   * with the chosen action, or null when cancelled (nothing changes). Below
   * the form, `input.rules` (when given) lists every rule on the sheet.
   */
  chooseConditionalFormat(
    input: ConditionalFormatDialogInput,
    onApply?: ApplyHandler<ConditionalFormatDialogResult>,
  ): Promise<ConditionalFormatDialogResult | null> {
    let disposeRules = (): void => {};
    const closed = openSidePanel<ConditionalFormatDialogResult | null>(
      {
        title: t('dialog.conditionalFormat.title'),
        icon: Sparkles,
        fallback: null,
        onApply,
      },
      (body, buttons, apply) => {
        body.append(
          el('p', {
            className: 'form-lead',
            text: t('dialog.conditionalFormat.range', { range: input.rangeLabel }),
          }),
        );

        const { kindCellValue, kindDuplicate, kindColorScale } = ruleKindChoices(
          body,
          input.existing?.kind ?? 'cellValue',
        );

        // ----- Cell value section -----
        const { operatorSelect, value1Input, value2Input, value2Row, cellValueStyle, cellValueSection } =
          cellValueFields(input.existing?.kind === 'cellValue' ? input.existing : null, refresh);
        body.append(cellValueSection);

        // ----- Duplicate values section -----
        const existingDuplicateStyle =
          input.existing?.kind === 'duplicate'
            ? input.existing.style
            : { backgroundColor: CF_DEFAULT_BACKGROUND, textColor: CF_DEFAULT_TEXT };
        const duplicateStyle = styleFields('cf-duplicate', existingDuplicateStyle, refresh);
        const duplicateSection = formSection(null, [duplicateStyle.row]);
        body.append(duplicateSection);

        // ----- Color scale section -----
        const existingColorScale = input.existing?.kind === 'colorScale' ? input.existing : null;
        const { minColorInput, maxColorInput, colorScaleSection } = colorScaleFields(
          existingColorScale?.minColor ?? CF_DEFAULT_SCALE_MIN_COLOR,
          existingColorScale?.maxColor ?? CF_DEFAULT_SCALE_MAX_COLOR,
        );
        body.append(colorScaleSection);

        const error = el('p', {
          className: 'dialog-error',
          attrs: { role: 'status', 'aria-live': 'polite' },
        });
        body.append(error);

        const buildRule = (): ConditionalFormatRule | null => {
          if (kindCellValue.checked) {
            return cellValueRule(
              operatorSelect.value as CellValueOperator,
              value1Input.value,
              value2Input.value,
              cellValueStyle.read(),
            );
          }
          if (kindDuplicate.checked) {
            const style = duplicateStyle.read();
            return style.backgroundColor === undefined && style.textColor === undefined
              ? null
              : { kind: 'duplicate', style };
          }
          return {
            kind: 'colorScale',
            minColor: minColorInput.value.toLowerCase(),
            maxColor: maxColorInput.value.toLowerCase(),
          };
        };

        const submit = (): void => {
          const rule = buildRule();
          if (rule) {
            apply({ action: 'apply', rule });
          }
        };
        const applyBtn = dialogButton(t('dialog.conditionalFormat.apply'), true, false, submit);
        submitOnEnter(value1Input, submit);
        submitOnEnter(value2Input, submit);

        // What is missing is said only once something was changed: a panel
        // that just opened is not wrong yet, and Apply already waits for a
        // complete rule.
        let touched = false;
        function refresh(): void {
          cellValueSection.hidden = !kindCellValue.checked;
          duplicateSection.hidden = !kindDuplicate.checked;
          colorScaleSection.hidden = !kindColorScale.checked;
          value2Row.hidden = operatorSelect.value !== 'between';
          const rule = buildRule();
          error.textContent = rule || !touched ? '' : t('dialog.conditionalFormat.incomplete');
          applyBtn.disabled = rule === null;
        }
        const changed = (): void => {
          touched = true;
          refresh();
        };
        kindCellValue.addEventListener('change', changed);
        kindDuplicate.addEventListener('change', changed);
        kindColorScale.addEventListener('change', changed);
        operatorSelect.addEventListener('change', changed);
        value1Input.addEventListener('input', changed);
        value2Input.addEventListener('input', changed);
        refresh();

        buttons.append(
          dialogButton(t('dialog.conditionalFormat.clear'), false, false, () => apply({ action: 'clear' })),
          applyBtn,
        );

        // Every rule on the sheet, below the one being edited.
        if (input.rules) {
          const list = ruleListSection(input.rules);
          disposeRules = list.dispose;
          body.append(list.section);
        }
      },
    );
    return closed.finally(() => disposeRules());
  }
}

/** The cell-value rule's operator picker, preselecting `selected`. */
/** The Cell value rule's fields: the condition, its one or two values, and the colors. */
function cellValueFields(existing: CellValueRule | null, onChange: () => void) {
  const operatorSelect = cellValueOperatorSelect(existing?.operator ?? 'greaterThan');
  const value1Input = el('input', { attrs: { type: 'text', id: 'cf-value1' } }) as HTMLInputElement;
  value1Input.value = existing?.value1 ?? '';
  const value2Input = el('input', { attrs: { type: 'text', id: 'cf-value2' } }) as HTMLInputElement;
  value2Input.value = existing?.value2 ?? '';
  const value2Row = formField(t('dialog.conditionalFormat.value2'), value2Input);
  const cellValueStyle = styleFields(
    'cf-cellvalue',
    existing?.style ?? { backgroundColor: CF_DEFAULT_BACKGROUND, textColor: CF_DEFAULT_TEXT },
    onChange,
  );
  const cellValueSection = formSection(null, [
    formField(t('dialog.conditionalFormat.operator'), operatorSelect),
    formGrid([formField(t('dialog.conditionalFormat.value1'), value1Input), value2Row]),
    cellValueStyle.row,
  ]);
  return { operatorSelect, value1Input, value2Input, value2Row, cellValueStyle, cellValueSection };
}

function cellValueOperatorSelect(selected: CellValueOperator): HTMLSelectElement {
  const select = el('select', { attrs: { id: 'cf-operator' } }) as HTMLSelectElement;
  for (const op of CF_OPERATORS) {
    const option = el('option', {
      text: t(CF_OPERATOR_LABEL_KEY[op]),
      attrs: { value: op },
    }) as HTMLOptionElement;
    option.selected = op === selected;
    select.append(option);
  }
  return select;
}

/**
 * A cell-value rule from the dialog's fields, or null when it is incomplete:
 * no style, an empty "contains" text, or a non-numeric comparison value.
 */
function cellValueRule(
  operator: CellValueOperator,
  value1: string,
  value2: string,
  style: ConditionalFormatStyle,
): ConditionalFormatRule | null {
  if (style.backgroundColor === undefined && style.textColor === undefined) {
    return null;
  }
  if (operator === 'textContains') {
    return value1.trim() === '' ? null : { kind: 'cellValue', operator, value1, style };
  }
  const numeric = (text: string): boolean => text.trim() !== '' && Number.isFinite(Number(text));
  if (!numeric(value1) || (operator === 'between' && !numeric(value2))) {
    return null;
  }
  return { kind: 'cellValue', operator, value1, ...(operator === 'between' ? { value2 } : {}), style };
}

/** The rule-kind radio group (cell value, duplicates, color scale), appended to `body`. */
function ruleKindChoices(
  body: HTMLElement,
  initialKind: ConditionalFormatRule['kind'],
): { kindCellValue: HTMLInputElement; kindDuplicate: HTMLInputElement; kindColorScale: HTMLInputElement } {
  const kindCellValue = el('input', {
    attrs: { type: 'radio', name: 'cf-kind', id: 'cf-kind-cellvalue', 'data-autofocus': 'true' },
  }) as HTMLInputElement;
  const kindDuplicate = el('input', {
    attrs: { type: 'radio', name: 'cf-kind', id: 'cf-kind-duplicate' },
  }) as HTMLInputElement;
  const kindColorScale = el('input', {
    attrs: { type: 'radio', name: 'cf-kind', id: 'cf-kind-colorscale' },
  }) as HTMLInputElement;
  kindCellValue.checked = initialKind === 'cellValue';
  kindDuplicate.checked = initialKind === 'duplicate';
  kindColorScale.checked = initialKind === 'colorScale';
  body.append(
    formSection(null, [
      el('div', { className: 'form-choices', attrs: { role: 'radiogroup' } }, [
        formCheck(kindCellValue, t('dialog.conditionalFormat.kindCellValue')),
        formCheck(kindDuplicate, t('dialog.conditionalFormat.kindDuplicate')),
        formCheck(kindColorScale, t('dialog.conditionalFormat.kindColorScale')),
      ]),
    ]),
  );
  return { kindCellValue, kindDuplicate, kindColorScale };
}

/** The color scale's min/max color swatches and their section. */
function colorScaleFields(
  minColor: string,
  maxColor: string,
): { minColorInput: HTMLButtonElement; maxColorInput: HTMLButtonElement; colorScaleSection: HTMLElement } {
  const minColorInput = colorField('cf-min-color', minColor, t('dialog.conditionalFormat.minColor'));
  const maxColorInput = colorField('cf-max-color', maxColor, t('dialog.conditionalFormat.maxColor'));
  const colorScaleSection = formSection(null, [
    formGrid([
      formField(t('dialog.conditionalFormat.minColor'), minColorInput),
      formField(t('dialog.conditionalFormat.maxColor'), maxColorInput),
    ]),
  ]);
  return { minColorInput, maxColorInput, colorScaleSection };
}
