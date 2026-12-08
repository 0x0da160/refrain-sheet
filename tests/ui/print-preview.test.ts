// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The print panel's preview: the page count and a small picture of each of
 * the first pages, drawn from the same print layer the browser prints, and
 * redrawn as the settings change. (jsdom lays nothing out, so a table fits
 * one page here; how pages split by height is in print-layout.test.)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale, t } from '../../src/app/i18n';
import { AppState } from '../../src/app/state';
import { DEFAULT_PRINT_SETTINGS, type PrintSettings } from '../../src/core/print-layout';
import { RsfDocument } from '../../src/core/workbook/rsf-document';
import { openPrintPanel } from '../../src/ui/dialogs/print-dialog';
import { renderPrintPreview } from '../../src/ui/print-preview';
import { buildPrintRoot } from '../../src/ui/print-view';

const settings = (patch: Partial<PrintSettings> = {}): PrintSettings => ({
  ...DEFAULT_PRINT_SETTINGS,
  ...patch,
});

function book(rows: number) {
  const state = new AppState();
  const doc = RsfDocument.empty('b.rsf', rows + 2, 3, 'Sheet1');
  for (let r = 0; r < rows; r++) doc.setCell(r, 0, `row ${r + 1}`);
  const tab = state.addTab('b.rsf', doc, null);
  return { state, doc, tab };
}

function pictures(host: HTMLElement): HTMLElement[] {
  return [...host.querySelectorAll<HTMLElement>('.print-preview-page')];
}

/** The text of each body row drawn on a page picture. */
function rowsOn(page: HTMLElement): string[] {
  return [...page.querySelectorAll('tbody tr')].map((tr) => tr.textContent ?? '');
}

beforeEach(() => setLocale('en'));

afterEach(() => {
  document.body.textContent = '';
  vi.useRealTimers();
});

describe('renderPrintPreview', () => {
  it('counts one page and draws it on a sheet of paper the shape of the page', () => {
    const { state, tab } = book(3);
    const host = document.createElement('div');
    renderPrintPreview(buildPrintRoot(state, tab, settings(), null), settings(), host);
    expect(host.querySelector('.print-preview-count')!.textContent).toBe(t('dialog.print.previewOnePage'));
    const [page] = pictures(host);
    expect(rowsOn(page)).toEqual(['row 1', 'row 2', 'row 3']);
    // A4 portrait: 96 px wide, as tall as the paper's proportions.
    expect(page.style.width).toBe('96px');
    expect(page.style.height).toBe('136px');
    expect(host.querySelector('.print-preview-pages')!.getAttribute('aria-hidden')).toBe('true');
    // Nothing is left behind from measuring.
    expect(document.querySelector('.print-measure')).toBeNull();
  });

  it('starts a page at each rows-per-page break, and names the pages it does not draw', () => {
    const { state, tab } = book(16);
    const host = document.createElement('div');
    const chosen = settings({ rowsPerPage: 2, orientation: 'landscape' });
    renderPrintPreview(buildPrintRoot(state, tab, chosen, null), chosen, host);
    expect(host.querySelector('.print-preview-count')!.textContent).toBe(
      t('dialog.print.previewPages', { n: 8 }),
    );
    expect(pictures(host)).toHaveLength(6);
    expect(rowsOn(pictures(host)[1])).toEqual(['row 3', 'row 4']);
    expect(host.querySelector('.print-preview-more')!.textContent).toBe(
      t('dialog.print.previewMore', { n: 2 }),
    );
    expect(pictures(host)[0].style.height).toBe('68px');
  });

  it('says when there is nothing to print or too much to preview', () => {
    const host = document.createElement('div');
    renderPrintPreview('empty', settings(), host);
    expect(host.textContent).toBe(t('print.empty'));
    renderPrintPreview('tooLarge', settings(), host);
    expect(host.textContent).toBe(t('dialog.print.previewTooLarge'));
    expect(pictures(host)).toHaveLength(0);
  });

  it('refuses a preview larger than the cells it may lay out', () => {
    const { state, tab } = book(10);
    expect(buildPrintRoot(state, tab, settings(), null, 5)).toBe('tooLarge');
  });
});

describe('the print panel preview', () => {
  it('draws the preview when the panel opens and again after a change', async () => {
    vi.useFakeTimers();
    const preview = vi.fn((_: PrintSettings, __: string, host: HTMLElement) => {
      host.textContent = 'drawn';
    });
    void openPrintPanel(
      {
        settings: settings(),
        canPrintFile: false,
        canPrintArea: true,
        area: 'A1:B2',
        keepsArea: true,
        preview,
      },
      () => undefined,
    );
    vi.advanceTimersByTime(300);
    expect(preview).toHaveBeenCalledTimes(1);
    const panel = document.querySelector<HTMLElement>('.side-panel')!;
    expect(panel.querySelector('.print-preview')!.textContent).toBe('drawn');
    const orientation = [...panel.querySelectorAll('select')].find((s) => s.value === 'portrait')!;
    orientation.value = 'landscape';
    orientation.dispatchEvent(new Event('change'));
    vi.advanceTimersByTime(300);
    expect(preview).toHaveBeenCalledTimes(2);
    expect(preview.mock.calls[1][0].orientation).toBe('landscape');
  });
});
