// SPDX-License-Identifier: MIT
/**
 * What the parts that name cells have in common once rows, columns and
 * worksheets changed places (`axis-steps.ts`): lists of ranges, and formulas
 * inside elements and attributes. Whatever else an element says stays as the
 * file has it, and one that is about cells that are gone is taken out.
 */
import { type Area, areaLabel, readArea, readAreas } from '../area';
import { areaAfter, type SheetSteps } from '../axis-steps';
import type { FormulaMover } from '../file-refs';
import { putTogether, takeApart, withAttr } from '../raw-xml';
import { escapeXml, XmlScanner } from '../xml';

/** What an element is to follow: the changes of the worksheet it belongs to, and of all that formulas name. */
export interface Moves {
  readonly steps: SheetSteps;
  /** The name formulas of the file have for the worksheet. */
  readonly home: string;
  readonly formulas: FormulaMover;
}

/** An element's text after the change, or null when it goes. */
export type Rewrite = (xml: string, moves: Moves) => string | null;

export function attrOf(tag: string, name: string): string | null {
  const scan = new XmlScanner(tag);
  return scan.next() ? scan.attr(name) : null;
}

/** The text in an element that has no other elements in it. */
export function innerText(xml: string | undefined): string {
  const scan = new XmlScanner(xml ?? '');
  if (!scan.next() || scan.empty) {
    return '';
  }
  scan.next();
  return scan.text();
}

/** The text of what `path` leads to inside `xml`, empty when there is none. Nothing after it is read. */
export function textIn(xml: string, ...path: readonly string[]): string {
  const scan = new XmlScanner(xml);
  scan.next();
  for (const name of path) {
    if (scan.empty) {
      return '';
    }
    while (scan.next() && !scan.closing && scan.name !== name) {
      scan.skipElement();
    }
    if (scan.closing || scan.name !== name) {
      return '';
    }
  }
  return innerText(xml.slice(scan.from));
}

/** An element with `text` in place of what is in it. */
export function withText(xml: string, text: string): string {
  const { tag } = takeApart(xml);
  return `${tag}${escapeXml(text)}</${/^<([^\s/>]+)/.exec(tag)![1]}>`;
}

/** An element with its start tag as `change` gives it back, or null when it is to go. */
export function onTag<T extends string | null>(xml: string, change: (tag: string) => T): string | T {
  const scan = new XmlScanner(xml);
  scan.next();
  const tag = change(xml.slice(0, scan.to));
  return tag === null ? tag : tag + xml.slice(scan.to);
}

/** `xml` with every start tag as `change` gives it back. */
export function mapTags(xml: string, change: (name: string, tag: string) => string): string {
  const scan = new XmlScanner(xml);
  let out = '';
  let at = 0;
  while (scan.next()) {
    if (scan.closing) {
      continue;
    }
    const tag = xml.slice(scan.from, scan.to);
    const now = change(scan.name, tag);
    if (now !== tag) {
      out += xml.slice(at, scan.from) + now;
      at = scan.to;
    }
  }
  return out + xml.slice(at);
}

/** `xml` with every outermost element that `rewrites` has a function for as that gives it back, or without it. */
export function mapElements(
  xml: string,
  rewrites: ReadonlyMap<string, (xml: string) => string | null>,
): string {
  const scan = new XmlScanner(xml);
  let out = '';
  let at = 0;
  while (scan.next()) {
    const rewrite = scan.closing ? undefined : rewrites.get(scan.name);
    if (!rewrite) {
      continue;
    }
    const { from } = scan;
    scan.skipElement();
    const element = xml.slice(from, scan.to);
    const now = rewrite(element);
    if (now !== element) {
      out += xml.slice(at, from) + (now ?? '');
      at = scan.to;
    }
  }
  return out + xml.slice(at);
}

/** An element with the children `change` gives for each of its own, null for none. */
export function mapChildren(xml: string, change: (name: string, xml: string) => string | null): string {
  const { tag, children } = takeApart(xml);
  const kept = children.flatMap(({ name, xml: own }) => {
    const now = change(name, own);
    return now === null ? [] : [{ name, xml: now }];
  });
  const same = kept.length === children.length && kept.every((now, i) => now.xml === children[i].xml);
  return same ? xml : putTogether({ tag, children: kept });
}

// ----- Ranges -----

export const listOf = (areas: readonly Area[]): string => areas.map(areaLabel).join(' ');

const areasAfter = (steps: SheetSteps, text: string): Area[] =>
  readAreas(text).flatMap((area) => areaAfter(steps, area) ?? []);

