// SPDX-License-Identifier: MIT
/**
 * Conditional formats as an `.xlsx` file has them, the way `./read.ts` reads
 * them back. A rule goes into the worksheet's own list when that has a place
 * for all of it, which every application reads. The rest goes among the
 * settings of later versions: all of a rule that names another worksheet, has
 * a text from a cell or one of the later icons, and of a data bar what the
 * first list does not have.
 */
import {
  type AstNode,
  cellLabel,
  isFormula,
  parseFormula,
  parseRefEx,
  parseWholeColumnEx,
  partsOf,
  refLabel,
  sheetNameKey,
} from '../../../formula';
import { tokenize } from '../../../formula/tokenizer';
import type { FormulaValue } from '../../../formula/value';
import type { IconSetName } from '../../../workbook/conditional/icons';
import { operandValue } from '../../../workbook/conditional/operand';
import {
  areasOf,
  type CellConditionalFormat,
  type ColorScaleRule,
  type CompareRule,
  type Comparison,
  type ConditionalStyle,
  type DataBarRule,
  type IconSetRule,
  isStyled,
  type Limit,
  type LimitType,
  type Operand,
  type StyledRule,
  takesTwo,
} from '../../../workbook/conditional/rule';
import { isEmptyStyle } from '../../../workbook/conditional/style';
import { type Area, areaLabel, LAST_ROW } from '../area';
import { escapeXml, tag } from '../xml';
import { MAX_LITERAL_LENGTH } from '../write/formula';
import { argb } from '../write/styles';
import { CONTENT_TYPES, contentFormula, periodFormula, TEXT_TYPES, textFormula } from './formulas';

/** The settings of later versions: conditional formats, and the id that ties a rule to its own there. */
export const LATER_FORMATS = '{78C0D931-6437-407d-A8EE-F0AAD7539E65}';
const LATER_ID = '{B025F937-C7B1-47D3-B67F-A62EFF666E3E}';
const LATER_NS = 'xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"';
const LATER_FORMULA_NS = 'xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"';

/** What writing a rule takes of the file it goes into. */
export interface FormatTarget {
  /** The number a look has among the differential formats (`dxfId`), and its text, what is in a `<dxf>`. */
  differentialIndex(style: ConditionalStyle): number;
  differential(style: ConditionalStyle): string;
  /** A formula as the file stores it, or null when it cannot hold it. */
  stored(formula: string): string | null;
  /** The name of the worksheet the rule is on. */
  sheet: string;
}

/** A rule in each of the two lists; empty where it has nothing. */
export interface WrittenFormat {
  main: string;
  later: string;
}

/** The cells a rule is for, those the worksheet does not have yet included. */
export const formattedAreas = (cf: CellConditionalFormat): Area[] =>
  areasOf(cf).map(({ top, left, bottom, right }) => ({
    top,
    left,
    bottom: cf.toEnd && bottom === cf.bottom ? LAST_ROW : bottom,
    right,
  }));

const listOf = (areas: readonly Area[]): string => areas.map(areaLabel).join(' ');

/** The rule `main` of the worksheet's own list, in a block for its cells. */
export const mainBlock = (areas: readonly Area[], main: string): string =>
  tag('conditionalFormatting', { sqref: listOf(areas) }, main);

export const laterBlock = (areas: readonly Area[], later: string): string =>
  `<x14:conditionalFormatting ${LATER_NS} ${LATER_FORMULA_NS}>${later}` +
  `<xm:sqref>${listOf(areas)}</xm:sqref></x14:conditionalFormatting>`;

/** The settings of later versions with `blocks` in them; empty without any. */
export const laterFormats = (blocks: readonly string[]): string =>
  blocks.length === 0
    ? ''
    : `<ext ${LATER_NS} uri="${LATER_FORMATS}"><x14:conditionalFormattings>${blocks.join('')}</x14:conditionalFormattings></ext>`;

/** An id for the `n`th rule of a worksheet; what it says does not matter, only that no other rule has it. */
export function formatId(sheet: number, n: number): string {
  const hex = (value: number, digits: number): string =>
    value.toString(16).toUpperCase().padStart(digits, '0');
  return `{5EF7A1E5-0000-4000-8000-${hex(sheet, 4)}${hex(n, 8)}}`;
}

