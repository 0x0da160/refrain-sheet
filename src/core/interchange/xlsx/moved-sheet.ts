// SPDX-License-Identifier: MIT
/**
 * A worksheet part once rows, columns and worksheets changed places: its
 * cells (`moved-cells.ts`), the elements beside them
 * (`moved-sheet-elements.ts`), and what would come apart, which the format
 * and the applications for it do not allow.
 */
import { type Area, areaLabel } from './area';
import { areaAfter, staysTogether, staysWhole, type SheetSteps } from './axis-steps';
import { CellMover, type CellNews } from './moved-cells';
import { FORMULA_ELEMENTS, losesHeader, SHEET_ELEMENTS } from './moved-sheet-elements';
import { areaIn, attrOf, list, type Moves } from './moved-xml';
import { takeApart, withAttr } from './raw-xml';
import type { SheetLayout } from './sheet-layout';
import { readRoot } from './sheet-read';
import { endOfCells } from './sheet-tail';
import { XmlScanner } from './xml';

const NAMED_CELLS: Area = { top: 0, left: 0, bottom: 0, right: 0 };

/** Whether nothing of `area` is left, or all of it is with nothing new in it. */
const keptWhole = (steps: SheetSteps, area: Area): boolean =>
  areaAfter(steps, area) === null ||
  (staysWhole(steps.rows, area.top, area.bottom) && staysWhole(steps.cols, area.left, area.right));

/**
 * The merged cells that a move takes apart, and the arrays of a fixed size
 * that would change it. `spilled` are the ones that follow the size of their
 * result, whose cells are no longer where it goes.
 */
export function brokenRanges(
  steps: SheetSteps,
  { merged, arrays, pivots }: SheetLayout,
): Record<'merged' | 'arrays' | 'spilled' | 'pivots', Area[]> {
  const parted = arrays.filter(({ area }) => !keptWhole(steps, area));
  return {
    merged: merged.filter(
      ({ top, left, bottom, right }) =>
        !staysTogether(steps.rows, top, bottom, 'rows') || !staysTogether(steps.cols, left, right, 'cols'),
    ),
    arrays: parted.flatMap(({ area, dynamic }) => (dynamic ? [] : [area])),
    spilled: parted.flatMap(({ area, dynamic }) => (dynamic ? [area] : [])),
    pivots: pivots.filter((area) => !keptWhole(steps, area)),
  };
}

export interface MovedSheet {
  /** The part's text in pieces, or null when nothing in it changes. */
  pieces: string[] | null;
  /** Whether the worksheet had a filter, which went with the row its buttons were in. */
  unfiltered: boolean;
  /** The relationships only links had that went with their cells. */
  unlinked: string[];
}

/**
 * The worksheet part `src` after the change, or null when its cells are not
 * in order. `gone` are the relationships to the parts it has no more, and
 * `spilled` the ranges of arrays to be filled anew.
 */
export async function moveSheetPart(
  src: string,
  moves: Moves,
  news: CellNews,
  gone: ReadonlySet<string>,
  spilled: readonly Area[] = [],
): Promise<MovedSheet | null> {
  const { steps } = moves;
  const placed = steps.rows.length > 0 || steps.cols.length > 0;
  const filter = placed ? filterIn(src) : null;
  const unfiltered = filter !== null && (losesHeader(steps, filter) || areaAfter(steps, filter) === null);
  const scan = new XmlScanner(src);
  if (!readRoot(scan)) {
    return null;
  }
  const pieces: string[] = [];
  const unlinked: string[] = [];
  let done = 0;
  const replace = (from: number, to: number, texts: readonly string[]): void => {
    pieces.push(src.slice(done, from));
    texts.forEach((text) => pieces.push(text)); // too many for the arguments of one call
    done = to;
  };
  while (scan.next() && !scan.closing) {
    const { name, from } = scan;
    if (name === 'sheetData') {
      const cells = new CellMover(src, from, moves, news, spilled, unfiltered ? filter : null);
      const now = await cells.run();
      if (!now) {
        return null;
      }
      if (cells.changed) {
        replace(from, cells.to, now);
      }
      scan.seek(cells.to);
      continue;
    }
    scan.skipElement();
    const { to } = scan;
    const xml = src.slice(from, to);
    const rewrite = placed || FORMULA_ELEMENTS.has(name) ? SHEET_ELEMENTS.get(name) : undefined;
    let now = rewrite ? rewrite(xml, moves) : xml;
    if (placed && name === 'dimension') {
      now = usedRange(xml, steps);
    } else if (name === 'sheetPr' && unfiltered) {
      now = withoutFilterMode(xml);
    } else if (name === 'tableParts' && gone.size > 0) {
      now = list('tablePart', (own) => (gone.has(attrOf(own, 'id') ?? '') ? null : own))(xml, moves);
    }
    if (now !== xml) {
      replace(from, to, now === null ? [] : [now]);
      if (name === 'hyperlinks') {
        const left = new Set(now === null ? [] : linkIds(now));
        unlinked.push(...linkIds(xml).filter((id) => !left.has(id)));
      }
    }
  }
  return { pieces: done > 0 ? [...pieces, src.slice(done)] : null, unfiltered, unlinked };
}

/** The ids of the relationships the links in a `hyperlinks` element have. */
const linkIds = (xml: string): string[] =>
  takeApart(xml).children.flatMap((link) => attrOf(link.xml, 'id') ?? []);

/** The range of the worksheet's own filter, whose element is after the cells. */
function filterIn(src: string): Area | null {
  const found = /<(?:[\w.-]+:)?autoFilter\s[^<>]*>/.exec(src.slice(endOfCells(src)));
  return found && areaIn(found[0], 'ref');
}

const usedRange = (tag: string, steps: SheetSteps): string =>
  withAttr(tag, 'ref', areaLabel(areaAfter(steps, areaIn(tag, 'ref') ?? NAMED_CELLS) ?? NAMED_CELLS));

function withoutFilterMode(xml: string): string {
  const { tag } = takeApart(xml);
  return attrOf(tag, 'filterMode') === null ? xml : xml.replace(/\sfilterMode\s*=\s*(?:"[^"]*"|'[^']*')/, '');
}
