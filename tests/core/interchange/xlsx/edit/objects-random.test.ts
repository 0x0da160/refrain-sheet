// SPDX-License-Identifier: MIT
/**
 * Many changes of objects in a row, picked by a fixed sequence of numbers and
 * saved into an `.xlsx` file: opened again, it has to have the same objects.
 */
import { describe, expect, it } from 'vitest';
import { type RunFormat, runsFromChars } from '../../../../../src/core/workbook/rich-text';
import type { SheetObject } from '../../../../../src/core/workbook/sheet/objects';
import {
  chartFrame,
  chartPart,
  DRAWING,
  group,
  oneCell,
  openDrawing,
  picture,
  png,
  RED,
  sameObjects,
  setObjects,
  SHADOW,
  shape,
  withChange,
  xfrm,
} from '../../../../support/xlsx-drawings';
import { numbers, type OpenXlsx } from '../../../../support/xlsx-edits';

const words =
  '<a:p><a:r><a:rPr sz="1400" b="1"/><a:t>one</a:t></a:r></a:p>' +
  '<a:p><a:pPr lvl="1"/><a:r><a:rPr sz="1400" b="1" i="1" lang="en-US"/><a:t>tw</a:t></a:r>' +
  '<a:r><a:rPr sz="1400"/><a:t>o</a:t></a:r><a:br/><a:fld id="{1}" type="f"><a:t>field</a:t></a:fld></a:p>';
const ANCHORS = [
  oneCell(shape('Box', RED + SHADOW, words), 1, 2),
  oneCell('<xdr:contentPart r:id="rId9"/>', 7, 1),
  oneCell(picture('Logo'), 3, 4, 64, 40),
  oneCell(
    group(
      shape('A', RED, '', xfrm(0, 0, 40, 20)) +
        shape('B', SHADOW, words, xfrm(60, 40, 40, 20)) +
        group(shape('C', RED, '', xfrm(5, 5, 10, 10)), [0, 0, 20, 20], [70, 0, 20, 20]) +
        picture('In a group').replace(xfrm(0, 0, 100, 50), xfrm(20, 20, 20, 20)),
      [0, 0, 100, 60],
    ),
    2,
    9,
    200,
    120,
  ),
  oneCell(chartFrame('Chart', 'rId2'), 5, 12, 300, 200),
  // An arrow whose head is where it starts.
  oneCell(
    shape('Back', '<a:ln w="19050"><a:headEnd type="triangle"/></a:ln>').replace('"rect"', '"line"'),
    6,
    3,
    50,
    30,
  ),
].join('');

const RUN_LOOKS: RunFormat[] = [
  { bold: false, italic: true, textColor: '#aa0000' },
  { underline: true, doubleUnderline: true, fontSize: 20 },
  { script: 'super', strike: true, fontFamily: 'Georgia' },
  {},
];
const COLORS = ['none', '#00ff00', '#123456', undefined];
const TEXTS = ['one', 'one\ntwo', 'zero\none\ntwo', 'two & <three>\n\n!', undefined];
const FONTS = ['Arial', 'Yu Gothic', undefined];
const DIRECTIONS = ['vertical', 'right', 'left', undefined] as const;
const DASHES = ['dash', 'dot', 'dashDot', undefined] as const;
const NO_FORM = { shape: undefined, handles: undefined, outline: undefined };
const NO_FLIP = { flipH: undefined, flipV: undefined };
const FORMS: Array<Partial<SheetObject>> = [
  { shape: 'roundRect', handles: [30_000] },
  { shape: 'rightArrow', handles: [60_000, 20_000] },
  { shape: 'cloud' },
  { outline: [{ d: 'M0 0L1 0.25C1 0.5 0.5 1 0 1Z' }, { d: 'M0 0L1 1', fill: 'none' }] },
  {},
];
const GRADIENTS = [
  {
    angle: 90,
    stops: [
      { at: 0, color: '#ff0000' },
      { at: 1, color: '#0000ff' },
    ],
  },
  {
    center: { x: 0.5, y: 0.25 },
    stops: [
      { at: 0, color: '#ff0000' },
      { at: 1, color: '#ffffff' },
    ],
  },
];
const PATHS: Array<Partial<SheetObject>> = [
  { shape: 'bentConnector3', handles: [25_000] },
  { shape: 'curvedConnector4' },
  {},
];
const HEADS: Array<Partial<SheetObject>> = [
  { kind: 'line', startHead: undefined, endHead: undefined },
  { kind: 'arrow', startHead: undefined, endHead: undefined },
  { kind: 'arrow', startHead: 'oval', endHead: 'stealth' },
  { kind: 'arrow', startHead: 'open', endHead: 'none' },
];
const LINKS: Array<SheetObject['link']> = [
  { target: 'https://example.com/?a=1&b=2#c', tip: 'A "note"' },
  { target: '#S!B2:C3' },
  { target: '#T!A1', tip: 'There' },
  undefined,
];
const KINDS = ['rect', 'ellipse', 'arrow', 'text'] as const;

/** Looks for some parts of `text`. */
const runsIn = (text: string, next: (below: number) => number): SheetObject['runs'] =>
  runsFromChars(
    text,
    [...text].map((_, i) => (i % 5 < 3 ? RUN_LOOKS[next(RUN_LOOKS.length)] : {})),
  ) ?? undefined;

