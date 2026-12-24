// SPDX-License-Identifier: MIT
/**
 * Changes to the data validation and the conditional formats of a worksheet
 * in its `.xlsx` file. A rule the user did not touch keeps what the file says
 * of it, which can be more than the app knows (a message, a list in cells), a
 * rule that is gone is taken out, and a new one is written as in a new file
 * (`src/core/interchange/xlsx/write/rules.ts`). Rules the app has nothing like stay.
 */
import type { CellConditionalFormat, ConditionalFormatRule } from '../../../workbook/conditional-format';
import type { CellValidation } from '../../../workbook/data-validation';
import type { Worksheet } from '../../../workbook/worksheet';
import { type Area, areasEqual, isPartOnSheet, overlaps, readAreas } from '../area';
import type { FormulaScope } from '../read/formula';
import { shiftStoredFormula } from '../formula-shift';
import {
  attrOf,
  innerText,
  listOf,
  mapElements,
  mapExtensions,
  mapList,
  mapTags,
  onTag,
  withText,
} from '../move/xml';
import { prefixed, putTogether, takeApart, withAttr } from '../raw-xml';
import { type ReadRule, readCfRule } from '../read/rules';
import { cfRule, dataValidation, outside, ownAreas, type RuleStyles, validatedArea } from '../write/rules';
import type { SheetTail } from '../sheet/tail';
import type { StyleSheet } from '../read/styles';
import { numAttr, parseXml } from '../xml';

/** Whether `rule` is what the app has made of a rule of the file for `area`. */
const isFor = (area: Area, rule: Area, { rowCount, columnCount }: Worksheet): boolean =>
  isPartOnSheet(rule, area, rowCount, columnCount);

const within = (area: Area, outer: Area): boolean =>
  area.top >= outer.top &&
  area.bottom <= outer.bottom &&
  area.left >= outer.left &&
  area.right <= outer.right;

/** For each of `now` the place of the same rule in `before`, or -1 for a new one. */
function sameAs<T>(before: readonly T[], now: readonly T[]): number[] {
  const keys: Array<string | null> = before.map((rule) => JSON.stringify(rule));
  return now.map((rule) => {
    const at = keys.indexOf(JSON.stringify(rule));
    if (at >= 0) keys[at] = null;
    return at;
  });
}

/**
 * The element `xml` for the cells in `after`, which it names in `sqref`: an
 * attribute, or among the later settings an element. Its formulas, in the
 * elements `names` or there in `f`, are the ones for the first of its cells.
 */
function withAreas(
  xml: string,
  before: readonly Area[],
  after: readonly Area[],
  names: readonly string[],
): string {
  const isLater = attrOf(xml, 'sqref') === null;
  const [down, right] = [after[0].top - before[0].top, after[0].left - before[0].left];
  const shifted = (own: string): string => withText(own, shiftStoredFormula(innerText(own), down, right));
  const text = listOf(after);
  const placed = isLater
    ? mapElements(xml, new Map([['sqref', (own) => withText(own, text)]]))
    : onTag(xml, (open) => withAttr(open, 'sqref', text));
  return down === 0 && right === 0
    ? placed
    : mapElements(placed, new Map((isLater ? ['f'] : names).map((name) => [name, shifted])));
}

// ----- Data validation -----

const KINDS: Readonly<Record<string, CellValidation['rule']['kind']>> = {
  list: 'list',
  whole: 'number',
  decimal: 'number',
  textLength: 'textLength',
  date: 'date',
};

/** The cells the validation `xml` is for. */
const areasOf = (xml: string): Area[] =>
  readAreas(
    attrOf(xml, 'sqref') ?? innerText(takeApart(xml).children.find(({ name }) => name === 'sqref')?.xml),
  );

/**
 * Have the worksheet part that ends in `tail` hold the validations of
 * `sheet`. `before` are those of the file, as the app has them, and `lost` is
 * told of the ones the format does not have.
 */