/**
 * The conditional formats of a worksheet. In the app the last one counts
 * first; in the file the one with the lowest priority does. `index` is the
 * worksheet's place in the file.
 */
export function conditionalFormats(
  rules: readonly CellConditionalFormat[],
  target: FormatTarget,
  index: number,
  lost: (area: Area) => void,
): WrittenFormat {
  const main: string[] = [];
  const later: string[] = [];
  let ids = 0;
  const newId = (): string => formatId(index, (ids += 1));
  for (let i = rules.length - 1; i >= 0; i--) {
    const cf = rules[i];
    const written = writeFormat(cf, rules.length - i, target, newId);
    if (!written) {
      lost(cf);
      continue;
    }
    const areas = formattedAreas(cf);
    if (written.main) main.push(mainBlock(areas, written.main));
    if (written.later) later.push(laterBlock(areas, written.later));
  }
  return { main: main.join(''), later: laterFormats(later) };
}

/** A rule at `priority`, 1 being the first to count, or null when the format does not have it. */
export function writeFormat(
  cf: CellConditionalFormat,
  priority: number,
  target: FormatTarget,
  newId: () => string,
): WrittenFormat | null {
  try {
    return new FormatWriter(cf, priority, target, newId).written();
  } catch (err) {
    if (err instanceof Unwritable) {
      return null;
    }
    throw err;
  }
}

/** A value or a formula of a rule that the format does not allow in one. */
class Unwritable extends Error {}

const LIMIT_TYPES: Readonly<Record<Exclude<LimitType, 'auto'>, string>> = {
  min: 'min',
  max: 'max',
  number: 'num',
  percent: 'percent',
  percentile: 'percentile',
  formula: 'formula',
};

/** The sets of icons that only the settings of later versions have. */
const LATER_SETS: ReadonlySet<IconSetName> = new Set<IconSetName>(['3Stars', '3Triangles', '5Boxes']);

const SIGNS: Readonly<Record<Exclude<Comparison, 'between' | 'notBetween'>, string>> = {
  greaterThan: '>',
  greaterThanOrEqual: '>=',
  lessThan: '<',
  lessThanOrEqual: '<=',
  equal: '=',
  notEqual: '<>',
};

/** What a rule has in either list: its type and other attributes, and its formulas. */
interface StyledParts {
  type: string;
  more?: Record<string, string | number | boolean | undefined>;
  /** The text it looks for, which only the worksheet's own list repeats beside the formula. */
  text?: string;
  formulas?: string[];
  /** The text of the rule comes from a cell, which only the later list says. */
  from?: string;
}

class FormatWriter {
  /** The rule names cells of another worksheet, which only the later list allows. */
  private reaches = false;

  constructor(
    private readonly cf: CellConditionalFormat,
    private readonly priority: number,
    private readonly target: FormatTarget,
    private readonly newId: () => string,
  ) {}

  written(): WrittenFormat {
    const { rule } = this.cf;
    if (isStyled(rule)) {
      return this.styled(rule);
    }
    switch (rule.kind) {
      case 'colorScale':
        return this.colorScale(rule);
      case 'dataBar':
        return this.dataBar(rule);
      case 'iconSet':
        return this.iconSet(rule);
    }
  }

  // ----- Rules with a look -----

  private styled(rule: StyledRule): WrittenFormat {
    const { type, more, text, formulas = [], from } = this.asRule(rule);
    const { priority, target } = this;
    const stopIfTrue = this.cf.stop;
    if (!this.reaches && from === undefined) {
      const dxfId = isEmptyStyle(rule.style) ? undefined : target.differentialIndex(rule.style);
      const inside = formulas.map((formula) => `<formula>${escapeXml(formula)}</formula>`).join('');
      const main = tag('cfRule', { type, dxfId, priority, stopIfTrue, ...more, text }, inside);
      return { main, later: '' };
    }
    const inside = [...formulas, ...(from === undefined ? [] : [from])]
      .map((formula) => `<xm:f>${escapeXml(formula)}</xm:f>`)
      .join('');
    const look = `<x14:dxf>${target.differential(rule.style)}</x14:dxf>`;
    const id = this.newId();
    return {
      main: '',
      later: tag('x14:cfRule', { type, priority, stopIfTrue, ...more, id }, inside + look),
    };
  }

