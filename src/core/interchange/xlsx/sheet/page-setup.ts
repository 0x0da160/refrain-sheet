// SPDX-License-Identifier: MIT
/**
 * How the pages of a worksheet are made, in an `.xlsx` file: read from its
 * part, written into a new one, and changed in one that is there, where every
 * setting the app does not have (the printer's own, copies, how errors print)
 * and every one that did not change stays as the file has it.
 */
import { columnLabel, MAX_REF_COLUMN } from '../../../formula';
import type { HiddenSpan } from '../../../workbook/hidden-lines';
import {
  marginOf,
  type PageSetup,
  type PageSide,
  type PaperSize,
  tidyPageSetup,
  USUAL_MARGINS,
} from '../../../workbook/page-setup';
import { LAST_ROW, readArea } from '../area';
import { type Palette, themeColor } from '../color';
import { attrOf, onTag } from '../move/xml';
import { PX_PER_POINT } from '../sizes';
import { prefixed, putTogether, takeApart, withAttr, withChild } from '../raw-xml';
import {
  boolAttr,
  child,
  childrenOf,
  decodeXString,
  escapeXString,
  numAttr,
  tag,
  type XmlNode,
} from '../xml';
import type { SheetTail } from './tail';

/** The papers by their numbers in the format; the first of two for one paper is the one written. */
const PAPERS: ReadonlyArray<readonly [code: number, paper: PaperSize]> = [
  [1, 'Letter'],
  [3, 'Tabloid'],
  [5, 'Legal'],
  [6, 'Statement'],
  [7, 'Executive'],
  [8, 'A3'],
  [9, 'A4'],
  [11, 'A5'],
  [12, 'B4'],
  [13, 'B5'],
  [43, 'Postcard'],
  [70, 'A6'],
  [88, 'B6'],
  [2, 'Letter'],
  [10, 'A4'],
];
const LETTER = 1;
/** Whatever paper the printer has: an element that names none means {@link LETTER}. */
const ANY_PAPER = 0;

const MM_PER_INCH = 25.4;
/** The height of a row, in points, where the file does not say. */
const USUAL_ROW = 15;
const SIDES = Object.keys(USUAL_MARGINS) as PageSide[];
/** The most places a page has to end that the format takes in one direction. */
export const MAX_FILE_BREAKS = 1026;

const TEXTS = ['oddHeader', 'oddFooter', 'evenHeader', 'evenFooter', 'firstHeader', 'firstFooter'] as const;
type TextName = (typeof TEXTS)[number];

// ----- Reading -----

export interface PageSource {
  /** The elements of the worksheet's part that stand beside its cells. */
  parts: ReadonlyMap<string, readonly XmlNode[]>;
  /** What the name for its repeated rows and columns stands for. */
  titles: string | null;
  palette: Palette;
  /** A chart sheet, whose chart fills one page. */
  isChart: boolean;
}

const ONE_PAGE = { across: 1, down: 1 };

