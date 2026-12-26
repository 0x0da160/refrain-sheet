// SPDX-License-Identifier: MIT
/**
 * The parts of forms on a worksheet, such as buttons and checkboxes. A file
 * may say them in several ways for different applications; all of those that
 * have one write it among the shapes of the comments, as the first versions of the
 * format do, which is what is read. `../write/controls.ts` writes them there.
 */
import type { ControlType } from '../../../workbook/sheet/controls';
import {
  MAX_OBJECT_NAME_LENGTH,
  MAX_OBJECT_TEXT_LENGTH,
  type SheetObject,
} from '../../../workbook/sheet/objects';
import { normalizeFontFamily, normalizeFontSize } from '../../../workbook/text-font';
import type { LossLog } from '../losses';
import type { XlsxPackage } from '../package';
import type { SheetGeometry } from '../sheet/geometry';
import { child, descendants, numAttr, parseXml, type XmlNode, XmlScanner } from '../xml';
import { boxBetween, type ReadObject } from './drawing';
import { objectsIn } from './left-out';

type Box = NonNullable<ReturnType<typeof boxBetween>>;

export interface ControlSource {
  pack: XlsxPackage;
  /** The worksheet's part, its elements beside the cells, and its name for the user. */
  path: string;
  parts: ReadonlyMap<string, readonly XmlNode[]>;
  sheet: string;
  geometry: SheetGeometry;
  /** How many objects the worksheet can still take. */
  room: number;
  losses: LossLog;
}

