// SPDX-License-Identifier: MIT
/**
 * The data-validation side panel (Data > Check Values > Data Validation…):
 * what the cells take, whether they can stay blank, which cells the rule is
 * for, the message that shows while one of them is selected, and what
 * happens to a value that breaks the rule.
 */
import { CheckSquare } from 'lucide';
import type { ApplyHandler, DataValidationDialogInput, DataValidationDialogResult } from '../../app/commands';
import { t } from '../../app/i18n';
import type { ValidationScope } from '../../app/ports/ui-port';
import {
  COMPARISONS,
  type Comparison,
  isNumberOrFormula,
  operandValue,
  takesTwo,
} from '../../core/workbook/rules/operand';
import {
  hasChoices,
  isMeasured,
  MAX_MESSAGE_TEXT,
  MAX_MESSAGE_TITLE,
  MAX_VALIDATION_LIST_VALUES,
  type MeasuredKind,
  type Message,
  type Reaction,
  type ValidationRule,
  type ValidationSettings,
} from '../../core/workbook/validation/rule';
import { el } from '../dom';
import { checkBox, choiceOf, formCheck, formField, formGrid, formSection, textInput } from './form-layout';
import { dialogButton } from './shared';
import { openSidePanel } from './side-panel';

type Kind = ValidationRule['kind'];
const KINDS: readonly Kind[] = [
  'list',
  'source',
  'integer',
  'number',
  'date',
  'time',
  'textLength',
  'formula',
  'any',
];
/** The fields each kind has. */
const FIELDS = { list: 'list', source: 'source', formula: 'formula', any: 'any' } as const;
type Fields = 'list' | 'source' | 'measured' | 'formula' | 'any';
const fieldsOf = (kind: Kind): Fields => (kind in FIELDS ? FIELDS[kind as keyof typeof FIELDS] : 'measured');

const label = (key: string, words?: Record<string, string>): string =>
  t(`dialog.dataValidation.${key}`, words);

/**
 * The Apply button stays disabled, with an inline explanation, until the
 * current fields describe a usable rule. Resolves with the chosen action, or
 * null when cancelled (nothing changes).
 */
export function chooseDataValidation(
  input: DataValidationDialogInput,
  onApply?: ApplyHandler<DataValidationDialogResult>,
): Promise<DataValidationDialogResult | null> {
  return openSidePanel<DataValidationDialogResult | null>(
    { title: label('title'), icon: CheckSquare, fallback: null, onApply },
    (body, buttons, apply) => {
      const { existing } = input;
      const lead = el('p', { className: 'form-lead' });
      const kind = choiceOf('validation-kind', KINDS, (own) => label(`kind.${own}`));
      kind.value = existing?.rule.kind ?? 'list';
      const rule = ruleFields(input);
      const options = optionFields(input);
      const cells = cellFields(input);
      const prompt = messageFields('prompt', existing?.prompt);
      const reaction = reactionFields(existing);
      const error = el('p', { className: 'dialog-error', attrs: { role: 'status', 'aria-live': 'polite' } });
      body.append(
        lead,
        formSection(null, [formField(label('kind'), kind)]),
        ...rule.sections,
        options.section,
        cells.section,
        formSection(label('prompt'), prompt.fields),
        reaction.section,
        error,
      );

      const read = (): { settings: ValidationSettings | null; truncated: boolean } => {
        const chosen = kind.value as Kind;
        const { rule: own, truncated } = rule.read(chosen);
        const message = prompt.read();
        if (!own || (chosen === 'any' && !message)) {
          return { settings: null, truncated };
        }
        const settings = {
          rule: own,
          ...(chosen === 'any' ? {} : { ...options.read(hasChoices(own)), ...reaction.read() }),
          ...(message ? { prompt: message } : {}),
        };
        return { settings, truncated };
      };
      const applyBtn = dialogButton(label('apply'), true, false, () => {
        const { settings } = read();
        if (settings) {
          apply({ action: 'apply', settings, scope: cells.scope() });
        }
      });

      // What is missing is said only once something was changed: a panel that
      // just opened is not wrong yet, and Apply already waits for a complete rule.
      let touched = false;
      const refresh = (): void => {
        const chosen = kind.value as Kind;
        rule.show(chosen);
        options.show(chosen);
        reaction.section.hidden = chosen === 'any';
        lead.textContent = cells.lead();
        const { settings, truncated } = read();
        error.textContent = settings || !touched ? '' : label(`incomplete.${fieldsOf(chosen)}`);
        applyBtn.disabled = settings === null;
        rule.listNote.textContent = truncated
          ? label('listTruncated', { n: String(MAX_VALIDATION_LIST_VALUES) })
          : '';
      };
      for (const type of ['input', 'change']) {
        body.addEventListener(type, () => {
          touched = true;
          refresh();
        });
      }
      refresh();

      if (existing) {
        buttons.append(
          dialogButton(label('clear'), false, false, () => apply({ action: 'clear', scope: cells.scope() })),
        );
      }
      buttons.append(applyBtn);
    },
  );
}

