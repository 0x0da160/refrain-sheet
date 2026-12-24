// SPDX-License-Identifier: MIT
/**
 * Changes to the conditional formats of a worksheet in its `.xlsx` file. A
 * rule the user did not touch keeps what the file says of it, in both of the
 * lists it can be in (`./write.ts`), a rule that is gone is taken out, and a
 * new one is written as in a new file. Rules the app has nothing like stay.
 */
import type { DisplayLanguageId } from '../../../workbook/display-language';
import {
  areasOf,
  type CellConditionalFormat,
  type ConditionalFormatRule,
} from '../../../workbook/conditional/rule';
import type { Worksheet } from '../../../workbook/worksheet';
import { type Area, isPartOnSheet, readAreas } from '../area';
import { attrOf, innerText, mapExtensions, mapList, mapTags, onTag } from '../move/xml';
import { putTogether, takeApart, withAttr } from '../raw-xml';
import type { SheetTail } from '../sheet/tail';
import { differentialFormat } from '../write/styles';
import { numAttr, parseXml, type XmlNode } from '../xml';
import { type FormatSource, laterId, placedFormat, readFormat } from './read';
import {
  formatId,
  formattedAreas,
  type FormatTarget,
  LATER_FORMATS,
  laterBlock,
  laterFormats,
  mainBlock,
  withPrefix,
  writeFormat,
} from './write';

/** What {@link patchConditionalFormats} needs to know of the file. */
export interface FormatsContext {
  prefix: string;
  /** The worksheet's place in the file. */
  index: number;
  /** What the rules of the file are read by. */
  source: FormatSource;
  /** Where the looks of new rules go; null when the file cannot get any. */
  looks: Pick<FormatTarget, 'differentialIndex' | 'differential'> | null;
  /** A formula as the file stores it, or null. */
  stored: FormatTarget['stored'];
  language: DisplayLanguageId;
}

/** A rule of the file, or a new one. */
interface FileRule {
  /** The rule in the worksheet's own list and among the settings of later versions; null where it has nothing. */
  main: string | null;
  later: string | null;
  areas: readonly Area[];
  /** 1 is the first to count. */
  priority: number;
  /** The one it has in the file; null for a new rule. */
  was: number | null;
  isGone?: true;
}

function priorityOf(xml: string): { priority: number; was: number } {
  const priority = numAttr(attrOf(xml, 'priority')) ?? 0;
  return { priority, was: priority };
}

/** Text that does not depend on the order of the fields of `value` or the case of its colors. */
const textOf = (value: unknown): string =>
  JSON.stringify(value, (_, own: unknown) =>
    own !== null && typeof own === 'object' && !Array.isArray(own)
      ? Object.fromEntries(Object.entries(own).sort(([a], [b]) => (a < b ? -1 : 1)))
      : typeof own === 'string' && own.startsWith('#')
        ? own.toLowerCase()
        : own,
  );

/** For each of `now` the place of the same rule in `before`, or -1 for a new one. */
function sameAs(
  before: readonly CellConditionalFormat[],
  now: readonly CellConditionalFormat[],
): readonly number[] {
  const places = new Map<string, number[]>();
  before.forEach((cf, i) => {
    const key = textOf(cf);
    const known = places.get(key);
    if (known) known.push(i);
    else places.set(key, [i]);
  });
  return now.map((cf) => places.get(textOf(cf))?.shift() ?? -1);
}

/** The rules in the lists of `tail`, in the order they stand there, with the lists as they are now. */
class FileRules {
  readonly rules: FileRule[] = [];
  private readonly blocks: Array<{ xml: string; rules: FileRule[] }>;
  /** Those of the later list, in its order; one can also be the rest of a rule of the first list. */
  private readonly inLater: FileRule[] = [];
  readonly ids = new Set<string>();

