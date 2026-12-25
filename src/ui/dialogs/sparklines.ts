// SPDX-License-Identifier: MIT
/**
 * The sparklines side panel (Insert > Sparklines…): the range of the values,
 * the cells that show them, and how the small charts look.
 */
import { ChartNoAxesColumn } from 'lucide';
import type { ApplyHandler } from '../../app/commands';
import { t } from '../../app/i18n';
import type { SparklinesDialogInput, SparklinesDialogResult } from '../../app/ports/ui-port';
import { DEFAULT_CHART_COLORS } from '../../core/workbook/sheet/charts';
import {
  DEFAULT_SPARKLINE_WIDTH,
  SPARKLINE_KINDS,
  type SparklineKind,
  type SparklineLimit,
  type SparklineLook,
  type SparklineMark,
} from '../../core/workbook/sparkline/rule';
import { colorField } from '../color-picker';
import { el } from '../dom';
import { colorRow } from './conditional-format-fields';
import { checkBox, choiceOf, formCheck, formField, formGrid, formSection, textInput } from './form-layout';
import { dialogButton } from './shared';
import { openSidePanel } from './side-panel';

const label = (key: string): string => t(`dialog.sparklines.${key}`);

/** The marks in the order the panel has them. */
const MARKS: readonly SparklineMark[] = ['high', 'low', 'negative', 'first', 'last', 'all'];
/** Seen on light and dark sheets alike. */
const NEW_AXIS = '#808080';
const WIDTHS = [0.75, 1, 1.5, 2.25, 3, 4.5, 6];
const BLANKS = ['gap', 'zero', 'span'] as const;
const LIMITS = ['own', 'same', 'number'] as const;

/** Resolves with the chosen action, or null when cancelled (nothing changes). */
export function chooseSparklines(
  input: SparklinesDialogInput,
  onApply?: ApplyHandler<SparklinesDialogResult>,
): Promise<SparklinesDialogResult | null> {
  return openSidePanel<SparklinesDialogResult | null>(
    { title: label('title'), icon: ChartNoAxesColumn, fallback: null, onApply },
    (body, buttons, apply) => {
      const { ranges, where } = input;
      const source = textInput('sparklines-source', { autocomplete: 'off', spellcheck: 'false' });
      const cells = textInput('sparklines-cells', { autocomplete: 'off', spellcheck: 'false' });
      source.value = ranges?.source ?? '';
      cells.value = ranges?.cells ?? '';
      const look = lookFields(input.look);
      const error = el('p', { className: 'dialog-error', attrs: { role: 'status', 'aria-live': 'polite' } });
      body.append(
        el('p', {
          className: 'form-lead',
          text: where === null ? label('lead') : t('dialog.sparklines.editing', { range: where }),
        }),
        ...(ranges
          ? [
              formSection(null, [
                formField(label('source'), source, label('sourceHint')),
                formField(label('cells'), cells, label('cellsHint')),
              ]),
            ]
          : []),
        ...look.sections,
        error,
      );

      const now = () => (ranges ? { source: source.value, cells: cells.value } : null);
      const problem = (): string | null => {
        const own = now();
        const inRanges = own && input.check(own);
        return inRanges ? label(`problem.${inRanges}`) : look.read() ? null : label('problem.limit');
      };
      const applyBtn = dialogButton(label('apply'), true, false, () => {
        const own = look.read();
        if (own && problem() === null) {
          apply({ action: 'apply', ranges: now(), look: own });
        }
      });
      // What is missing is said only once something was changed: a panel that just opened is not wrong yet.
      let touched = false;
      const refresh = (): void => {
        look.show();
        const wrong = problem();
        error.textContent = touched ? (wrong ?? '') : '';
        applyBtn.disabled = wrong !== null;
      };
      for (const type of ['input', 'change']) {
        body.addEventListener(type, () => {
          touched = true;
          refresh();
        });
      }
      refresh();
      if (input.look) {
        buttons.append(dialogButton(label('clear'), false, false, () => apply({ action: 'clear' })));
      }
      buttons.append(applyBtn);
    },
  );
}

interface LookFields {
  sections: HTMLElement[];
  /** Show the fields the chosen kind has. */
  show(): void;
  /** What the fields say, or null while a limit has no number. */
  read(): SparklineLook | null;
}

