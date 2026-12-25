// SPDX-License-Identifier: MIT
/**
 * The forms a shape can have (`SheetObject.shape`): the figures drawing files
 * name, drawn from their size and the values of their handles. The names and
 * the units of the handles are those of the files, so a shape goes into a
 * file and comes back as it is.
 */
import { ARROWS } from './arrows';
import { FIGURES, RECTANGLES } from './basic';
import { CALLOUTS, cloud } from './callouts';
import { CONNECTORS, type Route } from './connectors';
import { FLOWCHART } from './flowchart';
import { HANDLES } from './handles';
import { type Draw, Frame, type ShapeDrawing } from './pen';
import { SIGNS, STARS } from './stars';

export { MAX_HANDLES, type OutlinePart, outlineValid, scaleOutline } from './outline';
export type { PartFill, ShapeDrawing, TextArea } from './pen';
export type { Route } from './connectors';

const GROUPS = {
  rectangles: RECTANGLES,
  figures: { ...FIGURES, cloud },
  arrows: ARROWS,
  callouts: CALLOUTS,
  flowchart: FLOWCHART,
  stars: STARS,
  signs: SIGNS,
} satisfies Readonly<Record<string, Readonly<Record<string, Draw>>>>;

export type ShapeGroup = keyof typeof GROUPS;
type Names<T> = T extends Readonly<Record<string, Draw>> ? keyof T : never;
/** A figure with an inside, besides the plain rectangle and ellipse. */
export type ShapeForm = Names<(typeof GROUPS)[ShapeGroup]>;
/** A line that is not straight. */
export type LineForm = keyof typeof CONNECTORS;

const FORMS: ReadonlyMap<string, Draw> = new Map(
  Object.values(GROUPS).flatMap((forms) => Object.entries<Draw>(forms)),
);

/** Every form, by the group it is offered in. */
export const SHAPE_GROUPS = Object.entries(GROUPS).map(([group, forms]) => ({
  group: group as ShapeGroup,
  forms: Object.keys(forms) as ShapeForm[],
}));
export const LINE_FORMS = Object.keys(CONNECTORS) as readonly LineForm[];

export const isShapeForm = (name: unknown): name is ShapeForm => typeof name === 'string' && FORMS.has(name);
export const isLineForm = (name: unknown): name is LineForm =>
  (LINE_FORMS as readonly unknown[]).includes(name);

/** The values of the handles of a form: those of `handles`, and the usual ones it leaves out. */
export const handlesOf = (form: ShapeForm | LineForm, handles: readonly number[] = []): number[] =>
  (HANDLES[form] ?? []).map((value, i) => handles[i] ?? value);

/** The forms whose first two handles are angles: where a part of a circle starts and ends. */
const TURNED: ReadonlySet<string> = new Set(['pie', 'chord', 'arc', 'blockArc']);

/** Whether handle `index` of a form is an angle, not a share of its size. */
export const isAngle = (form: ShapeForm | LineForm, index: number): boolean => index < 2 && TURNED.has(form);

/** The handles of a form at `values`, or undefined when all of them are where they usually are. */
export function handlesFor(
  form: ShapeForm | LineForm,
  values: ReadonlyArray<number | undefined>,
): number[] | undefined {
  const usual = handlesOf(form);
  const own = usual.map((value, i) => values[i] ?? value);
  return own.some((value, i) => value !== usual[i]) ? own : undefined;
}

/** The forms whose one handle a drawing file counts from 1 all the same. */
const COUNTED: ReadonlySet<string> = new Set([
  ...['mathPlus', 'mathMinus', 'mathMultiply', 'bentConnector3', 'curvedConnector3'],
]);

/** The names a drawing file has for the handles of a form. */
export const handleNames = (form: ShapeForm | LineForm): string[] =>
  (HANDLES[form] ?? []).map((_, i, { length }) =>
    length === 1 && !COUNTED.has(form) ? 'adj' : `adj${i + 1}`,
  );

/** The figure `form`, `w` by `h` pixels. */
export const drawShape = (form: ShapeForm, w: number, h: number, handles?: readonly number[]): ShapeDrawing =>
  FORMS.get(form)!(new Frame(w, h, handlesOf(form, handles)));

/** The way the line `form` takes from the top left to the bottom right of a box of `w` by `h` pixels. */
export const routeLine = (form: LineForm, w: number, h: number, handles?: readonly number[]): Route =>
  CONNECTORS[form](new Frame(w, h, handlesOf(form, handles)));
