// SPDX-License-Identifier: MIT
/**
 * The drawing of a worksheet: pictures, shapes and charts as the app's
 * objects. A drawing places each one by the cells its corners are in; the
 * app's rows and columns are not the same size, so an object keeps its first
 * cell and its own size.
 */
import type { SheetImage } from '../../../workbook/sheet/images';
import { MAX_IMAGE_BYTES, sniffImageType } from '../../../workbook/sheet/images';
import {
  MAX_OBJECT_EXTENT,
  MAX_OBJECT_NAME_LENGTH,
  MAX_OBJECT_TEXT_LENGTH,
  MAX_SHEET_OBJECTS,
  type SheetObject,
  type SheetObjectKind,
} from '../../../workbook/sheet/objects';
import type { Axis } from '../axis';
import type { Palette } from '../color';
import type { LossLog } from '../losses';
import { alternateBranch, type Relationship, type XlsxPackage } from '../package';
import type { SheetGeometry } from '../sheet/geometry';
import type { FormulaScope } from './formula';
import { isPictureOther } from './left-out';
import { goalOf } from './links';
import {
  boolAttr,
  child,
  childrenOf,
  descend,
  descendants,
  numAttr,
  percentAttr,
  type XmlNode,
} from '../xml';
import { readShadow } from '../shadow';
import { EMU, pictureLine, readShape } from './shape';

/** An object before its worksheet exists: a chart still names its part. */
export interface ReadObject {
  /** Everything but the id; `row` and `col` may lie outside the worksheet's cells. */
  object: Omit<SheetObject, 'id'>;
  /** Where its element is in the drawing: the place among its siblings of each element on the way to it. Null: not there. */
  path: string | null;
  picture?: SheetImage;
  chartPart?: string;
  /** The cells whose texts a control offers, and which of them it shows first: a list from 0, a drop-down list from 1. */
  choices?: { range: string; first: number };
}

export interface DrawingContext {
  pack: XlsxPackage;
  /** The drawing part. */
  path: string;
  palette: Palette;
  /** What places in the file may be named by. */
  scope: FormulaScope;
  /** The worksheet's name in the app. */
  sheet: string;
  geometry: SheetGeometry;
  /** The pictures of the file read so far, by part (null: not one the app shows). */
  pictures: Map<string, SheetImage | null>;
  losses: LossLog;
}

/** A point in a cell. */
interface Place {
  row: number;
  col: number;
  dx: number;
  dy: number;
}

interface Box extends Place {
  width: number;
  height: number;
  /** Set for the box an object has before it is turned; an anchor has the one it fills after that. */
  upright?: true;
}

/** Read the drawing part at `ctx.path`, bottom object first. */
export function readDrawing(ctx: DrawingContext): ReadObject[] {
  const root = ctx.pack.xml(ctx.path);
  const out: ReadObject[] = [];
  let groups = 0;
  for (const [i, anchor] of (root?.children ?? []).entries()) {
    const box = boxOf(anchor, ctx.geometry);
    if (!box) {
      continue;
    }
    for (const [j, raw] of anchor.children.entries()) {
      const branch = raw.name === 'AlternateContent' ? alternateBranch(raw) : undefined;
      const node = branch ? branch.children[0] : raw;
      const path = branch ? `${i}/${j}/${raw.children.indexOf(branch)}/0` : `${i}/${j}`;
      if (!node) {
        continue;
      }
      if (branch?.name === 'Fallback' && descendants(raw, 'chart').length > 0) {
        // A chart of a newer kind: what stands in for it only says that it is not shown.
        ctx.losses.add('chart', ctx.sheet, box.row, box.col);
      }
      if (node.name === 'grpSp') {
        groups += 1;
        readGroup(node, path, box, `g${groups}`, ctx, out);
      } else {
        addObject(node, path, box, null, ctx, out);
      }
    }
  }
  return out;
}

/** The elements that are objects, for counting those past the limit without reading them. */
const OBJECT_ELEMENTS = new Set(['pic', 'sp', 'cxnSp', 'graphicFrame']);

