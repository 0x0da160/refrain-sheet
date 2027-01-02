// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Drag-to-move and drag-to-resize for the shared dialog windows
 * (`src/ui/drag-resize.ts`, wired in `src/ui/dialogs/shared.ts`) — see issue
 * #361. Covers `openDialog` (the modal `<dialog>` used by Go to Cell, etc.)
 * and, since #393 converted Filter/Sort/Format/Data Validation from
 * `openDialog`/`openPopover` to the dockable `openSidePanel`, the side
 * panel's single-axis edge resize and position switching too.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FilterDialogInput } from '../../../src/app/commands';
import { getLocale, setLocale, t } from '../../../src/app/i18n';
import { Dialogs } from '../../../src/ui/dialogs';
import { openDialog } from '../../../src/ui/dialogs/shared';
import { chooseSidePanelPlacement, dockSidePanel, openSidePanelPlacementMenu } from '../../support/helpers';
import { closeAllContextMenus } from '../../../src/ui/context-menu';
import { shimDialogElement } from '../../support/dialog-shim';

function filterInput(overrides: Partial<FilterDialogInput> = {}): FilterDialogInput {
  return {
    col: 1,
    colLetter: 'B',
    header: 'name',
    rangeLabel: 'A1:B4',
    headerRow: true,
    hasActiveFilter: false,
    existing: null,
    otherColumns: 0,
    values: ['apple', 'banana', 'cherry'],
    valuesTruncated: false,
    ...overrides,
  };
}

/** jsdom has no PointerEvent constructor; a MouseEvent stands in with
 * `pointerId` grafted on, mirroring the convention in tests/ui/grid/touch.test.ts. */
function pointerEvent(type: string, opts: MouseEventInit & { pointerId?: number } = {}): Event {
  const { pointerId = 1, ...mouseInit } = opts;
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...mouseInit });
  Object.defineProperty(event, 'pointerId', { value: pointerId, configurable: true });
  return event;
}

function stubRect(
  node: HTMLElement,
  rect: { left: number; top: number; width: number; height: number },
): void {
  node.getBoundingClientRect = () =>
    ({
      left: rect.left,
      top: rect.top,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
      width: rect.width,
      height: rect.height,
      x: rect.left,
      y: rect.top,
      toJSON: () => ({}),
    }) as DOMRect;
}

