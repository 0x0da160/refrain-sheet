// SPDX-License-Identifier: MIT
/**
 * How the lines of a chart part look (`src/core/workbook/chart/lines.ts`):
 * read from a series, written for a new one, and changed in one of the file,
 * of which everything else stays.
 */
import { type LineLook, LINE_WIDTH, MAX_LINE_WIDTH, MIN_LINE_WIDTH } from '../../../workbook/chart/lines';
import { attrOf, onTag } from '../move/xml';
import { FILLS, type Fitting, LINE_ORDER, SHAPE_ORDER } from '../patch/fitting';
import { onChild, pieceOf, putTogether, type RawChild, takeApart, withAttr } from '../raw-xml';
import { boolAttr, child, numAttr, tag, type XmlNode } from '../xml';

/** How many of the units of the format a point is. */
export const LINE_UNITS = 12700;
export const DASHES: Readonly<Record<NonNullable<Exclude<LineLook['dash'], 'none'>>, string>> = {
  dash: 'dash',
  dot: 'sysDot',
  dashDot: 'dashDot',
};
/** The marks that series get by themselves, one after the other. */
const AUTOMATIC: ReadonlyArray<LineLook['marker']> = [
  ...(['diamond', 'square', 'triangle', 'x', 'star', undefined, 'plus', 'dot', 'dash'] as const),
];
/** The marks that are lines only, which are drawn in the color of the outline. */
const OPEN: ReadonlyArray<LineLook['marker']> = ['x', 'plus', 'star'];

const MARKER_ORDER = ['symbol', 'size', 'spPr', 'extLst'];
const DASH_NAMES = ['prstDash', 'custDash'];

const val = (name: string, value: string | number): string => tag(`c:${name}`, { val: value });
const isOpen = ({ marker }: LineLook): boolean => OPEN.includes(marker);

// ----- Reading -----

/**
 * Whether `node` says yes to `name`, which it does without a value too.
 * `isUsual` is for a file that does not say.
 */
export const isSet = (node: XmlNode | undefined, name: string, isUsual: boolean): boolean => {
  const flag = child(node, name);
  return flag === undefined ? isUsual : boolAttr(flag.attrs.val, true);
};

/** The gaps of the line with the looks `line`, or `none` when it is not drawn. */
export const dashOf = (line: XmlNode | undefined): LineLook['dash'] =>
  child(line, 'noFill') ? 'none' : gapsOf(line);

/** The gaps of the line with the looks `line`, drawn or not. */
export function gapsOf(line: XmlNode | undefined): Exclude<LineLook['dash'], 'none'> {
  const preset = child(line, 'prstDash')?.attrs.val ?? (child(line, 'custDash') ? 'dash' : 'solid');
  if (preset === 'solid') {
    return undefined;
  }
  return /dot$/i.test(preset) ? (/dash/i.test(preset) ? 'dashDot' : 'dot') : 'dash';
}

function markerOf(series: XmlNode, plot: XmlNode, isLater: boolean): LineLook['marker'] {
  const symbol = child(child(series, 'marker'), 'symbol')?.attrs.val ?? 'auto';
  if (symbol !== 'auto') {
    const known = AUTOMATIC.find((marker) => marker === symbol);
    return symbol === 'none' ? symbol : known;
  }
  const index = numAttr(child(series, 'idx')?.attrs.val) ?? 0;
  // Points are marked anyway, and lines with depth never.
  const isMarked =
    plot.name === 'scatterChart' ||
    (plot.name === 'lineChart' && isSet(plot, 'marker', isLater)) ||
    (plot.name === 'radarChart' && child(plot, 'radarStyle')?.attrs.val === 'marker');
  return isMarked ? AUTOMATIC[index % AUTOMATIC.length] : 'none';
}

/** How the line `series` of `plot` looks; `isLater` tells what a file means that does not say. */
export function readLine(series: XmlNode, plot: XmlNode, isLater: boolean): LineLook {
  const line = child(child(series, 'spPr'), 'ln');
  const units = numAttr(line?.attrs.w);
  const points = units === null ? LINE_WIDTH : Math.round((units / LINE_UNITS) * 100) / 100;
  const [marker, dash] = [markerOf(series, plot, isLater), dashOf(line)];
  return {
    ...(marker ? { marker } : {}),
    ...(dash ? { dash } : {}),
    width: Math.min(MAX_LINE_WIDTH, Math.max(MIN_LINE_WIDTH, points)),
    // The lines of a radar chart are always straight.
    ...(plot.name !== 'radarChart' && isSet(series, 'smooth', isLater) ? { smooth: true } : {}),
  };
}

// ----- Writing -----

const widthOf = ({ width = LINE_WIDTH }: LineLook): number => Math.round(width * LINE_UNITS);

const dashXml = ({ dash }: LineLook): string | null =>
  dash && dash !== 'none' ? tag('a:prstDash', { val: DASHES[dash] }) : null;

const NO_FILL = '<a:noFill/>';

function markerXml(look: LineLook, color: string): string {
  if (look.marker === 'none') {
    return `<c:marker>${val('symbol', 'none')}</c:marker>`;
  }
  const paint = isOpen(look)
    ? `${NO_FILL}<a:ln w="15875">${color}</a:ln>`
    : `${color}<a:ln w="9525"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:ln>`;
  return `<c:marker>${val('symbol', look.marker ?? 'circle')}${val('size', 6)}<c:spPr>${paint}</c:spPr></c:marker>`;
}

