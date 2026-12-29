// SPDX-License-Identifier: MIT
/**
 * A change to an element of a chart part by what the app writes for it: of
 * the element of the file only that is changed which the app would write
 * otherwise than before, down to a single attribute, so its other looks stay.
 */
import { attrOf, onTag } from '../move/xml';
import { FILLS, type Fitting, FONT_ORDER, LINE_ORDER, SHAPE_ORDER } from '../patch/fitting';
import { onChild, takeApart, withAttr } from '../raw-xml';

/** What is in the elements that are changed part by part, in the order of the format; others are replaced. */
const ORDERS: Readonly<Record<string, readonly string[]>> = {
  spPr: SHAPE_ORDER,
  ln: LINE_ORDER,
  txPr: ['bodyPr', 'lstStyle', 'p'],
  p: ['pPr', 'r', 'br', 'fld', 'endParaRPr'],
  pPr: ['lnSpc', 'spcBef', 'spcAft', 'tabLst', 'defRPr', 'extLst'],
  defRPr: FONT_ORDER,
  trendline: [
    ...['name', 'spPr', 'trendlineType', 'order', 'period', 'forward', 'backward', 'intercept'],
    ...['dispRSqr', 'dispEq', 'trendlineLbl', 'extLst'],
  ],
  errBars: [...['errDir', 'errBarType', 'errValType', 'noEndCap', 'plus', 'minus', 'val', 'spPr', 'extLst']],
  upDownBars: ['gapWidth', 'upBars', 'downBars', 'extLst'],
  dTable: [...['showHorzBorder', 'showVertBorder', 'showOutline', 'showKeys', 'spPr', 'txPr', 'extLst']],
  upBars: ['spPr'],
  downBars: ['spPr'],
};
/** Of each of these an element has one at most. */
const CHOICES: ReadonlyArray<readonly string[]> = [FILLS, ['prstDash', 'custDash']];

const nameOf = (xml: string): string => /^<(?:[^\s/>:]+:)?([^\s/>]+)/.exec(xml)![1];
const choiceOf = (name: string): readonly string[] => CHOICES.find((names) => names.includes(name)) ?? [name];
const attrNames = (tag: string): string[] => [...tag.matchAll(/\s([\w.-]+)\s*=/g)].map(([, name]) => name);

/**
 * The element `own` of the file, for which the app wrote `was` before and
 * writes `is` now; null: none. What is new in it is as `made` has it, which
 * is `is` unless that only stands for something longer.
 */
export function merged(
  own: string | null,
  was: string | null,
  is: string | null,
  fitting: Fitting,
  made = is,
): string | null {
  if (was === is) {
    return own;
  }
  const order = is === null ? undefined : ORDERS[nameOf(is)];
  if (own === null || was === null || is === null || order === undefined) {
    return made === null ? null : fitting.fit(made);
  }
  const [before, now, fresh] = [was, is, made ?? is].map(takeApart);
  const names = new Set([...attrNames(before.tag), ...attrNames(now.tag)]);
  const retagged = onTag(own, (tag) =>
    [...names].reduce(
      (known, name) =>
        attrOf(before.tag, name) === attrOf(now.tag, name)
          ? known
          : withAttr(known, name, attrOf(now.tag, name) ?? undefined),
      tag,
    ),
  );
  const parts = new Set([...before.children, ...now.children].map(({ name }) => choiceOf(name)));
  return [...parts].reduce((known, part) => {
    const [old, next, full] = [before, now, fresh].map(
      ({ children }) => children.find(({ name }) => part.includes(name))?.xml ?? null,
    );
    return old === next
      ? known
      : onChild(known, order, part, (child) => {
          const xml = merged(child, old, next, fitting, full);
          return xml === null ? null : { name: nameOf(xml), xml };
        });
  }, retagged);
}
