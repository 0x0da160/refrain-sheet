// SPDX-License-Identifier: MIT
/**
 * Chart sheets: sheets of a file that are one chart and have no cells. The app
 * has them as worksheets with the chart on them. In the file they stay what
 * they are until there is something else on them, and are worksheets then.
 */
import type { SheetPlan } from '../edit-plan';
import { attrOf, mapTags, onTag } from '../move/xml';
import { onChild, prefixed, prefixOf, putTogether, renamed, takeApart, withAttr } from '../raw-xml';
import { boolAttr, XML_DECLARATION, XmlScanner } from '../xml';
import type { PackagePatch } from './package';
import { sheetProperties } from './sheet-head';

export const WORKSHEET_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml';

const USUAL_VIEWS = '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
/** What the two kinds of sheets have in common after their views. */
const SHARED = ['pageMargins', 'pageSetup', 'headerFooter', 'drawing', 'legacyDrawing', 'legacyDrawingHF'];

/** The root element of a part. */
function rootOf(xml: string): string {
  const scan = new XmlScanner(xml);
  return scan.next() ? xml.slice(scan.from) : '<chartsheet/>';
}

/** Without gridlines, and at its own size where the chart was as large as the window. */
function plainView(tag: string): string {
  const own = boolAttr(attrOf(tag, 'zoomToFit') ?? undefined) ? withAttr(tag, 'zoomScale', undefined) : tag;
  return withAttr(withAttr(own, 'zoomToFit', undefined), 'showGridLines', 0);
}

/** The part of a chart sheet as that of a worksheet without cells. */
export function asWorksheet(xml: string): string {
  const { tag, children } = takeApart(rootOf(xml));
  const all = (...names: string[]): string[] =>
    children.filter(({ name }) => names.includes(name)).map((child) => child.xml);
  const [views = prefixed(USUAL_VIEWS, prefixOf(tag))] = all('sheetViews');
  const parts = [
    ...all('sheetPr'),
    mapTags(views, (name, open) => (name === 'sheetView' ? plainView(open) : open)),
    prefixed('<sheetData/>', prefixOf(tag)),
    ...all('sheetProtection').map((lock) =>
      onTag(lock, (open) =>
        withAttr(withAttr(open, 'content', undefined), 'sheet', attrOf(open, 'content') ?? undefined),
      ),
    ),
    ...all(...SHARED),
  ];
  const whole = putTogether({ tag, children: parts.map((part) => ({ name: '', xml: part })) });
  return XML_DECLARATION + renamed(whole, 'worksheet');
}

/** Whether what `plan` is about takes a worksheet: anything but the chart, and the color of the tab. */
export function needsCells({ sheet, xml, writes, heights, head, rows, tail, places }: SheetPlan): boolean {
  const [chart, ...others] = sheet.objects;
  return (
    [writes, heights, head.widths].some((all) => (all?.size ?? 0) > 0) ||
    [head.freeze, head.gridlines, head.zeros, head.fitted, head.hiddenCols ?? undefined].some(
      (own) => own !== undefined,
    ) ||
    rows !== null ||
    (tail !== null && tail.text !== xml.slice(tail.from)) ||
    (places !== null && (others.length > 0 || chart?.kind !== 'chart'))
  );
}

/** Write what `plan` says of a chart sheet that stays one. */
export function patchChartSheet(patch: PackagePatch, { path, head: { tabColor } }: SheetPlan): void {
  if (tabColor !== undefined) {
    patch.edit(path, (xml) => {
      const root = rootOf(xml);
      const now = onChild(root, ['sheetPr', 'sheetViews'], 'sheetPr', (own) => ({
        name: 'sheetPr',
        xml: sheetProperties(own ?? prefixed('<sheetPr/>', prefixOf(root)), { tabColor }),
      }));
      return xml.slice(0, xml.length - root.length) + now;
    });
  }
}
