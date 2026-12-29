// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Start Editing and the first keystroke into a protected file (design system
 * D-57, D-96): an opened file starts protected, a button beside the toolbar
 * starts editing, and an edit refused because the file is protected never
 * opens a dialog. A banner over the toolbar asks instead: Enter (or the button) starts editing and makes the edit, and Esc or
 * anything else keeps the file protected. Text typed into a protected cell
 * stays in the cell editor until the person decides.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Commands, type UiPort } from '../../../src/app/commands';
import { setLocale, t } from '../../../src/app/i18n';
import { AppState } from '../../../src/app/state';
import { Grid } from '../../../src/ui/grid';
import { ProtectionBanner } from '../../../src/ui/banners/protection';
import { installProtectedWarning } from '../../../src/ui/shell/protected-warning';
import { doc } from '../../support/helpers';

/** Removes the window listeners each test's banner installs. */
let cleanups: Array<() => void> = [];

function installBanner(banner: ProtectionBanner): void {
  const added: Array<
    [string, EventListenerOrEventListenerObject, boolean | AddEventListenerOptions | undefined]
  > = [];
  const add = window.addEventListener.bind(window);
  const spy = vi
    .spyOn(window, 'addEventListener')
    .mockImplementation(
      (
        type: string,
        listener: EventListenerOrEventListenerObject,
        options?: boolean | AddEventListenerOptions,
      ) => {
        added.push([type, listener, options]);
        add(type, listener, options);
      },
    );
  banner.install(window);
  spy.mockRestore();
  cleanups.push(() => {
    for (const [type, listener, options] of added) {
      window.removeEventListener(type, listener, options);
    }
  });
}

/** A banner on its own, for a state with one protected tab. */
function setupBanner() {
  const state = new AppState();
  const turnOff = vi.fn(() => {
    if (state.activeTab) {
      state.setReadOnly(state.activeTab, false);
    }
  });
  const banner = new ProtectionBanner(state, turnOff);
  document.body.append(banner.element, banner.startButton);
  state.subscribe(() => banner.render());
  installBanner(banner);
  const tab = state.addTab('sales.csv', doc('a,b\n1,2\n'), null, true);
  banner.render();
  return { state, banner, tab, turnOff };
}

/** The grid, the banner and the shell's wiring between them, as the app has them. */
function setupGrid() {
  const state = new AppState();
  let banner: ProtectionBanner | null = null;
  const ui = {
    requestEditing: (tab) => banner!.request(tab),
    confirm: vi.fn(async () => false),
    notify: vi.fn(),
    setBusy: vi.fn(),
    showMessage: vi.fn(async () => undefined),
  } as Partial<UiPort> as UiPort;
  const commands = new Commands(state, ui, document);
  const grid = new Grid(state, commands);
  banner = new ProtectionBanner(state, () => void commands.run('file.toggleProtect'));
  installProtectedWarning(state, ui);
  Object.defineProperty(grid.element, 'clientHeight', { value: 400, configurable: true });
  Object.defineProperty(grid.element, 'clientWidth', { value: 800, configurable: true });
  document.body.append(banner.element, banner.startButton, grid.element);
  installBanner(banner);
  // As the shell refreshes them (`subscribeSurfaces`): another document, or
  // a change to the tab's protection, closes the cell editor.
  state.subscribe((event) => {
    if (event === 'tabs' || event === 'active') {
      grid.cancelEditing();
    }
    if (event === 'selection') {
      grid.refreshSelection();
    } else {
      grid.refresh();
    }
    banner!.render();
  });
  const tab = state.addTab('sales.csv', doc('a,b\n1,2\n3,4\n'), null, true);
  grid.refresh();
  banner.render();
  return { state, grid, banner, tab, commands };
}

const key = (target: EventTarget, name: string, init: KeyboardEventInit = {}): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
};

const editor = (grid: Grid): HTMLTextAreaElement | null =>
  grid.element.querySelector<HTMLTextAreaElement>('.cell-editor');

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  document.body.textContent = '';
  localStorage.clear();
  setLocale('en');
});

afterEach(() => {
  for (const cleanup of cleanups) {
    cleanup();
  }
  cleanups = [];
});

