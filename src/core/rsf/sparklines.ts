// SPDX-License-Identifier: MIT
/**
 * A grid worksheet's `sparklines` key in `.rsf`
 * (knowledge/formats/rsf/json-document.md#sparklines): the small charts in
 * its cells, `[{ "range": "F2:F9", "source": "=B2:E2", "kind": "line", "color": "#2563eb" }]`.
 *
 * Like every key in the codec, a known value with the wrong shape fails the
 * whole file, and an entry with a word that this release does not know is
 * left out alone.
 */
import {
  isValidSparklines,
  MAX_SPARKLINES,
  SPARKLINE_BLANKS,
  SPARKLINE_KINDS,
  SPARKLINE_MARKS,
  type SparklineLimit,
  type Sparklines,
  type SheetSparklines,
} from '../workbook/sparkline/rule';
import {
  compact,
  type Fail,
  isObject,
  type Json,
  type JsonObject,
  placesToJson,
  RuleReader,
} from './rule-reader';

const FLAGS = ['withHidden', 'reverse'] as const;

export const sparklinesToJson = (list: SheetSparklines): Json =>
  list.map(
    ({
      source,
      dates,
      kind,
      color,
      marks,
      width,
      axis,
      blanks,
      min,
      max,
      withHidden,
      reverse,
      ...places
    }) => ({
      ...placesToJson(places),
      ...compact({
        source,
        dates,
        kind,
        color,
        marks: marks && compact(marks),
        width,
        axis,
        blanks,
        min,
        max,
        withHidden,
        reverse,
      }),
    }),
  );

class SparklineReader extends RuleReader {
  entry(raw: JsonObject): Sparklines {
    const { width, axis, dates, marks } = raw;
    return this.placed(raw, {
      source: this.text(raw.source),
      ...(dates === undefined ? {} : { dates: this.text(dates) }),
      kind: this.word(raw.kind, SPARKLINE_KINDS),
      color: this.text(raw.color),
      ...(marks === undefined ? {} : { marks: this.marks(marks) }),
      ...(width === undefined ? {} : { width: this.number(width) }),
      ...(axis === undefined ? {} : { axis: this.text(axis) }),
      ...(raw.blanks === undefined ? {} : { blanks: this.word(raw.blanks, SPARKLINE_BLANKS) }),
      ...this.limit(raw, 'min'),
      ...this.limit(raw, 'max'),
      ...Object.fromEntries(FLAGS.flatMap((key) => (this.flag(raw, key) ? [[key, true]] : []))),
    });
  }

  private marks(raw: unknown): Sparklines['marks'] {
    const own = isObject(raw) ? raw : this.fail();
    return Object.fromEntries(
      Object.entries(own).map(([key, color]) => [this.word(key, SPARKLINE_MARKS), this.text(color)]),
    );
  }

  private limit<K extends 'min' | 'max'>(raw: JsonObject, key: K): { [key in K]?: SparklineLimit } {
    const own = raw[key];
    if (own === undefined) {
      return {};
    }
    const limit = typeof own === 'number' ? this.number(own) : this.word(own, ['same'] as const);
    return { [key]: limit } as { [key in K]?: SparklineLimit };
  }

  private number(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : this.fail();
  }
}

export function sparklinesFromJson(
  value: unknown,
  rowCount: number,
  columnCount: number,
  fail: Fail,
): SheetSparklines {
  const read = new SparklineReader(fail);
  return read.rules(value, MAX_SPARKLINES, (raw) => {
    const own = read.entry(raw);
    return isValidSparklines(own, rowCount, columnCount) && own;
  });
}