/** One change; whatever the app refuses leaves the objects as they are. */
function change(book: OpenXlsx, next: (below: number) => number, step: number): void {
  const { state, tab, doc } = book;
  const all = doc.objects;
  const at = next(Math.max(1, all.length));
  const object = all[at] as SheetObject | undefined;
  const { kind, chart } = object ?? {};
  const isLine = kind === 'line' || kind === 'arrow';
  const isShape = object !== undefined && kind !== 'image' && kind !== 'chart';
  const hasText = isShape && !isLine;
  const maybe = (): true | undefined => (next(2) === 0 ? undefined : true);
  const cell = { row: next(doc.rowCount), col: next(doc.columnCount) };
  const set = (own: Partial<SheetObject>): void =>
    setObjects(book, (list) => list.map((other, i) => (i === at ? withChange(other, own) : other)));
  const added: SheetObject = {
    ...{ id: `s${step}`, name: `Shape ${step}`, kind: KINDS[next(4)] },
    ...{ dx: 1, dy: 2, width: 30, height: 20, ...cell },
  };
  const changes: Array<() => unknown> = [
    () => set({ ...cell, dx: next(60), dy: next(18) }),
    () => set({ width: 1 + next(200), height: 1 + next(100) }),
    () => kind !== 'chart' && set({ rotation: next(359) || undefined }),
    () => (kind === 'image' || isLine) && set({ flipH: maybe(), flipV: maybe() }),
    () => isShape && set({ stroke: COLORS[next(4)], strokeWidth: 1 + next(4) }),
    () => hasText && set({ fill: COLORS[next(4)], fillGradient: undefined }),
    () => hasText && set({ text: TEXTS[next(5)] }),
    () => hasText && object.text && set({ bold: maybe(), fontSize: 8 + next(9), align: 'right' }),
    () => hasText && object.text && set({ underline: maybe(), strike: maybe(), fontFamily: FONTS[next(3)] }),
    () => hasText && object.text && set({ textDirection: DIRECTIONS[next(4)], noWrap: maybe() }),
    () => hasText && object.text && set({ textInsets: next(3) === 0 ? undefined : [next(9), 1.5, 0, 4] }),
    () => hasText && object.text && set({ runs: runsIn(object.text, next) }),
    () => kind === 'rect' && set({ ...NO_FORM, ...FORMS[next(FORMS.length)], flipH: undefined }),
    () => (object?.shape || object?.outline) && set({ flipH: maybe(), flipV: maybe() }),
    () => kind === 'rect' && set({ fill: GRADIENTS[0].stops[0].color, fillGradient: GRADIENTS[next(2)] }),
    () => kind === 'rect' && set({ ...NO_FORM, ...NO_FLIP, kind: 'ellipse' }),
    () => kind === 'ellipse' && set({ ...FORMS[next(FORMS.length)], kind: 'rect' }),
    () => isLine && set({ ...NO_FORM, ...PATHS[next(PATHS.length)] }),
    () => isLine && set(HEADS[next(HEADS.length)]),
    () => isShape && set({ dash: DASHES[next(4)] }),
    () => set({ name: `Name ${step}`, hidden: maybe() }),
    () => kind === 'image' && set({ crop: { left: next(40), top: 0, right: 0, bottom: next(50) } }),
    () => kind === 'image' && set({ image: doc.images.add({ type: 'image/png', bytes: png(40 + next(3)) }) }),
    () => setObjects(book, (list) => list.filter((_, i) => i !== at)),
    () => setObjects(book, (list) => [...list.slice(at), ...list.slice(0, at)]),
    () => object && setObjects(book, (list) => [...list, { ...object, ...cell, id: `n${step}` }]),
    () => setObjects(book, (list) => [...list.slice(0, at), added, ...list.slice(at)]),
    () =>
      setObjects(book, (list) =>
        list.map((own, i) => (i >= at && i < at + 3 ? { ...own, group: `g${step}` } : own)),
      ),
    () =>
      setObjects(book, (list) =>
        list.map((own) => (own.group === object?.group ? { ...own, group: undefined } : own)),
      ),
    () =>
      setObjects(book, (list) =>
        list.map((own) => (own.group && own.group === object?.group ? { ...own, row: own.row + 1 } : own)),
      ),
    () => chart && set({ chart: { ...chart, title: `Title ${step}`, legend: 'bottom' } }),
    () => chart && set({ chart: { ...chart, type: next(2) === 0 ? 'bar' : 'line' } }),
    () => set({ link: LINKS[next(LINKS.length)] }),
    () =>
      kind === 'image' && set({ stroke: COLORS[next(4)], strokeWidth: 1 + next(4), dash: DASHES[next(4)] }),
    () => state.insertRows(tab, 0, 1),
    () => state.insertCols(tab, 0, 1),
    () => state.undo(tab),
  ];
  changes[next(changes.length)]();
}

describe('changes of objects in any order saved into an .xlsx file', () => {
  it.each(Array.from({ length: 40 }, (_, i) => i))('shows the same again (%i)', async (seed) => {
    const next = numbers(seed);
    const book = await openDrawing(ANCHORS, { 'xl/charts/chart1.xml': chartPart() }, [
      ['rId2', 'chart', '../charts/chart1.xml'],
      ['rId9', 'customXml', '../ink/ink1.xml'],
    ]);
    for (let save = 0; save < 3; save++) {
      for (let step = 1; step <= 6; step++) {
        change(book, next, save * 10 + step);
      }
      // What cannot be saved is taken back: an object between those of a group, and a turned one at the edge.
      while ((await book.losses()).length > 0) {
        expect(book.state.undo(book.tab)).toBeTruthy();
      }
      const file = await book.save();
      await sameObjects(book, file);
      expect(file.part(DRAWING).match(/contentPart/g)).toHaveLength(1);
    }
  });
});