  private asRule(rule: StyledRule): StyledParts {
    const cell = cellLabel(this.cf.top, this.cf.left);
    switch (rule.kind) {
      case 'compare':
        return this.compare(rule, cell);
      case 'text': {
        const [type, operator] = TEXT_TYPES[rule.operator];
        if (isFormula(rule.text)) {
          const from = this.formula(rule.text);
          const value = constantText(rule.text);
          const formulas = [textFormula(rule.operator, cell, from)];
          return { type, more: { operator }, formulas, ...(value === null ? { from } : { text: value }) };
        }
        const formulas = [textFormula(rule.operator, cell, quoted(rule.text))];
        return { type, more: { operator }, text: rule.text, formulas };
      }
      case 'content':
        return { type: CONTENT_TYPES[rule.holds], formulas: [contentFormula(rule.holds, cell)] };
      case 'period':
        return {
          type: 'timePeriod',
          more: { timePeriod: rule.period },
          formulas: [periodFormula(rule.period, cell)],
        };
      case 'repeat':
        return { type: rule.which === 'unique' ? 'uniqueValues' : 'duplicateValues' };
      case 'rank': {
        const { from, count, percent } = rule;
        return { type: 'top10', more: { percent, bottom: from === 'bottom', rank: count } };
      }
      case 'average': {
        const { side, equal, deviations } = rule;
        const aboveAverage = side === 'above' ? undefined : 0;
        return { type: 'aboveAverage', more: { aboveAverage, equalAverage: equal, stdDev: deviations } };
      }
      case 'formula':
        return { type: 'expression', formulas: [this.formula(rule.formula)] };
    }
  }

  private compare({ operator, value1, value2, numbersOnly }: CompareRule, cell: string): StyledParts {
    const formulas = [value1, ...(takesTwo(operator) ? [value2 ?? ''] : [])].map((value) =>
      this.operand(value),
    );
    if (!numbersOnly) {
      return { type: 'cellIs', more: { operator }, formulas };
    }
    // A comparison of the format also takes in text and blank cells.
    const [first, second] = formulas;
    const inBrackets = isFormula(value1) ? `(${first})` : first;
    const condition =
      operator === 'between' || operator === 'notBetween'
        ? this.between(operator, cell, [value1, value2 ?? ''], [first, second])
        : `${cell}${SIGNS[operator]}${inBrackets}`;
    return { type: 'expression', formulas: [`AND(ISNUMBER(${cell}),${condition})`] };
  }

  private between(
    operator: 'between' | 'notBetween',
    cell: string,
    values: readonly [Operand, Operand],
    formulas: readonly [string, string],
  ): string {
    const constants = values.map((value) => operandValue(value));
    const [a, b] = constants.map((value) => (value.type === 'number' ? value.value : NaN));
    // Which of two formulas is the lower one can change.
    const [low, high] = Number.isNaN(a - b)
      ? [`MIN(${formulas.join(',')})`, `MAX(${formulas.join(',')})`]
      : [Math.min(a, b), Math.max(a, b)];
    return operator === 'between' ? `${cell}>=${low},${cell}<=${high}` : `OR(${cell}<${low},${cell}>${high})`;
  }

  // ----- Values and formulas -----

  private operand(operand: Operand): string {
    return isFormula(operand) ? this.formula(operand) : constant(operandValue(operand));
  }

  private formula(formula: string): string {
    const parsed = parseFormula(formula);
    const stored = parsed.ok && isAllowed(parsed.ast) ? this.target.stored(formula) : null;
    if (!parsed.ok || stored === null) {
      throw new Unwritable();
    }
    this.reaches ||= namesOther(parsed.ast, sheetNameKey(this.target.sheet));
    return stored;
  }

  /** The value of a limit. The app works it out once, for the first cell, so that is the one it stays fixed to. */
  private limitValue({ value = '' }: Limit): string {
    return isFormula(value) ? this.formula(fixed(value)) : constant(operandValue(value));
  }