/** How the pages of a worksheet of `rows` × `cols` are made. */
export function readPageSetup(
  { parts, titles, palette, isChart }: PageSource,
  rows: number,
  cols: number,
): PageSetup {
  const attrsOf = (name: string): XmlNode['attrs'] => parts.get(name)?.[0]?.attrs ?? {};
  const [options, margins, page] = [attrsOf('printOptions'), attrsOf('pageMargins'), attrsOf('pageSetup')];
  const texts = parts.get('headerFooter')?.[0];
  const isFitted = boolAttr(child(parts.get('sheetPr')?.[0], 'pageSetUpPr')?.attrs.fitToPage);
  // Without the number a paper has it is Letter; without the element, whatever the printer has.
  const code = parts.has('pageSetup') ? (numAttr(page.paperSize) ?? LETTER) : ANY_PAPER;
  const pages = (value: string | undefined): number | undefined => numAttr(value ?? '1') || undefined;
  const text = (name: TextName): string => ownColors(decodeXString(child(texts, name)?.text ?? ''), palette);
  const flag = (value: boolean): true | undefined => value || undefined;
  return tidyPageSetup(
    {
      paper: PAPERS.find(([known]) => known === code)?.[1],
      landscape: flag(page.orientation === 'landscape'),
      scale: numAttr(page.scale) || undefined, // some applications write 0 for the usual one
      fit: isChart
        ? ONE_PAGE
        : isFitted
          ? { across: pages(page.fitToWidth), down: pages(page.fitToHeight) }
          : undefined,
      margins: Object.fromEntries(
        SIDES.flatMap((side) => {
          const inches = numAttr(margins[side]);
          return inches === null ? [] : [[side, inches * MM_PER_INCH]];
        }),
      ),
      gridlines: flag(boolAttr(options.gridLines) && boolAttr(options.gridLinesSet, true)),
      headings: flag(boolAttr(options.headings)),
      centerAcross: flag(boolAttr(options.horizontalCentered)),
      centerDown: flag(boolAttr(options.verticalCentered)),
      acrossFirst: flag(page.pageOrder === 'overThenDown'),
      ...readTitles(titles),
      rowBreaks: readBreaks(parts.get('rowBreaks')?.[0]),
      colBreaks: readBreaks(parts.get('colBreaks')?.[0]),
      header: text('oddHeader'),
      footer: text('oddFooter'),
      first: boolAttr(texts?.attrs.differentFirst)
        ? { header: text('firstHeader'), footer: text('firstFooter') }
        : undefined,
      even: boolAttr(texts?.attrs.differentOddEven)
        ? { header: text('evenHeader'), footer: text('evenFooter') }
        : undefined,
      textsKeepSize: flag(!boolAttr(texts?.attrs.scaleWithDoc, true)),
      textsKeepPlace: flag(!boolAttr(texts?.attrs.alignWithMargins, true)),
      firstPage: boolAttr(page.useFirstPageNumber) ? (numAttr(page.firstPageNumber) ?? 1) : undefined,
      rowHeight: Math.abs(numAttr(attrsOf('sheetFormatPr').defaultRowHeight) ?? USUAL_ROW) * PX_PER_POINT,
    },
    rows,
    cols,
  );
}

/** A text of a page with the colors of the theme it names as colors of their own. */
const ownColors = (text: string, palette: Palette): string =>
  text.replace(/&&|&K(\d\d)([+-]\d{3})/g, (code: string, place?: string, percent?: string) =>
    place === undefined || palette.theme[Number(place)] === undefined
      ? code
      : `&K${themeColor(palette, Number(place), Number(percent) / 100)
          .slice(1)
          .toUpperCase()}`,
  );

/** `Sheet1!$A:$B,Sheet1!$1:$2`: the columns and rows repeated on every page. */
function readTitles(text: string | null): Pick<PageSetup, 'titleRows' | 'titleCols'> {
  const out: { titleRows?: HiddenSpan; titleCols?: HiddenSpan } = {};
  for (const [part] of (text ?? '').matchAll(/(?:'(?:[^']|'')*'|[^,'])+/g)) {
    const { top, left, bottom, right } = readArea(part.slice(part.lastIndexOf('!') + 1)) ?? NOTHING;
    if (left === 0 && right >= MAX_REF_COLUMN && bottom < LAST_ROW) {
      out.titleRows = { from: top, to: bottom };
    } else if (top === 0 && bottom >= LAST_ROW) {
      out.titleCols = { from: left, to: right };
    }
  }
  return out;
}
const NOTHING = { top: 1, left: 1, bottom: 0, right: 0 };

/** The places a person set; the others are where the application last saw a page end. */
const readBreaks = (list: XmlNode | undefined): number[] =>
  childrenOf(list, 'brk').flatMap(({ attrs: own }) => (boolAttr(own.man) ? (numAttr(own.id) ?? []) : []));

// ----- Writing -----

/** `'Sheet 1'!$A:$B,'Sheet 1'!$1:$2`, or null when `setup` repeats none. */
export function titlesFormula({ titleRows, titleCols }: PageSetup, sheet: string): string | null {
  const own = `'${sheet.replace(/'/g, "''")}'!`;
  const spans = [
    titleCols && `${own}$${columnLabel(titleCols.from)}:$${columnLabel(titleCols.to)}`,
    titleRows && `${own}$${titleRows.from + 1}:$${titleRows.to + 1}`,
  ].filter((span) => span !== undefined);
  return spans.length > 0 ? spans.join(',') : null;
}

