// SPDX-License-Identifier: MIT
/**
 * File > Print…: lays the chosen sheets out as pages in a print-only layer and
 * hands it to the browser's own print (whose "Save as PDF" makes the PDF). On
 * screen the layer is never shown; while printing, only it is
 * (`src/styles/print.css`). The layer is removed once printing ends.
 *
 * What prints is what the sheet shows: displayed values (formula results,
 * number formats), cell formatting and conditional formatting, column widths
 * and row heights, on the active sheet its sort order and filter, and the
 * shapes, pictures and charts over the cells (hidden ones left out). Text
 * keeps to one line cut at the cell's edge unless the sheet wraps text, when
 * rows grow to fit it. Banded rows print when the sheet shows them, in its
 * band strength (the selected row and column highlights follow the cursor, so
 * they do not print). Everything is text, never HTML.
 *
 * How the pages are made is said by each sheet's own page setup, or else by
 * the settings of the print panel. The size of the paper goes to `@page`
 * through a constructed stylesheet (a `<style>` element would be refused by
 * the offline build's CSP); where the browser cannot adopt one, its own print
 * dialog still lets the user pick it.
 */
import type { AppState, Tab } from '../../app/state';
import { canHoldPrintArea, printAreaOf, selectionPrintArea, setPrintArea } from '../../app/state/print-area';
import { t } from '../../app/i18n';
import { getPrintSettings, setPrintSettings } from '../../app/settings';
import { isCsv, isWorkbook } from '../../core/editor-document';
import {
  MAX_PRINT_CELLS,
  MAX_PRINT_PAGES,
  pageBox,
  type PageBox,
  type PrintArea,
  type PrintSettings,
} from '../../core/print-layout';
import type { PageSetup } from '../../core/workbook/page-setup';
import type { SheetImage } from '../../core/workbook/sheet/images';
import { clipPrintArea, parsePrintArea, printAreaToText } from '../../core/workbook/print-area';
import { canHoldPageSetup, pageSetupOf, setPageSetup } from '../../app/state/page-setup';
import { openPrintPanel, type PrintPanelInput } from '../dialogs/print';
import { el } from '../dom';
import { renderMarkdownDocument } from '../markdown/render';
import { type PagePlace, pageTexts } from './page-text';
import { gridPages, type LaidOut, onTrial } from './pages';
import { collectParts, printedSheets, type PrintPart, type TextPart } from './parts';
import { PREVIEW_MAX_CELLS, renderPrintPreview } from './preview';

/** Why nothing was printed. */
export type PrintRefusal = 'empty' | 'tooLarge';

/** One page, or a text that flows over `count` of them. */
export interface LaidPage {
  element: HTMLElement;
  box: PageBox;
  count: number;
  flows: boolean;
}

/** A print laid out: its pages, and the kinds of paper they are on by the names their elements have for them. */
export interface PrintLayer {
  laid: readonly LaidPage[];
  papers: ReadonlyMap<string, string>;
  /** How many pages it takes. The browser splits the text of a sheet that is no grid, so this may be a guess. */
  pages: number;
}

/**
 * Lay `tab` out for printing with `settings`: the pages of every sheet, or why
 * nothing would print. `maxCells` bounds the work (the print panel's preview
 * asks for less than a print may hold). A sheet that has no page setup of its
 * own and is not the active one prints by `usual`.
 */
export function buildPrintLayer(
  state: AppState,
  tab: Tab,
  settings: PrintSettings,
  area: PrintArea | null,
  maxCells = MAX_PRINT_CELLS,
  usual: PageSetup = getPrintSettings().page,
): PrintLayer | PrintRefusal {
  const parts = collectParts(state, tab, settings, area, usual);
  const cells = parts.reduce((n, p) => n + (p.kind === 'grid' ? p.rows.length * p.cols.length : 0), 0);
  if (parts.length === 0) {
    return 'empty';
  }
  if (cells > maxCells) {
    return 'tooLarge';
  }
  const papers = new Map<string, string>();
  const placed: Array<{ page: LaidPage; part: PrintPart; place: PagePlace }> = [];
  let [number, pages] = [0, 0];
  for (const part of parts) {
    // The app's own way to print a file names its sheets; one with a page setup says that in its texts.
    const title = parts.length > 1 && !hasOwnSetup(tab, part) ? part.title : null;
    const box = pageBox(part.setup);
    const flows = part.kind !== 'grid';
    const { elements, count, scale } = flows ? flowingText(part, title, box) : gridPages(part, title);
    pages += count;
    if (pages > MAX_PRINT_PAGES) {
      return 'tooLarge';
    }
    const first = part.setup.firstPage ?? number + 1;
    number = first + count - 1;
    const paper = paperOf(box, flows);
    papers.set(paper.name, paper.rule);
    elements.forEach((element, i) => {
      element.style.setProperty('page', paper.name);
      const page = { element, box, count: flows ? count : 1, flows };
      placed.push({ page, part, place: { sheet: part.title, number: first + i, isFirst: i === 0, scale } });
    });
  }
  if (pages === 0) {
    return 'empty';
  }
  const { doc } = tab;
  const image = (id: string): SheetImage | undefined => (isWorkbook(doc) ? doc.images.get(id) : undefined);
  const facts = { file: tab.name, pages, now: new Date(), image };
  for (const { page, part, place } of placed) {
    if (!page.flows) {
      // Under the cells, which a picture on the whole page is meant to be behind.
      page.element.prepend(...pageTexts(part.setup, page.box, place, facts));
    }
  }
  return { laid: placed.map(({ page }) => page), papers, pages };
}

