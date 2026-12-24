// SPDX-License-Identifier: MIT
/**
 * Conditional formats and data validation of an `.xlsx` worksheet as the
 * app's rules. The app has fewer kinds of each, so a rule that only comes
 * close is taken over when it marks the same cells now, and anything else is
 * left out; both are counted for the report.
 */
import { foldCase, type FormulaValue } from '../../../formula/value';
import { type AstNode, cellLabel, parseFormula } from '../../../formula';
import {
  type CellConditionalFormat,
  type ConditionalFormatRule,
  type ConditionalFormatStyle,
  MAX_CONDITIONAL_FORMAT_RULES,
  matchesCellValueRule,
  validateConditionalFormat,
} from '../../../workbook/conditional-format';
import {
  type CellValidation,
  MAX_VALIDATION_LIST_VALUES,
  MAX_VALIDATION_RULES,
  MAX_VALIDATION_TEXT_LENGTH,
  validateValidation,
  type ValidationRule,
} from '../../../workbook/data-validation';
import type { Worksheet } from '../../../workbook/worksheet';
import { type Area, clipArea, readAreas } from '../area';
import { constantOf, readOperand, type StoredCells } from '../cell-reader';
import type { FormulaScope } from './formula';
import type { LossLog } from '../losses';
import type { ScanBudget } from '../scan-budget';
import type { RawSheet } from './sheet';
import type { StyleSheet } from './styles';
import { sheetColor } from '../color';
import { boolAttr, child, childrenOf, descendants, numAttr, type XmlNode } from '../xml';

/** What a rule is read by: the cells its limits name, and the looks of the file. */
export interface RuleSource {
  cells: Pick<StoredCells, 'sheetByName' | 'evaluateInSheet'>;
  scope: FormulaScope;
  styles: StyleSheet;
}

export interface RuleContext extends RuleSource {
  sheet: Worksheet;
  cells: StoredCells;
  losses: LossLog;
  budget: ScanBudget;
}

/** Cells compared at most to decide whether a rule marks the same ones. */
const MAX_COMPARED = 50_000;
/** Stands for no upper or lower bound in a rule that needs both. */
export const NO_BOUND = 1e300;

// ----- Conditional formats -----

export interface ReadRule {
  rule: ConditionalFormatRule;
  /** Which values the file's rule marks, when that can differ from the app's. */
  marks?: (value: FormulaValue) => boolean;
  /** The rule is known to look different. */
  changed?: boolean;
  /** A limit is the value of a cell, taken as it is now. */
  fixed?: boolean;
}

/** Read every conditional format, lowest priority first (the app lets the last one win). */
export function readConditionalFormats(parts: RawSheet['parts'], ctx: RuleContext): CellConditionalFormat[] {
  const { sheet, losses } = ctx;
  const found: Array<{ priority: number; cf: CellConditionalFormat }> = [];
  const lost = (area: Area | undefined): void =>
    losses.add('conditionalFormat', sheet.name, area?.top ?? 0, area?.left ?? 0);
  for (const block of parts.get('conditionalFormatting') ?? []) {
    const areas = readAreas(block.attrs.sqref);
    for (const node of childrenOf(block, 'cfRule')) {
      const read = areas.length > 0 ? readCfRule(node, areas[0], ctx) : null;
      if (!read) {
        lost(areas[0]);
        continue;
      }
      let changed = read.changed === true || (areas.length > 1 && read.rule.kind !== 'cellValue');
      for (const area of areas) {
        const clipped = clipArea(area, sheet.rowCount, sheet.columnCount);
        if (!clipped) {
          continue; // blank cells beyond the worksheet the app makes
        }
        const cf = validateConditionalFormat(
          { ...clipped, rule: read.rule },
          sheet.rowCount,
          sheet.columnCount,
        );
        if (cf) {
          found.push({ priority: numAttr(node.attrs.priority) ?? 0, cf });
          changed ||= !marksSame(cf, read, ctx);
        } else {
          changed = true;
        }
      }
      if (changed) {
        lost(areas[0]);
      }
    }
  }
  // Rules only later versions of the format have (data bars, icons) stand in an extension list.
  const known = new Set(
    (parts.get('conditionalFormatting') ?? []).flatMap((b) => descendants(b, 'id')).map((n) => n.text),
  );
  for (const ext of parts.get('extLst') ?? []) {
    for (const node of descendants(ext, 'cfRule')) {
      if (!known.has(node.attrs.id)) {
        lost(undefined);
      }
    }
  }
  found.sort((a, b) => b.priority - a.priority);
  if (found.length > MAX_CONDITIONAL_FORMAT_RULES) {
    const dropped = found.splice(0, found.length - MAX_CONDITIONAL_FORMAT_RULES);
    dropped.forEach(({ cf }) => lost(cf));
  }
  return found.map(({ cf }) => cf);
}

