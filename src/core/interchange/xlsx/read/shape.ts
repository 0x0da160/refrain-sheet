// SPDX-License-Identifier: MIT
/** Shapes, text boxes and lines of a drawing: the figure, the colors, the line and the text of each. */
import { type FillGradient, MAX_GRADIENT_STOPS } from '../../../workbook/cell/fill';
import { handlesFor, isLineForm, isShapeForm, type LineForm, type ShapeForm } from '../../../workbook/shape';
import {
  canMirror,
  isLineKind,
  type LineHead,
  MAX_OBJECT_LINE_WIDTH,
  MAX_OBJECT_TEXT_LENGTH,
  type SheetObject,
  type SheetObjectKind,
} from '../../../workbook/sheet/objects';
import {
  MAX_TEXT_INSET,
  TEXT_INSETS,
  TEXT_LOOKS,
  type TextInsets,
} from '../../../workbook/sheet/object-text';
import { type RunFormat, runsFromChars, type TextRun } from '../../../workbook/rich-text';
import { normalizeFontFamily, normalizeFontSize } from '../../../workbook/text-font';
import { gapsOf } from '../chart/lines';
import { drawingColor, type Palette } from '../color';
import { boolAttr, child, childrenOf, descend, numAttr, percentAttr, type XmlNode } from '../xml';
import { readFreeForm } from './free-form';

/** English Metric Units per pixel (at 96 per inch). */
export const EMU = 9525;

/** A shape as the app has it; not `isExact` when it looks otherwise than in the file. */
export interface ReadShape {
  object: Omit<SheetObject, 'id'>;
  isExact: boolean;
}

/** The kind of the element `node`, and its figure when that is neither the kind's own nor unknown. */
interface Figure {
  kind: SheetObjectKind;
  shape?: ShapeForm | LineForm;
  isKnown: boolean;
}

/** The preset figures the app has as kinds of their own. */
const PLAIN: Readonly<Record<string, SheetObjectKind>> = {
  rect: 'rect',
  ellipse: 'ellipse',
  line: 'line',
  straightConnector1: 'line',
};

function figureOf(node: XmlNode): Figure {
  const preset = descend(node, 'spPr', 'prstGeom')?.attrs.prst;
  const plain = PLAIN[preset ?? ''];
  if (plain !== undefined) {
    return { kind: plain, isKnown: true };
  }
  if (isLineForm(preset)) {
    return { kind: 'line', shape: preset, isKnown: true };
  }
  if (isShapeForm(preset)) {
    return { kind: 'rect', shape: preset, isKnown: true };
  }
  const isLine = node.name === 'cxnSp' || /connector/i.test(preset ?? '');
  // Any other figure is drawn as what is nearest to it: a line, or the box it is in.
  return { kind: isLine ? 'line' : 'rect', isKnown: false };
}

const HEADS: Readonly<Record<string, LineHead>> = {
  triangle: 'triangle',
  arrow: 'open',
  stealth: 'stealth',
  diamond: 'diamond',
  oval: 'oval',
};

/** The head at one end of a line, or null for none. */
const headOf = (end: XmlNode | undefined): LineHead | null => HEADS[end?.attrs.type ?? 'none'] ?? null;

/**
 * The shape `node`; `placed` gives what every object has, for one of a kind.
 */