type Attributes = Record<string, string | number | undefined>;

const on = (value: boolean | undefined): 1 | undefined => (value ? 1 : undefined);
const inches = (mm: number): number => Math.round((mm / MM_PER_INCH) * 1e6) / 1e6;

const optionsOf = (setup: PageSetup): Attributes => ({
  horizontalCentered: on(setup.centerAcross),
  verticalCentered: on(setup.centerDown),
  headings: on(setup.headings),
  gridLines: on(setup.gridlines),
  gridLinesSet: undefined, // whether the one before counts, which it does when this is left out
});

const marginsOf = (setup: PageSetup): Attributes =>
  Object.fromEntries(
    (['left', 'right', 'top', 'bottom', 'header', 'footer'] as const).map((side) => [
      side,
      inches(marginOf(setup, side)),
    ]),
  );

const pageOf = ({ paper, scale, firstPage, fit, acrossFirst, landscape }: PageSetup): Attributes => {
  const pages = (count: number | undefined): number | undefined => (count === 1 ? undefined : (count ?? 0));
  return {
    paperSize: PAPERS.find(([, known]) => known === paper)?.[0] ?? ANY_PAPER,
    scale,
    firstPageNumber: firstPage,
    fitToWidth: fit && pages(fit.across),
    fitToHeight: fit && pages(fit.down),
    pageOrder: acrossFirst && 'overThenDown',
    orientation: landscape ? 'landscape' : undefined,
    useFirstPageNumber: on(firstPage !== undefined),
  };
};

const textAttributes = (setup: PageSetup): Attributes => ({
  differentOddEven: on(setup.even !== undefined),
  differentFirst: on(setup.first !== undefined),
  scaleWithDoc: setup.textsKeepSize ? 0 : undefined,
  alignWithMargins: setup.textsKeepPlace ? 0 : undefined,
});

const textsOf = ({ header, footer, even, first }: PageSetup): Record<TextName, string> => ({
  oddHeader: header ?? '',
  oddFooter: footer ?? '',
  evenHeader: even?.header ?? '',
  evenFooter: even?.footer ?? '',
  firstHeader: first?.header ?? '',
  firstFooter: first?.footer ?? '',
});

const textElement = (name: TextName, text: string): string =>
  text === '' ? '' : `<${name}>${escapeXString(text)}</${name}>`;

const isPlain = (attributes: Attributes): boolean =>
  Object.values(attributes).every((value) => value === undefined);

const breakElement = (axis: 'row' | 'col', id: number): string =>
  tag('brk', { id, max: axis === 'row' ? MAX_REF_COLUMN : LAST_ROW, man: 1 });

const breakList = (axis: 'row' | 'col', breaks: readonly number[]): string =>
  breaks.length === 0
    ? ''
    : tag(
        `${axis}Breaks`,
        { count: breaks.length, manualBreakCount: breaks.length },
        breaks.map((id) => breakElement(axis, id)).join(''),
      );

/** The elements of a new part that say how its pages are made; `rowBreaks` are all the rows a page starts with. */
export function pageElements(setup: PageSetup, rowBreaks: readonly number[]): string {
  const [options, page, attributes, texts] = [
    optionsOf(setup),
    pageOf(setup),
    textAttributes(setup),
    textsOf(setup),
  ];
  const written = TEXTS.map((name) => textElement(name, texts[name])).join('');
  return [
    isPlain(options) ? '' : tag('printOptions', options),
    tag('pageMargins', marginsOf(setup)),
    isPlain({ ...page, paperSize: page.paperSize || undefined }) ? '' : tag('pageSetup', page),
    isPlain(attributes) && written === '' ? '' : tag('headerFooter', attributes, written),
    breakList('row', rowBreaks),
    breakList('col', (setup.colBreaks ?? []).slice(0, MAX_FILE_BREAKS)),
  ].join('');
}

// ----- Changing -----