/** Whether the app's rule marks the cells the file's rule does, by the values there now. */
function marksSame(cf: CellConditionalFormat, read: ReadRule, ctx: RuleContext): boolean {
  const { cells, sheet, budget } = ctx;
  const { rule } = cf;
  if (!read.marks || rule.kind !== 'cellValue') {
    return true;
  }
  let left = MAX_COMPARED;
  for (let r = cf.top; r <= cf.bottom; r++) {
    for (let c = cf.left; c <= cf.right; c++) {
      if (!budget.take(1)) {
        return true;
      }
      const value = cells.evaluateInSheet(sheet, r, c);
      if (read.marks(value) !== matchesCellValueRule(rule, value)) {
        return false;
      }
      if (--left === 0) {
        return true;
      }
    }
  }
  return true;
}

type Compare = (order: number) => boolean;
const COMPARE: Readonly<Record<string, Compare>> = {
  greaterThan: (o) => o > 0,
  greaterThanOrEqual: (o) => o >= 0,
  lessThan: (o) => o < 0,
  lessThanOrEqual: (o) => o <= 0,
  equal: (o) => o === 0,
};

/** How `value` orders against a number the way the file's comparisons do: a blank is 0, and text is above every number. */
function orderAgainst(value: FormulaValue, bound: number): number {
  switch (value.type) {
    case 'number':
      return value.value - bound;
    case 'empty':
      return 0 - bound;
    case 'error':
      return NaN;
    default:
      return 1;
  }
}

/** One rule for cells of which `first` are the first, or null when the app has none like it. */
export function readCfRule(node: XmlNode, first: Area, ctx: RuleSource): ReadRule | null {
  const { type } = node.attrs;
  const index = numAttr(node.attrs.dxfId);
  const look = index === null ? undefined : ctx.styles.differential[index];
  if (type === 'colorScale') {
    return colorScale(node, ctx);
  }
  if (!look || (look.style.backgroundColor === undefined && look.style.textColor === undefined)) {
    return null;
  }
  const changed = !look.exact;
  const formulas = childrenOf(node, 'formula').map((f) => f.text);
  switch (type) {
    case 'duplicateValues':
      return { rule: { kind: 'duplicate', style: look.style }, changed };
    case 'containsText':
      return node.attrs.text === undefined
        ? null
        : {
            rule: { kind: 'cellValue', operator: 'textContains', value1: node.attrs.text, style: look.style },
            changed,
          };
    case 'cellIs': {
      const operands = formulas.map((f) => readOperand(f, ctx.scope));
      const values = operands.map((o) => operandValue(o, ctx));
      const fixed = operands.some((o) => o !== null && 'area' in o);
      const read = comparison(node.attrs.operator ?? '', values, look.style);
      return read && { ...read, changed: changed || fixed, fixed };
    }
    case 'expression': {
      const read = expression(formulas[0], first, look.style);
      return read && { ...read, changed };
    }
    default:
      return null;
  }
}

function operandValue(
  operand: ReturnType<typeof readOperand>,
  ctx: Pick<RuleSource, 'cells'>,
): FormulaValue | null {
  if (!operand || 'value' in operand) {
    return operand?.value ?? null;
  }
  const { area } = operand;
  const sheet = ctx.cells.sheetByName(area.sheet);
  return sheet && area.top === area.bottom && area.left === area.right
    ? ctx.cells.evaluateInSheet(sheet, area.top, area.left)
    : null;
}