export function patchValidations(
  tail: SheetTail,
  prefix: string,
  before: readonly CellValidation[],
  sheet: Worksheet,
  lost: (area: Area) => void,
): void {
  const now = sheet.validations;
  const places = sameAs(before, now);
  /** The rule of the app, by its place in `before`, that a rule of the file for `area` is. */
  const known = (area: Area, kind: string | undefined): number => {
    const last = (test: (rule: CellValidation) => boolean): number =>
      before.reduce((at, rule, i) => (rule.rule.kind === kind && test(rule) ? i : at), -1);
    const tests: Array<(rule: CellValidation) => boolean> = [
      (rule) => areasEqual(area, rule),
      (rule) => isFor(area, rule, sheet),
      // One saved before may have left cells to a later rule.
      (rule) => within(area, validatedArea(rule)),
    ];
    return tests.reduce((at, test) => (at < 0 ? last(test) : at), -1);
  };
  const main = tail.all('dataValidations');
  const extensions = tail.all('extLst');
  /** The lists of rules with each rule as `rewrite` gives it back, null for one that is gone. */
  const visit = (
    rewrite: (xml: string) => string | null,
  ): Record<'lists' | 'later', Array<string | null>> => {
    const inList = (own: string): string | null => mapList(own, 'dataValidation', rewrite);
    return {
      lists: main.map(inList),
      later: extensions.map((own) => mapExtensions(own, new Map([['dataValidations', inList]]))),
    };
  };
  const found: string[] = [];
  visit((xml) => {
    found.push(xml);
    return xml;
  });
  const whole = now.map(validatedArea);
  const rules = found.map((xml) => {
    const areas = areasOf(xml);
    const kind = KINDS[attrOf(xml, 'type') ?? 'none'];
    return { xml, areas, from: areas.map((area) => known(area, kind)) };
  });
  // A rule for whole columns goes on past the worksheet of the app.
  for (const { areas, from } of rules) {
    areas.forEach((area, i) => {
      const at = places.indexOf(from[i]);
      if (from[i] >= 0 && at >= 0 && isFor(area, before[from[i]], sheet)) whole[at] = area;
    });
  }
  const own = ownAreas(whole);
  const seen = new Set<number>();
  const results = rules.map(({ xml, areas, from }) => {
    const left = areas.flatMap((area, i) => {
      if (from[i] < 0) {
        return whole.reduce(outside, [area]);
      }
      const at = places.indexOf(from[i]);
      return at < 0 || seen.has(at) ? [] : (seen.add(at), own[at]);
    });
    return left.length === 0
      ? null
      : listOf(left) === listOf(areas)
        ? xml
        : withAreas(xml, areas, left, ['formula1', 'formula2']);
  });
  const made = now.flatMap((rule, i) => {
    const xml = seen.has(i) || own[i].length === 0 ? '' : dataValidation(rule, own[i]);
    if (xml === null) {
      lost(rule);
    }
    return xml ? [prefixed(xml, prefix)] : [];
  });
  const next = results.values();
  const { lists, later } = visit(() => next.next().value ?? null);
  tail.set('extLst', later.filter(isLeft));
  if (made.length === 0) {
    tail.set('dataValidations', lists.filter(isLeft));
    return;
  }
  const { tag: open } = takeApart(main[0] ?? `<${prefix}dataValidations/>`);
  const { children } = lists[0] ? takeApart(lists[0]) : { children: [] };
  const all = [...children, ...made.map((xml) => ({ name: 'dataValidation', xml }))];
  tail.set('dataValidations', [putTogether({ tag: withAttr(open, 'count', all.length), children: all })]);
}

const isLeft = (xml: string | null): xml is string => xml !== null;

// ----- Conditional formats -----

/** A rule of the file, or a new one. */
interface FileRule {
  xml: string;
  /** Its place among the blocks of rules for the same cells, -1 for a new one or one among the later settings. */
  block: number;
  areas: readonly Area[];
  /** 1 is the first to count. */
  priority: number;
  changed?: true;
}

/** What {@link patchConditionalFormats} needs to know of the file. */
export interface FormatsContext {
  prefix: string;
  scope: FormulaScope;
  /** The looks the file has, and where those of new rules go; null when they cannot be added. */
  read: StyleSheet;
  styles: RuleStyles | null;
  sheetByName(name: string): Worksheet | null;
}