export function readShape(
  node: XmlNode,
  placed: (kind: SheetObjectKind) => Omit<SheetObject, 'id'>,
  palette: Palette,
): ReadShape {
  const props = child(node, 'spPr');
  const line = child(props, 'ln');
  const paint = shapeColors(node, palette);
  const { shape, isKnown, ...figure } = figureOf(node);
  const [start, end] = [headOf(child(line, 'headEnd')), headOf(child(line, 'tailEnd'))];
  let { kind } = figure;
  if (kind === 'line' && (start || end)) {
    kind = 'arrow';
  } else if (isPlainText(node) && isKnown && kind === 'rect' && shape === undefined) {
    if (paint.fill === 'none' && paint.stroke === 'none') kind = 'text';
  }
  const object: Omit<SheetObject, 'id'> = { ...placed(kind), stroke: paint.stroke };
  const custom = child(props, 'custGeom');
  const outline = custom && kind === 'rect' ? readFreeForm(custom, ...sizeOf(node, object)) : null;
  if (shape !== undefined) {
    object.shape = shape;
    const handles = handlesFor(shape, handleValues(node));
    if (handles) object.handles = handles;
  } else if (outline) {
    object.outline = outline;
  }
  addLine(object, line, start, end);
  if (!canMirror(object as SheetObject)) {
    delete object.flipH;
    delete object.flipV;
  }
  const { format, exact } = readText(node, paint.fill, palette);
  const isLine = isLineKind(kind);
  if (!isLine) {
    object.fill = paint.fill;
    if (paint.gradient) object.fillGradient = paint.gradient;
    if (format) Object.assign(object, format);
  }
  return {
    object,
    isExact: (isKnown || outline !== null) && exact && !(isLine && format) && !hasMore(props),
  };
}

const isPlainText = (node: XmlNode): boolean => boolAttr(descend(node, 'nvSpPr', 'cNvSpPr')?.attrs.txBox);

/** The size the guides of a figure count in: the shape's own, or that of its box. */
function sizeOf(node: XmlNode, { width, height }: Omit<SheetObject, 'id'>): [w: number, h: number] {
  const own = descend(node, 'spPr', 'xfrm', 'ext')?.attrs;
  return [numAttr(own?.cx) || width * EMU, numAttr(own?.cy) || height * EMU];
}

/** The values the file sets for the handles of a figure, by their place. */
function handleValues(node: XmlNode): Array<number | undefined> {
  const values: Array<number | undefined> = [];
  for (const { attrs } of childrenOf(descend(node, 'spPr', 'prstGeom', 'avLst'), 'gd')) {
    const at = /^adj(\d?)$/.exec(attrs.name ?? '');
    const value = /^val\s+(-?\d+)$/.exec((attrs.fmla ?? '').trim());
    if (at && value) values[Math.max(0, Number(at[1]) - 1)] = Number(value[1]);
  }
  return values;
}

/** Whether a shape has looks the app does not draw: patterns, pictures, shadows, glows and bodies in space. */
function hasMore(props: XmlNode | undefined): boolean {
  const isFilled = (name: string): boolean => (child(props, name)?.children.length ?? 0) > 0;
  return (
    child(props, 'pattFill') !== undefined ||
    child(props, 'blipFill') !== undefined ||
    ['effectLst', 'effectDag', 'sp3d'].some(isFilled)
  );
}

/** How wide a line is, and its dashes. */
function lineLook(line: XmlNode | undefined): Pick<SheetObject, 'strokeWidth' | 'dash'> {
  const width = numAttr(line?.attrs.w);
  const dash = gapsOf(line);
  return {
    ...(width === null
      ? {}
      : { strokeWidth: Math.max(1, Math.min(MAX_OBJECT_LINE_WIDTH, Math.round(width / EMU))) }),
    ...(dash ? { dash } : {}),
  };
}

/** The line around a picture; none when it has no color. */
export function pictureLine(
  node: XmlNode,
  palette: Palette,
): Pick<SheetObject, 'stroke' | 'strokeWidth' | 'dash'> {
  const { stroke } = shapeColors(node, palette);
  return stroke === 'none' ? {} : { stroke, ...lineLook(descend(node, 'spPr', 'ln')) };
}

