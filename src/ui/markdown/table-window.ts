// SPDX-License-Identifier: MIT
/**
 * One table of the formatted Markdown view in a window of its own, as large as
 * the screen allows: to read a table that is wider than the text beside it. Its
 * header stays in place while the rest scrolls. It is for reading; the table is
 * changed in the document.
 */
import type { MarkdownBlock } from '../../core/markdown';
import { t } from '../../app/i18n';
import { dialogButton, openDialog } from '../dialogs/shared';
import { el } from '../dom';
import { renderMarkdownBlock } from './render';
import { tableFrame, TableLayout } from './table-layout';

/** Show `table`; `dress` puts the look of the sheet it comes from on the element that holds it. */
export function openTableWindow(table: MarkdownBlock, dress: (surface: HTMLElement) => void): Promise<void> {
  const frame = tableFrame(renderMarkdownBlock(table));
  // For the arrow keys, which scroll it.
  frame.tabIndex = 0;
  const surface = el('div', { className: 'markdown-editor-preview md-table-window' }, [frame]);
  dress(surface);
  // Fitted when it can be: the window is there to see all of it. It is laid out
  // by itself, once the window is on screen and has a size.
  const layout = new TableLayout(surface, () => 'fit');
  return openDialog<void>(
    t('dialog.markdownEditor.tableWindow'),
    undefined,
    (body, buttons, close) => {
      body.append(surface);
      buttons.append(dialogButton(t('dialog.close'), true, true, () => close()));
    },
    'lg',
  ).then(() => layout.stop());
}