/**
 * Have the worksheet part that ends in `tail` hold the conditional formats
 * of `sheet`. `before` are those of the file, as the app has them: the last
 * one in the file's order of priority comes first. `lost` is told of the ones
 * that cannot be written. Returns the new priority of each one that changes.
 */
export function patchConditionalFormats(
  tail: SheetTail,
  before: readonly CellConditionalFormat[],
  sheet: Worksheet,
  ctx: FormatsContext,
  lost: (area: Area) => void,
): ReadonlyMap<number, number> {
  const now = sheet.conditionalFormats;
  const places = sameAs(before, now);
  const blocks = tail.all('conditionalFormatting');
  const rules = blocks.flatMap((xml, block): FileRule[] => {
    const { tag: open, children } = takeApart(xml);
    const areas = readAreas(attrOf(open, 'sqref') ?? '');
    return children
      .filter(({ name }) => name === 'cfRule')
      .map(({ xml }) => ({ xml, block, areas, priority: priorityOf(xml) }));
  });
  /** The rule of the file for each of `now`, which may be one rule for several ranges. */
  const kept = new Map<number, FileRule>();
  const found = new Map(readAs(rules, before, sheet, ctx));
  before.forEach((cf, at) => {
    // One that is gone in the app but cannot be told among the file's is still there.
    if (!found.has(at) && !places.includes(at) && cfRule(cf, 1, NO_STYLES) !== null) lost(cf);
  });
  for (const [at, { rule, area }] of found) {
    const i = places.indexOf(at);
    if (i >= 0) {
      kept.set(i, rule);
    } else {
      rule.areas = rule.areas.filter((own) => own !== area);
      rule.changed = true;
    }
  }
  const order: FileRule[] = rules.filter(({ areas }) => areas.length > 0);
  for (const list of tail.all('extLst')) {
    mapTags(list, (name, open) => {
      const priority = name === 'cfRule' ? numAttr(attrOf(open, 'priority')) : null;
      if (priority !== null) order.push({ xml: '', block: -1, areas: [], priority });
      return open;
    });
  }
  order.sort((a, b) => a.priority - b.priority);
  const made: FileRule[] = [];
  let above: FileRule | undefined;
  for (let i = now.length - 1; i >= 0; i--) {
    const known = kept.get(i);
    const covered = now.slice(0, i).some((lower) => overlaps(lower, now[i]));
    // Its priority is known only once every rule has its place.
    const xml = known || !ctx.styles ? null : cfRule(now[i], 0, ctx.styles, covered);
    if (known) {
      above = known;
    } else if (xml === null) {
      lost(now[i]);
    } else {
      const rule = { xml: prefixed(xml, ctx.prefix), block: -1, areas: [now[i]], priority: 0 };
      order.splice(above ? order.indexOf(above) + 1 : 0, 0, rule);
      made.push(rule);
      above = rule;
    }
  }
  const moved = new Map<number, number>();
  if (made.length > 0) {
    let last = 0;
    for (const rule of order) {
      last = Math.max(last + 1, rule.priority);
      if (rule.priority !== last) {
        if (!made.includes(rule)) moved.set(rule.priority, last);
        rule.xml = rule.xml && onTag(rule.xml, (open) => withAttr(open, 'priority', last));
        rule.priority = last;
        rule.changed = true;
      }
    }
  }
  if (moved.size > 0) {
    tail.set(
      'extLst',
      tail.all('extLst').map((xml) => withPriorities(xml, 'cfRule', moved)),
    );
  }
  const inBlocks: FileRule[][] = blocks.map(() => []);
  rules.forEach((rule) => inBlocks[rule.block].push(rule));
  tail.set('conditionalFormatting', [
    ...blocks.flatMap((block, i) => blockWith(block, inBlocks[i])),
    ...made.map(({ xml, areas }) =>
      putTogether({
        tag: `<${ctx.prefix}conditionalFormatting sqref="${listOf(areas)}">`,
        children: [{ name: 'cfRule', xml }],
      }),
    ),
  ]);
  return moved;
}