/** The fields that say what the cells take. */
function ruleFields({ existing, firstCell }: DataValidationDialogInput): {
  sections: HTMLElement[];
  /** Says that a list was cut to {@link MAX_VALIDATION_LIST_VALUES}. */
  listNote: HTMLElement;
  show(kind: Kind): void;
  /** The rule the fields of `kind` describe, or null while something is missing. */
  read(kind: Kind): { rule: ValidationRule | null; truncated: boolean };
} {
  const known = existing?.rule;
  const asFormula = { spellcheck: 'false', autocapitalize: 'off' };
  const values = el('textarea', {
    className: 'validation-list-values',
    attrs: { id: 'validation-values', rows: '6', 'data-autofocus': 'true' },
  });
  values.value = known?.kind === 'list' ? known.values.join('\n') : '';
  const listNote = el('p', { className: 'dialog-note' });
  const source = textInput('validation-source', asFormula);
  source.value = known?.kind === 'source' ? known.formula : '';
  const formula = textInput('validation-formula', asFormula);
  formula.value = known?.kind === 'formula' ? known.formula : '';

  const limits = known && isMeasured(known) ? known : null;
  const operator = choiceOf('validation-operator', [...COMPARISONS, 'any'] as const, (own) =>
    own === 'any' ? label('noLimit') : t(`dialog.conditionalFormat.operator.${own}`),
  );
  operator.value = limits ? (limits.operator ?? 'any') : 'between';
  const [first, second] = [textInput('validation-value1'), textInput('validation-value2')];
  first.value = limits?.value1 ?? '';
  second.value = limits?.value2 ?? '';
  const firstRow = formField(t('dialog.conditionalFormat.value1'), first);
  const secondRow = formField(t('dialog.conditionalFormat.value2'), second);
  const hint = el('p', { className: 'dialog-note' });

  const sections: Record<Exclude<Fields, 'any'>, HTMLElement> = {
    list: formSection(null, [formField(label('listValues'), values, label('listHint')), listNote]),
    source: formSection(null, [formField(label('source'), source, label('sourceHint'))]),
    measured: formSection(null, [
      formField(t('dialog.conditionalFormat.operator'), operator),
      formGrid([firstRow, secondRow]),
      hint,
    ]),
    formula: formSection(null, [
      formField(label('kind.formula'), formula, label('formulaHint', { cell: firstCell })),
    ]),
  };
  return {
    sections: Object.values(sections),
    listNote,
    show(kind) {
      Object.entries(sections).forEach(([name, section]) => (section.hidden = name !== fieldsOf(kind)));
      if (fieldsOf(kind) !== 'measured') {
        return;
      }
      // Every text has a length.
      const isAny = operator.value === 'any';
      operator.querySelector<HTMLOptionElement>('[value="any"]')!.disabled = kind === 'textLength';
      firstRow.hidden = isAny;
      secondRow.hidden = isAny || !takesTwo(operator.value as Comparison);
      hint.hidden = isAny;
      hint.textContent = label(`valueHint.${kind === 'integer' ? 'number' : kind}`);
    },
    read(kind) {
      const rule = ((): ValidationRule | null => {
        switch (kind) {
          case 'any':
            return { kind };
          case 'list':
            return null;
          case 'source':
          case 'formula': {
            const own = asTyped((kind === 'source' ? source : formula).value);
            return own === null ? null : { kind, formula: own };
          }
          default:
            return measuredRule(kind, operator.value as Comparison | 'any', [first.value, second.value]);
        }
      })();
      return kind === 'list' ? listRule(values.value) : { rule, truncated: false };
    },
  };
}

/** A formula as it is typed, also without its `=`, or null for none. */
function asTyped(text: string): string | null {
  const typed = text.trim();
  return typed === '' || typed === '=' ? null : typed.startsWith('=') ? typed : `=${typed}`;
}

function measuredRule(
  kind: MeasuredKind,
  operator: Comparison | 'any',
  typed: readonly [string, string],
): ValidationRule | null {
  if (operator === 'any') {
    return kind === 'textLength' ? null : { kind };
  }
  const [value1, value2] = typed.map((value) => value.trim());
  if (!isNumberOrFormula(value1) || (takesTwo(operator) && !isNumberOrFormula(value2))) {
    return null;
  }
  if (!takesTwo(operator)) {
    return { kind, operator, value1 };
  }
  // Nothing is between a limit and a smaller one.
  const [low, high] = [value1, value2].map((value) => operandValue(value));
  const isTurned = low.type === 'number' && high.type === 'number' && low.value > high.value;
  return isTurned ? { kind, operator, value1: value2, value2: value1 } : { kind, operator, value1, value2 };
}

