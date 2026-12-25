// SPDX-License-Identifier: MIT
/**
 * What the codecs of the rules for ranges of a worksheet share, conditional
 * formats and data validation: the ranges of a rule, and how strictly its
 * parts are read. A known value with the wrong shape fails the whole file; a
 * word this release does not know belongs to a later one, and leaves out the
 * rule alone.
 */
import type { PrintArea } from '../print-layout';
import { parsePrintArea, printAreaToText } from '../workbook/print-area';
import { MAX_RULE_AREAS, placedOn, type RangedRule, sameValue } from '../workbook/rules/area';

export type Fail = (reason?: 'too-large') => never;
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: unknown };

export function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `value` without the keys that are not there. */
export const compact = (value: object): { [key: string]: Json } =>
  Object.fromEntries(Object.entries(value).filter(([, own]) => own !== undefined));

/** The ranges of a rule, as {@link RuleReader.placed} reads them, with `flags` where files have them: before `toEnd`. */
export const placesToJson = (
  { areas, toEnd, ...box }: RangedRule,
  flags: { [key: string]: Json } = {},
): { [key: string]: Json } => ({
  range: printAreaToText(box),
  ...(areas ? { areas: areas.map(printAreaToText) } : {}),
  ...flags,
  ...(toEnd ? { toEnd: true } : {}),
});

/** Thrown for a rule that names something this release does not know. */
export class Unknown extends Error {}

/** Readers of the parts of a rule, each failing through `fail`. */
export class RuleReader {
  constructor(protected readonly fail: Fail) {}

  /** The rules of `value` as `read` has them, without those that name something unknown; at most `most`. */
  rules<T>(value: unknown, most: number, read: (raw: JsonObject) => T | null | false): T[] {
    if (!Array.isArray(value)) {
      return this.fail();
    }
    if (value.length > most) {
      return this.fail('too-large');
    }
    return (value as unknown[]).flatMap((raw) => {
      try {
        return [(isObject(raw) && read(raw)) || this.fail()];
      } catch (err) {
        if (err instanceof Unknown) {
          return [];
        }
        throw err;
      }
    });
  }

  /** `rest` for the ranges that `raw` names. */
  placed<T extends object>(raw: JsonObject, rest: T): T & RangedRule {
    const range = this.area(raw.range);
    const own = { ...range, ...rest, ...(this.flag(raw, 'toEnd') ? { toEnd: true as const } : {}) };
    if (raw.areas === undefined) {
      return own;
    }
    if (!Array.isArray(raw.areas) || raw.areas.length < 2) {
      return this.fail();
    }
    if (raw.areas.length > MAX_RULE_AREAS) {
      return this.fail('too-large');
    }
    const placed = placedOn(
      own,
      raw.areas.map((area: unknown) => this.area(area)),
    );
    const { top, left, bottom, right } = placed ?? this.fail();
    return sameValue({ top, left, bottom, right }, range) ? placed! : this.fail();
  }

  private area(value: unknown): PrintArea {
    const area = typeof value === 'string' ? parsePrintArea(value) : null;
    return area && printAreaToText(area) === value ? area : this.fail();
  }

  flag(raw: JsonObject, key: string): boolean | undefined {
    const value = raw[key];
    return value === undefined || typeof value === 'boolean' ? value : this.fail();
  }

  text(value: unknown): string {
    return typeof value === 'string' ? value : this.fail();
  }

  /** One of the words `known`; any other word is a later release's. */
  word<T extends string>(value: unknown, known: readonly T[]): T {
    const word = this.text(value);
    if (!(known as readonly string[]).includes(word)) {
      throw new Unknown();
    }
    return word as T;
  }
}