/** `xml` with the priorities that its elements `element` name as `moved` has them. */
export const withPriorities = (xml: string, element: string, moved: ReadonlyMap<number, number>): string =>
  mapTags(xml, (name, open) => {
    const now = name === element ? moved.get(numAttr(attrOf(open, 'priority')) ?? 0) : undefined;
    return now === undefined ? open : withAttr(open, 'priority', now);
  });

const priorityOf = (xml: string): number => numAttr(attrOf(xml, 'priority')) ?? 0;

/** For a rule that is only written to be looked at. */
const NO_STYLES: RuleStyles = { differentialIndex: () => 0 };

/** `value` as text that does not depend on the order of its fields or the case of its colors. */
const textOf = (value: object): string =>
  JSON.stringify(value, (_, own: unknown) =>
    own !== null && typeof own === 'object'
      ? Object.fromEntries(Object.entries(own).sort(([a], [b]) => (a < b ? -1 : 1)))
      : typeof own === 'string' && own.startsWith('#')
        ? own.toLowerCase()
        : own,
  );

/** Which of `rules`, and for which of its ranges, each of `before` was read from, as far as one is found. */
function readAs(
  rules: readonly FileRule[],
  before: readonly CellConditionalFormat[],
  sheet: Worksheet,
  { scope, read, sheetByName }: FormatsContext,
): Array<[at: number, from: { rule: FileRule; area: Area }]> {
  // A limit in a cell may be another one by now: such a rule is told by its looks.
  const cells = { sheetByName, evaluateInSheet: () => ({ type: 'number' as const, value: 0 }) };
  const all = rules.flatMap((rule) => {
    const node = parseXml(rule.xml);
    const made =
      node && rule.areas.length > 0 ? readCfRule(node, rule.areas[0], { cells, scope, styles: read }) : null;
    return made ? rule.areas.map((area) => ({ rule, area, made })) : [];
  });
  all.sort((a, b) => b.rule.priority - a.rule.priority);
  const isLike = ({ rule, fixed }: ReadRule, own: ConditionalFormatRule): boolean =>
    textOf(rule) === textOf(own) ||
    (fixed === true &&
      rule.kind === 'cellValue' &&
      own.kind === rule.kind &&
      textOf(rule.style) === textOf(own.style));
  /** `cf` in the words it is read in after it was written (`05` is 5). */
  const asWritten = (cf: CellConditionalFormat): ConditionalFormatRule => {
    const node = parseXml(cfRule(cf, 1, NO_STYLES) ?? '');
    const style = 'style' in cf.rule ? cf.rule.style : {};
    const styles = { ...read, differential: [{ style, exact: true }] };
    return (node && readCfRule(node, cf, { cells, scope, styles })?.rule) ?? cf.rule;
  };
  let from = 0;
  return before.flatMap((cf, at) => {
    const own = asWritten(cf);
    const i = all.findIndex(({ area, made }, k) => k >= from && isFor(area, cf, sheet) && isLike(made, own));
    from = i < 0 ? from : i + 1;
    return i < 0 ? [] : [[at, all[i]] satisfies [number, unknown]];
  });
}

/** The block `xml` of the file with the rules left in it, one block for each list of ranges they have. */
function blockWith(xml: string, rules: readonly FileRule[]): string[] {
  if (!rules.some(({ changed }) => changed)) {
    return [xml];
  }
  const { tag: open, children } = takeApart(xml);
  const before = readAreas(attrOf(open, 'sqref') ?? '');
  const others = children.filter(({ name }) => name !== 'cfRule');
  const groups = new Map<string, FileRule[]>();
  for (const rule of rules.filter(({ areas }) => areas.length > 0)) {
    const key = listOf(rule.areas);
    groups.set(key, [...(groups.get(key) ?? []), rule]);
  }
  return [...groups.values()].map((group, i) => {
    const own = group.map((rule) => ({ name: 'cfRule', xml: rule.xml }));
    const block = putTogether({ tag: open, children: i === 0 ? [...own, ...others] : own });
    const { areas } = group[0];
    return areas.length === before.length ? block : withAreas(block, before, areas, ['formula']);
  });
}
