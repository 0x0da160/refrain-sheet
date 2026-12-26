// SPDX-License-Identifier: MIT
/** The part with the shapes of the pictures above and below the cells of a page; `../read/page-pictures.ts` says how they are found. */
import type { PagePicture } from '../../../workbook/page-pictures';
import { shapeName } from '../read/page-pictures';
import { attrs } from '../xml';
import { SHAPE_NAMESPACES } from './comments';

/** What every picture is a shape of. */
const PICTURE_SHAPE_TYPE =
  '<v:shapetype id="_x0000_t75" coordsize="21600,21600" o:spt="75" o:preferrelative="t" ' +
  'path="m@4@5l@4@11@9@11@9@5xe" filled="f" stroked="f"><v:stroke joinstyle="miter"/><v:formulas>' +
  [
    ...['if lineDrawn pixelLineWidth 0', 'sum @0 1 0', 'sum 0 0 @1', 'prod @2 1 2'],
    ...['prod @3 21600 pixelWidth', 'prod @3 21600 pixelHeight', 'sum @0 0 1', 'prod @6 1 2'],
    ...['prod @7 21600 pixelWidth', 'sum @8 21600 0', 'prod @7 21600 pixelHeight', 'sum @10 21600 0'],
  ]
    .map((equation) => `<v:f eqn="${equation}"/>`)
    .join('') +
  '</v:formulas><v:path o:extrusionok="f" gradientshapeok="t" o:connecttype="rect"/>' +
  '<o:lock v:ext="edit" aspectratio="t"/></v:shapetype>';

/** The shapes of `pictures`, each with the relationship its picture has; `sheet` (from 1) keeps shape ids apart. */
export function pagePictureShapes(
  pictures: ReadonlyArray<{ picture: PagePicture; id: string }>,
  sheet: number,
): string {
  const shapes = pictures.map(({ picture, id }, i) => {
    const { width, height, crop, opacity } = picture;
    const data = {
      'o:relid': id,
      'o:title': '',
      ...(crop && {
        croptop: ofWhole(crop.top / 100),
        cropbottom: ofWhole(crop.bottom / 100),
        cropleft: ofWhole(crop.left / 100),
        cropright: ofWhole(crop.right / 100),
      }),
      ...(opacity !== undefined && { gain: ofWhole(opacity), blacklevel: ofWhole((1 - opacity) / 2) }),
    };
    return (
      `<v:shape id="${shapeName(picture)}" o:spid="_x0000_s${sheet * 1024 + i + 1}" type="#_x0000_t75" ` +
      `style="position:absolute;margin-left:0;margin-top:0;width:${width}pt;height:${height}pt;z-index:${i + 1}">` +
      `<v:imagedata${attrs(data)}/><o:lock v:ext="edit" rotation="t"/></v:shape>`
    );
  });
  return (
    `<xml${attrs(SHAPE_NAMESPACES)}>` +
    `<o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="${sheet}"/></o:shapelayout>` +
    `${PICTURE_SHAPE_TYPE}${shapes.join('')}</xml>`
  );
}

/** A part of a whole as this kind of shape has it, in 65536ths. */
const ofWhole = (part: number): string => `${Math.round(part * 65536)}f`;
