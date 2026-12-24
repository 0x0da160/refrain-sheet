// SPDX-License-Identifier: MIT
/**
 * The conditional formats of an `.xlsx` worksheet as the app's rules. A rule
 * stands in the worksheet's own list, where every application reads it, or
 * among the settings of later versions: whole, or only what the first list
 * has no place for (the axis of a data bar), under the same id. A rule that
 * the app has nothing like is left out, and one it only comes close to is
 * kept; both are counted for the report.
 */
import { type AstNode, isFormula, parseFormula, partsOf, shiftFormulaRefs } from '../../../formula';
import { lookupFunction } from '../../../formula/functions';
import { coerceToText } from '../../../formula/value';
import { validateConditionalFormat } from '../../../workbook/conditional/check';
import { ICON_SETS, isIconSet } from '../../../workbook/conditional/icons';
import { operandOf, textOperand } from '../../../workbook/conditional/operand';
import {
  type CellConditionalFormat,
  type Comparison,
  COMPARISONS,
  type CompareRule,
  type ConditionalFormatRule,
  type ConditionalStyle,
  type DataBarRule,
  type IconChoice,
  type IconLimit,
  type IconSetRule,
  type Limit,
  type LimitType,
  mapOperands,
  MAX_CONDITIONAL_FORMAT_RULES,
  type Operand,
  PERIODS,
  placedOn,
  type StyledRule,
  takesTwo,
} from '../../../workbook/conditional/rule';
import type { Worksheet } from '../../../workbook/worksheet';
import { type Area, boxAround, clipArea, readAreas } from '../area';
import { constantOf } from '../cell-reader';
import { sheetColor } from '../color';
import type { LossLog } from '../losses';
import { type FormulaScope, translateFormula } from '../read/formula';
import type { RawSheet } from '../read/sheet';
import type { StyleSheet } from '../read/styles';
import { boolAttr, child, childrenOf, descendants, numAttr, type XmlNode } from '../xml';
import { isOwnCell, readContentFormula, readTextFormula } from './formulas';

/** What a rule is read by: the names its formulas use, and the looks of the file. */
export interface FormatSource {
  scope: FormulaScope;
  styles: StyleSheet;
}

export interface ReadFormat {
  rule: ConditionalFormatRule;
  stop?: true;
  /** The rule is known to show something else in the app. */
  changed: boolean;
}

/** A rule among the settings of later versions, with its ranges. */
interface LaterRule {
  node: XmlNode;
  areas: Area[];
}

/** The id that ties a rule of the worksheet's own list to its settings of later versions. */
export const laterId = (node: XmlNode): string | undefined =>
  childrenOf(child(node, 'extLst'), 'ext')
    .map((ext) => child(ext, 'id')?.text.trim())
    .find((id) => id);

/** Read every conditional format, the last to count first, as the app keeps them. */
export function readConditionalFormats(
  parts: RawSheet['parts'],
  ctx: FormatSource & { sheet: Worksheet; losses: LossLog },
): CellConditionalFormat[] {
  const { sheet, losses } = ctx;
  const later = (parts.get('extLst') ?? [])
    .flatMap((list) => descendants(list, 'conditionalFormatting'))
    .flatMap((block): LaterRule[] => {
      const areas = readAreas(child(block, 'sqref')?.text);
      return childrenOf(block, 'cfRule').map((node) => ({ node, areas }));
    });
  const byId = new Map(later.map((rule) => [rule.node.attrs.id, rule]));
  const found: Array<{ priority: number; cf: CellConditionalFormat }> = [];
  const lost = (area: Area | undefined): void =>
    losses.add('conditionalFormat', sheet.name, area?.top ?? 0, area?.left ?? 0);
  const add = (node: XmlNode, areas: readonly Area[], details?: XmlNode): void => {
    const read = areas.length > 0 ? readFormat(node, areas, ctx, details) : null;
    const cf = read && placedFormat(read, areas, sheet);
    if (cf) {
      found.push({ priority: numAttr(node.attrs.priority) ?? 0, cf });
    }
    // One for blank cells beyond the worksheet the app makes shows nothing.
    if (!read || read.changed || (cf === null && areas.some((area) => clipped(area, sheet)))) {
      lost(areas[0]);
    }
  };
  for (const block of parts.get('conditionalFormatting') ?? []) {
    const areas = readAreas(block.attrs.sqref);
    for (const node of childrenOf(block, 'cfRule')) {
      const id = laterId(node);
      const details = id === undefined ? undefined : byId.get(id);
      if (details) byId.delete(details.node.attrs.id);
      add(node, areas, details?.node);
    }
  }
  const alone = new Set(byId.values());
  later.filter((rule) => alone.has(rule)).forEach(({ node, areas }) => add(node, areas));
  found.sort((a, b) => b.priority - a.priority);
  if (found.length > MAX_CONDITIONAL_FORMAT_RULES) {
    found.splice(0, found.length - MAX_CONDITIONAL_FORMAT_RULES).forEach(({ cf }) => lost(cf));
  }
  return found.map(({ cf }) => cf);
}

