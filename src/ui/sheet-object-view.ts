// SPDX-License-Identifier: MIT
/**
 * How one sheet object (a shape, a picture or a chart: see
 * `src/core/workbook/sheet/objects.ts`) is drawn: an absolutely positioned
 * box holding an SVG for the shape and a text block over it, or the picture
 * as an `<img>` (where an SVG picture's scripts never run). Colours come only from validated `#rrggbb` values and
 * text is set with `textContent`, never parsed as markup.
 */
import { fontFamilyCss } from '../app/cell-fonts';
import { t } from '../app/i18n';
import { imageDataUrl } from '../app/picture-image';
import { shownTarget } from '../core/link-target';
import type { RsfDocument } from '../core/rsf/document';
import { chartData } from '../core/workbook/chart/data';
import type { SheetImage } from '../core/workbook/sheet/images';
import type { CellStyle } from '../core/workbook/cell/style';
import { hasState } from '../core/workbook/sheet/controls';
import { type ObjectShadow, shadowOffset } from '../core/workbook/sheet/object-shadow';
import { objectRuns, TEXT_INSETS } from '../core/workbook/sheet/object-text';
import { hasLine, isLineKind, objectDefaults, type SheetObject } from '../core/workbook/sheet/objects';
import { buildChartSvg } from './chart/view';
import { CHART_WORDS } from './chart/words';
import { el } from './dom';
import { fontSizeCss } from './font-choices';
import { richTextNodes } from './rich-text-render';
import { shapeSvg, textAreaOf } from './shape-svg';
import { setTooltip } from './tooltip';

/** A box in grid-canvas pixels (already zoomed). */
export interface ObjectBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** What the settings of an object are called after: the figure of a shape, else its kind. */
export const objectTypeName = ({ kind, shape, outline, control }: SheetObject): string =>
  t(
    control
      ? `object.control.${control.type}`
      : outline
        ? 'panel.objects.shape.free'
        : shape
          ? `shape.${shape}`
          : `object.kind.${kind}`,
  );

/** What an object is called, or said to show: a control by its state too, which the drawing alone would show. */
const spokenName = (o: SheetObject): string =>
  o.control && hasState(o.control)
    ? t('object.control.stated', {
        name: o.name,
        state: t(`object.control.state.${o.control.state ?? 'off'}`),
      })
    : (o.alt ?? o.name);

/**
 * The picture of an image object, or of a text on a printed page: the part left after the crop, stretched to
 * fill the box and mirrored as the object says. A missing picture draws an
 * empty frame.
 */
export function pictureElement(
  o: Pick<SheetObject, 'crop' | 'flipH' | 'flipV'>,
  box: Pick<ObjectBox, 'w' | 'h'>,
  image: SheetImage | undefined,
): HTMLElement {
  const frame = el('div', { className: 'sheet-object-picture' });
  if (!image) {
    frame.classList.add('missing');
    return frame;
  }
  const crop = o.crop ?? { top: 0, right: 0, bottom: 0, left: 0 };
  const w = box.w / (1 - (crop.left + crop.right) / 100);
  const h = box.h / (1 - (crop.top + crop.bottom) / 100);
  const img = el('img', { attrs: { src: imageDataUrl(image), alt: '', draggable: 'false' } });
  img.style.width = `${w}px`;
  img.style.height = `${h}px`;
  img.style.left = `${(-crop.left / 100) * w}px`;
  img.style.top = `${(-crop.top / 100) * h}px`;
  if (o.flipH || o.flipV) {
    frame.style.transform = `scale(${o.flipH ? -1 : 1}, ${o.flipV ? -1 : 1})`;
  }
  frame.append(img);
  return frame;
}

/** The shadow of an object turned by `rotation`, which turns its picture too. */
function shadowCss(shadow: ObjectShadow, rotation: number | undefined, zoom: number): string {
  const [x, y] = shadowOffset(shadow, rotation).map((px) => `${Math.round(px * zoom * 100) / 100}px`);
  const seen = Math.round((100 - shadow.clear) * 2.55)
    .toString(16)
    .padStart(2, '0');
  return `drop-shadow(${x} ${y} ${shadow.blur * zoom}px ${shadow.color}${seen})`;
}

/**
 * The object's element, placed at `box` (canvas pixels) for `zoom`; an
 * image object shows `image`, its picture from the workbook, and a chart
 * object shows `chart`, its drawing (see `src/ui/chart/view.ts`).
 */