/** Read the object at `node` into `out`, or count it when the worksheet has all it can hold. */
function addObject(
  node: XmlNode,
  path: string,
  box: Box,
  group: string | null,
  ctx: DrawingContext,
  out: ReadObject[],
): void {
  if (out.length >= MAX_SHEET_OBJECTS) {
    ctx.losses.add('shape', ctx.sheet, -1, -1, OBJECT_ELEMENTS.has(node.name) ? 1 : 0);
    return;
  }
  const read = readObject(node, box, ctx);
  if (read) {
    const link = readLink(node, read.object, ctx);
    const object = { ...read.object, ...(link ? { link } : {}), ...(group === null ? {} : { group }) };
    out.push({ ...read, path, object });
  }
}

const clickOf = (node: XmlNode): XmlNode | undefined => descend(node.children[0], 'cNvPr', 'hlinkClick');

/** Where a click on the object at `node` leads, or null. */
function readLink(node: XmlNode, { row, col }: { row: number; col: number }, ctx: DrawingContext) {
  const click = clickOf(node);
  if (!click) {
    return null;
  }
  const relationship = (id: string): Relationship | undefined => ctx.pack.rel(ctx.path, id);
  const goal = goalOf(click.attrs, { relationship, scope: ctx.scope });
  if (!goal) ctx.losses.add('hyperlink', ctx.sheet, row, col);
  return goal;
}

// ----- Placement -----

const px = (emu: string | undefined): number => (numAttr(emu) ?? 0) / EMU;
const clampExtent = (n: number): number => Math.max(0, Math.min(MAX_OBJECT_EXTENT, n));

/** Where an anchor puts its object, in the file's own pixels. */
export function boxOf(anchor: XmlNode, geometry: SheetGeometry): Box | null {
  const from = corner(child(anchor, 'from'), geometry);
  const ext = child(anchor, 'ext');
  if (anchor.name === 'absoluteAnchor') {
    const pos = child(anchor, 'pos');
    return ext && pos ? { ...cellAt(px(pos.attrs.x), px(pos.attrs.y), geometry), ...sizeOf(ext) } : null;
  }
  if (!from) {
    return null;
  }
  if (anchor.name === 'oneCellAnchor') {
    return ext ? { ...from, ...sizeOf(ext) } : null;
  }
  const to = corner(child(anchor, 'to'), geometry);
  if (anchor.name !== 'twoCellAnchor' || !to) {
    return null;
  }
  return boxBetween(from, to, geometry);
}

/** The box from a place in one cell to a place in another. */
export function boxBetween(from: Place, to: Place, geometry: SheetGeometry): Box | null {
  if (![from, to].every(({ row, col }) => validIndex(row, 1_048_576) && validIndex(col, 16_384))) {
    return null;
  }
  const between = (axis: Axis, a: number, b: number): number => (a < b ? axis.start(b) - axis.start(a) : 0);
  const width = to.dx - from.dx + between(geometry.cols, from.col, to.col);
  const height = to.dy - from.dy + between(geometry.rows, from.row, to.row);
  return { ...from, width: clampExtent(width), height: clampExtent(height) };
}

const sizeOf = (ext: XmlNode): { width: number; height: number } => ({
  width: clampExtent(px(ext.attrs.cx)),
  height: clampExtent(px(ext.attrs.cy)),
});

function corner(
  node: XmlNode | undefined,
  geometry: SheetGeometry,
): { row: number; col: number; dx: number; dy: number } | null {
  const row = numAttr(child(node, 'row')?.text);
  const col = numAttr(child(node, 'col')?.text);
  if (row === null || col === null || !validIndex(row, 1_048_576) || !validIndex(col, 16_384)) {
    return null;
  }
  // An offset past the cell's edge stops at the edge.
  const dx = Math.min(px(child(node, 'colOff')?.text), geometry.cols.size(col));
  const dy = Math.min(px(child(node, 'rowOff')?.text), geometry.rows.size(row));
  return { row, col, dx: clampExtent(dx), dy: clampExtent(dy) };
}

const validIndex = (n: number, limit: number): boolean => Number.isInteger(n) && n >= 0 && n < limit;