const hasOwnSetup = ({ doc }: Tab, { title }: PrintPart): boolean =>
  isWorkbook(doc) && doc.sheetByName(title)?.pageSetup !== null;

/** `@page` for pages of the size of `box`: cells are placed on the whole paper, a text `flows` inside of its margins. */
function paperOf({ mm, inner, width, height }: PageBox, flows: boolean): { name: string; rule: string } {
  const size = `${mm.width}mm ${mm.height}mm`;
  const { left, top } = inner;
  const sides = [top, width - left - inner.width, height - top - inner.height, left];
  const margin = !flows ? '0' : sides.map((side) => `${Math.round(side * 100) / 100}px`).join(' ');
  const name = `print-${`${size} ${margin}`.replace(/\W+/g, '-')}`;
  return { name, rule: `size: ${size}; margin: ${margin};` };
}

/** A sheet of text, which the browser splits into pages. */
function flowingText(part: TextPart, title: string | null, { inner }: PageBox): LaidOut {
  const heading = title === null ? [] : [el('h2', { className: 'print-sheet-title', text: title })];
  const text =
    part.kind === 'markdown'
      ? el('div', { className: 'print-markdown' }, renderMarkdownDocument(part.text, true))
      : el('pre', { className: 'print-text', text: part.text });
  const section = el('section', { className: 'print-flow' }, [...heading, text]);
  const height = onTrial([section], inner.width, () => section.getBoundingClientRect().height);
  return { elements: [section], count: Math.max(1, Math.ceil(height / inner.height)), scale: 1 };
}

/**
 * Print `tab` with `settings`. Returns why nothing printed, or null when
 * the browser's print opens, at once or as soon as every picture is read.
 */
export function printTab(
  state: AppState,
  tab: Tab,
  settings: PrintSettings,
  win: Window = window,
  area: PrintArea | null = printAreaOf(tab),
): PrintRefusal | null {
  const layer = buildPrintLayer(state, tab, settings, area);
  if (typeof layer === 'string') {
    return layer;
  }
  const doc = win.document;
  const pages = layer.laid.map(({ element }) => element);
  const root = el('div', { className: 'print-root', attrs: { 'aria-hidden': 'true' } }, pages);
  // Only the print layer itself: the print panel's preview pages are print layers too.
  doc.querySelector('body > .print-root')?.remove();
  doc.body.append(root);
  const restorePage = setPapers(doc, layer.papers);
  let done = false;
  const cleanup = (): void => {
    if (done) {
      return;
    }
    done = true;
    root.remove();
    restorePage();
    win.removeEventListener('afterprint', cleanup);
  };
  win.addEventListener('afterprint', cleanup);
  const open = (): void => {
    try {
      win.print();
    } finally {
      // `print()` returns once the dialog closes in every current browser;
      // `afterprint` covers any that return early.
      if (typeof win.onafterprint === 'undefined') {
        cleanup();
      }
    }
  };
  // The browser prints what it has: a picture the preview did not show is still to be read.
  const waiting = [...root.querySelectorAll('img')].filter(({ complete }) => !complete);
  if (waiting.length === 0) {
    open();
  } else {
    void Promise.allSettled(waiting.map(async (picture) => picture.decode())).then(open);
  }
  return null;
}

/** Adopt the `@page` rules of a print; returns how to take them back. */
function setPapers(doc: Document, papers: ReadonlyMap<string, string>): () => void {
  const view = doc.defaultView as (Window & typeof globalThis) | null;
  if (!view || typeof view.CSSStyleSheet !== 'function' || !('adoptedStyleSheets' in doc)) {
    return () => undefined;
  }
  try {
    const sheet = new view.CSSStyleSheet();
    // The first one also for browsers that do not tell pages apart by name.
    const [first] = papers.values();
    const named = [...papers].map(([name, rule]) => `@page ${name} { ${rule} }`);
    sheet.replaceSync([`@page { ${first} }`, ...named].join('\n'));
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
    return () => {
      doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter((s) => s !== sheet);
    };
  } catch {
    return () => undefined;
  }
}