/** A comparison with constants as the app's rule, or null when it has none like it. */
function comparison(
  operator: string,
  values: readonly (FormulaValue | null)[],
  style: ConditionalFormatStyle,
): ReadRule | null {
  const [a, b] = values;
  if (a?.type === 'string') {
    const text = foldCase(a.value);
    return operator === 'equal' && a.value.trim() !== ''
      ? {
          // The app compares text by what it contains: the same cells unless one holds more than the text.
          rule: { kind: 'cellValue', operator: 'textContains', value1: a.value, style },
          marks: (value) => value.type === 'string' && foldCase(value.value) === text,
        }
      : null;
  }
  if (a?.type !== 'number') {
    return null;
  }
  const rule = (
    op: 'greaterThan' | 'lessThan' | 'equal' | 'between',
    low: number,
    high?: number,
  ): ReadRule['rule'] => ({
    kind: 'cellValue',
    operator: op,
    value1: String(low),
    ...(high === undefined ? {} : { value2: String(high) }),
    style,
  });
  const marks = (value: FormulaValue): boolean => COMPARE[operator]?.(orderAgainst(value, a.value)) ?? false;
  switch (operator) {
    case 'greaterThan':
    case 'lessThan':
    case 'equal':
      return { rule: rule(operator, a.value), marks };
    case 'greaterThanOrEqual':
      return { rule: rule('between', a.value, NO_BOUND), marks };
    case 'lessThanOrEqual':
      return { rule: rule('between', -NO_BOUND, a.value), marks };
    case 'between': {
      if (b?.type !== 'number') {
        return null;
      }
      const low = Math.min(a.value, b.value);
      const high = Math.max(a.value, b.value);
      return {
        rule: rule('between', a.value, b.value),
        marks: (value) => orderAgainst(value, low) >= 0 && orderAgainst(value, high) <= 0,
      };
    }
    default:
      return null;
  }
}

const OPERATORS: Readonly<Record<string, string>> = {
  '>': 'greaterThan',
  '>=': 'greaterThanOrEqual',
  '<': 'lessThan',
  '<=': 'lessThanOrEqual',
  '=': 'equal',
};
const MIRRORED: Readonly<Record<string, string>> = { '>': '<', '>=': '<=', '<': '>', '<=': '>=', '=': '=' };

/** `AND(ISNUMBER(B2),…)`, how the export writes the app's comparisons, which leave text and blanks alone. */
const NUMBERS_ONLY = /^AND\(ISNUMBER\(\$?([A-Z]{1,3})\$?(\d+)\),(.+)\)$/i;

/**
 * A formula rule that only compares the cell itself with a constant
 * (`B2>=100`), or a number in it with one or two ({@link NUMBERS_ONLY}).
 */
function expression(text: string | undefined, first: Area, style: ConditionalFormatStyle): ReadRule | null {
  const source = (text ?? '').trim().replace(/^=/, '');
  const guarded = NUMBERS_ONLY.exec(source);
  if (guarded && `${guarded[1]}${guarded[2]}`.toUpperCase() !== cellLabel(first.top, first.left)) {
    return null;
  }
  const parsed = parseFormula(guarded ? `=AND(${guarded[3]})` : `=${source}`);
  if (!parsed.ok) {
    return null;
  }
  // `$B2` over several columns looks at one column for the whole row, not at the cell itself.
  const fixedColumn = /\$[A-Za-z]{1,3}\$?\d/.test(source) && first.left !== first.right;
  const isSelf = (node: AstNode): boolean =>
    node.kind === 'ref' &&
    node.sheet === undefined &&
    node.row === first.top &&
    node.col === first.left &&
    (!node.absRow || first.top === first.bottom) &&
    !fixedColumn;
  /** `cell op constant` either way round, with the cell on the left. */
  const comparisonOf = (node: AstNode): { op: string; constant: FormulaValue } | null => {
    if (node.kind !== 'binary' || OPERATORS[node.op] === undefined) {
      return null;
    }
    const swapped = isSelf(node.right);
    const constant = constantOf(swapped ? node.left : node.right);
    return constant && (swapped || isSelf(node.left))
      ? { op: swapped ? MIRRORED[node.op] : node.op, constant }
      : null;
  };
  const { ast } = parsed;
  if (!guarded) {
    const read = comparisonOf(ast);
    return read && comparison(OPERATORS[read.op], [read.constant], style);
  }
  const parts = ast.kind === 'call' ? ast.args.map(comparisonOf) : [];
  const [low, high] = parts;
  const both = parts.length === 2 && low?.op === '>=' && high?.op === '<=';
  const read = both
    ? comparison('between', [low.constant, high.constant], style)
    : parts.length === 1 && low
      ? comparison(OPERATORS[low.op], [low.constant], style)
      : null;
  // The guard leaves out what the app's comparisons leave out: the same cells are marked.
  return read && { rule: read.rule };
}