/** The cell a point is in, and how far into it. */
function cellAt(x: number, y: number, geometry: SheetGeometry): Omit<Box, 'width' | 'height'> {
  // Less than half a pixel before the next cell is in that one.
  const on = (axis: Axis, at: number): ReturnType<Axis['at']> => {
    const own = axis.at(at);
    return axis.size(own.index) - own.offset < 0.5 ? axis.at(at + 0.5) : own;
  };
  const { index: col, offset: dx } = on(geometry.cols, clampExtent(x));
  const { index: row, offset: dy } = on(geometry.rows, clampExtent(y));
  return { row, col, dx, dy };
}

/** A group's members, each placed by its share of the group's box and sharing a group id. */
function readGroup(
  node: XmlNode,
  path: string,
  box: Box,
  group: string,
  ctx: DrawingContext,
  out: ReadObject[],
): void {
  // The app has links on objects, and this one is on all of them together.
  if (clickOf(node)) {
    ctx.losses.add('hyperlink', ctx.sheet, box.row, box.col);
  }
  const xfrm = descend(node, 'grpSpPr', 'xfrm');
  const origin = child(xfrm, 'chOff');
  const extent = child(xfrm, 'chExt');
  const [baseX, baseY] = [px(origin?.attrs.x), px(origin?.attrs.y)];
  const scaleX = box.width / (px(extent?.attrs.cx) || box.width || 1);
  const scaleY = box.height / (px(extent?.attrs.cy) || box.height || 1);
  const { geometry } = ctx;
  const left = box.dx + geometry.cols.start(box.col);
  const top = box.dy + geometry.rows.start(box.row);
  for (const [i, member] of node.children.entries()) {
    const own =
      descend(member, 'spPr', 'xfrm') ?? child(member, 'xfrm') ?? descend(member, 'grpSpPr', 'xfrm');
    const off = child(own, 'off');
    const ext = child(own, 'ext');
    if (!off || !ext) {
      continue;
    }
    const place: Box = {
      ...cellAt(
        left + (px(off.attrs.x) - baseX) * scaleX,
        top + (px(off.attrs.y) - baseY) * scaleY,
        geometry,
      ),
      width: clampExtent(px(ext.attrs.cx) * scaleX),
      height: clampExtent(px(ext.attrs.cy) * scaleY),
      upright: true,
    };
    if (member.name === 'grpSp') {
      readGroup(member, `${path}/${i}`, place, group, ctx, out);
      continue;
    }
    addObject(member, `${path}/${i}`, place, group, ctx, out);
  }
}

// ----- Objects -----

function readObject(node: XmlNode, box: Box, ctx: DrawingContext): Omit<ReadObject, 'path'> | null {
  switch (node.name) {
    case 'pic':
      return readPicture(node, box, ctx);
    case 'sp':
    case 'cxnSp': {
      const { object, isExact } = readShape(
        node,
        (kind) => common(node, kind, box, ctx.geometry),
        ctx.palette,
      );
      if (!isExact) ctx.losses.add('shapeDetail', ctx.sheet, box.row, box.col);
      return { object };
    }
    case 'graphicFrame': {
      const chart = descend(node, 'graphic', 'graphicData', 'chart');
      const part = chart && ctx.pack.partOf(ctx.path, chart.attrs.id);
      if (!part) {
        ctx.losses.add(chart ? 'chart' : 'shape', ctx.sheet, box.row, box.col);
        return null;
      }
      return { object: { ...common(node, 'chart', box, ctx.geometry), kind: 'chart' }, chartPart: part };
    }
    default:
      return null;
  }
}

const DEFAULT_NAMES: Readonly<Record<SheetObjectKind, string>> = {
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  line: 'Line',
  arrow: 'Arrow',
  text: 'Text',
  image: 'Picture',
  chart: 'Chart',
};

/** Whether an object turned by `degrees` lies on its side: its anchor then has the box it fills after turning. */
export const isOnSide = (degrees: number): boolean =>
  (degrees >= 45 && degrees < 135) || (degrees >= 225 && degrees < 315);

/** What an object is said to show, for those who do not see it. */
function altOf({ descr = '', title = '' }: Readonly<Record<string, string>>): Pick<SheetObject, 'alt'> {
  const text = (descr.trim() === '' ? title : descr)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, ' ')
    .trim();
  return text === '' ? {} : { alt: text.slice(0, MAX_OBJECT_TEXT_LENGTH) };
}

