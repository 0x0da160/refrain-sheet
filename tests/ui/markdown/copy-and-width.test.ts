// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Copying out of the formatted Markdown view in other forms, and how wide its
 * text and tables are shown, run the way a block's tools, the menus and the
 * toolbar run them. The layout itself is checked in a real browser
 * (`scripts/ui-check/markdown-tables.mjs`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MarkdownCopyChoice } from '../../../src/app/commands';
import { setLocale } from '../../../src/app/i18n';
import { getMarkdownTableView, getMarkdownTextWidth } from '../../../src/app/markdown-theme';
import type { MarkdownTableView, MarkdownTextWidth } from '../../../src/core/markdown/theme';
import { formattedSheet, markdownSheet, selectIn } from '../../support/markdown-sheet';

const SOURCE = ['# Title', '', '|a|b|', '|-|-|', '|1|`2`|', '', 'Last **one**.'].join('\n');

const written: Record<string, string> = {};

beforeEach(() => {
  localStorage.clear();
  setLocale('en');
  for (const type of Object.keys(written)) {
    delete written[type];
  }
  document.execCommand = vi.fn(() => {
    const event = new Event('copy', { bubbles: true });
    Object.assign(event, {
      clipboardData: { setData: (type: string, value: string) => (written[type] = value) },
    });
    return !document.body.dispatchEvent(event) || Object.keys(written).length > 0;
  });
});

afterEach(() => {
  delete (document as Partial<Document>).execCommand;
  document.body.textContent = '';
});

const rowOf = (root: HTMLElement, selector: string): HTMLElement =>
  root.querySelector<HTMLElement>(`.markdown-visual ${selector}`)!.closest('.markdown-visual-row')!;

const press = async (row: HTMLElement, tool: string): Promise<void> => {
  row.querySelector<HTMLButtonElement>(`.markdown-block-${tool}`)!.click();
  await vi.waitFor(() => expect(row.isConnected).toBe(true));
};

describe('Copy Table or Document As…', () => {
  const copyWith = async (
    choice: MarkdownCopyChoice | null,
    { readOnly = false } = {},
  ): Promise<{
    chooseMarkdownCopy: ReturnType<typeof vi.fn>;
    notify: ReturnType<typeof vi.fn>;
    sheet: Awaited<ReturnType<typeof formattedSheet>>;
  }> => {
    const chooseMarkdownCopy = vi.fn(async () => choice);
    const notify = vi.fn();
    const sheet = await formattedSheet(SOURCE, { chooseMarkdownCopy, notify });
    if (readOnly) {
      sheet.tab.readOnly = true;
      sheet.view.refresh();
    }
    return { chooseMarkdownCopy, notify, sheet };
  };

  it('copies a table from its own tool, for a spreadsheet', async () => {
    const { chooseMarkdownCopy, notify, sheet } = await copyWith({ scope: 'block', format: 'formatted' });
    await press(rowOf(sheet.view.element, 'table'), 'copy');
    await vi.waitFor(() => expect(notify).toHaveBeenCalled());
    expect(chooseMarkdownCopy).toHaveBeenCalledWith('table');
    expect(written['text/plain']).toBe('a\tb\n1\t2');
    expect(written['text/html']).toContain('<table>');
    expect(notify.mock.calls[0]).toEqual([
      'Copied the table. Pasted into a spreadsheet, it fills cells.',
      'info',
    ]);
  });

  it('copies a block as Markdown exactly as it is written, and no HTML with it', async () => {
    const { notify, sheet } = await copyWith({ scope: 'block', format: 'markdown' });
    await press(rowOf(sheet.view.element, 'table'), 'copy');
    await vi.waitFor(() => expect(notify).toHaveBeenCalled());
    expect(written).toEqual({ 'text/plain': '|a|b|\n|-|-|\n|1|`2`|' });
  });

  it('copies the block with the caret, or the whole document, from the menu and the toolbar', async () => {
    const { chooseMarkdownCopy, sheet } = await copyWith({ scope: 'block', format: 'backlog' });
    selectIn(rowOf(sheet.view.element, 'strong').querySelector('p')!);
    await sheet.commands.run('markdown.copyAs');
    expect(chooseMarkdownCopy).toHaveBeenLastCalledWith('text');
    expect(written['text/plain']).toBe("Last ''one''.");
    chooseMarkdownCopy.mockResolvedValueOnce({ scope: 'document', format: 'markdown' });
    await sheet.commands.run('markdown.copyAs');
    expect(written['text/plain']).toBe(SOURCE);
  });

  it('works in a protected file, where only the whole document can be copied before a block is pressed', async () => {
    const { chooseMarkdownCopy, sheet } = await copyWith(null, { readOnly: true });
    await sheet.commands.run('markdown.copyAs');
    expect(chooseMarkdownCopy).toHaveBeenLastCalledWith(null);
    rowOf(sheet.view.element, 'table')
      .querySelector('td')!
      .dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await sheet.commands.run('markdown.copyAs');
    expect(chooseMarkdownCopy).toHaveBeenLastCalledWith('table');
    expect(written).toEqual({});
  });

  it('copies the whole document from the Markdown text, and only that', async () => {
    const { chooseMarkdownCopy, sheet } = await copyWith({ scope: 'document', format: 'formatted' });
    sheet.view.setFormatted(false);
    await sheet.commands.run('markdown.copyAs');
    expect(chooseMarkdownCopy).toHaveBeenCalledWith(null);
    expect(written['text/plain']).toBe('Title\n\na\tb\n1\t2\n\nLast one.');
  });

  it('says so when the browser does not allow it', async () => {
    const { notify, sheet } = await copyWith({ scope: 'document', format: 'markdown' });
    document.execCommand = vi.fn(() => false);
    await sheet.commands.run('markdown.copyAs');
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('did not allow clipboard access'), 'warn');
  });
});

