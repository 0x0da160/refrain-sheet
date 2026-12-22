// SPDX-License-Identifier: MIT
/**
 * The objects over a worksheet as a drawing part, as `drawing-read.ts` reads
 * them back: each hangs on its cell and keeps its own size.
 */
import { isLineKind, objectDefaults, type SheetObject } from '../../workbook/sheet-objects';
import { EMU } from './drawing-read';
import { DRAWING_NS, escapeXml, RELATIONSHIP_NS, tag } from './xml';

const SHEET_DRAWING_NS = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing';
const CHART_NS = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
/** The size of an object's text when it sets none, points: the app's cells' 13 px. */
const TEXT_POINTS = 10;
const MAX_ROWS = 1_048_576;
const MAX_COLS = 16_384;

/** The parts an object needs besides the drawing, as relationship ids of the drawing. */
export interface ObjectParts {
  picture?: { bitmap: string; svg?: string };
  chart?: string;
}

/** The sizes of the worksheet's columns and rows in the file, px. */
export interface SheetSizes {
  colWidth(col: number): number;
  rowHeight(row: number): number;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

const emu = (px: number): number => Math.round(px * EMU);

/** The drawing of `objects`, bottom first; `partsOf` null leaves an object out. */
export function drawingXml(
  objects: readonly SheetObject[],
  sizes: SheetSizes,
  partsOf: (object: SheetObject) => ObjectParts | null,
): string {
  const place = new Placement(sizes);
  let id = 1;
  const element = (object: SheetObject, parts: ObjectParts): string =>
    objectXml(object, place.boxOf(object), (id += 1), parts);
  const written = objects.flatMap((object) => {
    const parts = partsOf(object);
    return parts ? [{ object, parts }] : [];
  });
  const done = new Set<string>();
  const anchors = written.map(({ object, parts }) => {
    const { group } = object;
    if (group === undefined) {
      return place.anchor(place.frameOf(object), element(object, parts));
    }
    if (done.has(group)) {
      return '';
    }
    done.add(group);
    const members = written.filter((other) => other.object.group === group);
    if (members.length === 1) {
      return place.anchor(place.frameOf(object), element(object, parts));
    }
    const frame = around(members.map((member) => place.frameOf(member.object)));
    id += 1;
    const head =
      `<xdr:nvGrpSpPr>${tag('xdr:cNvPr', { id, name: `Group ${done.size}` })}<xdr:cNvGrpSpPr/></xdr:nvGrpSpPr>` +
      `<xdr:grpSpPr><a:xfrm>${corners(frame)}${corners(frame, 'ch')}</a:xfrm></xdr:grpSpPr>`;
    const body = members.map((member) => element(member.object, member.parts)).join('');
    return place.anchor(frame, `<xdr:grpSp>${head}${body}</xdr:grpSp>`);
  });
  return `<xdr:wsDr xmlns:xdr="${SHEET_DRAWING_NS}" xmlns:a="${DRAWING_NS}">${anchors.join('')}</xdr:wsDr>`;
}

/** Where objects are, in pixels from the worksheet's corner and in cells. */
class Placement {
  /** The left edge of each column and the top edge of each row, as far as asked for. */
  private readonly lefts = [0];
  private readonly tops = [0];

  constructor(private readonly sizes: SheetSizes) {}

  /** The object's own box, before turning. An offset past its cell stops at the cell's edge. */
  boxOf({ row, col, dx, dy, width, height }: SheetObject): Box {
    return {
      x: this.left(col) + Math.min(dx, this.sizes.colWidth(col)),
      y: this.top(row) + Math.min(dy, this.sizes.rowHeight(row)),
      width,
      height,
    };
  }

