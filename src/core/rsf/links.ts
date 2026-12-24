// SPDX-License-Identifier: MIT
/**
 * A worksheet's links (`src/core/workbook/sheet/links.ts`) in the `.rsf` file: the worksheet's
 * optional key `links`, a list of
 * `{ "range": "B2:B2", "target": "https://example.com/", "tip": "…" }`.
 */
import { parsePrintArea, printAreaToText } from '../workbook/print-area';
import {
  MAX_LINK_TARGET,
  MAX_LINK_TIP,
  MAX_SHEET_LINKS,
  type SheetLink,
  type SheetLinks,
  tidyLinks,
} from '../workbook/sheet/links';

/** One link as it is written; a link without a note has no `tip`. */
export const linksToJson = (links: SheetLinks): Array<{ [key: string]: string }> =>
  links.map((link) => ({
    range: printAreaToText(link),
    target: link.target,
    ...(link.tip ? { tip: link.tip } : {}),
  }));

/**
 * Reads the list. Each range is spelled as the writer does; one reaching past
 * the worksheet is cut to it, and one over an earlier link is dropped.
 */
export function linksFromJson(
  value: unknown,
  rows: number,
  cols: number,
  fail: (reason?: 'too-large') => never,
): SheetLink[] {
  if (!Array.isArray(value)) {
    return fail();
  }
  if (value.length > MAX_SHEET_LINKS) {
    return fail('too-large');
  }
  const links = value.map((entry: unknown): SheetLink => {
    if (typeof entry !== 'object' || entry === null) {
      return fail();
    }
    const { range, target, tip } = entry as { [key: string]: unknown };
    const cells = typeof range === 'string' ? parsePrintArea(range) : null;
    if (!cells || printAreaToText(cells) !== range || typeof target !== 'string' || target === '') {
      return fail();
    }
    if (tip !== undefined && typeof tip !== 'string') {
      return fail();
    }
    if (target.length > MAX_LINK_TARGET || (tip ?? '').length > MAX_LINK_TIP) {
      return fail('too-large');
    }
    return { ...cells, target, ...(tip ? { tip } : {}) };
  });
  return tidyLinks(links, rows, cols);
}