  constructor(private readonly tail: SheetTail) {
    const byId = new Map<string, FileRule>();
    this.blocks = tail.all('conditionalFormatting').map((xml) => {
      const { tag: open, children } = takeApart(xml);
      const areas = readAreas(attrOf(open, 'sqref') ?? '');
      const rules = children
        .filter(({ name }) => name === 'cfRule')
        .map(({ xml: main }): FileRule => {
          const rule = { main, later: null, areas, ...priorityOf(main) };
          const node = main.includes('extLst') ? parseXml(main) : null;
          const id = node && laterId(node);
          if (id) byId.set(id, rule);
          return rule;
        });
      this.rules.push(...rules);
      return { xml, rules };
    });
    this.eachLater((xml, areas) => {
      const id = attrOf(xml, 'id') ?? '';
      const known = byId.get(id);
      byId.delete(id);
      this.ids.add(id);
      const rule = known ?? { main: null, later: xml, areas, ...priorityOf(xml) };
      rule.later = xml;
      if (!known) this.rules.push(rule);
      this.inLater.push(rule);
      return xml;
    });
  }

  /** The later lists with each rule as `rewrite` gives it back, null for one that goes. */
  private eachLater(rewrite: (xml: string, areas: readonly Area[]) => string | null): string[] {
    const block = (xml: string): string | null => {
      const areas = readAreas(innerText(takeApart(xml).children.find(({ name }) => name === 'sqref')?.xml));
      return mapList(xml, 'cfRule', (rule) => rewrite(rule, areas));
    };
    const formats = (xml: string): string | null => mapList(xml, 'conditionalFormatting', block);
    return this.tail
      .all('extLst')
      .flatMap((list) => mapExtensions(list, new Map([['conditionalFormattings', formats]])) ?? []);
  }

  /** Put the rules back into the lists as they are now, and `added` behind them. */
  write(added: readonly FileRule[], prefix: string): void {
    const blocks = this.blocks.flatMap(({ xml, rules }) => {
      const { tag: open, children } = takeApart(xml);
      let at = 0;
      const own = children.flatMap((child) => {
        const rule = child.name === 'cfRule' ? rules[at++] : null;
        return !rule ? [child] : rule.isGone ? [] : [{ name: child.name, xml: rule.main! }];
      });
      const isSame = own.length === children.length && own.every((now, i) => now.xml === children[i].xml);
      return isSame
        ? [xml]
        : rules.every(({ isGone }) => isGone)
          ? []
          : [putTogether({ tag: open, children: own })];
    });
    const main = added.flatMap(({ main: xml, areas }) =>
      xml ? [withPrefix(mainBlock(areas, xml), prefix)] : [],
    );
    this.tail.set('conditionalFormatting', [...blocks, ...main]);
    const next = this.inLater.values();
    this.tail.set(
      'extLst',
      this.eachLater(() => {
        const rule = next.next().value as FileRule;
        return rule.isGone ? null : rule.later;
      }),
    );
    const later = added.flatMap(({ later: xml, areas }) =>
      xml ? [withPrefix(laterBlock(areas, xml), prefix)] : [],
    );
    if (later.length > 0) {
      this.tail.set('extLst', withLater(this.tail.all('extLst'), later, prefix));
    }
  }
}

