// SPDX-License-Identifier: MIT
/**
 * A worksheet's comments as the format's notes: the text in one part, and
 * the box each shows in as a shape in another, which older applications
 * draw it from.
 */
import { cellLabel } from '../../../formula';
import { textElement } from './shared-strings';
import { halfWidths } from '../sizes';
import { attrs, escapeXml, SPREADSHEET_NS, tag } from '../xml';

export interface SheetComment {
  row: number;
  col: number;
  text: string;
}

/** The size of the text in a note's box, points. */
const NOTE_POINTS = 9;

export function commentsXml(
  comments: readonly SheetComment[],
  font: string,
  namespace = SPREADSHEET_NS,
): string {
  const list = comments.map((comment) => commentElement(comment, font, 0));
  return (
    `<comments xmlns="${namespace}"><authors><author></author></authors>` +
    `<commentList>${list.join('')}</commentList></comments>`
  );
}

/** One note, by the author at a place in the list of them. */
export function commentElement({ row, col, text }: SheetComment, font: string, author: number): string {
  const look = `<rPr>${tag('sz', { val: NOTE_POINTS })}${tag('rFont', { val: font })}</rPr>`;
  return (
    `<comment ref="${cellLabel(row, col)}" authorId="${author}">` +
    `<text><r>${look}${textElement(text)}</r></text></comment>`
  );
}

/** Columns a box is wide, and how many half-width characters that holds. */
const BOX_COLUMNS = 2;
const LINE_UNITS = 28;
const MAX_LINES = 24;

/** The namespaces of the part with the boxes, by the prefixes this app writes for them. */
export const SHAPE_NAMESPACES = {
  'xmlns:v': 'urn:schemas-microsoft-com:vml',
  'xmlns:o': 'urn:schemas-microsoft-com:office:office',
  'xmlns:x': 'urn:schemas-microsoft-com:office:excel',
};

/** What every box is a shape of. */
export const NOTE_SHAPE_TYPE =
  '<v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe">' +
  '<v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype>';

/** The boxes, hidden until their cell is pointed at. `sheet` (from 1) keeps shape ids apart between worksheets. */
export function commentShapes(
  comments: readonly SheetComment[],
  sheet: number,
  /** The other shapes of the part, which lie over the boxes: what they are shapes of, and each by its id and order. */
  others: { type: string; shapes: ReadonlyArray<(id: number, order: number) => string> } = NO_SHAPES,
): string {
  const all = [
    ...comments.map((comment) => (id: number, order: number) => commentShape(comment, id, order)),
    ...others.shapes,
  ];
  const shapes = all.map((shape, i) => shape(sheet * 1024 + i + 1, i + 1));
  return (
    `<xml${attrs(SHAPE_NAMESPACES)}>` +
    `<o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="${escapeXml(shapeIdBlocks(sheet, all.length))}"/></o:shapelayout>` +
    `${NOTE_SHAPE_TYPE}${others.type}${shapes.join('')}</xml>`
  );
}
const NO_SHAPES = { type: '', shapes: [] };

/** The box of one note; those with a higher `order` lie over the others. */
export function commentShape({ row, col, text }: SheetComment, id: number, order: number): string {
  const lines = text
    .split('\n')
    .reduce((sum, line) => sum + Math.max(1, Math.ceil(halfWidths(line) / LINE_UNITS)), 0);
  const height = 12 + 13 * Math.min(MAX_LINES, Math.max(3, lines));
  const top = Math.max(0, row - 1);
  // The box in cells: left column and offset, top row and offset, right column and offset, bottom row and offset.
  const anchor = [col + 1, 15, top, 8, col + 1 + BOX_COLUMNS, 15, top + Math.ceil(height / 18), 8];
  return (
    `<v:shape id="_x0000_s${id}" type="#_x0000_t202" ` +
    `style="position:absolute;margin-left:60pt;margin-top:2pt;width:150pt;height:${height}pt;` +
    `z-index:${order};visibility:hidden" fillcolor="#ffffe1" o:insetmode="auto">` +
    '<v:fill color2="#ffffe1"/><v:shadow on="t" color="black" obscured="t"/><v:path o:connecttype="none"/>' +
    '<v:textbox style="mso-direction-alt:auto"><div style="text-align:left"></div></v:textbox>' +
    `<x:ClientData ObjectType="Note"><x:MoveWithCells/><x:SizeWithCells/><x:Anchor>${anchor.join(', ')}</x:Anchor>` +
    `<x:AutoFill>False</x:AutoFill><x:Row>${row}</x:Row><x:Column>${col}</x:Column></x:ClientData></v:shape>`
  );
}

/** The blocks of 1024 shape ids a worksheet uses. */
function shapeIdBlocks(first: number, count: number): string {
  return Array.from({ length: Math.ceil((count + 1) / 1024) }, (_, i) => first + i).join(',');
}