describe('dialog/popover drag-to-move and drag-to-resize', () => {
  const locale = getLocale();

  beforeEach(() => {
    document.body.textContent = '';
    setLocale('en');
    vi.stubGlobal('innerWidth', 1000);
    vi.stubGlobal('innerHeight', 800);

    shimDialogElement();
  });

  afterEach(() => {
    setLocale(locale);
    document.body.innerHTML = '';
  });

  describe('a modal dialog (openDialog)', () => {
    it('moves when the title bar is dragged, overriding the centered default position', async () => {
      const promise = new Dialogs().promptGoToCell('A1', () => null);
      const dialog = document.querySelector('dialog')!;
      const heading = dialog.querySelector<HTMLElement>('.dialog-title')!;
      stubRect(dialog, { left: 300, top: 200, width: 400, height: 150 });

      heading.dispatchEvent(pointerEvent('pointerdown', { clientX: 320, clientY: 210 }));
      heading.dispatchEvent(pointerEvent('pointermove', { clientX: 370, clientY: 260 }));
      heading.dispatchEvent(pointerEvent('pointerup', { clientX: 370, clientY: 260 }));

      expect(dialog.style.left).toBe('350px'); // 300 + (370 - 320)
      expect(dialog.style.top).toBe('250px'); // 200 + (260 - 210)
      expect(dialog.style.position).toBe('fixed');

      dialog.querySelector<HTMLButtonElement>('.dialog-buttons button')!.click();
      await promise;
    });

    it('locks the measured width/height before clearing max-width/max-height, so dragging cannot widen it (#541)', async () => {
      const promise = new Dialogs().promptGoToCell('A1', () => null);
      const dialog = document.querySelector('dialog')!;
      const heading = dialog.querySelector<HTMLElement>('.dialog-title')!;
      stubRect(dialog, { left: 300, top: 200, width: 400, height: 150 });

      heading.dispatchEvent(pointerEvent('pointerdown', { clientX: 320, clientY: 210 }));

      // The very first frame of the drag must already have pinned the box's
      // width/height — never `max-width: none` with no explicit width, which
      // lets a native <dialog> (UA `width: fit-content`) re-shrink-to-fit to
      // its max-content size (e.g. a wide table) and blow out to the viewport
      // edge.
      expect(dialog.style.width).toBe('400px');
      expect(dialog.style.height).toBe('150px');
      expect(dialog.style.maxWidth).toBe('none');
      expect(dialog.style.maxHeight).toBe('none');

      heading.dispatchEvent(pointerEvent('pointermove', { clientX: 370, clientY: 260 }));
      heading.dispatchEvent(pointerEvent('pointerup', { clientX: 370, clientY: 260 }));

      // A move never touches width/height.
      expect(dialog.style.width).toBe('400px');
      expect(dialog.style.height).toBe('150px');

      dialog.querySelector<HTMLButtonElement>('.dialog-buttons button')!.click();
      await promise;
    });

    it('clamps the dragged position so the dialog cannot leave the viewport', async () => {
      const promise = new Dialogs().promptGoToCell('A1', () => null);
      const dialog = document.querySelector('dialog')!;
      const heading = dialog.querySelector<HTMLElement>('.dialog-title')!;
      stubRect(dialog, { left: 300, top: 200, width: 400, height: 150 });

      heading.dispatchEvent(pointerEvent('pointerdown', { clientX: 320, clientY: 210 }));
      heading.dispatchEvent(pointerEvent('pointermove', { clientX: -500, clientY: -500 }));
      heading.dispatchEvent(pointerEvent('pointerup', { clientX: -500, clientY: -500 }));

      expect(dialog.style.left).toBe('4px'); // the 4px viewport margin, not negative
      expect(dialog.style.top).toBe('4px');

      dialog.querySelector<HTMLButtonElement>('.dialog-buttons button')!.click();
      await promise;
    });

    it('is made larger from the corner grip, and never smaller than it opened', async () => {
      const promise = new Dialogs().promptGoToCell('A1', () => null);
      const dialog = document.querySelector('dialog')!;
      const grip = dialog.querySelector<HTMLElement>('.dialog-resize-handle')!;
      stubRect(dialog, { left: 300, top: 200, width: 400, height: 150 });

      grip.dispatchEvent(pointerEvent('pointerdown', { clientX: 700, clientY: 350 }));
      grip.dispatchEvent(pointerEvent('pointermove', { clientX: 750, clientY: 390 }));
      grip.dispatchEvent(pointerEvent('pointerup', { clientX: 750, clientY: 390 }));

      expect(dialog.style.width).toBe('450px'); // 400 + (750 - 700)
      expect(dialog.style.height).toBe('190px'); // 150 + (390 - 350)
      expect(dialog.style.maxWidth).toBe('none');
      expect(dialog.style.maxHeight).toBe('none');

      // Smaller than its content needs would only cut the content off.
      stubRect(dialog, { left: 300, top: 200, width: 450, height: 190 });
      grip.dispatchEvent(pointerEvent('pointerdown', { clientX: 750, clientY: 390 }));
      grip.dispatchEvent(pointerEvent('pointermove', { clientX: -1000, clientY: -1000 }));
      grip.dispatchEvent(pointerEvent('pointerup', { clientX: -1000, clientY: -1000 }));
      expect(dialog.style.width).toBe('400px');
      expect(dialog.style.height).toBe('150px');

      dialog.querySelector<HTMLButtonElement>('.dialog-buttons button')!.click();
      await promise;
    });

    it('fills the window from the button in its title bar, and goes back to where it was', () => {
      void openDialog<null>('A form', null, (body) => body.append('text'));
      const dialog = document.querySelector('dialog')!;
      const title = dialog.querySelector<HTMLElement>('.dialog-title-bar')!;
      const button = title.querySelector<HTMLButtonElement>('button.dialog-maximize')!;
      stubRect(dialog, { left: 300, top: 200, width: 400, height: 150 });
      title.dispatchEvent(pointerEvent('pointerdown', { clientX: 320, clientY: 210 }));
      title.dispatchEvent(pointerEvent('pointermove', { clientX: 370, clientY: 260 }));
      title.dispatchEvent(pointerEvent('pointerup', { clientX: 370, clientY: 260 }));
      const placed = dialog.style.cssText;
      expect(button.getAttribute('aria-label')).toBe(t('dialog.maximize'));

      button.click();
      expect(dialog.dataset.maximized).toBe('true');
      expect(dialog.style.cssText).toBe('');
      expect(button.getAttribute('aria-label')).toBe(t('dialog.restoreSize'));
      // It has nowhere to be dragged to, so the title bar does nothing.
      title.dispatchEvent(pointerEvent('pointerdown', { clientX: 320, clientY: 210 }));
      title.dispatchEvent(pointerEvent('pointermove', { clientX: 370, clientY: 260 }));
      title.dispatchEvent(pointerEvent('pointerup', { clientX: 370, clientY: 260 }));
      expect(dialog.style.cssText).toBe('');

      button.click();
      expect(dialog.dataset.maximized).toBeUndefined();
      expect(dialog.style.cssText).toBe(placed);
      expect(button.getAttribute('aria-label')).toBe(t('dialog.maximize'));
    });

    it.each([
      ['se', { width: '500px', height: '250px', left: '300px', top: '200px' }],
      ['e', { width: '500px', height: '150px', left: '300px', top: '200px' }],
      ['s', { width: '400px', height: '250px', left: '300px', top: '200px' }],
      // Away from these sides is smaller than it opened, so the dialog keeps its own size.
      ['nw', { width: '400px', height: '150px', left: '300px', top: '200px' }],
    ] as const)('is resized from its %s side', (side, expected) => {
      void openDialog<null>('A form', null, (body) => body.append('text'));
      const dialog = document.querySelector('dialog')!;
      stubRect(dialog, { left: 300, top: 200, width: 400, height: 150 });
      const grip = dialog.querySelector(`[data-side="${side}"]`)!;
      grip.dispatchEvent(pointerEvent('pointerdown', { clientX: 500, clientY: 300 }));
      grip.dispatchEvent(pointerEvent('pointermove', { clientX: 600, clientY: 400 }));
      grip.dispatchEvent(pointerEvent('pointerup', { clientX: 600, clientY: 400 }));
      const { width, height, left, top } = dialog.style;
      expect({ width, height, left, top }).toEqual(expected);
    });

    it('grows to the left and up from its top left corner, which the other corner does not follow', () => {
      void openDialog<null>('A form', null, (body) => body.append('text'));
      const dialog = document.querySelector('dialog')!;
      stubRect(dialog, { left: 300, top: 200, width: 400, height: 150 });
      const grip = dialog.querySelector('[data-side="nw"]')!;
      grip.dispatchEvent(pointerEvent('pointerdown', { clientX: 300, clientY: 200 }));
      grip.dispatchEvent(pointerEvent('pointermove', { clientX: 250, clientY: 170 }));
      const { width, height, left, top } = dialog.style;
      expect({ width, height, left, top }).toEqual({
        width: '450px',
        height: '180px',
        left: '250px',
        top: '170px',
      });
      expect(dialog.querySelectorAll('.dialog-resize-handle')).toHaveLength(8);
    });

    it('does not start a drag from the button in its title bar', () => {
      void openDialog<null>('A form', null, (body) => body.append('text'));
      const dialog = document.querySelector('dialog')!;
      stubRect(dialog, { left: 300, top: 200, width: 400, height: 150 });
      dialog
        .querySelector('.dialog-maximize')!
        .dispatchEvent(pointerEvent('pointerdown', { clientX: 690, clientY: 210 }));
      expect(dialog.dataset.dragResized).toBeUndefined();
    });

    it('has no such button on a question, which has nothing to show in a larger window', async () => {
      const promise = new Dialogs().promptGoToCell('A1', () => null);
      const dialog = document.querySelector('dialog')!;
      expect(dialog.querySelector('.dialog-maximize')).toBeNull();
      dialog.querySelector<HTMLButtonElement>('.dialog-buttons button')!.click();
      await promise;
    });
  });

  describe('a press on the page behind a dialog', () => {
    /** A dialog with one field, and a press of `down` released at `up`. */
    function open() {
      const settled = vi.fn();
      void openDialog<string | null>('A form', null, (body) => {
        const field = document.createElement('input');
        field.value = 'before';
        body.append(field);
      }).then(settled);
      const dialog = document.querySelector('dialog')!;
      stubRect(dialog, { left: 300, top: 200, width: 400, height: 150 });
      const press = (down: [number, number], up = down): void => {
        dialog.dispatchEvent(pointerEvent('pointerdown', { clientX: down[0], clientY: down[1] }));
        dialog.dispatchEvent(pointerEvent('click', { clientX: up[0], clientY: up[1] }));
      };
      const type = (value: string): void => {
        const field = dialog.querySelector('input')!;
        field.value = value;
        field.dispatchEvent(new Event('input', { bubbles: true }));
      };
      return { settled, dialog, press, type };
    }
    const OUTSIDE: [number, number] = [20, 20];
    const INSIDE: [number, number] = [400, 250];

    it('closes it, unless the press started or ended inside', async () => {
      const { settled, press } = open();
      press(INSIDE);
      press(INSIDE, OUTSIDE);
      press(OUTSIDE, INSIDE);
      await Promise.resolve();
      expect(settled).not.toHaveBeenCalled();
      press(OUTSIDE);
      await vi.waitFor(() => expect(settled).toHaveBeenCalledWith(null));
      expect(document.querySelector('dialog')).toBeNull();
    });

    it('asks first when something in it was changed', async () => {
      const { settled, dialog, press, type } = open();
      type('after');
      const answer = async (key: string): Promise<void> => {
        press(OUTSIDE);
        const question = [...document.querySelectorAll('dialog')].pop()!;
        expect(question).not.toBe(dialog);
        expect(question.textContent).toContain(t('dialog.discardInput.title'));
        [...question.querySelectorAll('button')].find((b) => b.textContent === t(key))!.click();
        await vi.waitFor(() => expect(question.isConnected).toBe(false));
      };
      await answer('dialog.discardInput.cancel');
      expect(settled).not.toHaveBeenCalled();
      expect(dialog.querySelector('input')!.value).toBe('after');
      await answer('dialog.discardInput.ok');
      await vi.waitFor(() => expect(settled).toHaveBeenCalledWith(null));
    });

    it('closes at once when what was typed is taken back', async () => {
      const { settled, press, type } = open();
      type('after');
      type('before');
      press(OUTSIDE);
      await vi.waitFor(() => expect(settled).toHaveBeenCalledWith(null));
    });
  });

  describe('the dockable filter side panel (openSidePanel)', () => {
    it('resizes along its docked axis when the inner edge handle is dragged', async () => {
      const dialogs = new Dialogs();
      const promise = dialogs.chooseFilter(filterInput());
      const panel = document.querySelector<HTMLElement>('.side-panel')!;

      // Force a known dock side, independent of whatever a previous test in
      // this run left the shared (session-remembered) position at.
      dockSidePanel(panel, 'right');
      expect(panel.dataset.sidePanelPosition).toBe('right');
      stubRect(panel, { left: 700, top: 0, width: 300, height: 800 });

      const grip = panel.querySelector<HTMLElement>('.side-panel-resize-handle')!;
      // Right-docked: dragging the (left-edge) handle further left grows it.
      grip.dispatchEvent(pointerEvent('pointerdown', { clientX: 700, clientY: 400 }));
      grip.dispatchEvent(pointerEvent('pointermove', { clientX: 650, clientY: 400 }));
      grip.dispatchEvent(pointerEvent('pointerup', { clientX: 650, clientY: 400 }));
      expect(panel.style.width).toBe('350px'); // 300 + (700 - 650)

      // Growing past the viewport margin stops at the cap, not a larger size.
      stubRect(panel, { left: 700, top: 0, width: 350, height: 800 });
      grip.dispatchEvent(pointerEvent('pointerdown', { clientX: 650, clientY: 400 }));
      grip.dispatchEvent(pointerEvent('pointermove', { clientX: -1000, clientY: 400 }));
      grip.dispatchEvent(pointerEvent('pointerup', { clientX: -1000, clientY: 400 }));
      expect(panel.style.width).toBe('840px'); // innerWidth (1000) - the 160px margin

      // A double click on the edge gives the panel its usual width again.
      grip.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      expect(panel.style.width).toBe('380px');

      panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await promise;
    });

    it('switches dock position from the header menu, updating the panel and its resize axis', async () => {
      const dialogs = new Dialogs();
      const promise = dialogs.chooseFilter(filterInput());
      const panel = document.querySelector<HTMLElement>('.side-panel')!;

      dockSidePanel(panel, 'top');
      expect(panel.dataset.sidePanelPosition).toBe('top');
      expect(panel.style.top).toBe('0px');
      expect(panel.style.left).toBe('0px');
      expect(panel.style.right).toBe('0px');
      expect(panel.style.bottom).toBe('');

      stubRect(panel, { left: 0, top: 0, width: 1000, height: 300 });
      const grip = panel.querySelector<HTMLElement>('.side-panel-resize-handle')!;
      // Top-docked: dragging the (bottom-edge) handle further down grows it.
      grip.dispatchEvent(pointerEvent('pointerdown', { clientX: 500, clientY: 300 }));
      grip.dispatchEvent(pointerEvent('pointermove', { clientX: 500, clientY: 340 }));
      grip.dispatchEvent(pointerEvent('pointerup', { clientX: 500, clientY: 340 }));
      expect(panel.style.height).toBe('340px'); // 300 + (340 - 300)

      panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await promise;
    });

    it('maximizes and restores from the header menu', async () => {
      const dialogs = new Dialogs();
      const promise = dialogs.chooseFilter(filterInput());
      const panel = document.querySelector<HTMLElement>('.side-panel')!;
      dockSidePanel(panel, 'right');
      stubRect(panel, { left: 700, top: 0, width: 300, height: 800 });

      const maximized = (): string | null => {
        const items = openSidePanelPlacementMenu(panel);
        const state = items[items.length - 1].getAttribute('aria-checked');
        closeAllContextMenus();
        return state;
      };
      expect(maximized()).toBe('false');
      const widthBeforeMaximize = panel.style.width;
      chooseSidePanelPlacement(panel, t('dialog.sidePanel.maximize'));
      expect(maximized()).toBe('true');
      // Maximized means the whole viewport width (innerWidth 1000), with no
      // margin of sheet left showing.
      expect(panel.style.width).toBe('1000px');

      chooseSidePanelPlacement(panel, t('dialog.sidePanel.maximize'));
      expect(maximized()).toBe('false');
      expect(panel.style.width).toBe(widthBeforeMaximize); // back to its remembered size

      panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await promise;
    });
  });
});
