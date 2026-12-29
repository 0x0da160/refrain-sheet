// SPDX-License-Identifier: MIT
/**
 * The data validation of an `.xlsx` worksheet as the app's rules. A rule
 * stands in the worksheet's own list, or among the settings of later
 * versions, where some applications put one that names another worksheet. A
 * rule the app cannot read is left out, and one with a function it does not
 * have is kept; both are counted for the report.
 */
import { validateValidation } from '../../../workbook/validation/check';
import {
  type CellValidation,
  MAX_MESSAGE_TEXT,
  MAX_MESSAGE_TITLE,
  MAX_VALIDATION_LIST_VALUES,
  MAX_VALIDATION_RULES,
  type MeasuredKind,
  type Message,
  type Reaction,
  validationPlaces,
  type ValidationRule,
} from '../../../workbook/validation/rule';
import {
  type Comparison,
  COMPARISONS,
  momentOperand,
  type Operand,
  operandValue,
  takesTwo,
} from '../../../workbook/rules/operand';
import { isFormula, parseFormula } from '../../../formula';
import type { Worksheet } from '../../../workbook/worksheet';
import { type Area, boxAround, clipArea, readAreas } from '../area';
import { constantOf } from '../cell-reader';
import { operandFrom1904 } from '../days-1904';
import type { LossLog } from '../losses';
import { OperandReader, placedRule } from '../rules/read';
import { boolAttr, child, childrenOf, decodeXString, descendants, type XmlNode } from '../xml';
import type { FormulaScope } from './formula';
import type { RawSheet } from './sheet';

/** What a rule is read by. */
export interface ValidationSource {
  scope: FormulaScope;
  /** Dates count from 1904. */
  date1904?: boolean;
}

/** The limit no number is below, for a rule that only asks for one: the format always has a limit. */
export const NO_LIMIT: Readonly<Partial<Record<MeasuredKind, number>>> = {
  number: -1e300,
  integer: -1e300,
  date: 0,
  time: 0,
};

/** What the file's name for a kind of rule stands for, beside `none` and `list`. */
const KINDS: Readonly<Record<string, MeasuredKind | 'formula'>> = {
  whole: 'integer',
  decimal: 'number',
  textLength: 'textLength',
  date: 'date',
  time: 'time',
  custom: 'formula',
};

const isComparison = (name: string): name is Comparison => (COMPARISONS as readonly string[]).includes(name);

/** The validations, those among the settings of later versions included. */
export function validationNodes(parts: RawSheet['parts']): XmlNode[] {
  return [
    ...(parts.get('dataValidations') ?? []).flatMap((list) => childrenOf(list, 'dataValidation')),
    ...(parts.get('extLst') ?? []).flatMap((list) => descendants(list, 'dataValidation')),
  ];
}

/** The cells the rule `node` is for. */
export const validatedAreas = (node: XmlNode): Area[] =>
  readAreas(node.attrs.sqref ?? child(node, 'sqref')?.text);

/** Read every validation, in the file's order. */
export function readValidations(
  parts: RawSheet['parts'],
  ctx: ValidationSource & { sheet: Worksheet; losses: LossLog },
): CellValidation[] {
  const { sheet, losses } = ctx;
  const out: CellValidation[] = [];
  for (const node of validationNodes(parts)) {
    const areas = validatedAreas(node);
    const read = out.length < MAX_VALIDATION_RULES ? readValidation(node, areas, sheet, ctx) : null;
    if (read) {
      out.push(read.own);
    }
    const isThere = areas.some((area) => clipArea(area, sheet.rowCount, sheet.columnCount));
    if (read ? read.changed : isThere && !saysNothing(node)) {
      losses.add('validation', sheet.name, areas[0].top, areas[0].left);
    }
  }
  return out;
}

/** Whether a rule allows everything and shows no message. */
const saysNothing = (node: XmlNode): boolean =>
  (node.attrs.type ?? 'none') === 'none' && messageOf(node, 'prompt') === undefined;

/**
 * The rule `node` for the cells in `areas` as `sheet` has it, or null when
 * the app has none like it or it has none of its cells. `changed` when it is
 * known to allow something else in the app.
 */
export function readValidation(
  node: XmlNode,
  areas: readonly Area[],
  sheet: Worksheet,
  source: ValidationSource,
): { own: CellValidation; changed: boolean } | null {
  if (areas.length === 0 || saysNothing(node)) {
    return null;
  }
  const reader = new ValidationReader(boxAround(areas), source);
  const rule = reader.rule(node);
  const own = rule && placedRule(validationPlaces, { rule, ...settingsOf(node) }, areas, sheet);
  const valid = own && validateValidation(own, sheet.rowCount, sheet.columnCount);
  return valid && { own: valid, changed: reader.changed };
}

