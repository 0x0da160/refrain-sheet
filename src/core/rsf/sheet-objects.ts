// SPDX-License-Identifier: MIT
/**
 * A worksheet's `objects` key in `.rsf` (knowledge/formats/rsf/json-document.md):
 * the shapes over the grid, bottom to top. Like every key in the codec, a
 * known key with the wrong shape fails the whole file; a key this reader
 * does not know is ignored.
 */
import { cellLabel, parseRef } from '../formula';
import type { OutlinePart } from '../workbook/shape';
import { gradientFromJson, gradientToJson, runsFromJson, runsToJson } from './cell-style';
import { chartFromJson, chartToJson } from './sheet-charts';
import { objectRuns } from '../workbook/sheet/object-text';
import { toControl } from '../workbook/sheet/controls';
import type { LinkGoal } from '../workbook/sheet/links';
import {
  MAX_OBJECT_TEXT_LENGTH,
  MAX_SHEET_OBJECTS,
  validateObject,
  type ObjectCrop,
  type SheetObject,
} from '../workbook/sheet/objects';

type Fail = (reason?: 'too-large') => never;
type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/** The optional keys, written only when set, in this order. */
const OPTIONAL_KEYS = [
  'rotation',
  'flipH',
  'flipV',
  'shape',
  'handles',
  'image',
  'crop',
  'aspectFree',
  'control',
  'fill',
  'stroke',
  'strokeWidth',
  'dash',
  'startHead',
  'endHead',
  'text',
  'textColor',
  'fontFamily',
  'fontSize',
  'bold',
  'italic',
  'underline',
  'strike',
  'textDirection',
  'noWrap',
  'textInsets',
  'align',
  'valign',
  'hidden',
  'lockPosition',
  'lockEdit',
  'group',
  'link',
  'alt',
] as const;

/** The settings that are objects, and the keys of each. */
const LOOKS = {
  fillPattern: ['pattern', 'back'],
  shadow: ['color', 'clear', 'blur', 'distance', 'angle', 'turns'],
} as const;
const LOOK_KEYS = ['fillPattern', 'shadow'] as const;

/** `{ "id", "name", "kind", "at": "B3", "dx", "dy", "width", "height", …optional keys }`. */
export function objectsToJson(objects: readonly SheetObject[]): Json[] {
  return objects.map((o) => {
    const out: { [key: string]: Json } = {
      id: o.id,
      name: o.name,
      kind: o.kind,
      at: cellLabel(o.row, o.col),
      dx: o.dx,
      dy: o.dy,
      width: o.width,
      height: o.height,
    };
    for (const key of OPTIONAL_KEYS) {
      const value = o[key];
      if (value !== undefined) {
        out[key] = Array.isArray(value) ? [...value] : typeof value === 'object' ? { ...value } : value;
      }
    }
    if (o.outline) {
      out.outline = o.outline.map((part) => ({ ...part }));
    }
    const runs = objectRuns(o);
    if (runs) {
      out.runs = runsToJson(runs);
    }
    if (o.fillGradient) {
      out.fillGradient = gradientToJson(o.fillGradient);
    }
    for (const key of LOOK_KEYS) {
      if (o[key]) out[key] = { ...o[key] };
    }
    if (o.chart) {
      out.chart = chartToJson(o.chart);
    }
    return out;
  });
}

/** `{ "top", "right", "bottom", "left" }`, copied to exactly those keys (ranges are checked with the object). */
export function cropFromJson(value: unknown, fail: Fail): ObjectCrop {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return fail();
  }
  const { top, right, bottom, left } = value as { [key: string]: unknown };
  return { top, right, bottom, left } as ObjectCrop;
}

const isObject = (value: unknown): value is { [key: string]: unknown } =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** `{ "target", "tip" }`, copied to exactly those keys (they are checked with the object). */
function linkFromJson(value: unknown, fail: Fail): LinkGoal {
  const { target, tip } = isObject(value) ? value : fail();
  return { target, ...(tip === undefined ? {} : { tip }) } as LinkGoal;
}

/** `[{ "d", "fill", "stroke" }]`, copied to exactly those keys (they are checked with the object). */
function outlineFromJson(value: unknown, fail: Fail): OutlinePart[] {
  if (!Array.isArray(value) || !value.every(isObject)) {
    return fail();
  }
  return value.map(
    ({ d, fill, stroke }) =>
      ({
        d,
        ...(fill === undefined ? {} : { fill }),
        ...(stroke === undefined ? {} : { stroke }),
      }) as OutlinePart,
  );
}

/** Reads a worksheet's `objects` array for a grid of `rows` × `cols`. */
export function objectsFromJson(value: unknown, rows: number, cols: number, fail: Fail): SheetObject[] {
  if (!Array.isArray(value)) {
    return fail();
  }
  if (value.length > MAX_SHEET_OBJECTS) {
    return fail('too-large');
  }
  const ids = new Set<string>();
  return value.map((raw: unknown) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      return fail();
    }
    const entry = raw as { [key: string]: unknown };
    const at = typeof entry.at === 'string' ? parseRef(entry.at) : null;
    // The anchor exactly as the writer spells it (upper case, no `$`).
    if (!at || cellLabel(at.row, at.col) !== entry.at) {
      return fail();
    }
    const object = {
      id: entry.id,
      name: entry.name,
      kind: entry.kind,
      row: at.row,
      col: at.col,
      dx: entry.dx,
      dy: entry.dy,
      width: entry.width,
      height: entry.height,
    } as SheetObject;
    for (const key of OPTIONAL_KEYS) {
      if (entry[key] !== undefined) {
        (object as unknown as Record<string, unknown>)[key] = entry[key];
      }
    }
    if (entry.crop !== undefined) {
      object.crop = cropFromJson(entry.crop, fail);
    }
    if (entry.control !== undefined) {
      object.control = toControl(entry.control) ?? fail();
    }
    if (entry.link !== undefined) {
      object.link = linkFromJson(entry.link, fail);
    }
    if (entry.outline !== undefined) {
      object.outline = outlineFromJson(entry.outline, fail);
    }
    if (entry.runs !== undefined) {
      object.runs = runsFromJson(entry.runs, MAX_OBJECT_TEXT_LENGTH, fail);
    }
    if (entry.fillGradient !== undefined) {
      object.fillGradient = gradientFromJson(entry.fillGradient, fail);
    }
    for (const key of LOOK_KEYS) {
      if (entry[key] !== undefined) {
        const own = isObject(entry[key]) ? entry[key] : fail();
        const known = LOOKS[key].filter((name) => own[name] !== undefined);
        Object.assign(object, { [key]: Object.fromEntries(known.map((name) => [name, own[name]])) });
      }
    }
    if (entry.chart !== undefined) {
      object.chart = chartFromJson(entry.chart, fail);
    }
    if (!validateObject(object, rows, cols) || ids.has(object.id)) {
      return fail();
    }
    ids.add(object.id);
    return object;
  });
}
