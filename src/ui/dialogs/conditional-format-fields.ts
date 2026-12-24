// SPDX-License-Identifier: MIT
/**
 * The fields of the Conditional Formatting panel (`./conditional-format.ts`)
 * for the rules that look for cells: what each kind asks, and the look its
 * matching cells get.
 */
import { t } from '../../app/i18n';
import { isFormula } from '../../core/formula';
import { BORDER_SIDES } from '../../core/workbook/cell/style';
import { operandValue } from '../../core/workbook/conditional/operand';
import {
  type AverageRule,
  type CompareRule,
  COMPARISONS,
  type ConditionalFormatRule,
  type ConditionalStyle,
  CONTENT_TESTS,
  type ContentRule,
  MAX_DEVIATIONS,
  MAX_RANK,
  PERIODS,
  type PeriodRule,
  type RankRule,
  type RepeatRule,
  takesTwo,
  TEXT_TESTS,
  type TextRule,
} from '../../core/workbook/conditional/rule';
import { colorField } from '../color-picker';
import { CF_DEFAULT_BACKGROUND, CF_DEFAULT_TEXT } from '../document-colors';
import { el } from '../dom';
import { formCheck, formField, formGrid, formSection } from './form-layout';

const label = (key: string): string => t(`dialog.conditionalFormat.${key}`);

/** The fields of one kind of rule. */
export interface RuleFields {
  kind: ConditionalFormatRule['kind'];
  section: HTMLElement;
  /** Show a rule of this kind, or what a new one begins with. */
  show(rule: ConditionalFormatRule | null): void;
  /** The rule as the fields say, or null while something is missing; `style` is for the kinds that have one. */
  read(style: ConditionalStyle): ConditionalFormatRule | null;
}

export function textInput(id: string, attrs: Record<string, string> = {}): HTMLInputElement {
  return el('input', { attrs: { type: 'text', id, ...attrs } });
}

export function checkBox(id: string, attrs: Record<string, string> = {}): HTMLInputElement {
  return el('input', { attrs: { type: 'checkbox', id, ...attrs } });
}

/** A `<select>` of `values`, each named by the text at `name(value)`. */
export function choiceOf<T extends string>(
  id: string,
  values: readonly T[],
  name: (value: T) => string,
  attrs: Record<string, string> = {},
): HTMLSelectElement {
  return el(
    'select',
    { attrs: { id, ...attrs } },
    values.map((value) => el('option', { text: name(value), attrs: { value } })),
  );
}

/** A label for an operator: those of text begin with "text" in the locale files. */
export const operatorKey = (operator: string): string =>
  (TEXT_TESTS as readonly string[]).includes(operator)
    ? `text${operator[0].toUpperCase()}${operator.slice(1)}`
    : operator;

/** A rule of `kind` and no other, for its fields to show. */
const only = <K extends ConditionalFormatRule['kind']>(
  rule: ConditionalFormatRule | null,
  kind: K,
): Extract<ConditionalFormatRule, { kind: K }> | null =>
  rule?.kind === kind ? (rule as Extract<ConditionalFormatRule, { kind: K }>) : null;

function compareFields(): RuleFields {
  const operator = choiceOf('cf-operator', COMPARISONS, (own) => label(`operator.${own}`));
  const first = textInput('cf-value1');
  const second = textInput('cf-value2');
  const secondRow = formField(label('value2'), second);
  const numbers = checkBox('cf-numbers');
  const section = formSection(null, [
    formField(label('operator'), operator),
    formGrid([formField(label('value1'), first), secondRow]),
    formCheck(numbers, label('numbersOnly')),
  ]);
  const chosen = (): CompareRule['operator'] => operator.value as CompareRule['operator'];
  section.addEventListener('change', () => (secondRow.hidden = !takesTwo(chosen())));
  return {
    kind: 'compare',
    section,
    show(rule) {
      const own = only(rule, 'compare');
      operator.value = own?.operator ?? 'greaterThan';
      first.value = own?.value1 ?? '';
      second.value = own?.value2 ?? '';
      numbers.checked = own ? own.numbersOnly === true : true;
      secondRow.hidden = !takesTwo(chosen());
    },
    read(style) {
      const values = takesTwo(chosen()) ? [first.value, second.value] : [first.value];
      if (values.some((value) => value.trim() === '')) {
        return null;
      }
      const isText = values.some((value) => !isFormula(value) && operandValue(value).type !== 'number');
      // Only "equal to" makes sense of a word; elsewhere it is a mistyped number.
      if (isText && numbers.checked && chosen() !== 'equal' && chosen() !== 'notEqual') {
        return null;
      }
      return {
        kind: 'compare',
        operator: chosen(),
        value1: values[0],
        ...(values.length > 1 ? { value2: values[1] } : {}),
        ...(numbers.checked && !isText ? { numbersOnly: true as const } : {}),
        style,
      };
    },
  };
}