const clipped = (area: Area, { rowCount, columnCount }: Worksheet): Area | null =>
  clipArea(area, rowCount, columnCount);

/** A rule of the file for `areas` on `sheet`, or null when it has none of their cells or is not one the app can keep. */
export function placedFormat(
  { rule, stop }: Pick<ReadFormat, 'rule' | 'stop'>,
  areas: readonly Area[],
  sheet: Worksheet,
): CellConditionalFormat | null {
  const own = areas.flatMap((area) => clipped(area, sheet) ?? []);
  const box = boxAround(areas);
  const cf = placedOn(
    {
      ...box,
      rule,
      ...(stop ? { stop } : {}),
      ...(sheet.rowCount > 1 && box.bottom >= sheet.rowCount ? { toEnd: true } : {}),
    },
    own,
  );
  if (!cf) {
    return null;
  }
  // The range the first cell was in can be one of those that are not there.
  const [down, right] = [cf.top - box.top, cf.left - box.left];
  const written =
    down === 0 && right === 0
      ? cf
      : {
          ...cf,
          rule: mapOperands(rule, (operand) =>
            isFormula(operand) ? shiftFormulaRefs(operand, down, right) : operand,
          ),
        };
  return validateConditionalFormat(written, sheet.rowCount, sheet.columnCount);
}

/**
 * The rule `node` for the cells in `areas`, or null when the app has none
 * like it. `details` is what the settings of later versions add to it.
 */
export function readFormat(
  node: XmlNode,
  areas: readonly Area[],
  source: FormatSource,
  details?: XmlNode,
): ReadFormat | null {
  const reader = new FormatReader(boxAround(areas), source);
  const rule = reader.rule(node, details);
  return (
    rule && {
      rule,
      ...('style' in rule && boolAttr(node.attrs.stopIfTrue) ? { stop: true } : {}),
      changed: reader.changed,
    }
  );
}

const LIMITS: Readonly<Record<string, LimitType>> = {
  min: 'min',
  max: 'max',
  autoMin: 'auto',
  autoMax: 'auto',
  num: 'number',
  percent: 'percent',
  percentile: 'percentile',
  formula: 'formula',
};

const isComparison = (name: string | undefined): name is Comparison =>
  (COMPARISONS as readonly (string | undefined)[]).includes(name);

/** The look of a rule without one, which only keeps others from counting. */
const NO_LOOK = { style: {} as ConditionalStyle, exact: true };

const SIGNS: Readonly<Record<string, Comparison>> = {
  '>': 'greaterThan',
  '>=': 'greaterThanOrEqual',
  '<': 'lessThan',
  '<=': 'lessThanOrEqual',
  '=': 'equal',
  '<>': 'notEqual',
};

/** What the export writes for a comparison that leaves text and blanks alone. */
const NUMBERS_ONLY = /^=AND\(ISNUMBER\((\$?[A-Z]{1,3}\$?\d{1,7})\),(.+)\)$/is;
/** The same cell compared with a formula. */
const WITH_FORMULA = /^(\$?[A-Z]{1,3}\$?\d{1,7})(<=|>=|<>|<|>|=)\((.+)\)$/is;

class FormatReader {
  /** The rule has a formula or a look that the app cannot do all of. */
  changed = false;

  constructor(
    /** The range around all of the rule's; its formulas are the ones for the first cell of it. */
    private readonly box: Area,
    private readonly source: FormatSource,
  ) {}