/** Make the difference between the two setups in the elements of `tail`, in a worksheet of `size` as the app has it. */
export function patchPageSetup(
  tail: SheetTail,
  prefix: string,
  before: PageSetup,
  now: PageSetup,
  breaks: { rows: readonly number[]; size: { rows: number; cols: number } },
): void {
  // A file may keep the numbers of the way to scale that it does not use.
  const isScaled = JSON.stringify(before.fit) !== JSON.stringify(now.fit);
  const isLined = before.gridlines !== now.gridlines;
  const change = (name: string, of: (setup: PageSetup) => Attributes, also: readonly string[] = []): void => {
    const [was, is] = [of(before), of(now)];
    const changed = Object.keys(is).filter((key) => is[key] !== was[key] || also.includes(key));
    if (changed.length > 0) {
      const known = tail.all(name)[0] ?? prefixed(tag(name, is), prefix);
      tail.set(name, [
        onTag(known, (open) => changed.reduce((own, key) => withAttr(own, key, is[key]), open)),
      ]);
    }
  };
  change('printOptions', optionsOf, isLined ? ['gridLinesSet'] : []);
  change('pageMargins', marginsOf);
  change('pageSetup', pageOf, isScaled ? ['scale', 'fitToWidth', 'fitToHeight'] : []);
  patchTexts(tail, prefix, before, now);
  if (now.rowsPerPage || JSON.stringify(before.rowBreaks) !== JSON.stringify(now.rowBreaks)) {
    patchBreaks(tail, prefix, 'row', breaks.rows, breaks.size.rows);
  }
  if (JSON.stringify(before.colBreaks) !== JSON.stringify(now.colBreaks)) {
    patchBreaks(tail, prefix, 'col', (now.colBreaks ?? []).slice(0, MAX_FILE_BREAKS), breaks.size.cols);
  }
}

function patchTexts(tail: SheetTail, prefix: string, before: PageSetup, now: PageSetup): void {
  const [was, texts] = [textsOf(before), textsOf(now)];
  const [had, has] = [textAttributes(before), textAttributes(now)];
  const attributes = Object.keys(has).filter((key) => has[key] !== had[key]);
  const changed = TEXTS.filter((name) => was[name] !== texts[name]);
  if (attributes.length === 0 && changed.length === 0) {
    return;
  }
  const element = takeApart(tail.all('headerFooter')[0] ?? `<${prefix}headerFooter/>`);
  element.tag = attributes.reduce((own, key) => withAttr(own, key, has[key]), element.tag);
  for (const name of changed) {
    const xml = prefixed(textElement(name, texts[name]), prefix);
    element.children = withChild(element.children, TEXTS, [name], xml === '' ? null : { name, xml });
  }
  tail.set('headerFooter', [putTogether(element)]);
}

/**
 * Have the pages end before the lines `breaks`, of which the app has `size`:
 * those that are there, and those past them, stay as they are written.
 */
function patchBreaks(
  tail: SheetTail,
  prefix: string,
  axis: 'row' | 'col',
  breaks: readonly number[],
  size: number,
): void {
  const name = `${axis}Breaks`;
  const element = takeApart(tail.all(name)[0] ?? `<${prefix}${name}/>`);
  const known = element.children.map(({ xml }) => ({
    xml,
    id: numAttr(attrOf(xml, 'id')) ?? 0,
    isManual: boolAttr(attrOf(xml, 'man')),
  }));
  const wanted = new Set(breaks);
  const kept = known.filter(({ id, isManual }) =>
    isManual ? wanted.delete(id) || id >= size : !wanted.has(id),
  );
  if (wanted.size === 0 && kept.length === known.length) {
    return;
  }
  const added = [...wanted].map((id) => ({
    id,
    xml: prefixed(breakElement(axis, id), prefix),
    isManual: true,
  }));
  const all = [...kept, ...added].sort((a, b) => a.id - b.id);
  const manual = all.filter(({ isManual }) => isManual).length;
  element.children = all.map(({ xml }) => ({ name: 'brk', xml }));
  element.tag = withAttr(withAttr(element.tag, 'count', all.length), 'manualBreakCount', manual);
  tail.set(name, all.length === 0 ? [] : [putTogether(element)]);
}
