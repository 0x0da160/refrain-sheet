// SPDX-License-Identifier: MIT
import './text-layout';
import { AppState, type Tab } from '../../src/app/state';
import { Commands, type UiPort } from '../../src/app/commands';
import { RsfDocument } from '../../src/core/rsf/document';
import type { Worksheet } from '../../src/core/workbook/worksheet';
import { MarkdownSheetView } from '../../src/ui/markdown/sheet';
import { stubUi } from './stub-ui';

/** An open workbook whose active worksheet is a Markdown sheet, and the view that shows it. */
export interface MarkdownSheet {
  view: MarkdownSheetView;
  state: AppState;
  commands: Commands;
  tab: Tab;
  workbook: RsfDocument;
  notes: Worksheet;
}

/** An empty Markdown sheet in its view, wired to the commands the way the shell does it. */
export function markdownSheet(ui: Partial<UiPort> = {}): MarkdownSheet {
  const state = new AppState();
  const commands = new Commands(state, stubUi(ui), document);
  const workbook = RsfDocument.empty('book.rsf', 8, 4, 'Sheet1');
  const notes = workbook.createMarkdownWorksheet('Notes');
  workbook.insertSheetAt(1, notes);
  workbook.setActiveSheetId(notes.id);
  const tab = state.addTab('book.rsf', workbook, null);
  const view = new MarkdownSheetView(state, commands);
  commands.markdownEditor = view;
  view.refresh();
  return { view, state, commands, tab, workbook, notes };
}

/** A Markdown sheet showing `text` formatted, on the page. */
export async function formattedSheet(text: string, ui: Partial<UiPort> = {}): Promise<MarkdownSheet> {
  const sheet = markdownSheet(ui);
  await sheet.commands.commitCellEdit(sheet.tab, 0, 0, text);
  sheet.view.refresh();
  document.body.append(sheet.view.element);
  return sheet;
}

/** Put the caret in `block`, or select `from`…`to` of its first text. */
export function selectIn(block: HTMLElement, from = 0, to = from): void {
  block.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  const text = walker.nextNode() ?? block;
  const range = document.createRange();
  range.setStart(text, from);
  range.setEnd(text, to);
  document.getSelection()!.removeAllRanges();
  document.getSelection()!.addRange(range);
}