/** The look of a line, and its heads. */
function addLine(
  object: Omit<SheetObject, 'id'>,
  line: XmlNode | undefined,
  start: LineHead | null,
  end: LineHead | null,
): void {
  Object.assign(object, lineLook(line));
  if (object.kind !== 'arrow') {
    return;
  }
  if (start && !end && object.shape === undefined) {
    // The app's arrow points to its end: a straight one pointing back starts from the other corner.
    toggle(object, 'flipH');
    toggle(object, 'flipV');
    if (start !== 'triangle') object.endHead = start;
    return;
  }
  if (start) object.startHead = start;
  if (end !== 'triangle') object.endHead = end ?? 'none';
}

function toggle(object: { flipH?: true; flipV?: true }, key: 'flipH' | 'flipV'): void {
  if (object[key]) {
    delete object[key];
  } else {
    object[key] = true;
  }
}

// ----- Colors -----

/** A shape's fill and outline: its own, or those of the style it names. */
function shapeColors(
  node: XmlNode,
  palette: Palette,
): { fill: string; stroke: string; gradient?: FillGradient } {
  const props = child(node, 'spPr');
  const line = child(props, 'ln');
  const style = child(node, 'style');
  const gradient = child(props, 'noFill') ? null : readGradient(child(props, 'gradFill'), palette);
  let fill: string | null = 'none';
  if (!child(props, 'noFill')) {
    fill = gradient?.stops[0].color ?? drawingColor(child(props, 'solidFill'), palette);
    if (fill === null) {
      const pattern = child(props, 'pattFill');
      const other = pattern ?? child(props, 'blipFill') ?? child(props, 'gradFill');
      fill = other
        ? drawingColor(child(pattern, 'fgClr'), palette)
        : refColor(child(style, 'fillRef'), palette);
    }
  }
  const stroke = child(line, 'noFill')
    ? 'none'
    : (drawingColor(child(line, 'solidFill'), palette) ?? refColor(child(style, 'lnRef'), palette));
  return { fill: fill ?? 'none', stroke: stroke ?? 'none', ...(gradient ? { gradient } : {}) };
}

/** The color a shape takes from its style (`idx` 0: none). */
function refColor(ref: XmlNode | undefined, palette: Palette): string | null {
  return ref && ref.attrs.idx !== '0' ? drawingColor(ref, palette) : 'none';
}

function readGradient(node: XmlNode | undefined, palette: Palette): FillGradient | null {
  const stops = childrenOf(child(node, 'gsLst'), 'gs')
    .slice(0, MAX_GRADIENT_STOPS)
    .flatMap((stop) => {
      const color = drawingColor(stop, palette);
      const at = Math.max(0, Math.min(1, (percentAttr(stop.attrs.pos) ?? 0) / 100));
      return color ? [{ at, color }] : [];
    })
    .sort((a, b) => a.at - b.at);
  if (stops.length < 2) {
    return null;
  }
  const path = child(node, 'path');
  if (!path) {
    return { angle: (numAttr(child(node, 'lin')?.attrs.ang) ?? 0) / 60_000, stops };
  }
  // The colors go outward from the middle of a box, each side given by how far in it is.
  const box = child(path, 'fillToRect')?.attrs;
  const side = (value: string | undefined): number => (percentAttr(value) ?? 0) / 100;
  const middle = (near: string | undefined, far: string | undefined): number =>
    Math.max(0, Math.min(1, (side(near) + 1 - side(far)) / 2));
  return { center: { x: middle(box?.l, box?.r), y: middle(box?.t, box?.b) }, stops };
}

// ----- Text -----

const ALIGN = { l: 'left', ctr: 'center', r: 'right', just: 'left', dist: 'left' } as const;
const VALIGN = { t: 'top', ctr: 'middle', b: 'bottom', just: 'top', dist: 'top' } as const;
const DIRECTIONS: Readonly<Record<string, SheetObject['textDirection']>> = {
  vert: 'right',
  vert270: 'left',
  eaVert: 'vertical',
  wordArtVert: 'vertical',
  wordArtVertRtl: 'vertical',
  mongolianVert: 'vertical',
};