/** The extension lists of a worksheet with `blocks` among the conditional formats of later versions. */
function withLater(lists: readonly string[], blocks: readonly string[], prefix: string): string[] {
  let isIn = false;
  const known = lists.map((list) => {
    const { tag: open, children } = takeApart(list);
    return putTogether({
      tag: open,
      children: children.map((ext) => {
        if (isIn || attrOf(ext.xml, 'uri')?.toUpperCase() !== LATER_FORMATS.toUpperCase()) {
          return ext;
        }
        const outer = takeApart(ext.xml);
        const at = outer.children.findIndex(({ name }) => name === 'conditionalFormattings');
        if (at < 0) {
          return ext;
        }
        isIn = true;
        const inner = takeApart(outer.children[at].xml);
        const added = blocks.map((xml) => ({ name: 'conditionalFormatting', xml }));
        const formats = putTogether({ tag: inner.tag, children: [...inner.children, ...added] });
        const all = outer.children.map((child, i) => (i === at ? { ...child, xml: formats } : child));
        return { ...ext, xml: putTogether({ tag: outer.tag, children: all }) };
      }),
    });
  });
  if (isIn) {
    return known;
  }
  const ext = { name: 'ext', xml: withPrefix(laterFormats(blocks), prefix) };
  const { tag: open, children } = takeApart(lists[0] ?? `<${prefix}extLst/>`);
  return [putTogether({ tag: open, children: [ext, ...children] }), ...lists.slice(1)];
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
  const file = new FileRules(tail);
  let made = 0;
  const newId = (): string => {
    let id: string;
    do {
      id = formatId(ctx.index, (made += 1));
    } while (file.ids.has(id));
    return id;
  };
  const { looks, stored } = ctx;
  const target: FormatTarget | null = looks && {
    differentialIndex: (style) => looks.differentialIndex(style),
    differential: (style) => looks.differential(style),
    stored,
    sheet: sheet.name,
  };
  const found = readAs(file.rules, before, sheet, ctx);
  const left = new Set(places);
  before.forEach((cf, at) => {
    const rule = found.get(at);
    if (rule && !left.has(at)) {
      rule.isGone = true;
    } else if (!rule && !left.has(at) && asWritten(cf, sheet, ctx)) {
      lost(cf); // gone in the app, but still in the file, where it cannot be told from others
    }
  });
  // From the first to count on, which is the last one in the app.
  const inOrder = now.map((cf, i) => ({ cf, at: places[i], known: found.get(places[i]) })).reverse();
  const order = file.rules.filter(({ isGone }) => !isGone).sort((a, b) => a.priority - b.priority);
  const isReordered = reorder(
    order,
    inOrder.flatMap(({ known }) => known ?? []),
  );
  const added: FileRule[] = [];
  let above: FileRule | undefined;
  for (const { cf, at, known } of inOrder) {
    if (known) {
      above = known;
      continue;
    }
    // Its priority is known only once every rule has its place.
    const written = target && writeFormat(cf, 0, target, newId);
    if (!written) {
      lost(cf);
    } else if (at < 0) {
      const { main, later } = written;
      const rule = {
        main: main || null,
        later: later || null,
        areas: formattedAreas(cf),
        priority: 0,
        was: null,
      };
      order.splice(above ? order.indexOf(above) + 1 : 0, 0, rule);
      added.push(rule);
      above = rule;
    }
  }
  if (isReordered || added.length > 0) {
    order.reduce((last, rule) => {
      const next = Math.max(last + 1, rule.priority);
      setPriority(rule, next);
      return next;
    }, 0);
  }
  file.write(added, ctx.prefix);
  return new Map(
    order.flatMap(({ was, priority }) =>
      was !== null && was !== priority ? [[was, priority] as const] : [],
    ),
  );
}

/**
 * Bring those of `rules` that are in `kept` into the order they have there,
 * in the places and with the priorities that these have now; false when they
 * are in it.
 */
function reorder(rules: FileRule[], kept: readonly FileRule[]): boolean {
  const known = new Set(kept);
  const next = kept.values();
  const now = rules.map((rule) => (known.has(rule) ? (next.next().value as FileRule) : rule));
  const isSame = now.every((rule, i) => rule === rules[i]);
  if (!isSame) {
    const priorities = rules.map(({ priority }) => priority);
    now.forEach((rule, i) => (rule.priority = priorities[i]));
    rules.splice(0, rules.length, ...now);
  }
  return !isSame;
}

function setPriority(rule: FileRule, priority: number): void {
  const put = (xml: string | null): string | null =>
    xml !== null && attrOf(xml, 'priority') !== null
      ? onTag(xml, (open) => withAttr(open, 'priority', priority))
      : xml;
  rule.main = put(rule.main);
  rule.later = put(rule.later);
  rule.priority = priority;
}

