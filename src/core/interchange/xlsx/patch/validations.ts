// SPDX-License-Identifier: MIT
/**
 * Changes to the data validation of a worksheet in its `.xlsx` file. A rule
 * the user did not touch keeps what the file says of it, which can be more
 * than the app knows, a rule that is gone is taken out, and a new one is
 * written as in a new file (`src/core/interchange/xlsx/write/validations.ts`).
 * Rules the app has nothing like stay.
 */
import { areasOf, outside, samePlaces } from '../../../workbook/rules/area';
import { type CellValidation, validationPlaces } from '../../../workbook/validation/rule';
import type { Worksheet } from '../../../workbook/worksheet';
import { type Area, boxAround, overlaps } from '../area';
import { daysOn } from '../days-1904';
import { shiftStoredFormula } from '../formula-shift';
import { attrOf, innerText, listOf, mapElements, mapExtensions, mapList, onTag, withText } from '../move/xml';
import { prefixed, putTogether, takeApart, withAttr } from '../raw-xml';
import { readValidation, validatedAreas, type ValidationSource } from '../read/validations';
import { areSameCells, sameAs, textOf } from '../rules/match';
import { areasInFile, type FormulaTarget } from '../rules/write';
import type { SheetTail } from '../sheet/tail';
import { dataValidation, ownAreas } from '../write/validations';
import { parseXml } from '../xml';

/** What {@link patchValidations} needs to know of the file. */
export interface ValidationsContext {
  prefix: string;
  /** What the rules of the file are read by. */
  source: ValidationSource;
  /** A formula as the file stores it, or null. */
  stored: FormulaTarget['stored'];
}

/** A rule of the file. */
interface FileRule {
  xml: string;
  areas: Area[];
  /** What the app makes of it; null when it has nothing like it. */
  own: CellValidation | null;
}

const within = (area: Area, outer: Area): boolean =>
  area.top >= outer.top &&
  area.bottom <= outer.bottom &&
  area.left >= outer.left &&
  area.right <= outer.right;

/**
 * The element `xml` for the cells in `after`, which it names in `sqref`: an
 * attribute, or among the settings of later versions an element. Its
 * formulas, in `formula1` and `formula2` or there in `f`, are the ones for
 * the first cell of the range around all of its ranges.
 */
function withAreas(xml: string, before: readonly Area[], after: readonly Area[]): string {
  const isLater = attrOf(xml, 'sqref') === null;
  const [was, now] = [boxAround(before), boxAround(after)];
  const [down, right] = [now.top - was.top, now.left - was.left];
  const shifted = (own: string): string => withText(own, shiftStoredFormula(innerText(own), down, right));
  const text = listOf(after);
  const placed = isLater
    ? mapElements(xml, new Map([['sqref', (own) => withText(own, text)]]))
    : onTag(xml, (open) => withAttr(open, 'sqref', text));
  return down === 0 && right === 0
    ? placed
    : mapElements(
        placed,
        new Map((isLater ? ['f'] : ['formula1', 'formula2']).map((name) => [name, shifted])),
      );
}

const words = ({ rule, required, reaction, error, prompt, hidesList }: CellValidation): string =>
  textOf([rule, required, reaction, error, prompt, hidesList]);

/** Whether two rules say the same when each is written for the cells of `known`. */
const saysSame = (own: CellValidation, known: CellValidation): boolean =>
  words(validationPlaces.onAreas(own, areasOf(known)) ?? own) === words(known);

/**
 * For each of `now` the place of the same rule in `before`, or -1 for a new
 * one. A rule that left some of its cells to another, or to none, is the same.
 */
function placesBefore(before: readonly CellValidation[], now: readonly CellValidation[]): readonly number[] {
  const places = [...sameAs(before, now)];
  const open = [...before.keys()].filter((at) => !places.includes(at));
  return places.map((place, i) => {
    if (place >= 0 || open.length === 0) {
      return place;
    }
    const isPart = (at: number): boolean =>
      areasOf(now[i]).every((area) => areasOf(before[at]).some((outer) => within(area, outer))) &&
      saysSame(before[at], now[i]);
    const found = open.findIndex(isPart);
    return found < 0 ? -1 : open.splice(found, 1)[0];
  });
}

