// SPDX-License-Identifier: MIT
/** The texts above and below the cells of a printed page (`../../core/workbook/page-text.ts`). */
import { fontFamilyCss } from '../../app/cell-fonts';
import { getLocale } from '../../app/i18n';
import type { PageBox } from '../../core/print-layout';
import type { PageSetup, PageTexts } from '../../core/workbook/page-setup';
import {
  PAGE_PARTS,
  type PageField,
  type PageTextRun,
  partsOfPageText,
  readPageText,
} from '../../core/workbook/page-text';
import { el } from '../dom';

/** What the codes of the texts stand for on every page of a print. */
export interface PrintFacts {
  file: string;
  pages: number;
  now: Date;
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

const textsFor = (setup: PageSetup, { number, isFirst }: PagePlace): PageTexts =>
  (isFirst ? setup.first : undefined) ??
  (number % 2 === 0 ? setup.even : undefined) ?? { header: setup.header ?? '', footer: setup.footer ?? '' };

/** The elements of the texts of a page, at their places on the paper `box`. */
export function pageTexts(
  setup: PageSetup,
  box: PageBox,
  place: PagePlace,
  facts: PrintFacts,
): HTMLElement[] {
  const texts = textsFor(setup, place);
  const fields: Record<PageField, (plus: number) => string> = {
    page: (plus) => String(place.number + plus),
    pages: () => String(facts.pages),
    date: () => facts.now.toLocaleDateString(getLocale()),
    time: () => facts.now.toLocaleTimeString(getLocale(), { hour: 'numeric', minute: '2-digit' }),
    file: () => facts.file,
    sheet: () => place.sheet,
  };
  const scale = setup.textsKeepSize ? 1 : place.scale;
  return (['header', 'footer'] as const).flatMap((side) => {
    if (texts[side] === '') {
      return [];
    }
    const parts = partsOfPageText(texts[side]);
    const row = el(
      'div',
      { className: `print-page-text print-page-${side}` },
      PAGE_PARTS.map((part) =>
        el(
          'div',
          {},
          readPageText(parts[part]).map((run) => span(run, fields, scale)),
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

function span(
  run: PageTextRun,
  fields: Readonly<Record<PageField, (plus: number) => string>>,
  scale: number,
): HTMLElement {
  const { text, font, size, color, script } = run;
  const node = el('span', { text: typeof text === 'string' ? text : fields[text.field](text.plus) });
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