/** `xml` with the priorities that its elements `element` name as `moved` has them. */
export const withPriorities = (xml: string, element: string, moved: ReadonlyMap<number, number>): string =>
  mapTags(xml, (name, open) => {
    const now = name === element ? moved.get(numAttr(attrOf(open, 'priority')) ?? 0) : undefined;
    return now === undefined ? open : withAttr(open, 'priority', now);
  });

// ----- Which rule of the file is which of the app -----

/** `cf` in the words it is read in after it was written (`05` is 5), or null when it cannot be written. */
function asWritten(
  cf: CellConditionalFormat,
  sheet: Worksheet,
  { source, stored, language }: FormatsContext,
): ConditionalFormatRule | null {
  const looks = {
    differentialIndex: () => 0,
    differential: (style) => differentialFormat(style, language, () => 0),
    stored,
    sheet: sheet.name,
  } satisfies FormatTarget;
  const written = writeFormat(cf, 1, looks, () => formatId(0, 0));
  const node = written && parseXml(written.main || written.later);
  if (!node) {
    return null;
  }
  const { styles } = source;
  const look = 'style' in cf.rule ? parseXml(`<dxf>${looks.differential(cf.rule.style)}</dxf>`) : null;
  const differential = look ? [styles.readDifferential(look)] : [];
  const details = written.main && written.later ? parseXml(written.later) : null;
  const own = { ...source, styles: { ...styles, differential } };
  return readFormat(node, formattedAreas(cf), own, details ?? undefined)?.rule ?? cf.rule;
}

/** Whether the ranges `own` are what a worksheet of `rows` × `cols` has of those of the file, some of which it may not have. */
function areSameCells(
  own: readonly Area[],
  inFile: readonly Area[],
  { rowCount, columnCount }: Worksheet,
): boolean {
  let at = 0;
  for (const area of inFile) {
    if (at < own.length && isPartOnSheet(own[at], area, rowCount, columnCount)) {
      at += 1;
    }
  }
  return at === own.length;
}

/** The rule of the file that each of `before` was read from, by its place there, as far as one is found. */
function readAs(
  rules: readonly FileRule[],
  before: readonly CellConditionalFormat[],
  sheet: Worksheet,
  ctx: FormatsContext,
): Map<number, FileRule> {
  const read = (xml: string | null): XmlNode | undefined =>
    xml === null ? undefined : (parseXml(xml) ?? undefined);
  const all = rules
    .filter(({ areas }) => areas.length > 0)
    .flatMap((rule) => {
      const [main, later] = [read(rule.main), read(rule.later)];
      const node = main ?? later;
      const made = node && readFormat(node, rule.areas, ctx.source, main && later);
      const cf = made && placedFormat(made, rule.areas, sheet);
      return cf ? [{ rule, cf, text: textOf([cf.rule, cf.stop]) }] : [];
    })
    .sort((a, b) => b.rule.priority - a.rule.priority);
  const found = new Map<number, FileRule>();
  const taken = new Set<FileRule>();
  const match = (
    isLike: (own: (typeof all)[number], cf: CellConditionalFormat, at: number) => boolean,
  ): void =>
    before.forEach((cf, at) => {
      const known = found.has(at)
        ? undefined
        : all.find(
            (own) =>
              !taken.has(own.rule) && isLike(own, cf, at) && areSameCells(areasOf(cf), own.rule.areas, sheet),
          );
      if (known) {
        found.set(at, known.rule);
        taken.add(known.rule);
      }
    });
  const texts = before.map((cf) => textOf([asWritten(cf, sheet, ctx) ?? cf.rule, cf.stop]));
  match(({ text }, _, at) => text === texts[at]);
  // One whose words are others, such as a reference to cells that are gone, is told by what it is for.
  match(({ cf: { rule } }, cf) => rule.kind === cf.rule.kind);
  return found;
}