  rule(node: XmlNode, details: XmlNode | undefined): ConditionalFormatRule | null {
    switch (node.attrs.type) {
      case 'colorScale':
        return this.colorScale(child(node, 'colorScale'));
      case 'dataBar':
        return this.dataBar(child(node, 'dataBar'), child(details ?? node, 'dataBar'), !!details);
      case 'iconSet':
        return this.iconSet(child(node, 'iconSet'));
      default:
        return this.styled(node);
    }
  }

  // ----- Rules with a look -----

  private styled(node: XmlNode): StyledRule | null {
    const { attrs } = node;
    const { styles } = this.source;
    const index = numAttr(attrs.dxfId);
    const inline = child(node, 'dxf');
    const look =
      (inline ? styles.readDifferential(inline) : index === null ? null : styles.differential[index]) ??
      NO_LOOK;
    this.changed ||= !look.exact;
    const { style } = look;
    // The later list names the text of a rule in a second formula.
    const formulas = [...childrenOf(node, 'formula'), ...childrenOf(node, 'f')].map(({ text }) => text);
    switch (attrs.type) {
      case 'cellIs':
        return this.comparison(attrs.operator, formulas, style);
      case 'expression':
        return this.expression(formulas[0], style);
      case 'containsText':
      case 'notContainsText':
      case 'beginsWith':
      case 'endsWith':
        return this.text(attrs, formulas[0], style);
      case 'containsBlanks':
      case 'notContainsBlanks':
      case 'containsErrors':
      case 'notContainsErrors':
        return this.content(attrs.type, formulas[0], style);
      case 'timePeriod': {
        const period = PERIODS.find((name) => name === attrs.timePeriod);
        return period ? { kind: 'period', period, style } : null;
      }
      case 'duplicateValues':
      case 'uniqueValues':
        return { kind: 'repeat', which: attrs.type === 'uniqueValues' ? 'unique' : 'duplicate', style };
      case 'top10':
        return {
          kind: 'rank',
          from: boolAttr(attrs.bottom) ? 'bottom' : 'top',
          count: numAttr(attrs.rank) ?? 10,
          ...(boolAttr(attrs.percent) ? { percent: true } : {}),
          style,
        };
      case 'aboveAverage': {
        const deviations = numAttr(attrs.stdDev) ?? 0;
        return {
          kind: 'average',
          side: boolAttr(attrs.aboveAverage, true) ? 'above' : 'below',
          ...(boolAttr(attrs.equalAverage) ? { equal: true } : {}),
          ...(deviations > 0 ? { deviations } : {}),
          style,
        };
      }
      default:
        return null;
    }
  }

  private comparison(
    operator: string | undefined,
    formulas: readonly string[],
    style: ConditionalStyle,
  ): CompareRule | null {
    const value1 = this.operand(formulas[0]);
    if (!isComparison(operator) || value1 === null) {
      return null;
    }
    const value2 = takesTwo(operator) ? this.operand(formulas[1]) : undefined;
    return value2 === null
      ? null
      : { kind: 'compare', operator, value1, ...(value2 === undefined ? {} : { value2 }), style };
  }

  /** A formula, or one of those the export writes for a comparison of numbers alone. */
  private expression(text: string | undefined, style: ConditionalStyle): StyledRule | null {
    const formula = this.formula(text);
    return formula === null ? null : (this.ofNumbers(formula, style) ?? { kind: 'formula', formula, style });
  }

  private ofNumbers(src: string, style: ConditionalStyle): CompareRule | null {
    const [, cell, rest] = NUMBERS_ONLY.exec(src) ?? [];
    if (cell === undefined || !isOwnCell(cell, this.box)) {
      return null;
    }
    const compared = (operator: Comparison, value1: Operand | null, value2?: Operand | null) =>
      value1 === null || value2 === null
        ? null
        : ({
            kind: 'compare',
            operator,
            value1,
            ...(value2 === undefined ? {} : { value2 }),
            numbersOnly: true,
            style,
          } satisfies CompareRule);
    const [, other, sign, inner] = WITH_FORMULA.exec(rest) ?? [];
    if (other?.toUpperCase() === cell.toUpperCase() && parseFormula(`=${inner}`).ok) {
      return compared(SIGNS[sign], `=${inner}`);
    }
    const parsed = parseFormula(src);
    const parts = parsed.ok && parsed.ast.kind === 'call' ? parsed.ast.args.slice(1) : [];
    const outside = parts.length === 1 && parts[0].kind === 'call' && parts[0].name === 'OR';
    const [low, high, ...more] = (outside ? partsOf(parts[0]) : parts).map((part) => this.withConstant(part));
    if (!low || high === null || more.length > 0) {
      return null;
    }
    if (high === undefined) {
      return outside ? null : compared(SIGNS[low.sign], low.operand);
    }
    const signs = `${low.sign} ${high.sign}`;
    const both = outside ? signs === '< >' : signs === '>= <=';
    return both ? compared(outside ? 'notBetween' : 'between', low.operand, high.operand) : null;
  }

