// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
// One press does one thing (src/ui/shell/press-guard.ts and the shortcuts of
// src/ui/shell/input.ts), whatever comes to be under the pointer or the keys.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Commands } from '../../../src/app/commands';
import { AppState } from '../../../src/app/state';
import { installShortcuts } from '../../../src/ui/shell/input';
import { installPressGuard } from '../../../src/ui/shell/press-guard';
import type { Surfaces } from '../../../src/ui/shell/surfaces';

const added: Array<Parameters<typeof window.addEventListener>> = [];
let commandButton: HTMLButtonElement;
let answer: HTMLButtonElement;
let pressed: string[];

/** Installs `what` on the window, to be taken off again after the test. */
function installed(what: () => void): void {
  const add = vi.spyOn(window, 'addEventListener');
  what();
  added.push(...(add.mock.calls as typeof added));
  add.mockRestore();
}

/** A button in `parent` that notes its presses under `name`. */
function noting(name: string, parent: HTMLElement): HTMLButtonElement {
  const button = document.createElement('button');
  button.addEventListener('click', () => pressed.push(name));
  button.addEventListener('dblclick', () => pressed.push(`${name} twice`));
  parent.append(button);
  return button;
}

/** Presses `target` with the pointer `at` ms after the page opened. */
function press(target: Element, at: number, x = 100, detail = 1): void {
  const types = [
    'pointerdown',
    'mousedown',
    'pointerup',
    'mouseup',
    'click',
    ...(detail > 1 ? ['dblclick'] : []),
  ];
  for (const type of types) {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 50, detail });
    Object.defineProperty(event, 'timeStamp', { value: at });
    target.dispatchEvent(event);
  }
}

beforeEach(() => {
  pressed = [];
  const page = document.createElement('main');
  const dialog = document.createElement('dialog');
  document.body.replaceChildren(page, dialog);
  commandButton = noting('command', page);
  answer = noting('answer', dialog);
});

afterEach(() => {
  for (const [type, listener, options] of added.splice(0)) {
    window.removeEventListener(type, listener, options);
  }
});

describe('a double click on what opens a dialog', () => {
  beforeEach(() => installed(() => installPressGuard(window)));

  it('does not press the button of the dialog that came under the pointer', () => {
    press(commandButton, 1000);
    press(answer, 1150, 101, 2);
    expect(pressed).toEqual(['command']);
  });

  it('does not press it with a third click either, and does with a press made on purpose', () => {
    press(commandButton, 1000);
    press(answer, 1150, 101, 2);
    press(answer, 1300, 101, 3);
    expect(pressed).toEqual(['command']);
    press(answer, 1900);
    expect(pressed).toEqual(['command', 'answer']);
  });

  it('leaves a quick press somewhere else, and one on the same surface, as they are', () => {
    press(commandButton, 1000);
    press(answer, 1200, 300);
    press(answer, 1300, 300, 2);
    expect(pressed).toEqual(['command', 'answer', 'answer', 'answer twice']);
  });

  it('leaves the keyboard and scripts as they are', () => {
    press(commandButton, 1000);
    press(answer, 1100);
    answer.click();
    expect(pressed).toEqual(['command', 'answer']);
  });
});

describe('a key held down', () => {
  const hold = (key: string, target: EventTarget, init: KeyboardEventInit = {}): KeyboardEvent => {
    const event = new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
      repeat: true,
      ...init,
    });
    target.dispatchEvent(event);
    return event;
  };

  it('presses no button with Enter after the first time', () => {
    installed(() => installPressGuard(window));
    expect(hold('Enter', answer, { repeat: false }).defaultPrevented).toBe(false);
    expect(hold('Enter', answer).defaultPrevented).toBe(true);
    // In a text it makes new lines, and on the sheet it goes on to the next cell.
    const text = document.body.appendChild(document.createElement('textarea'));
    expect(hold('Enter', text).defaultPrevented).toBe(false);
  });

  it('runs a command once, but goes on with Undo and with the next match', () => {
    const run = vi.fn(async () => {});
    const surfaces = { grid: { isNavigating: () => true } } as unknown as Surfaces;
    installed(() => installShortcuts(new AppState(), { run } as unknown as Commands, surfaces));
    // The browser must not take the key it was not given: Ctrl+S is its own Save Page.
    expect(hold('s', document.body, { ctrlKey: true }).defaultPrevented).toBe(true);
    hold('b', document.body, { ctrlKey: true });
    expect(run).not.toHaveBeenCalled();
    hold('z', document.body, { ctrlKey: true });
    hold('F3', document.body);
    expect(run.mock.calls).toEqual([['edit.undo'], ['search.findNext']]);
  });
});
