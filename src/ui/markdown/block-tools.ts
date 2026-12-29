// SPDX-License-Identifier: MIT
/**
 * The hover tools beside each block of the Markdown visual editor
 * (`visual.ts`): a grip to drag the block elsewhere, and buttons
 * to move it up or down, add a paragraph below it, or delete it, and on a
 * table one more for its rows and columns. They sit outside the editable text (`contenteditable="false"`), so nothing typed or
 * selected ever reaches them.
 */
import { ArrowDown, ArrowUp, GripVertical, Plus, Rows3, Trash2, type IconNode } from 'lucide';
import { t } from '../../app/i18n';
import { el } from '../dom';
import { createIcon } from '../icon';
import { iconButton } from '../components/button';

/** What a block's tools do; the editor looks up which block from the row they sit in. */
export type BlockAction = 'up' | 'down' | 'add' | 'delete';

/**
 * The tools for one block row: `act` runs a button, `drag` starts a drag from
 * the grip, and `table`, for a table only, opens the list for its rows and
 * columns from its button.
 */
export function buildBlockTools(
  act: (action: BlockAction) => void,
  drag: (event: DragEvent) => void,
  table: ((button: HTMLButtonElement) => void) | null,
): HTMLElement[] {
  const grip = el('span', {
    className: 'markdown-block-grip',
    attrs: { draggable: 'true', 'data-tooltip': t('dialog.markdownEditor.dragBlock'), 'aria-hidden': 'true' },
  });
  grip.append(createIcon(GripVertical, '', 14));
  grip.addEventListener('dragstart', drag);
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
    button(icon, labelKey, action, () => act(action));
  const buttons = el(
    'div',
    { className: 'floating-bar markdown-block-tools', attrs: { contenteditable: 'false' } },
    [
      ...(table ? [button(Rows3, 'menu.markdown.rowsAndColumns', 'table', table)] : []),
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