  /** `B2>=5`, the rule's first cell on the left. */
  private withConstant(node: AstNode): { sign: string; operand: Operand } | null {
    if (node.kind !== 'binary' || !SIGNS[node.op] || node.left.kind !== 'ref') {
      return null;
    }
    const { sheet, row, col } = node.left;
    const constant = constantOf(node.right);
    const operand = constant?.type === 'number' ? operandOf(constant) : null;
    return sheet === undefined && row === this.box.top && col === this.box.left && operand !== null
      ? { sign: node.op, operand }
      : null;
  }

  private text(
    { type, text }: XmlNode['attrs'],
    formula: string | undefined,
    style: ConditionalStyle,
  ): StyledRule | null {
    if (formula === undefined) {
      const operator =
        type === 'containsText' ? 'contains' : type === 'notContainsText' ? 'notContains' : type;
      return text === undefined
        ? null
        : ({ kind: 'text', operator, text: textOperand(text), style } as StyledRule);
    }
    const src = this.formula(formula);
    if (src === null) {
      return null;
    }
    const read = readTextFormula(src, this.box);
    const parsed = read && parseFormula(`=${read.text}`);
    if (!read || !parsed?.ok) {
      return { kind: 'formula', formula: src, style };
    }
    const constant = constantOf(parsed.ast);
    const operand = constant ? textOperand(coerceToText(constant) ?? '') : `=${read.text}`;
    return { kind: 'text', operator: read.test, text: operand, style };
  }

  private content(type: string, formula: string | undefined, style: ConditionalStyle): StyledRule | null {
    if (formula === undefined) {
      const isNot = type.startsWith('not');
      const holds = type.endsWith('Blanks') ? (isNot ? 'notBlank' : 'blank') : isNot ? 'notError' : 'error';
      return { kind: 'content', holds, style };
    }
    const src = this.formula(formula);
    if (src === null) {
      return null;
    }
    const holds = readContentFormula(src, this.box);
    return holds ? { kind: 'content', holds, style } : { kind: 'formula', formula: src, style };
  }

  // ----- Formulas -----

  /** A formula of the file as the app writes it, or null for one that reads another file or cannot be written. */
  private formula(text: string | undefined): string | null {
    const source = (text ?? '').trim().replace(/^=/, '');
    const { top, left } = this.box;
    const translated = source === '' ? null : translateFormula(source, this.source.scope, top, left);
    if (!translated?.ok) {
      return null;
    }
    const parsed = parseFormula(translated.src);
    this.changed ||= !parsed.ok || !isComputed(parsed.ast);
    return translated.src;
  }

  /** What a value of a rule stands for: a constant, or a formula. */
  private operand(text: string | undefined): Operand | null {
    const src = this.formula(text);
    const parsed = src === null ? null : parseFormula(src);
    const constant = parsed?.ok ? constantOf(parsed.ast) : null;
    return constant ? operandOf(constant) : src;
  }

  private limit(node: XmlNode): Limit | null {
    const type = LIMITS[node.attrs.type ?? ''];
    if (type === undefined || type === 'min' || type === 'max' || type === 'auto') {
      return type === undefined ? null : { type };
    }
    // The settings of later versions have it as an element, but some programs write an attribute there, too.
    const value = this.operand(node.attrs.val ?? child(node, 'f')?.text ?? node.attrs.value);
    return value === null ? null : { type: type === 'formula' && !isFormula(value) ? 'number' : type, value };
  }

  // ----- Scales -----

  private color(node: XmlNode | undefined): string | null {
    return sheetColor(node, this.source.styles.palette);
  }

  private colorScale(node: XmlNode | undefined): ConditionalFormatRule | null {
    const limits = childrenOf(node, 'cfvo').map((own) => this.limit(own));
    const colors = childrenOf(node, 'color').map((own) => this.color(own));
    const stops = limits.flatMap((limit, i) => (limit && colors[i] ? [{ ...limit, color: colors[i] }] : []));
    return stops.length === limits.length && stops.length === colors.length
      ? { kind: 'colorScale', stops }
      : null;
  }