describe('the protection banner and the Start Editing button', () => {
  it('offers Start Editing for a protected file, without a banner', () => {
    const { banner } = setupBanner();
    expect(banner.element.hidden).toBe(true);
    expect(banner.startButton.hidden).toBe(false);
    expect(banner.startButton.textContent).toBe(t('protection.startEditing'));
    expect(banner.startButton.dataset.tooltip).toBe(t('protection.startEditingTitle'));
  });

  it('takes the button away once protection is off, and for no file', () => {
    const { state, banner, tab } = setupBanner();
    state.setReadOnly(tab, false);
    expect(banner.startButton.hidden).toBe(true);
    state.setReadOnly(tab, true);
    expect(banner.startButton.hidden).toBe(false);
    state.closeTab(tab.id);
    expect(banner.startButton.hidden).toBe(true);
  });

  it('says the file opened protected, or that protection is on when the person turned it on again', () => {
    const { state, banner, tab } = setupBanner();
    void banner.request(tab);
    expect(banner.element.textContent).toContain(t('protection.opened'));
    state.setReadOnly(tab, false);
    state.setReadOnly(tab, true);
    void banner.request(tab);
    expect(banner.element.textContent).toContain(t('protection.on'));
    expect(banner.element.textContent).not.toContain(t('protection.opened'));
  });

  it('turns protection off when Start Editing is pressed with nothing waiting', () => {
    const { banner, tab, turnOff } = setupBanner();
    banner.startButton.click();
    expect(turnOff).toHaveBeenCalledTimes(1);
    expect(tab.readOnly).toBe(false);
    expect(banner.startButton.hidden).toBe(true);
  });

  it('asks about a refused edit, and Enter starts editing', async () => {
    const { banner, tab } = setupBanner();
    const answer = banner.request(tab);
    expect(banner.element.hidden).toBe(false);
    // Read out as it shows.
    expect(banner.element.getAttribute('role')).toBe('alert');
    expect(banner.element.querySelector('button')!.classList.contains('primary')).toBe(true);
    expect(banner.element.querySelector('.banner-hint')!.textContent).toBe(t('protection.hint'));

    const enter = key(document.body, 'Enter');
    expect(enter.defaultPrevented).toBe(true);
    expect(await answer).toBe(true);
    expect(banner.waiting).toBe(false);
  });

  it('keeps the file protected on Esc, and lets Esc do its own work', async () => {
    const { banner, tab } = setupBanner();
    const answer = banner.request(tab);
    const escape = key(document.body, 'Escape');
    expect(escape.defaultPrevented).toBe(false);
    expect(await answer).toBe(false);
    expect(tab.readOnly).toBe(true);
    expect(banner.element.hidden).toBe(true);
  });

  it('keeps the file protected when the person does something else', async () => {
    const { banner, tab } = setupBanner();
    const answer = banner.request(tab);
    // Modifiers alone, a held key and an input method's keys do not answer.
    key(document.body, 'Shift');
    key(document.body, 'Enter', { repeat: true });
    key(document.body, 'Enter', { isComposing: true });
    expect(banner.waiting).toBe(true);
    key(document.body, 'ArrowDown');
    expect(await answer).toBe(false);
  });

  it('keeps the file protected on a press outside the banner, and not on one inside it', async () => {
    const { banner, tab } = setupBanner();
    const answer = banner.request(tab);
    banner.element.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(banner.waiting).toBe(true);
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(await answer).toBe(false);
  });

  // A phone shows the toolbar, with its own button, over the banner.
  it.each(['banner', 'toolbar'])('starts editing from the %s while an edit waits', async (where) => {
    const { banner, tab, turnOff } = setupBanner();
    const answer = banner.request(tab);
    const button = where === 'banner' ? banner.element.querySelector('button')! : banner.startButton;
    button.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    button.dispatchEvent(down);
    // The cell editor keeps the keyboard: it makes the edit itself.
    expect(down.defaultPrevented).toBe(true);
    button.click();
    expect(await answer).toBe(true);
    // The caller turns protection off, not the banner.
    expect(turnOff).not.toHaveBeenCalled();
  });

  it('drops a waiting edit when another document becomes active', async () => {
    const { state, banner, tab } = setupBanner();
    const answer = banner.request(tab);
    state.addTab('other.csv', doc('x\n'), null);
    expect(await answer).toBe(false);
  });

  it('lets a newer refused edit replace an older one', async () => {
    const { banner, tab } = setupBanner();
    const first = banner.request(tab);
    const second = banner.request(tab);
    expect(await first).toBe(false);
    key(document.body, 'Enter');
    expect(await second).toBe(true);
  });

  it('answers at once for a file that is not protected', async () => {
    const { state, banner, tab } = setupBanner();
    state.setReadOnly(tab, false);
    expect(await banner.request(tab)).toBe(false);
  });

  it('follows the display language', () => {
    const { banner, tab } = setupBanner();
    void banner.request(tab);
    setLocale('ja');
    banner.render();
    expect(banner.startButton.textContent).toBe('編集を始める');
    expect(banner.element.textContent).toContain('保護した状態で開いています');
    expect(banner.element.querySelector('button')!.textContent).toBe('編集を始める');
  });
});

