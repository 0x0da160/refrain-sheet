// SPDX-License-Identifier: MIT
/**
 * Many changes of objects in a row, picked by a fixed sequence of numbers and
 * saved into an `.xlsx` file: opened again, it has to have the same objects.
 */
import { describe, expect, it } from 'vitest';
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
  xfrm,
} from '../../../../support/xlsx-drawings';
import { numbers, type OpenXlsx } from '../../../../support/xlsx-edits';

const words = ['one', 'two']
  .map((text) => `<a:p><a:r><a:rPr sz="1400" b="1"/><a:t>${text}</a:t></a:r></a:p>`)
  .join('');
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
].join('');

const COLORS = ['none', '#00ff00', '#123456', undefined];
const TEXTS = ['one', 'one\ntwo', 'zero\none\ntwo', 'two & <three>\n\n!', undefined];
const KINDS = ['rect', 'ellipse', 'arrow', 'text'] as const;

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
    setObjects(book, (list) => list.map((other, i) => (i === at ? { ...other, ...own } : other)));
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
    () => hasText && set({ fill: COLORS[next(4)] }),
    () => hasText && set({ text: TEXTS[next(5)] }),
    () => hasText && object.text && set({ bold: maybe(), fontSize: 8 + next(9), align: 'right' }),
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
