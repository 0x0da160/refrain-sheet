// SPDX-License-Identifier: MIT
/** Finds what only the `.xlsx` file itself keeps (`XLSX_FILE_ONLY` in `src/core/interchange/xlsx/losses.ts`). */
import { readArea } from '../area';
import { LossLog, XLSX_FILE_ONLY, type XlsxFileOnlyKind, type XlsxLoss } from '../losses';
import type { XlsxPackage } from '../package';
import type { XmlNode } from '../xml';
import type { StyleSheet } from './styles';
import type { Book } from './workbook';

/** The properties that a person gives a document; the others are of the application or say who saved it when. */
const GIVEN = new Set(['title', 'subject', 'keywords', 'description', 'category']);

export function fileOnly(
  pack: XlsxPackage,
  { sheets }: Pick<Book, 'sheets'>,
  { styleNames }: Pick<StyleSheet, 'styleNames'>,
): XlsxLoss<XlsxFileOnlyKind>[] {
  const losses = new LossLog<XlsxFileOnlyKind>(XLSX_FILE_ONLY);
  const listed = (path: string | null): XmlNode[] => (path && pack.xml(path)?.children) || [];
  for (const { name, path, isChart } of sheets) {
    losses.add('chartSheet', name, -1, -1, isChart ? 1 : 0);
    for (const { attrs } of listed(pack.partOfType(path, 'threadedcomment'))) {
      const at = attrs.parentId === undefined ? readArea(attrs.ref ?? '') : null;
      if (at) losses.add('thread', name, at.top, at.left);
    }
  }
  losses.add('styleName', null, -1, -1, styleNames);
  const given = listed(pack.partOfType('', 'core-properties')).filter(
    ({ name, text }) => GIVEN.has(name) && text.trim() !== '',
  );
  const custom = listed(pack.partOfType('', 'custom-properties'));
  losses.add('property', null, -1, -1, given.length + custom.length);
  return losses.list();
}