describe('Text Width…', () => {
  const measureOf = (view: HTMLElement): string =>
    view.querySelector<HTMLElement>('.markdown-visual')!.style.getPropertyValue('--md-measure');

  it('sets the formatted view’s lines, in any theme, and leaves the preview’s', async () => {
    const chooseMarkdownTextWidth = vi.fn(async (): Promise<MarkdownTextWidth | null> => 'narrow');
    const { view, commands } = markdownSheet({ chooseMarkdownTextWidth });
    await commands.run('markdown.textWidth');
    expect(chooseMarkdownTextWidth).toHaveBeenCalledWith('standard');
    expect(measureOf(view.element)).toBe('32ic');
    const preview = view.panelElement.querySelector<HTMLElement>('.markdown-editor-preview')!;
    expect(preview.style.getPropertyValue('--md-measure')).toBe('44ic');
    await commands.run('markdown.theme.book');
    expect(measureOf(view.element)).toBe('32ic');
    chooseMarkdownTextWidth.mockResolvedValueOnce('standard');
    await commands.run('markdown.textWidth');
    expect(measureOf(view.element)).toBe('38ic');
  });

  it('is moved by the arrow keys on the edge of the text, and goes back on a double-click', () => {
    const { view } = markdownSheet();
    const edge = view.element.querySelector<HTMLElement>('.md-width-edge.is-right')!;
    const key = (name: string): void => {
      edge.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
    };
    expect(edge.getAttribute('role')).toBe('separator');
    key('End');
    expect([getMarkdownTextWidth(), measureOf(view.element)]).toEqual(['full', '100%']);
    key('Home');
    expect(getMarkdownTextWidth()).toBeTypeOf('number');
    edge.querySelector('.md-width-grip')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect([getMarkdownTextWidth(), measureOf(view.element)]).toEqual(['standard', '44ic']);
  });

  it('shows a handle only while the pointer is near it', () => {
    const { view } = markdownSheet();
    const pane = view.element.querySelector<HTMLElement>('.markdown-visual-pane')!;
    const [left, right] = ['left', 'right'].map((side) =>
      view.element.querySelector<HTMLElement>(`.md-width-edge.is-${side}`)!,
    );
    for (const [edge, x] of [
      [left, 200],
      [right, 800],
    ] as const) {
      edge.querySelector('.md-width-grip')!.getBoundingClientRect = () => new DOMRect(x, 300, 8, 48);
    }
    const shown = (x: number, y: number): boolean[] => {
      pane.dispatchEvent(new MouseEvent('pointermove', { clientX: x, clientY: y, bubbles: true }));
      return [left, right].map((edge) => edge.classList.contains('is-near'));
    };
    expect(shown(500, 320)).toEqual([false, false]);
    expect(shown(780, 320)).toEqual([false, true]);
    expect(shown(780, 600)).toEqual([false, false]);
    expect(shown(230, 320)).toEqual([true, false]);
    pane.dispatchEvent(new MouseEvent('pointerleave'));
    expect(left.classList.contains('is-near')).toBe(false);
  });

  it('is not offered on a phone, whose text fills the screen', () => {
    const matchMedia = vi.fn(() => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    vi.stubGlobal('matchMedia', matchMedia);
    const { commands } = markdownSheet();
    expect(commands.disabledReason('markdown.textWidth')).toBe(
      'On a phone, the text always fills the screen.',
    );
    vi.unstubAllGlobals();
  });
});

describe('Table View…', () => {
  const sheetWith = (answer: MarkdownTableView | 'enlarge' | null) => {
    const chooseMarkdownTableView = vi.fn(async () => answer);
    return formattedSheet(SOURCE, { chooseMarkdownTableView }).then((sheet) => ({
      sheet,
      chooseMarkdownTableView,
    }));
  };

  it('remembers whether wide tables are fitted or scrolled', async () => {
    const { sheet, chooseMarkdownTableView } = await sheetWith('scroll');
    await sheet.commands.run('markdown.tableView');
    expect(chooseMarkdownTableView).toHaveBeenLastCalledWith('fit', false);
    expect(getMarkdownTableView()).toBe('scroll');
    await sheet.commands.run('markdown.tableView');
    expect(chooseMarkdownTableView).toHaveBeenLastCalledWith('scroll', false);
  });

  it('shows the table whose tool was pressed in a window, to read only', async () => {
    const { sheet, chooseMarkdownTableView } = await sheetWith('enlarge');
    HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
      this.open = true;
    };
    await press(rowOf(sheet.view.element, 'table'), 'view');
    const shown = (): HTMLElement | null => document.querySelector('dialog .md-table-window');
    await vi.waitFor(() => expect(shown()).not.toBeNull());
    expect(chooseMarkdownTableView).toHaveBeenCalledWith('fit', true);
    expect([...shown()!.querySelectorAll('th, td')].map((cell) => cell.textContent)).toEqual([
      'a',
      'b',
      '1',
      '2',
    ]);
    expect(shown()!.querySelector('[contenteditable]')).toBeNull();
    expect(shown()!.dataset.mdTheme).toBe('standard');
    expect(getMarkdownTableView()).toBe('fit');
  });

  it('needs the formatted view', async () => {
    const { sheet } = await sheetWith(null);
    sheet.view.setFormatted(false);
    expect(sheet.commands.disabledReason('markdown.tableView')).toContain('formatted view');
  });
});
