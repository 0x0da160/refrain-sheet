// SPDX-License-Identifier: MIT
/** The texts above and below the cells of a printed page, and the pictures in them (`../../core/workbook/page-text.ts`). */
import { fontFamilyCss } from '../../app/cell-fonts';
import { getLocale } from '../../app/i18n';
import type { PageBox } from '../../core/print-layout';
import {
  pageTextNamed,
  type PageTextName,
  pictureAt,
  type PictureSpot,
} from '../../core/workbook/page-pictures';
import type { PageSetup } from '../../core/workbook/page-setup';
import {
  PAGE_PARTS,
  type PageField,
  type PagePart,
  type PageTextRun,
  partsOfPageText,
  readPageText,
} from '../../core/workbook/page-text';
import type { SheetImage } from '../../core/workbook/sheet/images';
import { el } from '../dom';
import { pictureElement } from '../sheet-object-view';

/** What the codes of the texts stand for on every page of a print. */
export interface PrintFacts {
  file: string;
  pages: number;
  now: Date;
  /** A picture of the file. */
  image: (id: string) => SheetImage | undefined;
}

/** Which page it is: `number` as printed, and `isFirst` on its sheet. */
export interface PagePlace {
  sheet: string;
  number: number;
  isFirst: boolean;
  /** The scale of the cells, which the texts follow unless their setup says otherwise. */
  scale: number;
}

/** The size of text without one of its own, in points. */
const USUAL_SIZE = 11;

/** The texts of a page: its first one and the even ones may have their own. */
const textsFor = (setup: PageSetup, { number, isFirst }: PagePlace): readonly [PageTextName, PageTextName] =>
  isFirst && setup.first
    ? ['firstHeader', 'firstFooter']
    : number % 2 === 0 && setup.even
      ? ['evenHeader', 'evenFooter']
      : ['header', 'footer'];

/** The elements of the texts of a page, at their places on the paper `box`. */
export function pageTexts(
  setup: PageSetup,
  box: PageBox,
  place: PagePlace,
  facts: PrintFacts,
): HTMLElement[] {
  const names = textsFor(setup, place);
  const fields: Record<Exclude<PageField, 'picture'>, (plus: number) => string> = {
    page: (plus) => String(place.number + plus),
    pages: () => String(facts.pages),
    date: () => facts.now.toLocaleDateString(getLocale()),
    time: () => facts.now.toLocaleTimeString(getLocale(), { hour: 'numeric', minute: '2-digit' }),
    file: () => facts.file,
    sheet: () => place.sheet,
  };
  const scale = setup.textsKeepSize ? 1 : place.scale;
  return (['header', 'footer'] as const).flatMap((side, i) => {
    const text = pageTextNamed(setup, names[i]);
    if (text === '') {
      return [];
    }
    const parts = partsOfPageText(text);
    const node = (run: PageTextRun, part: PagePart): Node => {
      const own = run.text;
      if (typeof own === 'string') {
        return span(run, own, scale);
      }
      return own.field === 'picture'
        ? picture(setup, { text: names[i], part }, facts, scale)
        : span(run, fields[own.field](own.plus), scale);
    };
    const row = el(
      'div',
      { className: `print-page-text print-page-${side}` },
      PAGE_PARTS.map((part) =>
        el(
          'div',
          {},
          readPageText(parts[part]).map((run) => node(run, part)),
        ),
      ),
    );
    Object.assign(row.style, {
      left: `${box.sides.left}px`,
      right: `${box.sides.right}px`,
      [side === 'header' ? 'top' : 'bottom']: `${box[side]}px`,
      fontSize: `${USUAL_SIZE * scale}pt`,
    });
    return [row];
  });
}

const PX_PER_POINT = 96 / 72;

/** The picture at a place in the texts; nothing when the file has none for it. */
function picture(setup: PageSetup, spot: PictureSpot, { image }: PrintFacts, scale: number): Node {
  const own = pictureAt(setup, spot);
  const shown = own && image(own.image);
  if (!own || !shown) {
    return document.createTextNode('');
  }
  const [w, h] = [own.width, own.height].map((points) => points * PX_PER_POINT * scale);
  const node = el('span', { className: 'print-page-picture' }, [pictureElement(own, { w, h }, shown)]);
  Object.assign(node.style, { width: `${w}px`, height: `${h}px`, opacity: String(own.opacity ?? '') });
  return node;
}

function span(run: PageTextRun, text: string, scale: number): HTMLElement {
  const { font, size, color, script } = run;
  const node = el('span', { text });
  const lines = [run.underline && 'underline', run.strike && 'line-through'].filter(Boolean);
  Object.assign(node.style, {
    fontFamily: font ? fontFamilyCss(font) : '',
    fontSize: size ? `${size * scale}pt` : '',
    fontWeight: run.bold ? 'bold' : '',
    fontStyle: run.italic ? 'italic' : '',
    textDecoration: lines.join(' ') + (run.underline === 'double' ? ' double' : ''),
    color: color ?? '',
    verticalAlign: script ?? '',
  });
  if (script) {
    node.classList.add('print-page-script');
  }
  return node;
}
