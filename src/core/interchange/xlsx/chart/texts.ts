// SPDX-License-Identifier: MIT
/** How the texts of a chart look, in a chart part and in the app (`ChartCard`). */
import {
  type ChartCard,
  HEADING_SIZE,
  MAX_TEXT_SIZE,
  MIN_TEXT_SIZE,
  TEXT_SIZE,
} from '../../../workbook/chart/looks';
import type { ChartSpec } from '../../../workbook/sheet/charts';
import { normalizeFontFamily } from '../../../workbook/text-font';
import { drawingColor, type Palette } from '../color';
import { mapElements, onTag } from '../move/xml';
import { FILLS, type Fitting, FONT_ORDER } from '../patch/fitting';
import { onChild, withAttr } from '../raw-xml';
import { child, childrenOf, descend, numAttr, type XmlNode } from '../xml';

/** The sizes of texts in a part that says none, in points; a title is larger than the others by a part of theirs. */
const [FORMAT_SIZE, FORMAT_HEADING, LARGER] = [10, 18, 1.2];

/** The size of the texts that `node` has a look for, in points. */
const sizeOf = (node: XmlNode | undefined): number | null => {
  const own = numAttr(descend(node, 'txPr', 'p', 'pPr', 'defRPr')?.attrs.sz);
  return own === null ? null : own / 100;
};

/** The size of a title: of its first letters, or of all it may have. */
function sizeOfTitle(title: XmlNode): number | null {
  const paragraph = descend(title, 'tx', 'rich', 'p');
  const own =
    numAttr(descend(paragraph, 'r', 'rPr')?.attrs.sz) ??
    numAttr(descend(paragraph, 'pPr', 'defRPr')?.attrs.sz);
  return own === null ? sizeOf(title) : own / 100;
}

/** The color of the texts that `node` has a look for. */
const inkOf = (node: XmlNode | undefined, palette: Palette): string | null =>
  drawingColor(child(descend(node, 'txPr', 'p', 'pPr', 'defRPr'), 'solidFill'), palette);

/** The font of the texts that `node` has a look for, unless it is one of the theme's (`+mn-lt`): the sheet has that one. */
function fontOf(node: XmlNode | undefined): string | null {
  const look = descend(node, 'txPr', 'p', 'pPr', 'defRPr');
  const names = ['latin', 'ea'].map((name) => child(look, name)?.attrs.typeface ?? '');
  return normalizeFontFamily(names.find((name) => name !== '' && !name.startsWith('+')) ?? '');
}

/** The usual inks of a chart: none is set for one that has these. */
const USUAL_INKS = ['#000000', '#595959'];

/** The texts of the chart with the root `root`, as far as they are not the usual ones; `isTitled`: it shows a title. */
export function readTexts(
  root: XmlNode,
  isTitled: boolean,
  palette: Palette,
): Pick<ChartCard, 'text' | 'heading' | 'ink' | 'font'> {
  const chart = child(root, 'chart');
  const area = child(chart, 'plotArea');
  const all = sizeOf(root);
  // Most of its texts are along the axes; a pie has a legend, or labels.
  const axes = ['valAx', 'catAx', 'dateAx'].flatMap((name) => childrenOf(area, name));
  const others = [
    child(chart, 'legend'),
    ...(area?.children ?? []).map((plot) => child(child(plot, 'ser') ?? plot, 'dLbls')),
  ];
  const texts = [...(axes.length > 0 ? axes : others), root];
  const text = texts.map(sizeOf).find((size) => size !== null) ?? FORMAT_SIZE;
  const ink = texts.map((node) => inkOf(node, palette)).find((color) => color !== null);
  const title = child(chart, 'title');
  // The name of the only series is a title too.
  const usual = all === null ? FORMAT_HEADING : all * LARGER;
  const heading = isTitled ? ((title && sizeOfTitle(title)) ?? usual) : HEADING_SIZE;
  const limited = (size: number, usual: number): number | undefined => {
    const own = Math.round(Math.min(MAX_TEXT_SIZE, Math.max(MIN_TEXT_SIZE, size)) * 100) / 100;
    return own === usual ? undefined : own;
  };
  return {
    ink: ink && !USUAL_INKS.includes(ink) ? ink : undefined,
    text: limited(text, TEXT_SIZE),
    heading: limited(heading, HEADING_SIZE),
    font: texts.map(fontOf).find((font) => font !== null) ?? undefined,
  };
}

/** The sizes of a chart's texts as the format counts them: of the usual ones, its title, and those of its axes. */
export const textSize = ({ card }: Pick<ChartSpec, 'card'>): number =>
  Math.round((card?.text ?? TEXT_SIZE) * 100);
export const headingSize = ({ card }: Pick<ChartSpec, 'card'>): number =>
  Math.round((card?.heading ?? HEADING_SIZE) * 100);
export const titleSize = (spec: Pick<ChartSpec, 'card'>): number => textSize(spec) + 100;

/** The element `xml` with all of its texts as large as `size` says, where that is given, and as `inked` has their looks. */
const sized = (xml: string, size: number | undefined, inked: (look: string) => string): string => {
  const own = (look: string): string =>
    inked(onTag(look, (tag) => (size === undefined ? tag : withAttr(tag, 'sz', String(size)))));
  const looks = new Map([
    ['defRPr', own],
    ['rPr', own],
  ]);
  const ofRun = (run: string): string => {
    const now = mapElements(run, looks);
    // Letters without a look of their own have the one of the whole chart.
    return /<(?:[^\s/>:]+:)?rPr\b/.test(run)
      ? now
      : now.replace(
          /^<((?:[^\s/>:]+:)?)r\b[^>]*>/,
          (tag, prefix: string) => `${tag}${own(`<${prefix}rPr/>`)}`,
        );
  };
  return mapElements(xml, new Map([...looks, ['r', ofRun]]));
};

/** Whether texts look other than before. The whole chart then has a size, by which its title goes without its own. */
export const hasOtherTexts = (was: ChartCard = {}, now: ChartCard = {}): boolean =>
  was.text !== now.text || was.heading !== now.heading || was.ink !== now.ink;

/** The chart part `xml` with its texts as large as they are now, and in their ink, where that is other than before. */
export function withTexts(
  xml: string,
  was: ChartCard | undefined,
  now: ChartCard | undefined,
  fitting: Fitting,
): string {
  if (!hasOtherTexts(was, now)) {
    return xml;
  }
  const [isSized, isInked] = [was?.text !== now?.text, was?.ink !== now?.ink];
  const ink = now?.ink;
  const inked = (look: string): string =>
    isInked
      ? onChild(look, FONT_ORDER, FILLS, () =>
          ink === undefined
            ? null
            : fitting.child(`<a:solidFill><a:srgbClr val="${ink.slice(1).toUpperCase()}"/></a:solidFill>`),
        )
      : look;
  const text = isSized ? textSize({ card: now }) : undefined;
  const ofAxis = (axis: string): string =>
    mapElements(
      axis,
      new Map([
        ['title', (title) => sized(title, isSized ? titleSize({ card: now }) : undefined, inked)],
        ['txPr', (own) => sized(own, text, inked)],
      ]),
    );
  return mapElements(
    xml,
    new Map([
      // A title without a size of its own is larger than the other texts by a part of theirs.
      ['title', (title) => sized(title, headingSize({ card: now }), inked)],
      ...['valAx', 'catAx', 'dateAx', 'serAx', 'dLbls', 'legend'].map(
        (name) => [name, (own: string) => (isSized || isInked ? ofAxis(own) : own)] as const,
      ),
    ]),
  );
}
