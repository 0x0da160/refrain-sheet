// SPDX-License-Identifier: MIT
/**
 * The print panel's preview: how many pages the print takes and small pictures
 * of the first of them, so a change of paper, margins or scale shows its
 * result before the browser's print opens. The pages are those that print
 * (`buildPrintLayer`, `./view.ts`), drawn smaller. Only a sheet of text is
 * split by the browser, so where its pages end is a guess here.
 */
import { t } from '../../app/i18n';
import { el } from '../dom';
import type { LaidPage, PrintLayer, PrintRefusal } from './view';

/** The most cells the preview lays out; a larger print shows a note instead. */
export const PREVIEW_MAX_CELLS = 20_000;

/** Pages drawn; the count still names every page. */
const PREVIEW_PAGES = 6;

/** The longer side of a page picture (px). */
const PICTURE_SIZE = 136;

/** Draw the preview of `layer` (or say why there is none) into `host`. */
export function renderPrintPreview(layer: PrintLayer | PrintRefusal, host: HTMLElement): void {
  const count = el('p', { className: 'print-preview-count', attrs: { role: 'status' } });
  if (typeof layer === 'string') {
    count.textContent = layer === 'empty' ? t('print.empty') : t('dialog.print.previewTooLarge');
    host.replaceChildren(count);
    return;
  }
  const { pages, laid } = layer;
  count.textContent =
    pages === 1 ? t('dialog.print.previewOnePage') : t('dialog.print.previewPages', { n: pages });
  const pictures = laid.flatMap(picturesOf).slice(0, PREVIEW_PAGES);
  const strip = el('div', { className: 'print-preview-pages', attrs: { 'aria-hidden': 'true' } }, pictures);
  if (pages > PREVIEW_PAGES) {
    strip.append(
      el('span', {
        className: 'print-preview-more',
        text: t('dialog.print.previewMore', { n: pages - PREVIEW_PAGES }),
      }),
    );
  }
  host.replaceChildren(count, strip);
}

/** The pictures of what is on one page, or of the pages a flowing text takes, up to those that are drawn. */
function picturesOf({ element, box, count, flows }: LaidPage): HTMLElement[] {
  const scale = PICTURE_SIZE / Math.max(box.width, box.height);
  return Array.from({ length: Math.min(count, PREVIEW_PAGES) }, (_, k) => {
    const content = el('div', { className: 'print-root' }, [k === 0 ? element : element.cloneNode(true)]);
    const window = flows ? el('div', { className: 'print-window' }, [content]) : content;
    if (flows) {
      const { left, top, width, height } = box.inner;
      Object.assign(window.style, {
        left: `${left}px`,
        top: `${top}px`,
        width: `${width}px`,
        height: `${height}px`,
      });
      content.style.marginTop = `${-k * height}px`;
    }
    const drawn = el('div', { className: 'print-preview-drawn' }, [window]);
    drawn.style.transform = `scale(${scale})`;
    const page = el('div', { className: 'print-preview-page' }, [drawn]);
    page.style.width = `${Math.round(box.width * scale)}px`;
    page.style.height = `${Math.round(box.height * scale)}px`;
    return page;
  });
}