function colorScale(node: XmlNode, ctx: RuleSource): ReadRule | null {
  const scale = child(node, 'colorScale');
  const stops = childrenOf(scale, 'cfvo').map((stop) => stop.attrs.type);
  const colors = childrenOf(scale, 'color').map((color) => sheetColor(color, ctx.styles.palette));
  const [minColor, maxColor] = [colors[0], colors[colors.length - 1]];
  if (!minColor || !maxColor) {
    return null;
  }
  return {
    rule: { kind: 'colorScale', minColor, maxColor },
    changed: colors.length !== 2 || stops[0] !== 'min' || stops[1] !== 'max',
  };
}

// ----- Data validation -----

/** Read every data-validation rule, in the file's order (the app lets the last one win; the file has one per cell). */
export function readValidations(parts: RawSheet['parts'], ctx: RuleContext): CellValidation[] {
  const { sheet, losses } = ctx;
  const out: CellValidation[] = [];
  for (const node of validationNodes(parts)) {
    const type = node.attrs.type ?? 'none';
    if (type === 'none') {
      continue; // only an input message
    }
    const areas = readAreas(node.attrs.sqref ?? child(node, 'sqref')?.text);
    // A rule can list the values of a whole column: one that has no place here is not worked out.
    const read = out.length < MAX_VALIDATION_RULES ? readValidationRule(node, type, ctx) : null;
    let kept = read !== null;
    for (const area of read ? areas : []) {
      const clipped = clipArea(area, sheet.rowCount, sheet.columnCount);
      if (!clipped) {
        continue;
      }
      const validation = validateValidation(
        {
          ...clipped,
          rule: read!.rule,
          ...(boolAttr(node.attrs.allowBlank) ? {} : { required: true }),
          ...(area.bottom > sheet.rowCount - 1 && sheet.rowCount > 1 ? { toEnd: true } : {}),
        },
        sheet.rowCount,
        sheet.columnCount,
      );
      if (validation && out.length < MAX_VALIDATION_RULES) {
        out.push(validation);
      } else {
        kept = false;
      }
    }
    // The app refuses a value that breaks its rule; a rule that only warned, or did not check, is stricter now.
    const strict = boolAttr(node.attrs.showErrorMessage) && (node.attrs.errorStyle ?? 'stop') === 'stop';
    if (!kept || !strict || read?.changed) {
      losses.add('validation', sheet.name, areas[0]?.top ?? 0, areas[0]?.left ?? 0);
    }
  }
  return out;
}

/** The validations, those in the extension list (a list on another worksheet, in older files) included. */
export function validationNodes(parts: RawSheet['parts']): XmlNode[] {
  return [
    ...(parts.get('dataValidations') ?? []).flatMap((list) => childrenOf(list, 'dataValidation')),
    ...(parts.get('extLst') ?? []).flatMap((list) => descendants(list, 'dataValidation')),
  ];
}