function textFields(): RuleFields {
  const operator = choiceOf('cf-text-operator', TEXT_TESTS, (own) => label(`operator.${operatorKey(own)}`));
  const text = textInput('cf-text');
  return {
    kind: 'text',
    section: formSection(null, [
      formField(label('operator'), operator),
      formField(label('kindText'), text, label('textHint')),
    ]),
    show(rule) {
      const own = only(rule, 'text');
      operator.value = own?.operator ?? 'contains';
      text.value = own?.text ?? '';
    },
    read: (style) =>
      text.value.trim() === ''
        ? null
        : { kind: 'text', operator: operator.value as TextRule['operator'], text: text.value, style },
  };
}

/** The fields of a kind that asks one question. */
function questionFields<R extends ContentRule | PeriodRule | RepeatRule, T extends string>(
  kind: R['kind'],
  [id, values, name]: readonly [id: string, values: readonly T[], name: (value: T) => string],
  answer: (rule: R) => T,
  rule: (value: T, style: ConditionalStyle) => R,
): RuleFields {
  const select = choiceOf(id, values, name);
  return {
    kind,
    section: formSection(null, [formField(label('operator'), select)]),
    show(shown) {
      select.value = shown?.kind === kind ? answer(shown as R) : values[0];
    },
    read: (style) => rule(select.value as T, style),
  };
}

function rankFields(): RuleFields {
  const from = choiceOf('cf-rank-from', ['top', 'bottom'] as const, (own) => label(`rank.${own}`));
  const count = textInput('cf-rank-count', { inputmode: 'numeric' });
  const percent = checkBox('cf-rank-percent');
  return {
    kind: 'rank',
    section: formSection(null, [
      formGrid([formField(label('operator'), from), formField(label('rank.count'), count)]),
      formCheck(percent, label('rank.percent')),
    ]),
    show(rule) {
      const own = only(rule, 'rank');
      from.value = own?.from ?? 'top';
      count.value = String(own?.count ?? 10);
      percent.checked = own?.percent === true;
    },
    read(style) {
      const many = Number(count.value);
      return Number.isInteger(many) && many >= 1 && many <= (percent.checked ? 100 : MAX_RANK)
        ? {
            kind: 'rank',
            from: from.value as RankRule['from'],
            count: many,
            ...(percent.checked ? { percent: true as const } : {}),
            style,
          }
        : null;
    },
  };
}

const AVERAGE_SIDES = ['above', 'aboveEqual', 'below', 'belowEqual'] as const;

/** Which of {@link AVERAGE_SIDES} a rule is. */
export const averageSide = ({ side, equal }: AverageRule): (typeof AVERAGE_SIDES)[number] =>
  equal ? `${side}Equal` : side;

function averageFields(): RuleFields {
  const side = choiceOf('cf-average', AVERAGE_SIDES, (own) => label(`average.${own}`));
  const deviations = textInput('cf-deviations', { inputmode: 'decimal' });
  return {
    kind: 'average',
    section: formSection(null, [
      formField(label('operator'), side),
      formField(label('average.deviations'), deviations, label('average.deviationsHint')),
    ]),
    show(rule) {
      const own = only(rule, 'average');
      side.value = own ? averageSide(own) : 'above';
      deviations.value = own?.deviations === undefined ? '' : String(own.deviations);
    },
    read(style) {
      const typed = deviations.value.trim();
      const away = Number(typed);
      if (typed !== '' && !(away > 0 && away <= MAX_DEVIATIONS)) {
        return null;
      }
      return {
        kind: 'average',
        side: side.value.startsWith('above') ? 'above' : 'below',
        ...(side.value.endsWith('Equal') ? { equal: true as const } : {}),
        ...(typed === '' ? {} : { deviations: away }),
        style,
      };
    },
  };
}

function formulaFields(): RuleFields {
  const formula = textInput('cf-formula', { spellcheck: 'false', autocapitalize: 'off' });
  return {
    kind: 'formula',
    section: formSection(null, [formField(label('kindFormula'), formula, label('formulaHint'))]),
    show(rule) {
      formula.value = only(rule, 'formula')?.formula ?? '';
    },
    read(style) {
      const typed = formula.value.trim();
      const text = typed.startsWith('=') ? typed : `=${typed}`;
      return typed !== '' && isFormula(text) ? { kind: 'formula', formula: text, style } : null;
    },
  };
}

/** The fields of the kinds that give matching cells a look. */
export const styledFields = (): RuleFields[] => [
  compareFields(),
  textFields(),
  questionFields<PeriodRule, PeriodRule['period']>(
    'period',
    ['cf-period', PERIODS, (own) => label(`period.${own}`)],
    ({ period }) => period,
    (period, style) => ({ kind: 'period', period, style }),
  ),
  questionFields<ContentRule, ContentRule['holds']>(
    'content',
    ['cf-content', CONTENT_TESTS, (own) => label(`content.${own}`)],
    ({ holds }) => holds,
    (holds, style) => ({ kind: 'content', holds, style }),
  ),
  questionFields<RepeatRule, RepeatRule['which']>(
    'repeat',
    [
      'cf-repeat',
      ['duplicate', 'unique'],
      (own) => label(own === 'duplicate' ? 'kindDuplicate' : 'kindUnique'),
    ],
    ({ which }) => which,
    (which, style) => ({ kind: 'repeat', which, style }),
  ),
  rankFields(),
  averageFields(),
  formulaFields(),
];

