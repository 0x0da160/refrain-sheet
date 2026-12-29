// SPDX-License-Identifier: MIT
/**
 * Selected objects as one picture (Insert > Save as PNG Image… / Save as
 * SVG Image…, see `src/app/commands/object-export.ts`): a standalone SVG
 * with every object where the sheet has it, in its stacking order, on a
 * transparent background; the PNG is that SVG drawn on a canvas.
 *
 * The picture stands on its own, so nothing in it depends on the app's
 * stylesheet: shape text is SVG text (wrapped by measuring it, as the grid
 * wraps it), a picture is its own `data:` URL, a chart is its drawing.
 * Text with no colour of its own is black, since the picture is meant for
 * other documents, not for this app's theme. Nothing is parsed as markup:
 * every node is built and the result serialized.
 */
import type { RsfDocument } from '../core/rsf/document';
import { isMovedText, SCRIPT_SIZE } from '../core/workbook/cell/text-layout';
import type { RunFormat } from '../core/workbook/rich-text';
import { bytesToBase64, imageSize, type SheetImage } from '../core/workbook/sheet/images';
import { charLooks, TEXT_INSETS } from '../core/workbook/sheet/object-text';
import { type ObjectShadow, shadowOffset } from '../core/workbook/sheet/object-shadow';
import {
  hasLine,
  isLineKind,
  MAX_OBJECT_LINE_WIDTH,
  objectDefaults,
  type SheetObject,
} from '../core/workbook/sheet/objects';
import { fontFamilyCss } from '../app/cell-fonts';
import { imageDataUrl, loadedImage } from '../app/picture-image';
import { wrapRanges } from '../core/text-wrap';
import { reachOf, shapeSvg, textAreaOf } from './shape-svg';
import { chartSvg } from './sheet-object-view';
import { svgNode } from './svg';

const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const XLINK_NS = 'http://www.w3.org/1999/xlink';
/** Shape text: the grid's default size (px). */
const TEXT_SIZE = 12;
const LINE_HEIGHT = 1.3;
/** How far below the middle of a line its letters stand, as a share of their size. */
const BASELINE = 0.35;
const MAX_TEXT_LINES = 200;
/** A PNG is drawn at twice the size for sharp edges, but never wider or taller than this. */
const PNG_SCALE = 2;
const MAX_PNG_SIDE = 8192;

/** One object to draw and its top-left corner on the sheet (px at 100% zoom). */
export interface PlacedObject {
  o: SheetObject;
  x: number;
  y: number;
}

/** How shape text is set: the font family and a way to measure a line in a CSS font. */
export interface TextSetting {
  family: string;
  measure: (text: string, font: string) => number;
}

