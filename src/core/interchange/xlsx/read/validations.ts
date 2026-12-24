// SPDX-License-Identifier: MIT
/**
 * The data validation of an `.xlsx` worksheet as the app's rules. The app has
 * fewer kinds of it, so a rule that only comes close is taken over when it
 * allows the same now, and anything else is left out; both are counted for
 * the report.
 */
import type { FormulaValue } from '../../../formula/value';
import {
  type CellValidation,
  MAX_VALIDATION_LIST_VALUES,
  MAX_VALIDATION_RULES,
  MAX_VALIDATION_TEXT_LENGTH,
  validateValidation,
  type ValidationRule,
} from '../../../workbook/data-validation';
import type { Worksheet } from '../../../workbook/worksheet';
import { clipArea, readAreas } from '../area';
import { readOperand, type StoredCells } from '../cell-reader';
import type { FormulaScope } from './formula';
import type { LossLog } from '../losses';
import type { ScanBudget } from '../scan-budget';
import type { RawSheet } from './sheet';
import { boolAttr, child, childrenOf, descendants, type XmlNode } from '../xml';

/** What a rule is read by. */
export interface ValidationContext {
  sheet: Worksheet;
  /** The cells its limits name, and those its list comes from. */
  cells: StoredCells;
  scope: FormulaScope;
  losses: LossLog;
  budget: ScanBudget;
}

/** Stands for no upper or lower bound in a rule that needs both. */
export const NO_BOUND = 1e300;

function operandValue(
  operand: ReturnType<typeof readOperand>,
  ctx: Pick<ValidationContext, 'cells'>,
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

/** Read every data-validation rule, in the file's order (the app lets the last one win; the file has one per cell). */
export function readValidations(parts: RawSheet['parts'], ctx: ValidationContext): CellValidation[] {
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
  ctx: ValidationContext,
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
  ctx: ValidationContext,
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