export function buildObjectElement(
  o: SheetObject,
  box: ObjectBox,
  zoom: number,
  image?: SheetImage,
  chart?: SVGElement,
): HTMLElement {
  const node = el('div', {
    className: `sheet-object sheet-object-${o.kind}`,
    attrs: { 'data-object-id': o.id, role: 'img', 'aria-label': spokenName(o) },
  });
  node.style.left = `${box.x}px`;
  node.style.top = `${box.y}px`;
  node.style.width = `${box.w}px`;
  node.style.height = `${box.h}px`;
  if (o.rotation) {
    node.style.transform = `rotate(${o.rotation}deg)`;
  }
  if (o.shadow) {
    node.style.filter = shadowCss(o.shadow, o.rotation, zoom);
  }
  if (o.kind === 'image') {
    node.append(pictureElement(o, box, image));
    if (hasLine(o)) node.append(shapeSvg(o, box.w, box.h, zoom));
    return node;
  }
  if (o.kind === 'chart') {
    if (chart) node.append(chart);
    return node;
  }
  node.append(shapeSvg(o, box.w, box.h, zoom));
  if (!isLineKind(o.kind) && o.text) {
    const text = objectTextBox(o);
    const runs = objectRuns(o);
    // Each part says which lines it has: those of the box would go through all of them.
    if (runs) text.style.textDecoration = 'none';
    text.append(el('span', {}, runs ? richTextNodes(runs, wholeLook(o)) : [o.text]));
    node.append(text);
  }
  return node;
}

const wholeLook = ({ bold, italic, underline, strike }: SheetObject): CellStyle => ({
  ...{ bold, italic, underline, strike },
});

/** The box a shape's text sits in, laid out and styled as the shape asks (its text goes inside). */
export function objectTextBox(o: SheetObject): HTMLElement {
  const d = objectDefaults(o.kind);
  const direction = (o.textDirection ? ` text-${o.textDirection}` : '') + (o.noWrap ? ' text-no-wrap' : '');
  const text = el('div', {
    className: `sheet-object-text align-${o.align ?? d.align} valign-${o.valign ?? d.valign}${direction}`,
  });
  // The area is kept free by padding, so text too long for it is cut off only where the shape's box ends.
  const [left, top, right, bottom] = textAreaOf(o, o.width, o.height);
  const [atLeft, atTop, atRight, atBottom] = o.textInsets ?? TEXT_INSETS;
  const sides = [top + atTop, o.width - right + atRight, o.height - bottom + atBottom, left + atLeft];
  // Turned around with its box: text to the left, laid out as text to the right, and that of a shape upside down.
  const isTurned = (o.textDirection === 'left') !== (o.flipV === true);
  if (isTurned) text.style.transform = 'rotate(180deg)';
  text.style.padding = (isTurned ? [sides[2], sides[3], sides[0], sides[1]] : sides)
    .map((px) => `calc(${Math.round(px * 100) / 100}px * var(--sheet-zoom, 1))`)
    .join(' ');
  // Text on a filled shape is black unless chosen, whatever the theme (the
  // fill is the file's own colour); on no fill it follows the sheet's text.
  const color = o.textColor ?? ((o.fill ?? d.fill) === 'none' ? '' : '#000000');
  if (color) text.style.color = color;
  if (o.fontFamily) text.style.fontFamily = fontFamilyCss(o.fontFamily);
  if (o.fontSize) text.style.fontSize = fontSizeCss(o.fontSize);
  if (o.bold) text.style.fontWeight = '700';
  if (o.italic) text.style.fontStyle = 'italic';
  const lines = [o.underline ? 'underline' : '', o.strike ? 'line-through' : ''].filter(Boolean).join(' ');
  if (lines) text.style.textDecoration = lines;
  return text;
}

/** The object's element for `book` (its picture, or its chart drawn from the file's cells), placed at `box`. */
export function drawObject(book: RsfDocument, o: SheetObject, box: ObjectBox, zoom: number): HTMLElement {
  const image = o.image !== undefined ? book.images.get(o.image) : undefined;
  const chart = o.chart ? chartSvg(book, o, box.w, box.h, zoom) : undefined;
  const node = buildObjectElement(o, box, zoom, image, chart);
  if (o.link) {
    const { tip, target } = o.link;
    setTooltip(
      node,
      [...(tip ? [tip] : []), t('grid.linkTitle', { target: shownTarget(target) })].join('\n'),
    );
  }
  return node;
}

/** A chart object's drawing, `w` × `h` pixels at `zoom`. */
export function chartSvg(book: RsfDocument, o: SheetObject, w: number, h: number, zoom: number): SVGElement {
  const words = { ...CHART_WORDS, language: book.displayLanguage };
  return buildChartSvg(o.chart!, chartData(book, o.chart!), w, h, zoom, words);
}