  /** The limits in the worksheet's own list; an end that takes in 0 is only known to the later one. */
  private limits(
    limits: readonly Limit[],
    isEnd: (i: number) => 'min' | 'max',
    list: 'main' | 'later',
  ): string {
    return limits
      .map((limit, i) => {
        const { type } = limit;
        const hasValue = type !== 'min' && type !== 'max' && type !== 'auto';
        const gte = 'above' in limit && limit.above ? 0 : undefined;
        const name = type === 'auto' ? isEnd(i) : LIMIT_TYPES[type];
        if (list === 'main') {
          return tag('cfvo', { type: name, val: hasValue ? this.limitValue(limit) : undefined, gte });
        }
        const later = type === 'auto' ? (isEnd(i) === 'min' ? 'autoMin' : 'autoMax') : name;
        const inside = hasValue ? `<xm:f>${escapeXml(this.limitValue(limit))}</xm:f>` : undefined;
        return tag('x14:cfvo', { type: later, gte }, inside);
      })
      .join('');
  }

  // ----- Scales -----

  /** A rule that is whole in one of the lists. */
  private inOne(type: string, inside: (list: 'main' | 'later') => string, isLater: boolean): WrittenFormat {
    const main = inside('main');
    const { priority } = this;
    return this.reaches || isLater
      ? { main: '', later: tag('x14:cfRule', { type, priority, id: this.newId() }, inside('later')) }
      : { main: tag('cfRule', { type, priority }, main), later: '' };
  }

  private colorScale({ stops }: ColorScaleRule): WrittenFormat {
    const inside = (list: 'main' | 'later'): string => {
      const prefix = list === 'main' ? '' : 'x14:';
      const colors = stops.map(({ color }) => tag(`${prefix}color`, { rgb: argb(color) })).join('');
      return tag(`${prefix}colorScale`, {}, this.limits(stops, () => 'min', list) + colors);
    };
    return this.inOne('colorScale', inside, false);
  }

  private iconSet({ set, limits, reverse, iconOnly, icons }: IconSetRule): WrittenFormat {
    // The first icon has a limit in the file too, which says nothing.
    const all: Limit[] = [{ type: 'percent', value: '0' }, ...limits];
    const inside = (list: 'main' | 'later'): string => {
      const prefix = list === 'main' ? '' : 'x14:';
      const settings = {
        iconSet: set,
        showValue: iconOnly ? 0 : undefined,
        reverse,
        custom: icons ? 1 : undefined,
      };
      const picked = (icons ?? []).map((icon) =>
        tag('x14:cfIcon', { iconSet: icon?.set ?? 'NoIcons', iconId: icon?.index ?? 0 }),
      );
      return tag(`${prefix}iconSet`, settings, this.limits(all, () => 'min', list) + picked.join(''));
    };
    return this.inOne('iconSet', inside, icons !== undefined || LATER_SETS.has(set));
  }

  private dataBar(rule: DataBarRule): WrittenFormat {
    const { min, max, color, shortest = 0, longest = 100, barOnly } = rule;
    const { priority } = this;
    const ends = (list: 'main' | 'later'): string =>
      this.limits([min, max], (i) => (i === 0 ? 'min' : 'max'), list);
    const showValue = barOnly ? 0 : undefined;
    const lengths = { minLength: shortest, maxLength: longest };
    const fill = tag('color', { rgb: argb(color) });
    const own = ends('main');
    if (!this.reaches && isOfFirstKind(rule)) {
      const main = tag('dataBar', { ...lengths, showValue }, own + fill);
      return { main: tag('cfRule', { type: 'dataBar', priority }, main), later: '' };
    }
    const id = this.newId();
    const { reaches } = this;
    const paint = (name: string, hex: string | undefined): string =>
      hex === undefined ? '' : tag(`x14:${name}`, { rgb: argb(hex) });
    const { border, negativeColor, negativeBorder, axis, axisColor = '#000000' } = rule;
    const bar = tag(
      'x14:dataBar',
      {
        ...lengths,
        showValue,
        border: border === undefined ? undefined : 1,
        gradient: rule.gradient ? undefined : 0,
        direction: rule.fromRight ? 'rightToLeft' : undefined,
        negativeBarColorSameAsPositive: negativeColor === undefined ? 1 : undefined,
        negativeBarBorderColorSameAsPositive:
          border !== undefined && negativeBorder !== undefined ? 0 : undefined,
        axisPosition: axis,
      },
      ends('later') +
        paint('fillColor', reaches ? color : undefined) +
        paint('borderColor', border) +
        paint('negativeFillColor', negativeColor) +
        paint('negativeBorderColor', border === undefined ? undefined : negativeBorder) +
        paint('axisColor', axis === 'none' ? undefined : axisColor),
    );
    if (reaches) {
      return { main: '', later: tag('x14:cfRule', { type: 'dataBar', priority, id }, bar) };
    }
    const tie = `<extLst><ext ${LATER_NS} uri="${LATER_ID}"><x14:id>${id}</x14:id></ext></extLst>`;
    const main = tag('dataBar', { showValue }, own + fill) + tie;
    return {
      main: tag('cfRule', { type: 'dataBar', priority }, main),
      later: tag('x14:cfRule', { type: 'dataBar', id }, bar),
    };
  }
}

