// SPDX-License-Identifier: MIT
/** The parts of forms on a worksheet as shapes beside those of its comments; `../read/controls.ts` reads them back. */
import type { ControlType } from '../../../workbook/sheet/controls';
import type { SheetObject } from '../../../workbook/sheet/objects';
import { attrs, escapeXml, tag } from '../xml';
import type { Placement } from './drawing';

const TYPES: Readonly<Record<ControlType, string>> = {
  ...{ button: 'Button', checkbox: 'Checkbox', radio: 'Radio', group: 'GBox', label: 'Label' },
  ...{ list: 'List', dropdown: 'Drop', spinner: 'Spin', scrollbar: 'Scroll' },
};

/** What every control is a shape of. */
export const CONTROL_SHAPE_TYPE =
  '<v:shapetype id="_x0000_t201" coordsize="21600,21600" o:spt="201" path="m,l,21600r21600,l21600,xe">' +
  '<v:stroke joinstyle="miter"/><v:path shadowok="f" o:extrusionok="f" strokeok="f" fillok="f" o:connecttype="rect"/>' +
  '<o:lock v:ext="edit" shapetype="t"/></v:shapetype>';

const ALIGNS = { left: 'Left', center: 'Center', right: 'Right' } as const;
const VALIGNS = { top: 'Top', middle: 'Center', bottom: 'Bottom' } as const;

/** The shape of `object`, a control; those with a higher `order` lie over the others. */
export function controlShape(object: SheetObject, place: Placement, id: number, order: number): string {
  const { control, hidden, stroke = 'none', align = 'center', valign = 'middle' } = object;
  const type = control!.type;
  const box = place.boxOf(object);
  const [from, to] = [place.cellAt(box.x, box.y), place.cellAt(box.x + box.width, box.y + box.height)];
  const anchor = [from, to].flatMap(({ row, col, dx, dy }) => [col, Math.round(dx), row, Math.round(dy)]);
  const isChoice = type === 'list' || type === 'dropdown';
  const isMark = type === 'checkbox' || type === 'radio';
  // The color of a button is that of the system, which the app draws in its own way.
  const fill = type !== 'button' && object.fill !== 'none' ? object.fill : undefined;
  const style =
    `position:absolute;margin-left:0;margin-top:0;width:${points(box.width)}pt;height:${points(box.height)}pt;` +
    `z-index:${order}${hidden ? ';visibility:hidden' : ''}`;
  const look = {
    ...(type === 'button' ? { fillcolor: 'buttonFace [67]' } : fill ? { fillcolor: fill } : { filled: 'f' }),
    ...(stroke === 'none' || !isChoice ? { stroked: 'f' } : {}),
  };
  return (
    `<v:shape${attrs({ id: `_x0000_s${id}`, type: '#_x0000_t201', style, ...look, 'o:insetmode': 'auto' })}>` +
    '<v:path shadowok="t" strokeok="t" fillok="t"/><o:lock v:ext="edit" rotation="t"/>' +
    (isChoice ? '' : labelXml(object)) +
    `<x:ClientData ObjectType="${TYPES[type]}"><x:SizeWithCells/><x:Anchor>${anchor.join(', ')}</x:Anchor>` +
    (control!.unprinted ? '<x:PrintObject>False</x:PrintObject>' : '') +
    '<x:AutoFill>False</x:AutoFill>' +
    (isMark ? '<x:AutoLine>False</x:AutoLine>' : '') +
    (isChoice ? '' : tag('x:TextHAlign', {}, ALIGNS[align]) + tag('x:TextVAlign', {}, VALIGNS[valign])) +
    (control!.state ? tag('x:Checked', {}, control!.state === 'on' ? '1' : '2') : '') +
    (isMark || type === 'group' ? '<x:NoThreeD/>' : '') +
    '</x:ClientData></v:shape>'
  );
}

const points = (px: number): number => Math.round(px * 75) / 100;

function labelXml({
  text = '',
  fontFamily,
  fontSize,
  textColor,
  bold,
  italic,
  underline,
  align,
}: SheetObject): string {
  const marks = [bold && 'b', italic && 'i', underline && 'u'].filter((name) => typeof name === 'string');
  const font = {
    face: fontFamily,
    size: fontSize === undefined ? undefined : Math.round(fontSize * 20),
    color: textColor ?? '#000000',
  };
  const words = escapeXml(text).replace(/\n/g, '<br/>');
  const body = marks.reduce((own, name) => `<${name}>${own}</${name}>`, words);
  return (
    `<v:textbox style="mso-direction-alt:auto" o:singleclick="f"><div style="text-align:${align ?? 'center'}">` +
    `${tag('font', font, body)}</div></v:textbox>`
  );
}