/** The kinds the app has, by what the format calls them; the others are of dialogs. */
const TYPES: Readonly<Record<string, ControlType>> = {
  ...{ Button: 'button', Checkbox: 'checkbox', Radio: 'radio', GBox: 'group', Label: 'label' },
  ...{ List: 'list', Drop: 'dropdown', Spin: 'spinner', Scroll: 'scrollbar' },
};
const NAMES: Readonly<Record<ControlType, string>> = {
  ...{ button: 'Button', checkbox: 'Check Box', radio: 'Option Button', group: 'Group Box', label: 'Label' },
  ...{ list: 'List Box', dropdown: 'Drop Down', spinner: 'Spinner', scrollbar: 'Scroll Bar' },
};
const CONTROLS =
  /\sObjectType\s*=\s*["'](?:Button|Checkbox|Dialog|Drop|Edit|GBox|Label|List|Radio|Scroll|Spin)["']/;
const IS_CONTROL = new Set([...Object.keys(TYPES), 'Dialog', 'Edit']);

/** Stands for the end of a line, which other white space in a label is not. */
const LINE_END = '\uE00A';

/**
 * The controls of a worksheet, the lowest first. One of a kind the app does
 * not have, such as those that are pictures of what another application
 * drew, is told to the user.
 */
export function readControls(source: ControlSource): ReadObject[] {
  const { pack, path, parts, sheet, geometry, room, losses } = source;
  const listed = objectsIn(parts, 'controls', 'control');
  const names = new Map(listed.map(({ attrs }) => [attrs.shapeId, attrs.name]));
  const drawing = pack.partOf(path, parts.get('legacyDrawing')?.[0]?.attrs.id);
  const src = drawing === null ? null : pack.text(drawing);
  const shapes = src !== null && CONTROLS.test(src) ? shapesIn(src) : [];
  const shown = new Set<string>();
  const read: ReadObject[] = [];
  for (const own of shapes) {
    const { shape, data } = own;
    const id = /_s(\d+)$/.exec(shape.attrs.spid ?? shape.attrs.id ?? '')?.[1] ?? '';
    const box = placeOf(data, geometry);
    // One without a size, such as those between rows that went, is seen in no application.
    const isSeen = box === null || (box.width >= 1 && box.height >= 1);
    const object = isSeen && box && read.length < room ? readControl(own, names.get(id), box) : null;
    if (object) {
      read.push({ path: null, ...object });
    }
    if (object || !isSeen) {
      shown.add(id);
    } else if (!names.has(id)) {
      losses.add('control', sheet, box?.row, box?.col);
    }
  }
  for (const control of listed.filter(({ attrs }) => !shown.has(attrs.shapeId ?? ''))) {
    const from = descendants(control, 'from')[0];
    const at = (name: string): number => numAttr(child(from, name)?.text) ?? -1;
    losses.add('control', sheet, at('row'), at('col'));
  }
  return read;
}

interface ControlShape {
  shape: XmlNode;
  /** What it says of the control. */
  data: XmlNode;
  label: string;
}

/** The shapes of `src` that are controls a person put there. */
function shapesIn(src: string): ControlShape[] {
  // Its line breaks are often those of a web page, which no element ends.
  const own = src.replace(/<\/?br\b[^>]*>/gi, LINE_END);
  const labels = labelsIn(own);
  return descendants(parseXml(own) ?? undefined, 'shape').flatMap((shape, i) => {
    const data = child(shape, 'ClientData');
    // Those of the application itself are the arrows of a filter.
    const isControl = data && IS_CONTROL.has(data.attrs.ObjectType) && !says(data, 'UIObj');
    return isControl ? [{ shape, data, label: labels[i] }] : [];
  });
}

/** The label of each shape, whose words may be in elements inside of one another. */
function labelsIn(src: string): string[] {
  const labels: string[] = [];
  let isLabel = false;
  for (const scan = new XmlScanner(src); scan.next();) {
    const last = labels.length - 1;
    if (isLabel) {
      labels[last] += scan.text().replace(/\s+/g, ' ');
    }
    if (scan.name === 'shape' && !scan.closing) {
      labels.push('');
    } else if (scan.name === 'textbox') {
      isLabel = last >= 0 && !scan.closing && !scan.empty;
    } else if (scan.name === 'div' && scan.closing && isLabel) {
      labels[last] += LINE_END;
    }
  }
  return labels.map((label) =>
    label
      .split(LINE_END)
      .map((line) => line.trim())
      .join('\n')
      .trim()
      .slice(0, MAX_OBJECT_TEXT_LENGTH),
  );
}

const says = (data: XmlNode, name: string): boolean => {
  const own = child(data, name);
  return own !== undefined && !/^\s*f/i.test(own.text);
};

const textOf = (data: XmlNode, name: string): string => child(data, name)?.text.trim() ?? '';

function readControl(
  { shape, data, label }: ControlShape,
  name: string | undefined,
  box: Box,
): Pick<ReadObject, 'object' | 'choices'> | null {
  const type = TYPES[data.attrs.ObjectType] as ControlType | undefined;
  if (type === undefined) {
    return null;
  }
  const checked = numAttr(textOf(data, 'Checked')) ?? 0;
  const state = checked === 1 ? 'on' : checked === 0 ? undefined : 'mixed';
  const isUnprinted = child(data, 'PrintObject') !== undefined && !says(data, 'PrintObject');
  const isChoice = type === 'list' || type === 'dropdown';
  const range = textOf(data, 'FmlaRange');
  const object: Omit<SheetObject, 'id'> = {
    ...{ name: (name ?? '').trim().slice(0, MAX_OBJECT_NAME_LENGTH) || NAMES[type], kind: 'rect', ...box },
    control: {
      type,
      ...((type === 'checkbox' || type === 'radio') && state ? { state } : {}),
      ...(isUnprinted ? { unprinted: true } : {}),
    },
    ...lookOf(type, shape),
    ...(isChoice ? { align: 'left', valign: type === 'list' ? 'top' : 'middle', noWrap: true } : {}),
    ...(isChoice ? {} : alignmentOf(data)),
    ...(isChoice || type === 'spinner' || type === 'scrollbar' || label === '' ? {} : { text: label }),
    ...labelLook(shape),
    textInsets: [3, 1, 2, 1],
    ...(/visibility\s*:\s*hidden/i.test(shape.attrs.style ?? '') ? { hidden: true } : {}),
    // Pressing it does nothing here, and neither does taking hold of it by mistake.
    lockEdit: true,
  };
  return {
    object,
    ...(isChoice && range !== ''
      ? { choices: { range, first: numAttr(textOf(data, type === 'list' ? 'Val' : 'Sel')) ?? 0 } }
      : {}),
  };
}

/** `1, 22, 3, 3, 3, 30, 6, 1`: the column and the row of the corners, each with how many pixels into it. */
function placeOf(data: XmlNode, { cols, rows }: SheetGeometry): Box | null {
  const at = textOf(data, 'Anchor')
    .split(',')
    .map((part) => numAttr(part.trim()));
  if (at.length !== 8 || !at.every((own): own is number => own !== null)) {
    return null;
  }
  // What is past the edge of its cell stops at the edge.
  const [from, to] = [at.slice(0, 4), at.slice(4)].map(([col, dx, row, dy]) => ({
    ...{ row, col },
    dx: Math.min(dx, cols.size(col)),
    dy: Math.min(dy, rows.size(row)),
  }));
  const box = boxBetween(from, to, { cols, rows });
  return box && { ...box, width: Math.round(box.width), height: Math.round(box.height) };
}

const HEX = /^#([0-9a-f]{6})\b/i;

/** The fill and the line: those of the file where it names a color, else as the app draws such a control. */
function lookOf(type: ControlType, { attrs }: XmlNode): Pick<SheetObject, 'fill' | 'stroke'> {
  const color = (own: string | undefined): string | undefined => HEX.exec(own ?? '')?.[0].toLowerCase();
  const isDrawn = type === 'button' || type === 'list' || type === 'dropdown';
  const isFilled = !/^f/i.test(attrs.filled ?? '');
  return {
    fill:
      (isFilled && color(attrs.fillcolor)) || (type === 'button' ? '#f0f0f0' : isDrawn ? '#ffffff' : 'none'),
    stroke: isDrawn || type === 'group' ? '#8c8c8c' : 'none',
  };
}

const ALIGNS = { Center: 'center', Right: 'right' } as const;
const VALIGNS = { Center: 'middle', Bottom: 'bottom' } as const;

const alignmentOf = (data: XmlNode): Pick<SheetObject, 'align' | 'valign'> => ({
  align: ALIGNS[textOf(data, 'TextHAlign') as keyof typeof ALIGNS] ?? 'left',
  valign: VALIGNS[textOf(data, 'TextVAlign') as keyof typeof VALIGNS] ?? 'top',
});

/** The look of the first letters of a label. Black is left out: it is the color of any text, whatever the theme. */
function labelLook(shape: XmlNode): Partial<SheetObject> {
  const font = descendants(child(shape, 'textbox'), 'font')[0];
  const has = (name: string): boolean => descendants(font, name).length > 0;
  const { face = '', size, color = '' } = font?.attrs ?? {};
  const family = normalizeFontFamily(face);
  // In twentieths of a point.
  const points = normalizeFontSize((numAttr(size) ?? 0) / 20);
  const own = HEX.exec(color)?.[0].toLowerCase();
  return {
    ...(family ? { fontFamily: family } : {}),
    ...(points === null ? {} : { fontSize: points }),
    ...(own && own !== '#000000' ? { textColor: own } : {}),
    ...(has('b') ? { bold: true as const } : {}),
    ...(has('i') ? { italic: true as const } : {}),
    ...(has('u') ? { underline: true as const } : {}),
  };
}
