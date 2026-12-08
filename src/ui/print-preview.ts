// SPDX-License-Identifier: MIT
/**
 * The print panel's preview: how many pages the print takes and small
 * pictures of the first of them, so a change of paper, orientation or scale
 * shows its result before the browser's print opens.
 *
 * The print layer (`buildPrintRoot`, `./print-view.ts`) is laid out off
 * screen at the page's printable width, each row measured, and split into
 * pages by `paginate` (`../core/print-layout.ts`), the way the browser's
 * print splits it: every sheet and every run of rows after a "rows per
 * page" break starts a page, no row is split, and a table's header rows
 * repeat. A page's picture is that page's rows, drawn in a sheet of paper
 * scaled down. It is an estimate: the browser decides the final pages (its
 * fonts, and any header and footer it adds).
 */
import { t } from '../app/i18n';
import {
  pageBoxPx,
  paginate,
  printableWidthPx,
  type MeasuredPrintSection,
  type PrintPage,
  type PrintSettings,
} from '../core/print-layout';
import { el } from './dom';
import type { PrintRefusal } from './print-view';

/** The most cells the preview lays out; a larger print shows a note instead. */
export const PREVIEW_MAX_CELLS = 20_000;

/** Pages drawn; the count still names every page. */
const PREVIEW_PAGES = 6;

/** A page picture's width (px). */
const THUMB_WIDTH = 96;

/** Draw the preview of `root` (or say why there is none) into `host`. */
export function renderPrintPreview(
  root: HTMLElement | PrintRefusal,
  settings: PrintSettings,
  host: HTMLElement,
): void {
  const count = el('p', { className: 'print-preview-count', attrs: { role: 'status' } });
  if (typeof root === 'string') {
    count.textContent = root === 'empty' ? t('print.empty') : t('dialog.print.previewTooLarge');
    host.replaceChildren(count);
    return;
  }
  const box = pageBoxPx(settings);
  const measure = el('div', { className: 'print-measure', attrs: { 'aria-hidden': 'true' } }, [root]);
  measure.style.width = `${printableWidthPx(settings)}px`;
  document.body.append(measure);
  const sections = [...root.querySelectorAll<HTMLElement>(':scope > .print-sheet')];
  const pages = paginate(sections.map(measureSection), box.innerHeight);
  const pictures = pages.slice(0, PREVIEW_PAGES).map((page) => pagePicture(sections, page, settings));
  measure.remove();
  count.textContent =
    pages.length === 1
      ? t('dialog.print.previewOnePage')
      : t('dialog.print.previewPages', { n: pages.length });
  const strip = el('div', { className: 'print-preview-pages', attrs: { 'aria-hidden': 'true' } }, pictures);
  if (pages.length > PREVIEW_PAGES) {
    strip.append(
      el('span', {
        className: 'print-preview-more',
        text: t('dialog.print.previewMore', { n: pages.length - PREVIEW_PAGES }),
      }),
    );
  }
  host.replaceChildren(count, strip);
}

function height(node: Element | null): number {
  return node ? node.getBoundingClientRect().height : 0;
}

function measureSection(section: HTMLElement): MeasuredPrintSection {
  const title = height(section.querySelector(':scope > .print-sheet-title'));
  const tables = [...section.querySelectorAll<HTMLTableElement>(':scope > .print-table')];
  if (tables.length === 0) {
    const text = [...section.children].filter((child) => !child.classList.contains('print-sheet-title'));
    return { title, text: text.reduce((sum, child) => sum + height(child), 0) };
  }
  return {
    title,
    tables: tables.map((table) => ({
      head: height(table.tHead),
      rows: [...(table.tBodies[0]?.rows ?? [])].map((row) => height(row)),
    })),
  };
}

/** One page drawn on a small sheet of paper: its title, its header rows and its body rows. */
function pagePicture(
  sections: readonly HTMLElement[],
  page: PrintPage,
  settings: PrintSettings,
): HTMLElement {
  const box = pageBoxPx(settings);
  const scale = THUMB_WIDTH / box.width;
  const section = sections[page.section];
  const content = el('div', {
    className: `print-root${section.closest('.print-gridlines') ? ' print-gridlines' : ''}`,
  });
  content.style.width = `${box.width - 2 * box.margin}px`;
  content.style.height = `${box.innerHeight}px`;
  // Layout is not scaled, only drawing: the margin is placed at the picture's size.
  content.style.margin = `${box.margin * scale}px`;
  const title = section.querySelector(':scope > .print-sheet-title');
  if (page.title && title) {
    content.append(title.cloneNode(true));
  }
  const tables = [...section.querySelectorAll<HTMLTableElement>(':scope > .print-table')];
  if (page.table >= 0 && tables[page.table]) {
    content.append(tableSlice(tables[page.table], page.from, page.to));
  } else if (page.table < 0) {
    // Text: the whole section, shifted up to this page's part of it.
    const text = el('div');
    for (const child of section.children) {
      if (!child.classList.contains('print-sheet-title')) text.append(child.cloneNode(true));
    }
    text.style.marginTop = `${-page.from * box.innerHeight}px`;
    content.append(text);
  }
  const paper = el('div', { className: 'print-preview-page' }, [content]);
  paper.style.width = `${THUMB_WIDTH}px`;
  paper.style.height = `${Math.round(box.height * scale)}px`;
  content.style.transform = `scale(${scale})`;
  return paper;
}

/** A copy of `table` with its column widths and header rows, and body rows `from` to `to`. */
function tableSlice(table: HTMLTableElement, from: number, to: number): HTMLElement {
  const copy = table.cloneNode(false) as HTMLTableElement;
  copy.classList.remove('print-page-break');
  for (const child of table.children) {
    if (child.tagName !== 'TBODY') {
      copy.append(child.cloneNode(true));
    }
  }
  const body = el('tbody');
  const rows = table.tBodies[0]?.rows ?? [];
  for (let r = from; r < to && r < rows.length; r++) {
    body.append(rows[r].cloneNode(true));
  }
  copy.append(body);
  return copy;
}