  /** The box the format places an object by: one on its side by the box it fills after turning. */
  frameOf(object: SheetObject): Box {
    const box = this.boxOf(object);
    const turn = object.rotation ?? 0;
    if (!((turn >= 45 && turn < 135) || (turn >= 225 && turn < 315))) {
      return box;
    }
    const { x, y, width, height } = box;
    return {
      x: Math.max(0, x + (width - height) / 2),
      y: Math.max(0, y + (height - width) / 2),
      width: height,
      height: width,
    };
  }

  anchor({ x, y, width, height }: Box, content: string): string {
    const [col, colOff] = locate(x, (c) => this.left(c), MAX_COLS);
    const [row, rowOff] = locate(y, (r) => this.top(r), MAX_ROWS);
    return (
      `<xdr:oneCellAnchor><xdr:from><xdr:col>${col}</xdr:col><xdr:colOff>${emu(colOff)}</xdr:colOff>` +
      `<xdr:row>${row}</xdr:row><xdr:rowOff>${emu(rowOff)}</xdr:rowOff></xdr:from>` +
      `${tag('xdr:ext', { cx: emu(width), cy: emu(height) })}${content}<xdr:clientData/></xdr:oneCellAnchor>`
    );
  }

  private left(col: number): number {
    return edge(this.lefts, col, (c) => this.sizes.colWidth(c));
  }