/**
 * Open the File > Print… panel for the active tab. It starts from the page
 * setup of the active sheet, or from the settings last used in this browser,
 * and starts anew when another sheet is active. Print keeps the settings where
 * they came from, and prints whatever tab is active at that moment. Printing a
 * print area typed in the panel also sets it as the sheet's print area. What
 * the sheet keeps is changed undoably, unless the file is protected or the
 * sheet locked: then that one print uses it and the sheet keeps its own.
 */
export function openPrint(state: AppState, notify: (text: string) => void): void {
  let shown = '';
  const onScreen = (): string => {
    const tab = state.activeTab;
    const sheet = tab && isWorkbook(tab.doc) ? tab.doc.activeSheetId : '';
    return JSON.stringify([tab?.id, sheet, tab && pageSetupOf(tab), tab && keepsSettings(tab)]);
  };
  const keep = (tab: Tab, page: PageSetup): boolean => setPageSetup(state, tab, withPaperOf(tab, page));
  void openPrintPanel({
    current: () => {
      shown = onScreen();
      return panelInput(state);
    },
    follow: (listener) =>
      state.subscribe((event) => {
        if (event !== 'selection' && onScreen() !== shown) {
          listener();
        }
      }),
    preview: (chosen, areaText, host) => {
      const tab = state.activeTab;
      const area = tab && areaFor(tab, chosen, areaText);
      renderPrintPreview(tab ? buildPrintLayer(state, tab, chosen, area, PREVIEW_MAX_CELLS) : 'empty', host);
    },
    keep: ({ page }) => {
      const tab = state.activeTab;
      if (tab && keep(tab, page)) {
        notify(t('notify.pageSetupKept'));
      }
    },
    print: (chosen, areaText) => {
      const tab = state.activeTab;
      const isOwn = tab !== null && pageSetupOf(tab) !== null;
      setPrintSettings(isOwn ? { ...getPrintSettings(), scope: chosen.scope } : chosen);
      if (tab && isOwn && keepsSettings(tab)) {
        keep(tab, chosen.page);
      }
      if (tab && chosen.scope === 'area') {
        const typed = parsePrintArea(areaText);
        if (typed && keepsSettings(tab)) {
          setPrintArea(state, tab, typed);
        }
      }
      const refusal = tab ? printTab(state, tab, chosen, window, areaFor(tab, chosen, areaText)) : 'empty';
      if (refusal) {
        const text = { empty: 'print.empty', tooLarge: 'print.tooLarge' }[refusal];
        notify(t(text, { n: MAX_PRINT_CELLS.toLocaleString() }));
      }
    },
  });
}

/** What the print panel starts from on the active sheet. */
function panelInput(state: AppState): PrintPanelInput {
  const tab = state.activeTab;
  const usual = getPrintSettings();
  if (!tab) {
    return {
      settings: usual,
      canPrintFile: false,
      canPrintArea: false,
      area: '',
      keepsArea: false,
      sheet: 'none',
    };
  }
  const [saved, own] = [printAreaOf(tab), pageSetupOf(tab)];
  const area = saved ?? selectionPrintArea(state, tab);
  const scope = saved ? 'area' : usual.scope === 'area' ? 'sheet' : usual.scope;
  const canKeep = keepsSettings(tab) ? (own ? 'keeps' : 'canKeep') : 'locked';
  return {
    settings: { scope, page: own ? { ...own, paper: own.paper ?? usual.page.paper } : usual.page },
    canPrintFile: isWorkbook(tab.doc) && printedSheets(tab.doc).length > 1,
    canPrintArea: canHoldPrintArea(tab),
    area: area ? printAreaToText(area) : '',
    keepsArea: keepsSettings(tab),
    sheet: canHoldPageSetup(tab) ? canKeep : 'none',
  };
}

/** `page` as the active sheet keeps it: without the paper the panel showed for want of one of its own. */
function withPaperOf(tab: Tab, page: PageSetup): PageSetup {
  const own = pageSetupOf(tab);
  return own && !own.paper && page.paper === getPrintSettings().page.paper
    ? { ...page, paper: undefined }
    : page;
}

/** The print area a print uses: the one typed in the panel for "Print area", else the sheet's own. */
function areaFor(tab: Tab, chosen: PrintSettings, areaText: string): PrintArea | null {
  if (chosen.scope !== 'area') {
    return printAreaOf(tab);
  }
  const area = parsePrintArea(areaText);
  return area && clipPrintArea(area, tab.doc.rowCount, tab.doc.columnCount);
}

/** Whether printing may also change what the sheet keeps: not on a protected file or a locked sheet. */
function keepsSettings(tab: Tab): boolean {
  return isCsv(tab.doc) || (!tab.readOnly && isWorkbook(tab.doc) && !tab.doc.activeSheet.locked);
}