/** A shape's text, and how it looks where the text is on `fill`. */
function readText(
  node: XmlNode,
  fill: string,
  palette: Palette,
): { format: Partial<SheetObject> | null; exact: boolean } {
  const body = child(node, 'txBody');
  const paragraphs = childrenOf(body, 'p');
  const usual = drawingColor(descend(node, 'style', 'fontRef'), palette);
  let text = '';
  const looks: RunFormat[] = [];
  let isExact = true;
  const add = (piece: string, look: RunFormat | undefined): void => {
    text += piece;
    for (let i = 0; i < piece.length; i += 1) looks.push(look ?? {});
  };
  for (const [i, paragraph] of paragraphs.entries()) {
    if (i > 0) add('\n', looks[looks.length - 1]);
    for (const run of paragraph.children) {
      const props = child(run, 'rPr');
      if (run.name === 'br') {
        add('\n', looks[looks.length - 1]);
      } else if (run.name === 'r' || run.name === 'fld') {
        const look = runLook(props, usual, palette);
        // The app draws text without a color to suit its theme, light or dark: black on the bare worksheet.
        if (look.textColor === '#000000' && fill === 'none') delete look.textColor;
        add(child(run, 't')?.text ?? '', look);
        isExact &&= !hasMoreText(props);
      }
    }
  }
  if (text.trim() === '') {
    return { format: null, exact: true };
  }
  isExact &&= text.length <= MAX_OBJECT_TEXT_LENGTH;
  text = text.slice(0, MAX_OBJECT_TEXT_LENGTH);
  const written = paragraphs.filter((p) => childrenOf(p, 'r').concat(childrenOf(p, 'fld')).length > 0);
  const aligned = written.map((p) => child(p, 'pPr')?.attrs.algn ?? 'l');
  const { whole, runs } = sharedLook(text, looks);
  const settings = child(body, 'bodyPr');
  const { anchor, vert, wrap } = settings?.attrs ?? {};
  const textDirection = DIRECTIONS[vert ?? ''];
  const textInsets = readInsets(settings);
  return {
    format: {
      text,
      ...whole,
      ...(runs ? { runs } : {}),
      align: ALIGN[aligned[0] as keyof typeof ALIGN] ?? 'left',
      valign: VALIGN[(anchor ?? 't') as keyof typeof VALIGN] ?? 'top',
      ...(textDirection ? { textDirection } : {}),
      ...(wrap === 'none' ? { noWrap: true } : {}),
      ...(textInsets ? { textInsets } : {}),
    },
    exact: isExact && new Set(aligned).size <= 1 && !isLaidOutMore(settings, node),
  };
}

/** What all of a text's characters share, given that each looks as `looks` says, and its parts with what they do not. */
function sharedLook(
  text: string,
  looks: readonly RunFormat[],
): { whole: Partial<SheetObject>; runs: TextRun[] | null } {
  // Blanks say nothing: a text is not shown another way for a line break.
  const seen = [...new Set(looks.filter((_, i) => text[i].trim() !== ''))];
  const whole: Partial<SheetObject> = {};
  for (const key of TEXT_LOOKS) {
    // A part can have its own font but not go without one: what some leave open is left to each of them.
    const value = seen.every((look) => look[key] !== undefined) ? seen[0][key] : undefined;
    if (value) Object.assign(whole, { [key]: value });
  }
  const own = new Map<RunFormat, RunFormat>();
  const formats = looks.map((look) => {
    const known = own.get(look);
    if (known) return known;
    const format: RunFormat = { ...look };
    for (const key of TEXT_LOOKS) {
      if ((look[key] || undefined) === whole[key]) delete format[key];
    }
    if (look.doubleUnderline) format.underline = true;
    own.set(look, format);
    return format;
  });
  return { whole, runs: runsFromChars(text, formats) };
}