/** What a rule does beside allowing values. */
function settingsOf(node: XmlNode): Omit<CellValidation, 'rule' | keyof Area> {
  const { attrs } = node;
  const { errorStyle } = attrs;
  const reaction: Reaction | undefined = !boolAttr(attrs.showErrorMessage)
    ? 'none'
    : errorStyle === 'warning' || errorStyle === 'information'
      ? errorStyle
      : undefined;
  const isAny = (attrs.type ?? 'none') === 'none';
  const error = messageOf(node, 'error');
  const prompt = messageOf(node, 'prompt');
  return {
    ...(boolAttr(attrs.allowBlank) || isAny ? {} : { required: true }),
    ...(reaction && !isAny ? { reaction } : {}),
    ...(error && !isAny ? { error } : {}),
    ...(prompt ? { prompt } : {}),
    // The name says the opposite of what it does.
    ...(boolAttr(attrs.showDropDown) && attrs.type === 'list' ? { hidesList: true } : {}),
  };
}

function messageOf({ attrs }: XmlNode, name: 'error' | 'prompt'): Message | undefined {
  if (name === 'prompt' && !boolAttr(attrs.showInputMessage)) {
    return undefined;
  }
  const title = decodeXString(attrs[`${name}Title`] ?? '').slice(0, MAX_MESSAGE_TITLE);
  const text = decodeXString(attrs[name] ?? '').slice(0, MAX_MESSAGE_TEXT);
  return title || text ? { ...(title ? { title } : {}), ...(text ? { text } : {}) } : undefined;
}

class ValidationReader extends OperandReader {
  constructor(
    box: Area,
    private readonly source: ValidationSource,
  ) {
    super(box, source.scope);
  }

  rule(node: XmlNode): ValidationRule | null {
    const { type = 'none', operator = 'between' } = node.attrs;
    if (type === 'none') {
      return { kind: 'any' };
    }
    const formula = (name: string): string | undefined => {
      const element = child(node, name);
      return child(element, 'f')?.text ?? element?.text;
    };
    const first = formula('formula1');
    if (type === 'list') {
      const [written] = descendants(node, 'list');
      return written ? this.values(listedIn(decodeXString(written.text))) : this.list(first);
    }
    const kind = KINDS[type];
    if (kind === undefined) {
      return null;
    }
    if (kind === 'formula') {
      const own = this.formula(first);
      return own === null ? null : { kind, formula: own };
    }
    if (!isComparison(operator)) {
      return null;
    }
    const value1 = this.limit(kind, first);
    const value2 = takesTwo(operator) ? this.limit(kind, formula('formula2')) : undefined;
    if (value1 === null || value2 === null) {
      return null;
    }
    // As the export writes a rule that only asks for a value of its kind.
    const isAnyOfKind = operator === 'greaterThanOrEqual' && Number(first) === NO_LIMIT[kind];
    return isAnyOfKind ? { kind } : { kind, operator, value1, ...(value2 === undefined ? {} : { value2 }) };
  }

  /** A limit of a rule, a date and a time as they are typed. */
  private limit(kind: MeasuredKind, text: string | undefined): Operand | null {
    const own = this.operand(text);
    const value = own === null || isFormula(own) ? null : operandValue(own);
    if (value?.type !== 'number' || (kind !== 'date' && kind !== 'time')) {
      return own;
    }
    return kind === 'date' && this.source.date1904
      ? operandFrom1904(value.value)
      : momentOperand(kind, value.value);
  }

  /** The values of a list, written out in the rule, or the cells or the formula they come from. */
  private list(text: string | undefined): ValidationRule | null {
    const formula = this.formula(text);
    if (formula === null) {
      return null;
    }
    const parsed = parseFormula(formula);
    const constant = parsed.ok ? constantOf(parsed.ast) : null;
    if (!constant) {
      return { kind: 'source', formula };
    }
    return this.values('value' in constant ? String(constant.value).split(',') : []);
  }

  private values(written: readonly string[]): ValidationRule {
    const values = [...new Set(written.map((own) => own.trim()))].filter((own) => own !== '');
    this.changed ||= values.length > MAX_VALIDATION_LIST_VALUES;
    return { kind: 'list', values: values.slice(0, MAX_VALIDATION_LIST_VALUES) };
  }
}

/** The values of a list that puts one with a comma in quotes (`1,"2,3",4`). */
const listedIn = (text: string): string[] =>
  [...text.matchAll(/\s*(?:"((?:[^"]|"")*)"|([^,]*))[^,]*(?:,|$)/g)].map(([, quoted, plain]) =>
    quoted === undefined ? plain : quoted.replace(/""/g, '"'),
  );
