// SPDX-License-Identifier: MIT
/**
 * Checklists in the Markdown sheet's formatted editor (`markdown-visual.ts`).
 * A checklist item shows a checkbox (`renderTaskBox`); ticking it is an edit
 * like any other, which `readBlock` reads back as `[x]`. After an edit in a
 * list, the item the caret is in gets a box when it needs one: `[ ] ` or
 * `[x] ` typed at its start turns it into a checklist item, and an item that
 * Enter started after a checklist item starts with an empty box. Two keys act
 * on the box of the item the caret is in (`taskKey`): Ctrl+Enter (Cmd+Enter)
 * ticks or unticks it, and Backspace at the start of the text takes it off.
 */
import { typedTask } from '../core/markdown-typed-blocks';
import { selectionRange } from './caret';
import { renderTaskBox } from './markdown-render';
import { taskOf } from './markdown-visual-blocks';

/** The item of `list` the caret is in, and the caret; null when it is in none. */
function caretItem(list: HTMLElement): { item: HTMLElement; range: Range } | null {
  const range = selectionRange();
  let node: Node | null = range?.startContainer ?? null;
  while (node && node.parentNode !== list) {
    node = node.parentNode;
  }
  return range && node instanceof HTMLElement && node.tagName === 'LI' ? { item: node, range } : null;
}

function placeCaret(set: (range: Range) => void): void {
  const range = document.createRange();
  set(range);
  range.collapse(true);
  const selection = document.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

/**
 * Give the item of `list` the caret is in a box when it needs one (see
 * above), keeping the caret in the item's text. `inputType` is the edit's
 * (`InputEvent.inputType`). True when it added one.
 */
export function tidyTaskItem(list: HTMLElement, inputType: string): boolean {
  const at = caretItem(list);
  if (!at || taskOf(at.item) !== null) {
    return false;
  }
  const { item, range } = at;
  if (inputType === 'insertParagraph') {
    const previous = item.previousElementSibling;
    if (!previous || taskOf(previous) === null) {
      return false;
    }
    const box = renderTaskBox(false, true);
    item.prepend(box);
    if (range.startContainer === item) {
      placeCaret((next) => next.setStartAfter(box));
    }
    return true;
  }
  const first = item.firstChild;
  const task = first instanceof Text ? typedTask(first.data) : null;
  if (!task || !(first instanceof Text)) {
    return false;
  }
  const caret = range.startContainer === first ? Math.max(0, range.startOffset - task.marker) : null;
  first.deleteData(0, task.marker);
  item.prepend(renderTaskBox(task.checked, true));
  if (caret !== null) {
    placeCaret((next) => next.setStart(first, caret));
  }
  return true;
}

/** Whether the caret is at the start of `item`'s text (the box holds none). */
function atTextStart(item: HTMLElement, caret: Range): boolean {
  const before = document.createRange();
  before.setStart(item, 0);
  before.setEnd(caret.startContainer, caret.startOffset);
  return caret.collapsed && before.toString() === '';
}

/**
 * Act on the box of the checklist item of `list` the caret is in, for a key
 * that does (see above). True when it did: the caller then stops the key and
 * saves the list.
 */
export function taskKey(event: KeyboardEvent, list: HTMLElement): boolean {
  const at = list.tagName === 'UL' || list.tagName === 'OL' ? caretItem(list) : null;
  const box = at?.item.querySelector<HTMLInputElement>(':scope > .md-task > input');
  if (!at || !box || event.altKey || event.shiftKey) {
    return false;
  }
  const modifier = event.ctrlKey || event.metaKey;
  if (event.key === 'Enter' && modifier) {
    box.checked = !box.checked;
    return true;
  }
  if (event.key === 'Backspace' && !modifier && atTextStart(at.item, at.range)) {
    box.parentElement?.remove();
    return true;
  }
  return false;
}