/** The room between a text and the edges of its area, unless that is the usual. */
function readInsets(settings: XmlNode | undefined): TextInsets | undefined {
  const sides = ['lIns', 'tIns', 'rIns', 'bIns'].map((name, i) => {
    const own = numAttr(settings?.attrs[name]);
    const px = own === null ? TEXT_INSETS[i] : Math.round((own / EMU) * 100) / 100;
    return Math.max(0, Math.min(MAX_TEXT_INSET, px));
  });
  return sides.some((side, i) => side !== TEXT_INSETS[i]) ? (sides as TextInsets) : undefined;
}

/** Whether a text is laid out in a way the app does not have: bent, level on a turned shape, in columns. */
function isLaidOutMore(settings: XmlNode | undefined, node: XmlNode): boolean {
  const { upright, anchorCtr, numCol } = settings?.attrs ?? {};
  const warp = child(settings, 'prstTxWarp')?.attrs.prst ?? 'textNoShape';
  const turn = numAttr(descend(node, 'spPr', 'xfrm')?.attrs.rot) ?? 0;
  return (
    warp !== 'textNoShape' ||
    (boolAttr(upright) && turn !== 0) ||
    boolAttr(anchorCtr) ||
    (numAttr(numCol) ?? 1) > 1
  );
}

/** Whether a piece of text has looks the app does not draw: outlines, gradients, shadows, spacing and capitals. */
function hasMoreText(props: XmlNode | undefined): boolean {
  const line = child(props, 'ln');
  return (
    (line !== undefined && child(line, 'noFill') === undefined && line.children.length > 0) ||
    child(props, 'gradFill') !== undefined ||
    child(props, 'blipFill') !== undefined ||
    (child(props, 'effectLst')?.children.length ?? 0) > 0 ||
    (numAttr(props?.attrs.spc) ?? 0) !== 0 ||
    (props?.attrs.cap ?? 'none') !== 'none'
  );
}

/** The one color for letters: their own, that in the middle of a gradient, or that of the outline of empty ones. */
function textColor(props: XmlNode | undefined, palette: Palette): string | null {
  const stops = childrenOf(child(child(props, 'gradFill'), 'gsLst'), 'gs').map((stop) => ({
    color: drawingColor(stop, palette),
    off: Math.abs((percentAttr(stop.attrs.pos) ?? 0) - 50),
  }));
  const middle = stops.sort((a, b) => a.off - b.off)[0]?.color ?? null;
  const outline = child(props, 'noFill') ? child(child(props, 'ln'), 'solidFill') : undefined;
  return drawingColor(child(props, 'solidFill'), palette) ?? middle ?? drawingColor(outline, palette);
}

/** How a piece of text with these properties looks, in the color `usual` when it says none. */
function runLook(props: XmlNode | undefined, usual: string | null, palette: Palette): RunFormat {
  const size = numAttr(props?.attrs.sz);
  const points =
    size === null ? null : normalizeFontSize(Math.max(6, Math.min(96, Math.round(size / 50) / 2)));
  const color = textColor(props, palette) ?? usual;
  // A name that starts with a plus stands for one of the theme's fonts, which is that of the worksheet.
  const face = child(props, 'latin')?.attrs.typeface ?? child(props, 'ea')?.attrs.typeface ?? '';
  const fontFamily = face.startsWith('+') ? null : normalizeFontFamily(face);
  const { u = 'none', strike = 'noStrike' } = props?.attrs ?? {};
  const baseline = numAttr(props?.attrs.baseline) ?? 0;
  return {
    bold: boolAttr(props?.attrs.b),
    italic: boolAttr(props?.attrs.i),
    underline: u !== 'none',
    strike: strike !== 'noStrike',
    ...(/dbl/i.test(u) ? { doubleUnderline: true } : {}),
    ...(baseline === 0 ? {} : { script: baseline > 0 ? ('super' as const) : ('sub' as const) }),
    ...(color ? { textColor: color } : {}),
    ...(fontFamily ? { fontFamily } : {}),
    ...(points === null ? {} : { fontSize: points }),
  };
}