  private top(row: number): number {
    return edge(this.tops, row, (r) => this.sizes.rowHeight(r));
  }
}

function edge(edges: number[], index: number, sizeOf: (index: number) => number): number {
  while (edges.length <= index) {
    edges.push(edges[edges.length - 1] + sizeOf(edges.length - 1));
  }
  return edges[index];
}

/** The last row or column that starts at or before `at`, and how far into it that is. */
function locate(
  at: number,
  edgeOf: (index: number) => number,
  count: number,
): [index: number, offset: number] {
  let index = 0;
  while (index + 1 < count && edgeOf(index + 1) <= at) index += 1;
  return [index, at - edgeOf(index)];
}

function around(boxes: readonly Box[]): Box {
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return {
    x,
    y,
    width: Math.max(...boxes.map((b) => b.x + b.width)) - x,
    height: Math.max(...boxes.map((b) => b.y + b.height)) - y,
  };
}

/** `<a:off>` and `<a:ext>`; with `ch`, the same box as the space a group's members are placed in. */
function corners({ x, y, width, height }: Box, space: '' | 'ch' = ''): string {
  const name = (own: 'off' | 'ext'): string => `a:${space === '' ? own : own === 'off' ? 'chOff' : 'chExt'}`;
  return tag(name('off'), { x: emu(x), y: emu(y) }) + tag(name('ext'), { cx: emu(width), cy: emu(height) });
}

// ----- Objects -----

function objectXml(object: SheetObject, box: Box, id: number, parts: ObjectParts): string {
  const props = tag('xdr:cNvPr', { id, name: object.name, hidden: object.hidden });
  const xfrm = (element: string): string =>
    tag(
      element,
      {
        rot: object.rotation ? Math.round(object.rotation * 60_000) : undefined,
        flipH: object.flipH,
        flipV: object.flipV,
      },
      corners(box),
    );
  if (parts.chart !== undefined) {
    return (
      `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr>${props}<xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>` +
      `${xfrm('xdr:xfrm')}<a:graphic><a:graphicData uri="${CHART_NS}">` +
      `<c:chart xmlns:c="${CHART_NS}" xmlns:r="${RELATIONSHIP_NS}" r:id="${parts.chart}"/>` +
      '</a:graphicData></a:graphic></xdr:graphicFrame>'
    );
  }
  if (parts.picture) {
    const { crop, aspectFree } = object;
    const cut = crop
      ? tag('a:srcRect', {
          l: share(crop.left),
          t: share(crop.top),
          r: share(crop.right),
          b: share(crop.bottom),
        })
      : '';
    return (
      `<xdr:pic><xdr:nvPicPr>${props}<xdr:cNvPicPr>${tag('a:picLocks', { noChangeAspect: !aspectFree })}</xdr:cNvPicPr></xdr:nvPicPr>` +
      `<xdr:blipFill>${blip(parts.picture)}${cut}<a:stretch><a:fillRect/></a:stretch></xdr:blipFill>` +
      `<xdr:spPr>${xfrm('a:xfrm')}${geometry('rect')}</xdr:spPr></xdr:pic>`
    );
  }
  return shapeXml(object, props, xfrm('a:xfrm'));
}

const share = (percent: number): number | undefined => (percent > 0 ? Math.round(percent * 1000) : undefined);
const geometry = (preset: string): string => `<a:prstGeom prst="${preset}"><a:avLst/></a:prstGeom>`;

/** A picture; a drawing kept as SVG names both itself and the bitmap for applications that cannot draw it. */
function blip({ bitmap, svg }: { bitmap: string; svg?: string }): string {
  const own =
    svg === undefined
      ? ''
      : '<a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}">' +
        '<asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" ' +
        `r:embed="${svg}"/></a:ext></a:extLst>`;
  return `<a:blip xmlns:r="${RELATIONSHIP_NS}" r:embed="${bitmap}">${own}</a:blip>`;
}

const paint = (color: string): string =>
  color === 'none'
    ? '<a:noFill/>'
    : `<a:solidFill>${tag('a:srgbClr', { val: color.slice(1).toUpperCase() })}</a:solidFill>`;

function shapeXml(object: SheetObject, props: string, xfrm: string): string {
  const { kind } = object;
  const defaults = objectDefaults(kind);
  const line = isLineKind(kind);
  const width = emu(object.strokeWidth ?? defaults.strokeWidth);
  const outline =
    `<a:ln w="${width}">${paint(object.stroke ?? defaults.stroke)}` +
    `${kind === 'arrow' ? '<a:tailEnd type="triangle"/>' : ''}</a:ln>`;
  const look = `<xdr:spPr>${xfrm}${geometry(line ? 'line' : kind === 'ellipse' ? 'ellipse' : 'rect')}`;
  if (line) {
    return (
      `<xdr:cxnSp macro=""><xdr:nvCxnSpPr>${props}<xdr:cNvCxnSpPr/></xdr:nvCxnSpPr>` +
      `${look}${outline}</xdr:spPr></xdr:cxnSp>`
    );
  }
  return (
    `<xdr:sp macro="" textlink=""><xdr:nvSpPr>${props}${tag('xdr:cNvSpPr', { txBox: kind === 'text' })}</xdr:nvSpPr>` +
    `${look}${paint(object.fill ?? defaults.fill)}${outline}</xdr:spPr>${textXml(object, defaults)}</xdr:sp>`
  );
}

const ALIGN = { left: 'l', center: 'ctr', right: 'r' } as const;
const VALIGN = { top: 't', middle: 'ctr', bottom: 'b' } as const;

function textXml(object: SheetObject, defaults: ReturnType<typeof objectDefaults>): string {
  const look = (element: string): string =>
    tag(
      element,
      {
        sz: Math.round((object.fontSize ?? TEXT_POINTS) * 100),
        b: object.bold,
        i: object.italic,
      },
      paint(object.textColor ?? '#000000'),
    );
  const align = tag('a:pPr', { algn: ALIGN[object.align ?? defaults.align] });
  const paragraphs = (object.text ?? '')
    .split('\n')
    .map((text) =>
      text === ''
        ? `<a:p>${align}${look('a:endParaRPr')}</a:p>`
        : `<a:p>${align}<a:r>${look('a:rPr')}<a:t>${escapeXml(text)}</a:t></a:r></a:p>`,
    );
  return `<xdr:txBody>${tag('a:bodyPr', {
    wrap: 'square',
    lIns: emu(6),
    tIns: emu(4),
    rIns: emu(6),
    bIns: emu(4),
    anchor: VALIGN[object.valign ?? defaults.valign],
  })}<a:lstStyle/>${paragraphs.join('')}</xdr:txBody>`;
}