function readValidationRule(
  node: XmlNode,
  type: string,
  ctx: RuleContext,
): { rule: ValidationRule; changed: boolean } | null {
  const operandOf = (name: string): ReturnType<typeof readOperand> => {
    const element = child(node, name);
    return readOperand(child(element, 'f')?.text ?? element?.text, ctx.scope);
  };
  const first = operandOf('formula1');
  if (type === 'list') {
    return listRule(first, ctx);
  }
  if (type !== 'whole' && type !== 'decimal' && type !== 'textLength') {
    return null; // dates are compared with date text in the app, and the file's cells hold serial numbers
  }
  const second = operandOf('formula2');
  const a = operandValue(first, ctx);
  const b = operandValue(second, ctx);
  if (a?.type !== 'number' || (second !== null && b?.type !== 'number')) {
    return null;
  }
  const bounds = boundsFor(
    node.attrs.operator ?? 'between',
    a.value,
    b?.type === 'number' ? b.value : null,
    type !== 'decimal',
  );
  if (!bounds) {
    return null;
  }
  const changed = bounds.changed || [first, second].some((o) => o !== null && 'area' in o);
  // The export writes a rule that only asks for a number with a bound nothing reaches.
  const min = bounds.min === -NO_BOUND ? null : bounds.min;
  const { max } = bounds;
  if (type === 'textLength') {
    const length = (n: number | null): number | null =>
      n === null ? null : Math.max(0, Math.min(MAX_VALIDATION_TEXT_LENGTH, n));
    return { rule: { kind: 'textLength', min: length(min), max: length(max) }, changed };
  }
  return { rule: { kind: 'number', min, max, ...(type === 'whole' ? { integer: true } : {}) }, changed };
}

/** The lowest and highest value an operator allows; whole numbers make `>` exact. */
function boundsFor(
  operator: string,
  a: number,
  b: number | null,
  whole: boolean,
): { min: number | null; max: number | null; changed: boolean } | null {
  switch (operator) {
    case 'between':
      return b === null ? null : { min: Math.min(a, b), max: Math.max(a, b), changed: false };
    case 'equal':
      return { min: a, max: a, changed: false };
    case 'greaterThanOrEqual':
      return { min: a, max: null, changed: false };
    case 'lessThanOrEqual':
      return { min: null, max: a, changed: false };
    case 'greaterThan':
      return { min: whole ? Math.floor(a) + 1 : a, max: null, changed: !whole };
    case 'lessThan':
      return { min: null, max: whole ? Math.ceil(a) - 1 : a, changed: !whole };
    default:
      return null;
  }
}

/** The choices of a list: written out in the rule, or the cells they come from as they are now. */
function listRule(
  operand: ReturnType<typeof readOperand>,
  ctx: RuleContext,
): { rule: ValidationRule; changed: boolean } | null {
  if (!operand) {
    return null;
  }
  const values: string[] = [];
  const seen = new Set<string>();
  const add = (text: string): void => {
    if (text !== '' && !seen.has(text)) {
      seen.add(text);
      values.push(text);
    }
  };
  if ('value' in operand) {
    const { value } = operand;
    (value.type === 'string' ? value.value : value.type === 'number' ? String(value.value) : '')
      .split(',')
      .forEach((text) => add(text.trim()));
  } else {
    const { area } = operand;
    const sheet = ctx.cells.sheetByName(area.sheet);
    const cells = sheet && clipArea(area, sheet.rowCount, sheet.columnCount);
    for (
      let r = cells?.top ?? 0;
      cells && r <= cells.bottom && values.length <= MAX_VALIDATION_LIST_VALUES;
      r++
    ) {
      if (!ctx.budget.take(cells.right - cells.left + 1)) {
        return null; // a list cut short would refuse values the file allows
      }
      for (let c = cells.left; c <= cells.right; c++) {
        add(ctx.cells.display(sheet, r, c));
      }
    }
  }
  if (values.length === 0) {
    return null;
  }
  return {
    rule: { kind: 'list', values: values.slice(0, MAX_VALIDATION_LIST_VALUES) },
    changed: 'area' in operand || values.length > MAX_VALIDATION_LIST_VALUES,
  };
}