/** The looks of a new line, filled with `color`. */
export const lineXml = (look: LineLook, color: string): string =>
  `<c:spPr><a:ln w="${widthOf(look)}" cap="rnd">${look.dash === 'none' ? NO_FILL : color}${dashXml(look) ?? ''}` +
  `<a:round/></a:ln></c:spPr>${markerXml(look, color)}`;

export const smoothXml = ({ smooth }: LineLook): string => val('smooth', smooth ? 1 : 0);

// ----- Changing -----

const hasChild = (xml: string, name: string): boolean =>
  takeApart(xml).children.some((own) => own.name === name);

/** The line `known` of the looks of a series, which was `was`, as `is`. */
function relined(
  known: string | null,
  was: LineLook,
  is: LineLook,
  color: string,
  fitting: Fitting,
): RawChild {
  let line = known ?? fitting.fit('<a:ln/>');
  if (was.width !== is.width) {
    line = onTag(line, (own) => withAttr(own, 'w', widthOf(is)));
  }
  if (was.dash !== is.dash) {
    line = onChild(line, LINE_ORDER, DASH_NAMES, () => {
      const dash = dashXml(is);
      return dash === null ? null : fitting.child(dash);
    });
    if (was.dash === 'none' || is.dash === 'none') {
      line = onChild(line, LINE_ORDER, FILLS, () => fitting.child(is.dash === 'none' ? NO_FILL : color));
    }
  }
  return { name: 'ln', xml: line };
}

/** The marks `known` of a series, which were those of `was`, as `is` has them. */
function remarked(
  known: string | null,
  was: LineLook,
  is: LineLook,
  color: string,
  fitting: Fitting,
): RawChild {
  const symbol = fitting.child(val('symbol', is.marker ?? 'circle'));
  if (known === null || (was.marker === 'none' && is.marker !== 'none' && !hasChild(known, 'spPr'))) {
    return fitting.child(markerXml(is, color));
  }
  const marked = onChild(known, MARKER_ORDER, 'symbol', () => symbol);
  const isOther = is.marker !== 'none' && isOpen(was) !== isOpen(is);
  const props = isOther ? pieceOf(markerXml(is, color), 'spPr') : null;
  return {
    name: 'marker',
    xml: props === null ? marked : onChild(marked, MARKER_ORDER, 'spPr', () => fitting.child(props)),
  };
}

/** The line series `xml` of a file, which looks like `was`, as `is`; `order` is that of what a series has. */
export function withLine(
  xml: string,
  [was, is]: readonly [was: LineLook, is: LineLook],
  color: string,
  order: readonly string[],
  fitting: Fitting,
): string {
  let out = xml;
  if (was.width !== is.width || was.dash !== is.dash) {
    out = onChild(out, order, 'spPr', (own) => ({
      name: 'spPr',
      xml: onChild(own ?? fitting.fit('<c:spPr/>'), SHAPE_ORDER, 'ln', (line) =>
        relined(line, was, is, color, fitting),
      ),
    }));
  }
  if (was.marker !== is.marker) {
    out = onChild(out, order, 'marker', (own) => remarked(own, was, is, color, fitting));
  }
  return was.smooth === is.smooth ? out : onChild(out, order, 'smooth', () => fitting.child(smoothXml(is)));
}

/** The line `known` of a series filled with `color`, unless it is not drawn. */
export const colored = (known: string | null, color: string, fitting: Fitting): RawChild => {
  const line = known ?? fitting.fit('<a:ln/>');
  return {
    name: 'ln',
    xml: hasChild(line, 'noFill') ? line : onChild(line, LINE_ORDER, FILLS, () => fitting.child(color)),
  };
};

/** The marks `known` of a series, or new ones when it is null, in `color`: their outline too where it had theirs. */
export function markerIn(known: string | null, color: string, fitting: Fitting): RawChild {
  const fillOf = (props: string): string | undefined =>
    takeApart(props).children.find(({ name }) => FILLS.includes(name))?.xml;
  const marker = known ?? fitting.fit('<c:marker/>');
  const symbol = pieceOf(marker, 'symbol');
  const isLines = symbol !== null && (OPEN as readonly unknown[]).includes(attrOf(symbol, 'val'));
  return {
    name: 'marker',
    xml: onChild(marker, MARKER_ORDER, 'spPr', (own) => {
      const props = own ?? fitting.fit('<c:spPr/>');
      const { tag: open, children } = takeApart(props);
      const line = children.find(({ name }) => name === 'ln');
      const [fill, outline] = [fillOf(props), line && fillOf(line.xml)];
      const isOwn = isLines || (outline !== undefined && outline === fill);
      const lined = isOwn ? onChild(props, SHAPE_ORDER, 'ln', (ln) => colored(ln, color, fitting)) : props;
      return {
        name: 'spPr',
        xml:
          isLines && fill !== undefined && hasChild(props, 'noFill')
            ? lined
            : onChild(
                putTogether({ tag: open, children: takeApart(lined).children }),
                SHAPE_ORDER,
                FILLS,
                () => fitting.child(color),
              ),
      };
    }),
  };
}
