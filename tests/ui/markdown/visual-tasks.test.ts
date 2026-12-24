// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Checklists in the Markdown sheet's formatted editor: a `- [ ]` item shows a
 * box that can be ticked, `[ ] ` typed at the start of an item makes one,
 * Enter after a checklist item starts the next with an empty box, Ctrl+Enter
 * ticks the caret's item, Backspace at its start takes the box off, and
 * Paragraph Type… has a Checklist kind.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { setLocale } from '../../../src/app/i18n';
import { MarkdownVisualEditor } from '../../../src/ui/markdown/visual';

function editor(source: string): { visual: MarkdownVisualEditor; changes: string[] } {
  const visual = new MarkdownVisualEditor();
  const changes: string[] = [];
  visual.onChange = (text) => changes.push(text);
  document.body.replaceChildren(visual.element);
  visual.load(source);
  return { visual, changes };
}

function last(changes: string[]): string {
  return changes[changes.length - 1];
}

function firstBlock(visual: MarkdownVisualEditor): HTMLElement {
  return visual.element.querySelector<HTMLElement>('.markdown-visual-row > .markdown-visual-block')!;
}

function boxes(visual: MarkdownVisualEditor): HTMLInputElement[] {
  return Array.from(visual.element.querySelectorAll<HTMLInputElement>('li > .md-task > input'));
}

function caretIn(node: Node, offset: number): void {
  const range = document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  const selection = document.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
}

beforeEach(() => {
  setLocale('en');
});

describe('MarkdownVisualEditor: checklists', () => {
  it('shows a checklist item’s box enabled, outside the editable text', () => {
    const { visual } = editor('- [ ] milk\n- [x] bread');
    expect(
      boxes(visual).map((box) => [box.checked, box.getAttribute('aria-disabled'), box.tabIndex]),
    ).toEqual([
      [false, 'false', 0],
      [true, 'false', 0],
    ]);
    expect(boxes(visual)[0].parentElement!.getAttribute('contenteditable')).toBe('false');
  });

  it('writes a tick into the source, and takes it back off', () => {
    const { visual, changes } = editor('Shopping\n\n- [ ] milk\n- [x] bread\n\nEnd');
    const [milk, bread] = boxes(visual);
    milk.click();
    expect(last(changes)).toBe('Shopping\n\n- [x] milk\n- [x] bread\n\nEnd');
    bread.click();
    expect(last(changes)).toBe('Shopping\n\n- [x] milk\n- [ ] bread\n\nEnd');
  });

  it('makes an item a checklist item when [ ] or [x] is typed at its start', () => {
    const { visual, changes } = editor('- milk\n- bread');
    const item = firstBlock(visual).querySelectorAll('li')[1];
    item.textContent = '[x] bread';
    caretIn(item.firstChild!, 4);
    item.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: ' ' }));
    expect(item.querySelector<HTMLInputElement>(':scope > .md-task > input')!.checked).toBe(true);
    expect(item.textContent).toBe('bread');
    expect(document.getSelection()!.anchorOffset).toBe(0);
    expect(last(changes)).toBe('- milk\n- [x] bread');
  });

  it('starts an item that Enter adds after a checklist item with an empty box', () => {
    const { visual, changes } = editor('- [x] milk');
    const list = firstBlock(visual);
    const added = document.createElement('li');
    added.append(document.createElement('br'));
    list.append(added);
    caretIn(added, 0);
    list.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertParagraph' }));
    expect(added.querySelector<HTMLInputElement>(':scope > .md-task > input')!.checked).toBe(false);
    const selection = document.getSelection()!;
    expect([selection.anchorNode, selection.anchorOffset]).toEqual([added, 1]);
    expect(last(changes)).toBe('- [x] milk\n- [ ] ');
  });

  it('adds no box after an item without one', () => {
    const { visual, changes } = editor('- milk');
    const list = firstBlock(visual);
    const added = document.createElement('li');
    list.append(added);
    caretIn(added, 0);
    list.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertParagraph' }));
    expect(added.querySelector('.md-task')).toBeNull();
    expect(last(changes)).toBe('- milk\n- ');
  });

  it('turns a paragraph typed as "- [ ] " into a checklist', () => {
    const { visual, changes } = editor('');
    const paragraph = firstBlock(visual);
    paragraph.textContent = '- [ ] milk';
    paragraph.dispatchEvent(new Event('input', { bubbles: true }));
    expect(firstBlock(visual).tagName).toBe('UL');
    expect(boxes(visual)).toHaveLength(1);
    expect(last(changes)).toBe('- [ ] milk');
  });

  it('turns a block into a checklist and back into a bulleted list', () => {
    const { visual, changes } = editor('- milk\n- bread');
    firstBlock(visual).dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(visual.caretKind()).toBe('bullets');
    visual.setBlockKind('tasks');
    expect(last(changes)).toBe('- [ ] milk\n- [ ] bread');
    expect(visual.caretKind()).toBe('tasks');
    visual.setBlockKind('bullets');
    expect(last(changes)).toBe('- milk\n- bread');
  });

  it('ticks and unticks the caret’s item on Ctrl+Enter or Cmd+Enter', () => {
    const { visual, changes } = editor('- [ ] milk\n- bread');
    const [milk, bread] = Array.from(firstBlock(visual).querySelectorAll('li'));
    caretIn(milk.lastChild!, 2);
    const ctrlEnter = new KeyboardEvent('keydown', {
      key: 'Enter',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    milk.dispatchEvent(ctrlEnter);
    expect(ctrlEnter.defaultPrevented).toBe(true);
    expect(last(changes)).toBe('- [x] milk\n- bread');
    milk.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true }));
    expect(last(changes)).toBe('- [ ] milk\n- bread');
    caretIn(bread.firstChild!, 2);
    const plain = new KeyboardEvent('keydown', {
      key: 'Enter',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    bread.dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(false);
  });

  it('takes the box off on Backspace at the start of the item’s text, and only there', () => {
    const { visual, changes } = editor('- [x] milk');
    const item = firstBlock(visual).querySelector('li')!;
    caretIn(item.lastChild!, 1);
    const inside = new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true });
    item.dispatchEvent(inside);
    expect(inside.defaultPrevented).toBe(false);
    caretIn(item.lastChild!, 0);
    const atStart = new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true });
    item.dispatchEvent(atStart);
    expect(atStart.defaultPrevented).toBe(true);
    expect(item.querySelector('.md-task')).toBeNull();
    expect(last(changes)).toBe('- milk');
  });

  it('lets no box be ticked while read-only, and keeps them out of the editable text', () => {
    const { visual, changes } = editor('- [ ] milk');
    visual.setReadOnly(true);
    expect(boxes(visual)[0].getAttribute('aria-disabled')).toBe('true');
    boxes(visual)[0].click();
    expect(boxes(visual)[0].checked).toBe(false);
    expect(changes).toEqual([]);
    visual.setReadOnly(false);
    expect(boxes(visual)[0].getAttribute('aria-disabled')).toBe('false');
    expect(boxes(visual)[0].parentElement!.getAttribute('contenteditable')).toBe('false');
  });
});