/** The name, place, size, rotation and visibility every object has. */
function common(
  node: XmlNode,
  kind: SheetObjectKind,
  box: Box,
  geometry: SheetGeometry,
): Omit<SheetObject, 'id'> {
  const props = node.children.find((c) => c.name.startsWith('nv'))?.children.find((c) => c.name === 'cNvPr');
  // eslint-disable-next-line no-control-regex
  const name = (props?.attrs.name ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  const xfrm = descend(node, 'spPr', 'xfrm');
  const turn = ((((numAttr(xfrm?.attrs.rot) ?? 0) / 60_000) % 360) + 360) % 360;
  let { row, col, dx, dy, width, height } = box;
  if (!box.upright && isOnSide(turn)) {
    // An object on its side is anchored by the box it fills after turning.
    const x = geometry.cols.start(col) + dx + (width - height) / 2;
    const y = geometry.rows.start(row) + dy + (height - width) / 2;
    ({ row, col, dx, dy } = cellAt(x, y, geometry));
    [width, height] = [height, width];
  }
  return {
    name: name.slice(0, MAX_OBJECT_NAME_LENGTH) || DEFAULT_NAMES[kind],
    ...altOf(props?.attrs ?? {}),
    kind,
    row,
    col,
    dx: Math.round(dx),
    dy: Math.round(dy),
    width: Math.round(width),
    height: Math.round(height),
    ...(turn === 0 ? {} : { rotation: turn }),
    ...(boolAttr(xfrm?.attrs.flipH) ? { flipH: true as const } : {}),
    ...(boolAttr(xfrm?.attrs.flipV) ? { flipV: true as const } : {}),
    ...(boolAttr(props?.attrs.hidden) ? { hidden: true as const } : {}),
  };
}

function readPicture(node: XmlNode, box: Box, ctx: DrawingContext): Omit<ReadObject, 'path'> | null {
  const lost = (): null => {
    ctx.losses.add('picture', ctx.sheet, box.row, box.col);
    return null;
  };
  const fill = child(node, 'blipFill');
  const blip = child(fill, 'blip');
  // An SVG picture keeps a bitmap copy for applications that cannot draw it; the original is in an extension.
  const svg = childrenOf(child(blip, 'extLst'), 'ext')
    .flatMap((ext) => childrenOf(ext, 'svgBlip'))
    .map((own) => own.attrs.embed)[0];
  for (const id of [svg, blip?.attrs.embed]) {
    const part = ctx.pack.partOf(ctx.path, id);
    const picture = part === null ? null : pictureOf(part, ctx);
    if (!picture) {
      continue;
    }
    const crop = child(fill, 'srcRect')?.attrs;
    const side = (value: string | undefined): number =>
      Math.max(0, Math.min(99, Math.round((percentAttr(value) ?? 0) * 100) / 100));
    const cut = { top: side(crop?.t), right: side(crop?.r), bottom: side(crop?.b), left: side(crop?.l) };
    const cropped =
      Object.values(cut).some((v) => v > 0) && cut.top + cut.bottom < 100 && cut.left + cut.right < 100;
    const { look, isExact } = readShadow(child(node, 'spPr'), ctx.palette);
    if (isPictureOther(node, !isExact)) ctx.losses.add('pictureDetail', ctx.sheet, box.row, box.col);
    const line = pictureLine(node, ctx.palette);
    const object = { ...common(node, 'image', box, ctx.geometry), ...line, ...look };
    return { object: { ...object, ...(cropped ? { crop: cut } : {}) }, picture };
  }
  return lost();
}

/** The picture in `part`, read once however many objects show it; null when the app cannot show it. */
export function pictureOf(
  part: string,
  { pack, pictures }: Pick<DrawingContext, 'pack' | 'pictures'>,
): SheetImage | null {
  let picture = pictures.get(part);
  if (picture === undefined) {
    const read = pack.read(part, MAX_IMAGE_BYTES);
    // No type: a metafile, a TIFF or another type a browser does not show.
    const type = read.ok ? sniffImageType(read.bytes) : null;
    picture = read.ok && type !== null ? { type, bytes: read.bytes } : null;
    pictures.set(part, picture);
  }
  return picture;
}