/** The place in `before` that each of `rules` has there, or -1 for one the app does not have. */
function placesOf(rules: readonly FileRule[], before: readonly CellValidation[], sheet: Worksheet): number[] {
  const places = rules.map(() => -1);
  /** The places not found yet. A file can have many more rules than the app keeps. */
  const open = new Set(before.keys());
  const isSameKind = (own: CellValidation, known: CellValidation): boolean =>
    own.rule.kind === known.rule.kind;
  const isThere = ({ areas }: FileRule, known: CellValidation): boolean =>
    areSameCells(areasOf(known), areas, sheet);
  // One that was saved before may have left cells to a later rule.
  const isPart = ({ areas }: FileRule, known: CellValidation): boolean => {
    const whole = areasInFile(known);
    return areas.every((area) => whole.some((outer) => within(area, outer)));
  };
  for (const isAt of [isThere, isPart]) {
    // One whose words are others, such as a reference to cells that are gone, is told by its kind.
    for (const isLike of [saysSame, isSameKind]) {
      rules.forEach((rule, i) => {
        const { own } = rule;
        for (const at of own && places[i] < 0 ? open : []) {
          if (isAt(rule, before[at]) && isLike(own!, before[at])) {
            places[i] = at;
            open.delete(at);
            break;
          }
        }
      });
    }
  }
  return places;
}

/**
 * Have the worksheet part that ends in `tail` hold the validations of
 * `sheet`. `before` are those of the file, as the app has them, and `lost` is
 * told of the ones that cannot be written.
 */
export function patchValidations(
  tail: SheetTail,
  before: readonly CellValidation[],
  sheet: Worksheet,
  { prefix, source, stored }: ValidationsContext,
  lost: (area: Area) => void,
): void {
  const now = sheet.validations;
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
  const rules: FileRule[] = [];
  visit((xml) => {
    const node = parseXml(xml);
    const areas = node ? validatedAreas(node) : [];
    rules.push({ xml, areas, own: (node && readValidation(node, areas, sheet, source)?.own) ?? null });
    return xml;
  });
  const places = placesBefore(before, now);
  /** For each rule of the file its place in `now`: -1 when it is gone, null when the app does not have it. */
  const known = placesOf(rules, before, sheet);
  const placesNow = known.map((at) => (at < 0 ? null : places.indexOf(at)));
  const whole: Array<readonly Area[]> = now.map(areasInFile);
  // What a rule is for beyond the worksheet of the app stays.
  placesNow.forEach((at, i) => {
    const isWhole = at !== null && at >= 0 && samePlaces(now[at], before[known[i]]);
    if (isWhole && areSameCells(areasOf(now[at]), rules[i].areas, sheet)) {
      whole[at] = rules[i].areas;
    }
  });
  const own = ownAreas(whole);
  const taken = whole.flat();
  const around = taken.length === 0 ? null : boxAround(taken);
  /** What the rules of the app leave of the cells of one it does not have. */
  const leftOf = (areas: Area[]): Area[] =>
    around && areas.some((area) => overlaps(area, around))
      ? taken.filter((area) => areas.some((other) => overlaps(area, other))).reduce(outside, areas)
      : areas;
  const results = rules.map(({ xml, areas }, i) => {
    const at = placesNow[i];
    const left = at === null ? leftOf(areas) : at < 0 ? [] : own[at];
    return left.length === 0 ? null : listOf(left) === listOf(areas) ? xml : withAreas(xml, areas, left);
  });
  const target = { stored, sheet: sheet.name, daysIn: source.date1904 ? daysOn(sheet) : undefined };
  const inFile = ownAreas(before.map(areasInFile));
  before.forEach((rule, at) => {
    const isGone = !places.includes(at) && !known.includes(at) && inFile[at].length > 0;
    if (isGone && dataValidation(rule, inFile[at], target) !== null) {
      lost(rule); // gone in the app, but still in the file, where it cannot be told from others
    }
  });
  const made = now.flatMap((rule, i) => {
    const xml = placesNow.includes(i) || own[i].length === 0 ? '' : dataValidation(rule, own[i], target);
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