/** The box a placed object covers, rotation and line ends included. */
function coveredBox(item: PlacedObject): { left: number; top: number; right: number; bottom: number } {
  const { o, x, y } = item;
  const pad = isLineKind(o.kind)
    ? Math.ceil(Math.max(4, (o.strokeWidth ?? objectDefaults(o.kind).strokeWidth) * 2))
    : 0;
  const [cx, cy] = [o.width / 2, o.height / 2];
  const angle = ((o.rotation ?? 0) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const [left, top, right, bottom] = reachOf(o);
  const corners = [
    [left, top],
    [right, top],
    [left, bottom],
    [right, bottom],
  ].map(([px, py]) => [cx + (px - cx) * cos - (py - cy) * sin, cy + (px - cx) * sin + (py - cy) * cos]);
  const [xs, ys] = [0, 1].map((i) => corners.map((corner) => corner[i]));
  const [low, high] = [Math.min, Math.max].map((end) => [end(...xs), end(...ys)]);
  // Where the shadow goes beyond the object.
  const far = o.shadow
    ? shadowOffset({ ...o.shadow, turns: undefined }, o.shadow.turns ? -(o.rotation ?? 0) : 0)
    : [0, 0];
  const [before, after] = [Math.min, Math.max].map((end, side) =>
    far.map((by) => pad + Math.abs(end(0, by + (side === 0 ? -1 : 1) * (o.shadow?.blur ?? 0)))),
  );
  return {
    left: x + low[0] - before[0],
    top: y + low[1] - before[1],
    right: x + high[0] + after[0],
    bottom: y + high[1] + after[1],
  };
}

let shadows = 0;

/** The shadow of `o` as a filter over its own box and what goes past that. */
function shadowFilter(o: SheetObject, { color, clear, blur, ...shadow }: ObjectShadow): SVGElement {
  shadows += 1;
  const [dx, dy] = shadowOffset({ color, clear, blur, ...shadow }, o.rotation);
  const [left, top, right, bottom] = reachOf(o);
  const past = blur + shadow.distance + 2 * MAX_OBJECT_LINE_WIDTH;
  const filter = svgNode('filter', {
    id: `object-shadow-${shadows}`,
    filterUnits: 'userSpaceOnUse',
    x: left - past,
    y: top - past,
    width: right - left + 2 * past,
    height: bottom - top + 2 * past,
    'color-interpolation-filters': 'sRGB',
  });
  const look = { 'flood-color': color, 'flood-opacity': 1 - clear / 100 };
  filter.append(svgNode('feDropShadow', { dx, dy, stdDeviation: blur / 2, ...look }));
  return filter;
}

/** How a piece of text looks in the picture, by the attributes of its `<tspan>`. */
function pieceAttrs(look: RunFormat, family: string): Record<string, string | number> {
  const lines = [look.underline ? 'underline' : '', look.strike ? 'line-through' : ''].filter(Boolean);
  if (look.underline && look.doubleUnderline) lines.push('double');
  const isMoved = isMovedText(look.script);
  return {
    'font-family': look.fontFamily ? fontFamilyCss(look.fontFamily, family) : family,
    'font-size': sizeOf(look) * (isMoved ? SCRIPT_SIZE : 1),
    fill: look.textColor ?? '#000000',
    ...(look.bold ? { 'font-weight': '700' } : {}),
    ...(look.italic ? { 'font-style': 'italic' } : {}),
    ...(lines.length > 0 ? { 'text-decoration': lines.join(' ') } : {}),
    ...(isMoved ? { 'baseline-shift': look.script! } : {}),
  };
}

const sizeOf = ({ fontSize }: RunFormat): number => (fontSize ? (fontSize * 4) / 3 : TEXT_SIZE);

/** The CSS font of a piece of text, to measure it in. */
function fontOf(look: RunFormat, family: string): string {
  const { 'font-size': size, 'font-family': own } = pieceAttrs(look, family);
  return `${look.italic ? 'italic ' : ''}${look.bold ? '700 ' : ''}${size}px ${own}`;
}

/** The pieces of the characters from `start` to `end` that look the same, each with where it starts and ends. */
function piecesOf(looks: readonly RunFormat[], start: number, end: number): Array<[number, number]> {
  const pieces: Array<[number, number]> = [];
  for (let from = start, to = start; from < end; from = to) {
    while (to < end && looks[to] === looks[from]) to += 1;
    pieces.push([from, to]);
  }
  return pieces;
}

/** A shape's text as SVG text, wrapped to the area it has and clipped to the shape. */
function shapeText(o: SheetObject, text: TextSetting): SVGElement | null {
  if (isLineKind(o.kind) || !o.text) {
    return null;
  }
  const d = objectDefaults(o.kind);
  const words = o.text;
  const looks = charLooks(o);
  const [area, insets] = [textAreaOf(o, o.width, o.height), o.textInsets ?? TEXT_INSETS];
  const [left, top, right, bottom] = area.map((side, i) => (i < 2 ? side + insets[i] : side - insets[i]));
  // Text down the shape is laid out by the height of its area, around the middle of it.
  const isUpright = o.textDirection === undefined;
  const [along, deep] = isUpright ? [right - left, bottom - top] : [bottom - top, right - left];
  const measure = (piece: string, at: number): number =>
    at < 0
      ? text.measure(piece, fontOf(looks[0], text.family))
      : piecesOf(looks, at, at + piece.length).reduce(
          (sum, [from, to]) => sum + text.measure(words.slice(from, to), fontOf(looks[from], text.family)),
          0,
        );
  const lines = wrapRanges(words, measure, o.noWrap ? Infinity : along, MAX_TEXT_LINES);
  // A line is as high as its largest letters need.
  const sizes = lines.map(([start, end]) =>
    Math.max(...piecesOf(looks, start, Math.max(end, start + 1)).map(([from]) => sizeOf(looks[from] ?? {}))),
  );
  const align = o.align ?? d.align;
  const valign = o.valign ?? d.valign;
  const x = align === 'left' ? -along / 2 : align === 'right' ? along / 2 : 0;
  const total = sizes.reduce((sum, size) => sum + size * LINE_HEIGHT, 0);
  let y = valign === 'top' ? -deep / 2 : valign === 'bottom' ? deep / 2 - total : -total / 2;
  const box = svgNode('svg', {
    width: Math.max(o.width, 1),
    height: Math.max(o.height, 1),
    ...(o.noWrap ? { overflow: 'visible' } : {}),
  });
  // Upright letters down the shape are the browser's own vertical writing; sideways ones are turned.
  const isVertical = o.textDirection === 'vertical';
  const quarter = isUpright || isVertical ? 0 : o.textDirection === 'left' ? -90 : 90;
  const turn = quarter + (o.flipV ? 180 : 0);
  // What all of the text shares is said once.
  const isOne = piecesOf(looks, 0, looks.length).length === 1;
  const node = svgNode('text', {
    ...(isOne ? pieceAttrs(looks[0], text.family) : {}),
    'text-anchor': align === 'left' ? 'start' : align === 'right' ? 'end' : 'middle',
    ...(isVertical ? { 'dominant-baseline': 'central', 'writing-mode': 'vertical-rl' } : {}),
    transform: `translate(${(left + right) / 2} ${(top + bottom) / 2})${turn ? ` rotate(${turn})` : ''}`,
  });
  node.setAttributeNS(XML_NS, 'xml:space', 'preserve');
  lines.forEach(([start, end], i) => {
    const middle = y + (sizes[i] * LINE_HEIGHT) / 2;
    y += sizes[i] * LINE_HEIGHT;
    const place = isVertical ? { x: -middle, y: x } : { x, y: middle + sizes[i] * BASELINE };
    piecesOf(looks, start, end).forEach(([from, to], n) => {
      const own = isOne ? {} : pieceAttrs(looks[from], text.family);
      const span = svgNode('tspan', { ...(n === 0 ? place : {}), ...own });
      span.textContent = words.slice(from, to);
      node.append(span);
    });
  });
  box.append(node);
  return box;
}

/** A picture object: the part left after the crop, stretched to the box and mirrored as the object says. */
function pictureSvg(book: RsfDocument, o: SheetObject): SVGElement {
  const box = svgNode('svg', { width: Math.max(o.width, 1), height: Math.max(o.height, 1) });
  const image = o.image !== undefined ? book.images.get(o.image) : undefined;
  if (!image) {
    return box;
  }
  const crop = o.crop ?? { top: 0, right: 0, bottom: 0, left: 0 };
  const w = o.width / (1 - (crop.left + crop.right) / 100);
  const h = o.height / (1 - (crop.top + crop.bottom) / 100);
  const flip = svgNode('g', {
    transform: `translate(${o.flipH ? o.width : 0} ${o.flipV ? o.height : 0}) scale(${o.flipH ? -1 : 1} ${o.flipV ? -1 : 1})`,
  });
  const url = imageDataUrl(image);
  const picture = svgNode('image', {
    href: url,
    x: (-crop.left / 100) * w,
    y: (-crop.top / 100) * h,
    width: w,
    height: h,
    preserveAspectRatio: 'none',
  });
  // Older SVG readers know only the XLink form.
  picture.setAttributeNS(XLINK_NS, 'xlink:href', url);
  flip.append(picture);
  box.append(flip);
  return box;
}

/** One object's drawing, in its own box (0, 0)–(width, height). */
function objectSvg(book: RsfDocument, o: SheetObject, text: TextSetting): SVGElement[] {
  if (o.kind === 'image') {
    const line = hasLine(o) ? shapeSvg(o, o.width, o.height, 1) : null;
    line?.removeAttribute('class');
    line?.removeAttribute('aria-hidden');
    return [pictureSvg(book, o), ...(line ? [line] : [])];
  }
  if (o.kind === 'chart') {
    const chart = chartSvg(book, o, o.width, o.height, 1);
    chart.removeAttribute('class');
    chart.style.fontFamily = '';
    const { font } = o.chart?.card ?? {};
    chart.setAttribute('font-family', font ? fontFamilyCss(font, text.family) : text.family);
    return [chart];
  }
  const shape = shapeSvg(o, o.width, o.height, 1);
  shape.removeAttribute('class');
  shape.removeAttribute('aria-hidden');
  shape.setAttribute('overflow', 'visible');
  shape.querySelector('.sheet-object-hit')?.remove();
  const words = shapeText(o, text);
  return words ? [shape, words] : [shape];
}

/**
 * `items` (bottom to top) as one SVG just big enough to hold them, with
 * their places relative to each other kept. Null when there is nothing to draw.
 */
export function objectsSvg(
  book: RsfDocument,
  items: readonly PlacedObject[],
  text: TextSetting,
): { svg: SVGElement; width: number; height: number } | null {
  if (items.length === 0) {
    return null;
  }
  const boxes = items.map(coveredBox);
  const left = Math.floor(Math.min(...boxes.map((b) => b.left)));
  const top = Math.floor(Math.min(...boxes.map((b) => b.top)));
  const width = Math.max(1, Math.ceil(Math.max(...boxes.map((b) => b.right))) - left);
  const height = Math.max(1, Math.ceil(Math.max(...boxes.map((b) => b.bottom))) - top);
  const svg = svgNode('svg', { width, height, viewBox: `0 0 ${width} ${height}` });
  for (const { o, x, y } of items) {
    const rotate = o.rotation ? ` rotate(${o.rotation} ${o.width / 2} ${o.height / 2})` : '';
    const group = svgNode('g', { transform: `translate(${x - left} ${y - top})${rotate}` });
    if (o.shadow) {
      const filter = shadowFilter(o, o.shadow);
      group.setAttribute('filter', `url(#${filter.id})`);
      group.append(filter);
    }
    group.append(...objectSvg(book, o, text));
    svg.append(group);
  }
  return { svg, width, height };
}

/** The SVG as a file's text. */
export function svgFileText(svg: SVGElement): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(svg)}\n`;
}

/** The SVG drawn on a transparent canvas as PNG bytes, or null when the browser cannot draw it. */
function svgToPng(doc: Document, markup: string, width: number, height: number): Promise<Uint8Array | null> {
  const url = `data:image/svg+xml;base64,${bytesToBase64(new TextEncoder().encode(markup))}`;
  return drawPng(doc, url, width, height, PNG_SCALE);
}

/** A picture as PNG bytes: a drawing at twice its size, any other at its own. Null when the browser cannot draw it. */
export async function pictureToPng(doc: Document, image: SheetImage): Promise<Uint8Array | null> {
  const size = imageSize(image);
  return size
    ? drawPng(
        doc,
        imageDataUrl(image),
        size.width,
        size.height,
        image.type === 'image/svg+xml' ? PNG_SCALE : 1,
      )
    : null;
}

async function drawPng(
  doc: Document,
  url: string,
  width: number,
  height: number,
  atScale: number,
): Promise<Uint8Array | null> {
  const scale = Math.min(atScale, MAX_PNG_SIDE / Math.max(width, height));
  const canvas = doc.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return null;
  }
  const image = await loadedImage(url);
  if (!image) {
    return null;
  }
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
}

/** A measure for shape text: a canvas where there is one, else an estimate (wide characters count double). */
export function textMeasure(doc: Document): TextSetting['measure'] {
  const ctx =
    typeof doc.defaultView?.CanvasRenderingContext2D === 'function'
      ? doc.createElement('canvas').getContext('2d')
      : null;
  if (ctx) {
    return (s, font) => {
      ctx.font = font;
      return ctx.measureText(s).width;
    };
  }
  return (s, font) => {
    const size = Number(/([\d.]+)px/.exec(font)?.[1] ?? TEXT_SIZE);
    return Array.from(s).reduce((sum, ch) => sum + (ch.charCodeAt(0) > 0x2e7f ? size : size * 0.6), 0);
  };
}

/** `items` as the bytes of a PNG or SVG file, or null when the browser cannot draw it. */
export async function objectImageBytes(
  doc: Document,
  book: RsfDocument,
  items: readonly PlacedObject[],
  format: 'png' | 'svg',
  text: TextSetting,
): Promise<Uint8Array | null> {
  const drawn = objectsSvg(book, items, text);
  if (!drawn) {
    return null;
  }
  const markup = svgFileText(drawn.svg);
  return format === 'svg'
    ? new TextEncoder().encode(markup)
    : svgToPng(doc, markup, drawn.width, drawn.height);
}