// ----- The look of matching cells -----

const FLAGS = [
  ['bold', 'menu.format.bold'],
  ['italic', 'menu.format.italic'],
  ['underline', 'menu.format.underline'],
  ['strike', 'menu.format.strikethrough'],
] as const;

/** A checkbox with its color, lined up with every other such row of the panel. */
export function colorRow(
  id: string,
  text: string,
): { row: HTMLElement; box: HTMLInputElement; color: HTMLButtonElement } {
  const box = checkBox(`${id}-enable`);
  const color = colorField(`${id}-color`, '#000000', text);
  // A color picked is a color wanted.
  color.addEventListener('input', () => (box.checked = true));
  return {
    row: el('div', { className: 'form-inline form-inline-spread' }, [formCheck(box, text), color]),
    box,
    color,
  };
}

const borderOf = (style: ConditionalStyle): string | undefined =>
  BORDER_SIDES.map((side) => style[side]).find((color) => color !== undefined);

const fillOf = ({ backgroundColor, patternColor, fillGradient }: ConditionalStyle): string | undefined =>
  backgroundColor ?? patternColor ?? fillGradient?.stops[0]?.color;

/**
 * The fields of a rule's look. What they have no field for (a number format,
 * a pattern, the kind of each border) stays as it is in the rule shown, until
 * its color is changed.
 */
export function styleFields(): {
  section: HTMLElement;
  show(style: ConditionalStyle | null): void;
  read(): ConditionalStyle;
} {
  let shown: ConditionalStyle = {};
  const fill = colorRow('cf-bg', label('backgroundColor'));
  const text = colorRow('cf-text', label('textColor'));
  const border = colorRow('cf-border', label('borderColor'));
  const flags = FLAGS.map(([flag, key]) => ({ flag, text: t(key), box: checkBox(`cf-${flag}`) }));
  const kept = el('p', { className: 'dialog-note', text: label('keptFormat') });
  const section = formSection(label('style'), [
    el('div', { className: 'form-stack' }, [fill.row, text.row, border.row]),
    formGrid(flags.map((own) => formCheck(own.box, own.text))),
    kept,
  ]);

  const readFill = (style: ConditionalStyle): void => {
    const old = fillOf(shown);
    const now = fill.box.checked ? fill.color.value.toLowerCase() : undefined;
    if (now === old) {
      const { backgroundColor, fillPattern, patternColor, fillGradient } = shown;
      Object.assign(style, { backgroundColor, fillPattern, patternColor, fillGradient });
    } else if (now !== undefined) {
      style.backgroundColor = now;
    }
  };
  const readBorder = (style: ConditionalStyle): void => {
    if (!border.box.checked) {
      return;
    }
    const color = border.color.value.toLowerCase();
    const sides = BORDER_SIDES.filter((side) => shown[side] !== undefined);
    for (const side of sides) {
      style[side] = color === borderOf(shown) ? shown[side] : color;
      const [line, width, dash] = [`${side}Style`, `${side}Width`, `${side}Dash`] as const;
      Object.assign(style, { [line]: shown[line], [width]: shown[width], [dash]: shown[dash] });
    }
    if (sides.length === 0) {
      BORDER_SIDES.forEach((side) => (style[side] = color));
    }
  };
  return {
    section,
    show(style) {
      shown = style ?? { backgroundColor: CF_DEFAULT_BACKGROUND, textColor: CF_DEFAULT_TEXT };
      const set = ({ box, color }: typeof fill, value: string | undefined, usual: string): void => {
        box.checked = value !== undefined;
        color.value = value ?? usual;
      };
      set(fill, fillOf(shown), CF_DEFAULT_BACKGROUND);
      set(text, shown.textColor, CF_DEFAULT_TEXT);
      set(border, borderOf(shown), CF_DEFAULT_TEXT);
      flags.forEach(({ flag, box }) => (box.checked = shown[flag] === true));
      kept.hidden = shown.numberFormat === undefined;
    },
    read() {
      const style: ConditionalStyle = {};
      readFill(style);
      if (text.box.checked) {
        style.textColor = text.color.value.toLowerCase();
      }
      readBorder(style);
      for (const { flag, box } of flags) {
        // A rule can also take the flag away from its cells.
        if (box.checked) style[flag] = true;
        else if (shown[flag] === false) style[flag] = false;
      }
      if (style.underline && shown.doubleUnderline) style.doubleUnderline = true;
      if (shown.numberFormat) style.numberFormat = shown.numberFormat;
      return Object.fromEntries(Object.entries(style).filter(([, value]) => value !== undefined));
    },
  };
}