  /**
   * A data bar. Without settings of later versions it is one of the first
   * kind: every bar begins at the left, fades out, and is a tenth of the cell
   * long at least and nine tenths at most.
   */
  private dataBar(
    node: XmlNode | undefined,
    details: XmlNode | undefined,
    isPaired: boolean,
  ): DataBarRule | null {
    const isLater = isPaired || child(node, 'color') === undefined;
    const ends = childrenOf(isLater && child(details, 'cfvo') ? details : node, 'cfvo').map((own) =>
      this.limit(own),
    );
    const color = this.color(child(details, 'fillColor')) ?? this.color(child(node, 'color'));
    const [min, max] = ends;
    if (!min || !max || !color || !details) {
      return null;
    }
    const { attrs } = details;
    const [shortest, longest] = [numAttr(attrs.minLength) ?? 10, numAttr(attrs.maxLength) ?? 90];
    const length = {
      ...(shortest === 0 ? {} : { shortest }),
      ...(longest === 100 ? {} : { longest }),
      ...([node, details].some((own) => own && !boolAttr(own.attrs.showValue, true))
        ? { barOnly: true }
        : {}),
    } satisfies Partial<DataBarRule>;
    if (!isLater) {
      return { kind: 'dataBar', min, max, color, gradient: true, axis: 'none', ...length };
    }
    const own = (name: string): string | undefined => this.color(child(details, name)) ?? undefined;
    const border = boolAttr(attrs.border) ? (own('borderColor') ?? color) : undefined;
    const negativeColor = boolAttr(attrs.negativeBarColorSameAsPositive)
      ? undefined
      : own('negativeFillColor');
    const negativeBorder =
      border !== undefined && !boolAttr(attrs.negativeBarBorderColorSameAsPositive, true)
        ? own('negativeBorderColor')
        : undefined;
    const { axisPosition } = attrs;
    // Black is what applications write for the color of the text.
    const axisColor = own('axisColor');
    return {
      kind: 'dataBar',
      min,
      max,
      color,
      ...(boolAttr(attrs.gradient, true) ? { gradient: true } : {}),
      ...(border === undefined ? {} : { border }),
      ...(negativeColor === undefined ? {} : { negativeColor }),
      ...(negativeBorder === undefined ? {} : { negativeBorder }),
      ...(axisPosition === 'middle' || axisPosition === 'none' ? { axis: axisPosition } : {}),
      ...(axisColor === undefined || axisColor === '#000000' ? {} : { axisColor }),
      ...(attrs.direction === 'rightToLeft' ? { fromRight: true } : {}),
      ...length,
    };
  }

  private iconSet(node: XmlNode | undefined): IconSetRule | null {
    const { iconSet: set = '3TrafficLights1', reverse, showValue, custom } = node?.attrs ?? {};
    // The first icon is for every number below the second limit, whatever its own says.
    const limits = childrenOf(node, 'cfvo')
      .slice(1)
      .map((own): IconLimit | null => {
        const limit = this.limit(own);
        return limit && { ...limit, ...(boolAttr(own.attrs.gte, true) ? {} : { above: true }) };
      });
    if (!isIconSet(set) || !limits.every((limit) => limit !== null)) {
      return null;
    }
    const icons = boolAttr(custom)
      ? childrenOf(node, 'cfIcon').map(({ attrs }): IconChoice | null | undefined => {
          const [name = '', index] = [attrs.iconSet, numAttr(attrs.iconId) ?? 0];
          return name === 'NoIcons'
            ? null
            : isIconSet(name) && ICON_SETS[name][index]
              ? { set: name, index }
              : undefined;
        })
      : undefined;
    if (icons && !icons.every((icon) => icon !== undefined)) {
      return null;
    }
    return {
      kind: 'iconSet',
      set,
      limits,
      ...(boolAttr(reverse) ? { reverse: true } : {}),
      ...(boolAttr(showValue, true) ? {} : { iconOnly: true }),
      ...(icons ? { icons } : {}),
    };
  }
}

/** Whether the app has every function of a formula. */
const isComputed = (ast: AstNode): boolean =>
  (ast.kind !== 'call' || lookupFunction(ast.name) !== null) && partsOf(ast).every(isComputed);
