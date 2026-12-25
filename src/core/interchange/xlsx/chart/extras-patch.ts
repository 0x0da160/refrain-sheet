// SPDX-License-Identifier: MIT
/** Changes to the trend lines and errors of a series in a chart part (`src/core/interchange/xlsx/chart/patch.ts`). */
import type { ChartErrors, ErrorNumbers } from '../../../workbook/chart/analysis';
import { type ChartSpec, hasExtras, isSource } from '../../../workbook/sheet/charts';
import { errorsXml, trendsXml } from './extras';
import { merged } from './merge';
import type { Fitting } from '../patch/fitting';
import { putTogether, type RawChild, takeApart } from '../raw-xml';

/** A chart with `count` series. */
interface Counted {
  spec: ChartSpec;
  count: number;
}

/** The errors of a series as the app writes them, but with their cells by name, by which two are told apart. */
function errorKeys(spec: ChartSpec, i: number): string[] {
  const listed = (own: ChartErrors['plus']): number[] => (own === undefined || isSource(own) ? [] : own);
  const numbers = (spec.errors?.[i] ?? []).map(({ plus, minus }): ErrorNumbers => ({
    plus: listed(plus),
    minus: listed(minus),
  }));
  return errorsXml(spec, i, numbers, (cells) => JSON.stringify(cells));
}

const KINDS = [
  ['trendline', trendsXml],
  ['errBars', errorKeys],
] as const;

/**
 * The series `xml`, number `i` of the chart, with the trend lines and errors
 * it has now: those that were there before as the file has them, others in
 * the looks of the ones they came from, and new ones as in `fresh`, the
 * series written anew.
 */
export function withExtras(
  xml: string,
  order: readonly string[],
  i: number,
  fresh: string,
  [before, now]: readonly [Counted, Counted],
  fitting: Fitting,
): string {
  return KINDS.reduce((known, [name, keysOf]) => {
    // Series in stacks have none of them.
    const [was, is] = [before, now].map(({ spec, count }) =>
      hasExtras(spec, count, i) ? keysOf(spec, i) : [],
    );
    if (JSON.stringify(was) === JSON.stringify(is)) {
      return known;
    }
    const { tag, children } = takeApart(known);
    const nodes = children.filter((own) => own.name === name).map((own) => own.xml);
    const made = takeApart(fresh).children.filter((own) => own.name === name);
    // One that the app does not know leaves open which of the file's is which.
    const left = nodes.length === was.length ? was.map((_, n) => n) : [];
    const same = is.map((key) => {
      const at = left.findIndex((n) => was[n] === key);
      return at < 0 ? null : left.splice(at, 1)[0];
    });
    const all = is.map((key, n): RawChild => {
      const from = same[n] ?? left.shift();
      return from === undefined
        ? fitting.child(made[n].xml)
        : { name, xml: merged(nodes[from], was[from], key, fitting, made[n].xml)! };
    });
    const rest = children.filter((own) => own.name !== name);
    const place = order.indexOf(name);
    const after = rest.findIndex((own) => order.indexOf(own.name) > place);
    rest.splice(after < 0 ? rest.length : after, 0, ...all);
    return putTogether({ tag, children: rest });
  }, xml);
}
