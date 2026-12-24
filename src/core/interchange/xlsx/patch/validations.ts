// SPDX-License-Identifier: MIT
/**
 * Changes to the data validation of a worksheet in its `.xlsx` file. A rule
 * the user did not touch keeps what the file says of it, which can be more
 * than the app knows (a message, a list in cells), a rule that is gone is
 * taken out, and a new one is written as in a new file
 * (`src/core/interchange/xlsx/write/validations.ts`). Rules the app has nothing like stay.
 */
import type { CellValidation } from '../../../workbook/data-validation';
import type { Worksheet } from '../../../workbook/worksheet';
import { type Area, areasEqual, isPartOnSheet, readAreas } from '../area';
import { shiftStoredFormula } from '../formula-shift';
import { attrOf, innerText, listOf, mapElements, mapExtensions, mapList, onTag, withText } from '../move/xml';
import { prefixed, putTogether, takeApart, withAttr } from '../raw-xml';
import { dataValidation, outside, ownAreas, validatedArea } from '../write/validations';
import type { SheetTail } from '../sheet/tail';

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