describe('typing into a protected cell', () => {
  it('keeps the typed text on the first Enter, and the second Enter starts editing and commits it', async () => {
    const { state, grid, banner, tab } = setupGrid();
    grid.openEditor(tab, 1, 0, '');
    const input = editor(grid)!;
    input.value = '15';

    key(input, 'Enter');
    // No dialog: the editor stays open with the text, and the banner asks.
    expect(editor(grid)?.value).toBe('15');
    expect(banner.waiting).toBe(true);
    expect(tab.readOnly).toBe(true);
    expect(tab.doc.getValue(1, 0)).toBe('1');

    key(input, 'Enter');
    await flush();
    expect(tab.readOnly).toBe(false);
    expect(tab.doc.getValue(1, 0)).toBe('15');
    // The second Enter moves as the first one would have.
    expect(state.activeTab!.selection).toEqual({ row: 2, col: 0 });
    expect(editor(grid)).toBeNull();
    expect(banner.element.hidden).toBe(true);
  });

  it('commits the typed text when Start Editing is pressed', async () => {
    const { grid, banner, tab } = setupGrid();
    grid.openEditor(tab, 1, 1, '');
    const input = editor(grid)!;
    input.value = 'twenty';
    key(input, 'Tab');
    expect(banner.waiting).toBe(true);

    banner.element.querySelector('button')!.click();
    await flush();
    expect(tab.readOnly).toBe(false);
    expect(tab.doc.getValue(1, 1)).toBe('twenty');
  });

  it('discards the typed text on Esc and stays protected', async () => {
    const { grid, banner, tab } = setupGrid();
    grid.openEditor(tab, 1, 0, '');
    const input = editor(grid)!;
    input.value = '15';
    key(input, 'Enter');

    key(input, 'Escape');
    await flush();
    expect(editor(grid)).toBeNull();
    expect(tab.readOnly).toBe(true);
    expect(tab.doc.getValue(1, 0)).toBe('1');
    expect(banner.waiting).toBe(false);
    expect(banner.element.hidden).toBe(true);
    expect(banner.startButton.hidden).toBe(false);
  });

  it('asks again after the person types more, and commits what the editor holds then', async () => {
    const { grid, banner, tab } = setupGrid();
    grid.openEditor(tab, 1, 0, '');
    const input = editor(grid)!;
    input.value = '1';
    key(input, 'Enter');
    // Typing on drops the request; the editor keeps the text.
    key(input, '5');
    expect(banner.waiting).toBe(false);
    input.value = '15';
    key(input, 'Enter');
    expect(banner.waiting).toBe(true);
    key(input, 'Enter');
    await flush();
    expect(tab.doc.getValue(1, 0)).toBe('15');
  });

  it('makes a refused edit from elsewhere (the formula bar, a paste) once Enter starts editing', async () => {
    const { banner, tab, commands } = setupGrid();
    expect(await commands.commitCellEdit(tab, 2, 1, 'z')).toBe(false);
    expect(banner.waiting).toBe(true);
    key(document.body, 'Enter');
    await flush();
    expect(tab.readOnly).toBe(false);
    expect(tab.doc.getValue(2, 1)).toBe('z');
  });

  it('commits as before in a file that is not protected', async () => {
    const { state, grid, banner, tab } = setupGrid();
    state.setReadOnly(tab, false);
    grid.openEditor(tab, 1, 0, '');
    const input = editor(grid)!;
    input.value = '15';
    key(input, 'Enter');
    await flush();
    expect(banner.waiting).toBe(false);
    expect(tab.doc.getValue(1, 0)).toBe('15');
  });
});
