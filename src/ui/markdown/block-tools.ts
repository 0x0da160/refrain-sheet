// SPDX-License-Identifier: MIT
/**
 * The hover tools beside each block of the Markdown visual editor
 * (`visual.ts`): a grip to drag the block elsewhere, and buttons to copy it, to
 * move it up or down, add a paragraph below it, or delete it, and on a table
 * two more: how wide it is shown, and its rows and columns. In a protected file
 * only the ones that change nothing are there (`markdown-sheet.css`). They sit
 * outside the editable text (`contenteditable="false"`), so nothing typed or
 * selected ever reaches them.
 */
import {
  ArrowDown,
  ArrowUp,
  ClipboardCopy,
  Expand,
  GripVertical,
  Plus,
  Rows3,
  Trash2,
  type IconNode,
} from 'lucide';
import { t } from '../../app/i18n';
import type { CommandId } from '../../app/commands';
import type { MarkdownBlock } from '../../core/markdown';
import { el } from '../dom';
import { createIcon } from '../icon';
import { iconButton } from '../components/button';

/** What a block's tools do; the editor looks up which block from the row they sit in. */
export type BlockAction = 'up' | 'down' | 'add' | 'delete';

/** The commands a tool runs on its own block, each asking in a small list under the button. */
export type BlockCommand = Extract<
  CommandId,
  'markdown.copyAs' | 'markdown.tableView' | 'markdown.rowsAndColumns'
>;

export interface BlockToolsHost {
  /** Move, add or delete. */
  act(action: BlockAction): void;
  /** Start a drag from the grip. */
  drag(event: DragEvent): void;
  /** Run `command` for this block, its list opening under `button`. */
  run(command: BlockCommand, button: HTMLElement): void;
}

/** The tools for the row of a block of `type`: a table has two more, and a rule nothing to copy. */
export function buildBlockTools(host: BlockToolsHost, type: MarkdownBlock['type']): HTMLElement[] {
  const isTable = type === 'table';
  const grip = el('span', {
    className: 'markdown-block-grip',
    attrs: { draggable: 'true', 'data-tooltip': t('dialog.markdownEditor.dragBlock'), 'aria-hidden': 'true' },
  });
  grip.append(createIcon(GripVertical, '', 14));
  grip.addEventListener('dragstart', (event) => host.drag(event));
  const button = (
    icon: IconNode,
    labelKey: string,
    name: string,
    press: (node: HTMLButtonElement) => void,
  ): HTMLButtonElement => {
    const label = t(labelKey);
    const node = iconButton({ label: label, icon: icon, small: true, className: `markdown-block-${name}` });
    // Pressing a tool must not move the caret out of the text first.
    node.addEventListener('mousedown', (event) => event.preventDefault());
    node.addEventListener('click', () => press(node));
    return node;
  };
  const tool = (icon: IconNode, labelKey: string, action: BlockAction): HTMLButtonElement =>
    button(icon, labelKey, action, () => host.act(action));
  const list = (icon: IconNode, labelKey: string, name: string, command: BlockCommand): HTMLButtonElement =>
    button(icon, labelKey, name, (node) => host.run(command, node));
  const buttons = el(
    'div',
    { className: 'floating-bar markdown-block-tools', attrs: { contenteditable: 'false' } },
    [
      ...(type === 'hr'
        ? []
        : [
            list(
              ClipboardCopy,
              isTable ? 'dialog.markdownEditor.copyTable' : 'dialog.markdownEditor.copyBlock',
              'copy',
              'markdown.copyAs',
            ),
          ]),
      ...(isTable
        ? [
            list(Expand, 'menu.markdown.tableView', 'view', 'markdown.tableView'),
            list(Rows3, 'menu.markdown.rowsAndColumns', 'table', 'markdown.rowsAndColumns'),
          ]
        : []),
      tool(ArrowUp, 'dialog.markdownEditor.moveBlockUp', 'up'),
      tool(ArrowDown, 'dialog.markdownEditor.moveBlockDown', 'down'),
      tool(Plus, 'dialog.markdownEditor.addBlock', 'add'),
      tool(Trash2, 'dialog.markdownEditor.deleteBlock', 'delete'),
    ],
  );
  const gutter = el('div', { className: 'markdown-block-gutter', attrs: { contenteditable: 'false' } }, [
    grip,
  ]);
  return [gutter, buttons];
}