function lookFields(existing: SparklineLook | null): LookFields {
  const kind = choiceOf('sparklines-kind', SPARKLINE_KINDS, (own) => label(`kind.${own}`));
  kind.value = existing?.kind ?? 'line';
  const color = colorField('sparklines-color', existing?.color ?? DEFAULT_CHART_COLORS[0], label('color'));
  const was = existing?.width ?? DEFAULT_SPARKLINE_WIDTH;
  const widths = [...new Set([...WIDTHS, was])].sort((a, b) => a - b).map(String);
  const width = choiceOf('sparklines-width', widths, (own) => own, { 'data-numbers': '' });
  width.value = String(was);
  const widthField = formField(label('width'), width);

  const marks = MARKS.map((mark) => {
    const row = colorRow(`sparklines-${mark}`, label(`mark.${mark}`));
    row.box.checked = existing?.marks?.[mark] !== undefined;
    row.color.value = existing?.marks?.[mark] ?? DEFAULT_CHART_COLORS[1];
    return { mark, ...row };
  });
  const axis = colorRow('sparklines-axis', label('axis'));
  axis.box.checked = existing?.axis !== undefined;
  axis.color.value = existing?.axis ?? NEW_AXIS;

  const blanks = choiceOf('sparklines-blanks', BLANKS, (own) => t(`panel.objects.chart.blanks.${own}`));
  blanks.value = existing?.blanks ?? 'gap';
  const [min, max] = [limitFields('min', existing?.min), limitFields('max', existing?.max)];
  const limits = formSection(label('limits'), [...min.fields, ...max.fields]);
  const withHidden = checkBox('sparklines-hidden');
  withHidden.checked = existing?.withHidden === true;
  const reverse = checkBox('sparklines-reverse');
  reverse.checked = existing?.reverse === true;

  const kindNow = (): SparklineKind => kind.value as SparklineKind;
  return {
    sections: [
      formSection(null, [
        formField(label('kind'), kind),
        formGrid([formField(label('color'), color), widthField]),
      ]),
      formSection(label('marks'), [...marks.map(({ row }) => row), axis.row]),
      limits,
      formSection(label('values'), [
        formField(t('panel.objects.chart.blanks'), blanks),
        formCheck(withHidden, label('withHidden')),
        formCheck(reverse, label('reverse')),
      ]),
    ],
    show() {
      const isLine = kindNow() === 'line';
      widthField.hidden = !isLine;
      marks.find(({ mark }) => mark === 'all')!.row.hidden = !isLine;
      // Blocks of one size have no limits.
      limits.hidden = kindNow() === 'winLoss';
      min.show();
      max.show();
    },
    read() {
      const [from, to] = [min.read(), max.read()];
      if (from === null || to === null) {
        return null;
      }
      const chosen = marks.filter(({ box }) => box.checked);
      return {
        kind: kindNow(),
        color: color.value.toLowerCase(),
        ...(Number(width.value) === DEFAULT_SPARKLINE_WIDTH ? {} : { width: Number(width.value) }),
        ...(chosen.length > 0
          ? { marks: Object.fromEntries(chosen.map((own) => [own.mark, own.color.value.toLowerCase()])) }
          : {}),
        ...(axis.box.checked ? { axis: axis.color.value.toLowerCase() } : {}),
        ...(blanks.value === 'gap' ? {} : { blanks: blanks.value as 'zero' | 'span' }),
        ...(from === undefined ? {} : { min: from }),
        ...(to === undefined ? {} : { max: to }),
        ...(withHidden.checked ? { withHidden: true } : {}),
        ...(reverse.checked ? { reverse: true } : {}),
      };
    },
  };
}

interface LimitFields {
  fields: HTMLElement[];
  show(): void;
  /** Undefined for the cell's own limit, null while the number is missing. */
  read(): SparklineLimit | null | undefined;
}

function limitFields(side: 'min' | 'max', existing: SparklineLimit | undefined): LimitFields {
  const choice = choiceOf(`sparklines-${side}`, LIMITS, (own) => label(`limit.${own}`));
  choice.value = existing === undefined ? 'own' : existing === 'same' ? 'same' : 'number';
  const number = textInput(`sparklines-${side}-number`, { inputmode: 'decimal', autocomplete: 'off' });
  number.value = typeof existing === 'number' ? String(existing) : '';
  number.setAttribute('aria-label', label(`${side}Number`));
  const isNumber = (): boolean => choice.value === 'number';
  return {
    fields: [formField(label(side), choice), number],
    show() {
      number.hidden = !isNumber();
    },
    read() {
      const text = number.value.trim();
      const value = Number(text);
      return choice.value === 'own'
        ? undefined
        : !isNumber()
          ? 'same'
          : text !== '' && Number.isFinite(value)
            ? value
            : null;
    },
  };
}