/**
 * A list rule from one value per line: trimmed, blank lines and duplicates
 * dropped, at most {@link MAX_VALIDATION_LIST_VALUES} kept (`truncated` says
 * whether more distinct values were given). Null when no value remains.
 */
function listRule(text: string): { rule: ValidationRule | null; truncated: boolean } {
  const lines = text.split('\n').map((line) => line.trim());
  const values = [...new Set(lines)].filter((line) => line !== '');
  return {
    rule: values.length === 0 ? null : { kind: 'list', values: values.slice(0, MAX_VALIDATION_LIST_VALUES) },
    truncated: values.length > MAX_VALIDATION_LIST_VALUES,
  };
}

/** Whether blanks are allowed, and whether the cells have a button for the list. */
function optionFields({ existing }: DataValidationDialogInput): {
  section: HTMLElement;
  show(kind: Kind): void;
  read(isList: boolean): Pick<ValidationSettings, 'required' | 'hidesList'>;
} {
  const required = checkBox('validation-required');
  required.checked = existing?.required === true;
  const list = checkBox('validation-shows-list');
  list.checked = !existing?.hidesList;
  const listRow = formCheck(list, label('showsList'));
  const section = formSection(null, [listRow, formCheck(required, label('required'))]);
  return {
    section,
    show(kind) {
      section.hidden = kind === 'any';
      listRow.hidden = fieldsOf(kind) !== 'list' && fieldsOf(kind) !== 'source';
    },
    read: (isList) => ({
      ...(required.checked ? { required: true } : {}),
      ...(isList && !list.checked ? { hidesList: true } : {}),
    }),
  };
}

/** Which cells the rule is for: the selected range unless one of these says otherwise. */
function cellFields({ rangeLabel, all, columns }: DataValidationDialogInput): {
  section: HTMLElement;
  scope(): ValidationScope;
  /** The cells in words. */
  lead(): string;
} {
  const allCheck = checkBox('validation-all');
  allCheck.checked = all?.checked === true;
  const columnsCheck = checkBox('validation-columns');
  columnsCheck.checked = columns.checked;
  const headerCheck = checkBox('validation-header');
  headerCheck.checked = columns.headerRow;
  const section = formSection(null, [
    ...(all ? [formCheck(allCheck, label('allCells', { ranges: all.label }))] : []),
    formCheck(columnsCheck, label('wholeColumns', { columns: columns.label })),
    formCheck(headerCheck, label('skipHeader')),
  ]);
  const scope = (): ValidationScope =>
    allCheck.checked ? 'all' : columnsCheck.checked ? { headerRow: headerCheck.checked } : 'range';
  return {
    section,
    scope,
    lead() {
      const now = scope();
      columnsCheck.disabled = now === 'all';
      headerCheck.disabled = typeof now === 'string';
      return now === 'all'
        ? label('range', { range: all!.label })
        : now === 'range'
          ? label('range', { range: rangeLabel })
          : label('columnsRange', { columns: columns.label });
    },
  };
}

/** A title and a text to show. */
function messageFields(
  name: 'prompt' | 'error',
  message: Message | undefined,
): { fields: HTMLElement[]; read(): Message | undefined } {
  const title = textInput(`validation-${name}-title`, { maxlength: String(MAX_MESSAGE_TITLE) });
  title.value = message?.title ?? '';
  const text = el('textarea', {
    attrs: { id: `validation-${name}-text`, rows: '3', maxlength: String(MAX_MESSAGE_TEXT) },
  });
  text.value = message?.text ?? '';
  return {
    fields: [
      formField(label('messageTitle'), title),
      formField(label('messageText'), text, label(`${name}Hint`)),
    ],
    read() {
      const [heading, words] = [title.value.trim(), text.value.trim()];
      return heading || words
        ? { ...(heading ? { title: heading } : {}), ...(words ? { text: words } : {}) }
        : undefined;
    },
  };
}

/** What happens to a value that breaks the rule. */
function reactionFields(existing: ValidationSettings | null): {
  section: HTMLElement;
  read(): Pick<ValidationSettings, 'reaction' | 'error'>;
} {
  const reaction = choiceOf(
    'validation-reaction',
    ['refuse', 'warning', 'information', 'none'] as const,
    (own) => label(`reaction.${own}`),
  );
  reaction.value = existing?.reaction ?? 'refuse';
  const message = messageFields('error', existing?.error);
  const section = formSection(label('reaction'), [
    formField(label('reaction.label'), reaction),
    ...message.fields,
  ]);
  const show = (): void => message.fields.forEach((field) => (field.hidden = reaction.value === 'none'));
  reaction.addEventListener('change', show);
  show();
  return {
    section,
    read() {
      const error = message.read();
      return {
        ...(reaction.value === 'refuse' ? {} : { reaction: reaction.value as Reaction }),
        ...(error ? { error } : {}),
      };
    },
  };
}