/** A list of ranges after the change: as it is when it stays the same, null when nothing is left of it. */
export function rangesAfter(steps: SheetSteps, text: string): string | null {
  const before = readAreas(text);
  const after = areasAfter(steps, text);
  return listOf(after) === listOf(before) ? text : after.length === 0 ? null : listOf(after);
}

/** `tag` with the ranges in its attribute `name` after the change, or null when none is left of them. */
export function withRanges(tag: string, name: string, steps: SheetSteps): string | null {
  const text = attrOf(tag, name);
  const now = text === null ? null : rangesAfter(steps, text);
  return text === now ? tag : now === null ? null : withAttr(tag, name, now);
}

/** An element about the ranges in its attribute `name`. */
export const about =
  (name: string): Rewrite =>
  (xml, { steps }) =>
    onTag(xml, (tag) => withRanges(tag, name, steps));

/** An element about the ranges in an element `name` inside it. */
export const aboutInside =
  (name: string): Rewrite =>
  (xml, { steps }) => {
    const place = takeApart(xml).children.find((child) => child.name === name);
    const text = innerText(place?.xml);
    const now = rangesAfter(steps, text);
    if (now === text || !place) {
      return xml;
    }
    return now === null ? null : mapElements(xml, new Map([[name, (own) => withText(own, now)]]));
  };

/** A list whose entries go when `entry` gives null for them, and which goes with the last of them. */
export const list =
  (child: string, entry: Rewrite): Rewrite =>
  (xml, moves) =>
    mapList(xml, child, (own) => entry(own, moves));

/** The same for the entries named `child` of the list `xml`. */
export function mapList(xml: string, child: string, entry: (xml: string) => string | null): string | null {
  const now = mapChildren(xml, (name, own) => (name === child ? entry(own) : own));
  if (now === xml) {
    return xml;
  }
  const { tag, children } = takeApart(now);
  const left = children.filter(({ name }) => name === child).length;
  const counted = attrOf(tag, 'count') === null ? tag : withAttr(tag, 'count', left);
  return left === 0 ? null : putTogether({ tag: counted, children });
}

/** An `<extLst>` with the settings in it that `rewrites` has a function for as that gives them back. */
export function mapExtensions(
  xml: string,
  rewrites: ReadonlyMap<string, (xml: string) => string | null>,
): string | null {
  const now = mapChildren(xml, (_, ext) => {
    const changed = mapElements(ext, rewrites);
    return changed !== ext && takeApart(changed).children.length === 0 ? null : changed;
  });
  return takeApart(now).children.length === 0 ? null : now;
}

// ----- Formulas -----

/**
 * How far the cell a formula is followed for is from the one it was written
 * for, by their places in the file, and how far above and left of it the cell
 * is that it is written for now, by their places after the change.
 */
export type Shift = readonly [down: number, right: number, up: number, left: number];

const LOST = '#REF!';

/**
 * A formula after the change; `at` is the cell of the file it is written for,
 * where that says something. The first of `shifts` counts, and the others only
 * where what the formula names for that cell is gone.
 */
export function movedFormula(
  text: string,
  { formulas, home }: Moves,
  shifts: readonly Shift[] = [[0, 0, 0, 0]],
  at: readonly [row: number, col: number] = [-1, -1],
): string {
  const formula = formulas.read(text, home, ...at);
  const [own, ...others] = shifts;
  const now = formulas.move(formula, home, ...own);
  if (others.length === 0 || !now.includes(LOST) || text.includes(LOST)) {
    return now;
  }
  for (const shift of others) {
    const other = formulas.move(formula, home, ...shift);
    if (!other.includes(LOST)) {
      return other;
    }
  }
  return now;
}

/** The formulas in the elements of `xml` with one of these names after the change. */
export function formulasIn(
  xml: string,
  names: readonly string[],
  moves: Moves,
  shifts?: readonly Shift[],
  at?: readonly [row: number, col: number],
): string {
  const rewrite = (element: string): string => {
    const text = innerText(element);
    const now = movedFormula(text, moves, shifts, at);
    return now === text ? element : withText(element, now);
  };
  return mapElements(xml, new Map(names.map((name) => [name, rewrite])));
}

/** `tag` with the formula in its attribute `name` after the change. */
export function withFormula(tag: string, name: string, moves: Moves, shifts?: readonly Shift[]): string {
  const text = attrOf(tag, name);
  const now = text === null ? null : movedFormula(text, moves, shifts);
  return now === text || now === null ? tag : withAttr(tag, name, now);
}

/** The one range that the attribute `name` of an element names. */
export const areaIn = (tag: string, name: string): Area | null => readArea(attrOf(tag, name) ?? undefined);
