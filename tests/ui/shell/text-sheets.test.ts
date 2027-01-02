// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * What the text sheets share with the grid (design system D-121): their
 * right-click menu, and the question whether to start editing when something is
 * typed into a protected file.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands } from '../../../src/app/commands';
import { t } from '../../../src/app/i18n';
import { AppState } from '../../../src/app/state';
import { RsfDocument } from '../../../src/core/rsf/document';
import { JsonSheetView } from '../../../src/ui/json-sheet';
import { wireTextSheets } from '../../../src/ui/shell/text-sheets';
import { stubUi } from '../../support/stub-ui';
import '../../support/text-layout';

function setup(text: string) {
  const state = new AppState();
  const commands = new Commands(state, stubUi(), document);
  const tab = state.addTab('a.json', RsfDocument.fromSourceText('a.json', 'json', text, 'a', 'en'), null);
  const view = new JsonSheetView(state, commands);
  commands.sourceEditors = { json: view };
  document.body.append(view.element);
  view.refresh();
  wireTextSheets(state, commands, [view]);
  return { state, commands, tab, view };
}

const key = (target: EventTarget, init: KeyboardEventInit): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, composed: true, ...init });
  target.dispatchEvent(event);
  return event;
};

function rightClick(target: Element, init: MouseEventInit = {}): MouseEvent {
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, composed: true, ...init });
  target.dispatchEvent(event);
  return event;
}

const menuLabels = (): string[] =>
  [...document.querySelectorAll('.context-menu [role="menuitem"]')].map((item) => item.textContent.trim());

beforeEach(() => {
  document.body.textContent = '';
});

afterEach(() => {
  document.querySelectorAll('.context-menu').forEach((menu) => menu.remove());
});

describe('right-clicking a text', () => {
  it('offers the clipboard, finding, and what this text can have done to it', async () => {
    const { commands, view } = setup('{"a":1}');
    const run = vi.spyOn(commands, 'run').mockResolvedValue(undefined);
    expect(rightClick(view.editor.field).defaultPrevented).toBe(true);
    const labels = menuLabels();
    expect(
      labels
        .slice(0, 4)
        .map((label, i) =>
          label.startsWith(t(['cut', 'copy', 'paste', 'selectAllText'].map((id) => `menu.edit.${id}`)[i])),
        ),
    ).toEqual([true, true, true, true]);
    expect(labels).toContain(t('menu.source.format'));
    const item = [...document.querySelectorAll<HTMLElement>('.context-menu [role="menuitem"]')].find(
      (each) => each.textContent.trim() === t('menu.source.format'),
    )!;
    item.click();
    expect(run).toHaveBeenCalledExactlyOnceWith('source.format');
  });

  it('takes what is being typed first, so that the change does not close the menu', () => {
    const { commands, view } = setup('{"a":1}');
    const order: string[] = [];
    vi.spyOn(view, 'flushCommit').mockImplementation(() => void order.push('typed'));
    vi.spyOn(commands, 'isEnabled').mockImplementation(() => order.push('menu') > 0);
    rightClick(view.editor.field);
    expect(order.slice(0, 2)).toEqual(['typed', 'menu']);
  });

  it('leaves the browser its own menu with Shift', () => {
    const { view } = setup('{"a":1}');
    expect(rightClick(view.editor.field, { shiftKey: true }).defaultPrevented).toBe(false);
    expect(menuLabels()).toEqual([]);
  });
});

describe('typing in a protected text', () => {
  it('asks whether to start editing, and then puts in what was typed', () => {
    const { state, tab, view } = setup('[]');
    state.setReadOnly(tab, true);
    view.refresh();
    const asked = vi.fn();
    state.warnBlocked = asked;
    const field = view.editor.field.querySelector('textarea, [contenteditable]') ?? view.editor.field;

    // Moving and copying change nothing.
    for (const init of [{ key: 'ArrowRight' }, { key: 'c', ctrlKey: true }, { key: 'Shift' }]) {
      expect(key(field, init).defaultPrevented).toBe(false);
    }
    expect(asked).not.toHaveBeenCalled();

    expect(key(field, { key: 'x' }).defaultPrevented).toBe(true);
    expect(asked).toHaveBeenCalledExactlyOnceWith(tab, 'book', expect.any(Function), expect.any(String));
    state.setReadOnly(tab, false);
    view.refresh();
    (asked.mock.calls[0][2] as () => void)();
    view.flushCommit();
    expect(tab.doc.getValue(0, 0)).toContain('x');

    // Unprotected, a key types as ever.
    asked.mockClear();
    key(field, { key: 'y' });
    expect(asked).not.toHaveBeenCalled();
  });
});