/** Whether a data bar is one that the first versions with them had. */
const isOfFirstKind = (rule: DataBarRule): boolean =>
  rule.axis === 'none' &&
  rule.gradient === true &&
  rule.min.type !== 'auto' &&
  rule.max.type !== 'auto' &&
  !rule.fromRight &&
  [rule.border, rule.negativeColor].every((color) => color === undefined);

/** The text a formula of nothing but a text stands for (`="5"`), or null. */
function constantText(formula: string): string | null {
  const parsed = parseFormula(formula);
  return parsed.ok && parsed.ast.kind === 'string' ? parsed.ast.value : null;
}

/** Text as a formula writes it. */
function quoted(text: string): string {
  if (text.length > MAX_LITERAL_LENGTH) {
    throw new Unwritable();
  }
  return `"${text.replace(/"/g, '""')}"`;
}

function constant(value: FormulaValue): string {
  switch (value.type) {
    case 'number':
      return String(value.value).toUpperCase();
    case 'boolean':
      return value.value ? 'TRUE' : 'FALSE';
    case 'string':
      return quoted(value.value);
    default:
      throw new Unwritable();
  }
}

/** What applications refuse in the formula of a rule, though they allow it in a cell. */
const REFUSED: ReadonlySet<AstNode['kind']> = new Set<AstNode['kind']>([
  ...(['array', 'union', 'intersection', 'spill', 'sheets'] as const),
]);
const isAllowed = (ast: AstNode): boolean => !REFUSED.has(ast.kind) && partsOf(ast).every(isAllowed);

/** Whether a formula names cells of another worksheet than the one with the name `key`. */
const namesOther = (ast: AstNode, key: string): boolean =>
  ('sheet' in ast && ast.sheet !== undefined && sheetNameKey(ast.sheet) !== key) ||
  partsOf(ast).some((part) => namesOther(part, key));

/** `formula` with every reference fixed to its cells by `$`. */
function fixed(formula: string): string {
  const tokens = tokenize(formula);
  let out = '';
  let at = 0;
  tokens.forEach((token, i) => {
    const before = tokens[i - 1]?.type;
    const after = tokens[i + 1]?.type;
    const inSpan = before === 'colon' || after === 'colon';
    const isWord = token.type === 'ident' && after !== 'bang' && after !== 'lparen';
    const cell = isWord ? parseRefEx(token.text) : null;
    const column = isWord && !cell && inSpan ? parseWholeColumnEx(token.text) : null;
    const isRow = token.type === 'number' && inSpan;
    if (cell || column || isRow) {
      const now = cell
        ? refLabel(cell.row, cell.col, true, true)
        : `$${token.text.replace(/^\$/, '').toUpperCase()}`;
      out += formula.slice(at, token.start) + now;
      at = token.end;
    }
  });
  return out + formula.slice(at);
}

/** Names of the two lists that never take the prefix a worksheet has for its own. */
const OWN_NAMES = /<(\/?)(?!\/|x14:|xm:)/g;
/** What {@link writeFormat} gives, for a file whose elements have the prefix `prefix`. */
export const withPrefix = (xml: string, prefix: string): string =>
  prefix === '' ? xml : xml.replace(OWN_NAMES, `<$1${prefix}`);
