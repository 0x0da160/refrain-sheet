// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * Viewport-aware placement (`positionPopup`) and the shared `ContextMenu`
 * surface: flip/clamp near edges, scrollable when taller than the viewport,
 * keyboard navigation and dismissal, submenu open/flip, and the View-menu
 * Spreadsheet Zoom submenu wiring.
 */
import { Bold, Italic, Grid3x3, PaintBucket } from 'lucide';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../support/text-layout';
import { positionPopup } from '../../src/ui/popup';
import { ContextMenu, closeAllContextMenus } from '../../src/ui/context-menu';
import { CodeEditor } from '../../src/ui/source/code-editor';
import { defaultMenus, type MenuDef, type MenuItemDef } from '../../src/ui/menu-bar/menus';
import { stubMenuChecks } from '../support/stub-menu-checks';

function sizedMenu(width: number, height: number): HTMLElement {
  const node = document.createElement('div');
  node.style.position = 'fixed';
  // jsdom has no layout; stub the measured rect.
  node.getBoundingClientRect = () =>
    ({ width, height, left: 0, top: 0, right: width, bottom: height }) as DOMRect;
  document.body.append(node);
  return node;
}

beforeEach(() => {
  document.body.textContent = '';
  vi.stubGlobal('innerWidth', 1000);
  vi.stubGlobal('innerHeight', 800);
  // No visualViewport in jsdom by default → the innerWidth/innerHeight path.
});

describe('positionPopup', () => {
  it('places a menu at the pointer when it fits', () => {
    const node = sizedMenu(180, 200);
    const r = positionPopup(node, { kind: 'point', x: 100, y: 100 });
    expect(r.left).toBe(100);
    expect(r.top).toBe(100);
    expect(r.flippedX).toBe(false);
  });

  it('flips horizontally and vertically near the far corner', () => {
    const node = sizedMenu(180, 200);
    const r = positionPopup(node, { kind: 'point', x: 990, y: 790 });
    // Mirrored to open up-and-left so it stays fully visible.
    expect(r.flippedX).toBe(true);
    expect(r.flippedY).toBe(true);
    expect(r.left).toBe(990 - 180);
    expect(r.top).toBe(790 - 200);
  });

  it('clamps into the viewport when neither side fits', () => {
    const node = sizedMenu(180, 200);
    const r = positionPopup(node, { kind: 'point', x: 950, y: 100 });
    // 950 + 180 overflows and 950 - 180 = 770 fits, so it flips left here;
    // the key property is that it never exceeds the right edge.
    expect(r.left + 180).toBeLessThanOrEqual(1000);
  });

  it('caps the height and makes the surface scrollable when taller than the viewport', () => {
    const node = sizedMenu(180, 2000);
    const r = positionPopup(node, { kind: 'point', x: 100, y: 100 });
    expect(r.scrollable).toBe(true);
    expect(node.style.overflowY).toBe('auto');
    expect(node.style.maxHeight).not.toBe('');
  });

  it('opens a submenu beside its parent and mirrors when it would overflow', () => {
    const node = sizedMenu(180, 200);
    // Parent near the right edge → the submenu flips to the parent's left.
    const r = positionPopup(node, {
      kind: 'beside',
      rect: { left: 850, top: 100, right: 990, bottom: 130 },
    });
    expect(r.flippedX).toBe(true);
  });
});

describe('ContextMenu', () => {
  it('opens, focuses the first enabled item, and closes on Escape', () => {
    const onSelect = vi.fn();
    const menu = ContextMenu.open(
      [{ label: 'One', onSelect }, 'separator', { label: 'Two', disabled: true }],
      100,
      100,
    );
    const items = document.querySelectorAll('.context-menu .menu-item');
    expect(items.length).toBe(2);
    expect(document.activeElement).toBe(items[0]);
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.querySelector('.context-menu')).toBeNull();
    void menu;
  });

  it('runs a selected item after closing', () => {
    const onSelect = vi.fn();
    ContextMenu.open([{ label: 'Go', onSelect }], 10, 10);
    (document.querySelector('.context-menu .menu-item') as HTMLButtonElement).click();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.context-menu')).toBeNull();
  });

  it('opens a submenu on ArrowRight', () => {
    ContextMenu.open(
      [
        {
          label: 'More',
          submenu: [{ label: 'Nested', onSelect: vi.fn() }],
        },
      ],
      10,
      10,
    );
    const parent = document.querySelector('.context-menu .menu-item') as HTMLButtonElement;
    parent.focus();
    parent.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    const submenus = document.querySelectorAll('.context-menu.submenu');
    expect(submenus.length).toBe(1);
    expect(submenus[0].textContent).toContain('Nested');
  });

  it('renders a shortcut hint next to an item that has one, and an empty one otherwise', () => {
    ContextMenu.open(
      [
        { label: 'Copy', shortcut: 'Ctrl+C', onSelect: vi.fn() },
        { label: 'Copy as image', onSelect: vi.fn() },
      ],
      10,
      10,
    );
    const shortcuts = document.querySelectorAll('.context-menu .menu-item .shortcut');
    expect(shortcuts[0].textContent).toBe('Ctrl+C');
    expect(shortcuts[1].textContent).toBe('');
  });

  it('renders a submenu arrow instead of a shortcut span for a submenu parent', () => {
    ContextMenu.open([{ label: 'More', submenu: [{ label: 'Nested', onSelect: vi.fn() }] }], 10, 10);
    const parent = document.querySelector('.context-menu .menu-item') as HTMLButtonElement;
    expect(parent.querySelector('.shortcut')).toBeNull();
    expect(parent.querySelector('.submenu-arrow')).not.toBeNull();
  });

  it('renders a checked item as menuitemcheckbox with a checkmark, and an unchecked one with aria-checked=false', () => {
    ContextMenu.open(
      [
        { label: 'Lock Sheet', checked: true, onSelect: vi.fn() },
        { label: 'Wrap Text', checked: false, onSelect: vi.fn() },
      ],
      10,
      10,
    );
    const [locked, wrap] = document.querySelectorAll<HTMLButtonElement>('.context-menu .menu-item');
    expect(locked.getAttribute('role')).toBe('menuitemcheckbox');
    expect(locked.getAttribute('aria-checked')).toBe('true');
    expect(locked.querySelector('.check-icon')).not.toBeNull();
    expect(wrap.getAttribute('role')).toBe('menuitemcheckbox');
    expect(wrap.getAttribute('aria-checked')).toBe('false');
    expect(wrap.querySelector('.check-icon')).toBeNull();
  });

  it('renders a plain (non-checkable) item as menuitem with no aria-checked', () => {
    ContextMenu.open([{ label: 'Copy', onSelect: vi.fn() }], 10, 10);
    const item = document.querySelector<HTMLButtonElement>('.context-menu .menu-item')!;
    expect(item.getAttribute('role')).toBe('menuitem');
    expect(item.hasAttribute('aria-checked')).toBe(false);
  });

  it("renders a plain item's decorative icon in the same reserved column an unchecked checkmark would use", () => {
    ContextMenu.open([{ label: 'Delete', icon: Grid3x3, onSelect: vi.fn() }], 10, 10);
    const item = document.querySelector<HTMLButtonElement>('.context-menu .menu-item')!;
    expect(item.querySelector('.item-icon')).not.toBeNull();
    expect(item.querySelector('.check-icon')).toBeNull();
  });

  it('hovering a leaf item inside an open submenu does not close that submenu', () => {
    ContextMenu.open(
      [
        {
          label: 'More',
          submenu: [
            { label: 'Nested one', onSelect: vi.fn() },
            { label: 'Nested two', onSelect: vi.fn() },
          ],
        },
      ],
      10,
      10,
    );
    const parent = document.querySelector('.context-menu .menu-item') as HTMLButtonElement;
    parent.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
    expect(document.querySelectorAll('.context-menu.submenu')).toHaveLength(1);

    const nested = Array.from(document.querySelectorAll('.context-menu.submenu .menu-item')).find(
      (item) => item.textContent === 'Nested one',
    ) as HTMLButtonElement;
    nested.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true, clientX: 5, clientY: 5 }));
    expect(document.querySelectorAll('.context-menu.submenu')).toHaveLength(1);
  });

  it('does not close a submenu while the pointer is heading diagonally toward it through a sibling', () => {
    ContextMenu.open(
      [
        { label: 'More', submenu: [{ label: 'Nested', onSelect: vi.fn() }] },
        { label: 'Sibling', onSelect: vi.fn() },
      ],
      10,
      10,
    );
    const parent = Array.from(document.querySelectorAll('.menu-item')).find(
      (item) => item.textContent === 'More',
    ) as HTMLButtonElement;
    parent.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
    const submenu = document.querySelector('.context-menu.submenu') as HTMLElement;
    vi.spyOn(submenu, 'getBoundingClientRect').mockReturnValue({
      left: 200,
      top: 0,
      right: 300,
      bottom: 100,
      width: 100,
      height: 100,
      x: 200,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);

    const sibling = Array.from(document.querySelectorAll('.menu-item')).find(
      (item) => item.textContent === 'Sibling',
    ) as HTMLButtonElement;
    // The pointer's recent path (50,20) → (100,40) heads toward the
    // submenu's near-left edge, so crossing "Sibling" on the way must not
    // dismiss it (#399).
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 50, clientY: 20 }));
    sibling.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true, clientX: 100, clientY: 40 }));
    expect(document.querySelectorAll('.context-menu.submenu')).toHaveLength(1);
  });

  it('closes a submenu when a sibling is hovered while heading away from it', () => {
    ContextMenu.open(
      [
        { label: 'More', submenu: [{ label: 'Nested', onSelect: vi.fn() }] },
        { label: 'Sibling', onSelect: vi.fn() },
      ],
      10,
      10,
    );
    const parent = Array.from(document.querySelectorAll('.menu-item')).find(
      (item) => item.textContent === 'More',
    ) as HTMLButtonElement;
    parent.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
    const submenu = document.querySelector('.context-menu.submenu') as HTMLElement;
    vi.spyOn(submenu, 'getBoundingClientRect').mockReturnValue({
      left: 200,
      top: 0,
      right: 300,
      bottom: 100,
      width: 100,
      height: 100,
      x: 200,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);

    const sibling = Array.from(document.querySelectorAll('.menu-item')).find(
      (item) => item.textContent === 'Sibling',
    ) as HTMLButtonElement;
    // The pointer's recent path (20,20) → (10,40) heads down-and-left, away
    // from the submenu, so this hover legitimately closes it.
    document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 20, clientY: 20 }));
    sibling.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true, clientX: 10, clientY: 40 }));
    expect(document.querySelectorAll('.context-menu.submenu')).toHaveLength(0);
  });

  it('closeAllContextMenus dismisses every open menu', () => {
    ContextMenu.open([{ label: 'A' }], 10, 10);
    expect(document.querySelector('.context-menu')).not.toBeNull();
    closeAllContextMenus();
    expect(document.querySelector('.context-menu')).toBeNull();
  });
});

describe('closing restores focus without popping the mobile on-screen keyboard (#496)', () => {
  it('restores focus to a text input read-only, then leaves it writable again', () => {
    const input = document.createElement('textarea');
    document.body.append(input);
    input.focus();
    expect(document.activeElement).toBe(input);
    const readOnlyAtFocus: boolean[] = [];
    const focusSpy = vi.spyOn(HTMLTextAreaElement.prototype, 'focus').mockImplementation(function (
      this: HTMLTextAreaElement,
    ) {
      readOnlyAtFocus.push(this.readOnly);
    });
    // Opening the menu moves focus to its first item, same as a real
    // long-press-to-context-menu flow on the grid's touch keyboard sink.
    ContextMenu.open([{ label: 'Copy', onSelect: vi.fn() }], 10, 10);
    // An outside tap (or Escape, or picking a command) is never itself an
    // explicit edit-entry gesture, so restoring focus to the input it came
    // from must not be a plain, un-suppressed `.focus()` call — that would
    // pop the on-screen keyboard on a touch device even though the user
    // only tapped to dismiss the menu (#496).
    closeAllContextMenus();
    expect(readOnlyAtFocus).toEqual([true]);
    expect(input.readOnly).toBe(false);
    focusSpy.mockRestore();
  });

  it('restores focus to a non-input element normally', () => {
    const button = document.createElement('button');
    document.body.append(button);
    button.focus();
    const focusSpy = vi.spyOn(HTMLButtonElement.prototype, 'focus');
    ContextMenu.open([{ label: 'Copy', onSelect: vi.fn() }], 10, 10);
    closeAllContextMenus();
    expect(focusSpy).toHaveBeenCalled();
    focusSpy.mockRestore();
  });

  it.each([
    ['gives the text back its caret with a mouse', false],
    ['leaves the text for a tap on a touch screen', true],
  ])('%s, from a menu opened over a code editor', (_, coarse) => {
    const editor = new CodeEditor({ id: 'text', label: 'Text', indentation: { tabs: true, width: 4 } });
    const listeners = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
    vi.stubGlobal('matchMedia', () => ({ matches: coarse, ...listeners }));
    document.body.append(editor.field);
    editor.focus();
    ContextMenu.open([{ label: 'Copy', onSelect: vi.fn() }], 10, 10);
    expect(document.activeElement).not.toBe(editor.field);
    closeAllContextMenus();
    expect(document.activeElement === editor.field).toBe(!coarse);
    editor.view.destroy();
    vi.unstubAllGlobals();
  });
});

describe('ContextMenu toolbar (#240)', () => {
  it('renders a toolbar row above the item list, reflecting checked/disabled state', () => {
    ContextMenu.open([{ label: 'Copy', onSelect: vi.fn() }], 10, 10, {
      toolbar: [
        { icon: Bold, label: 'Bold', checked: true, onSelect: vi.fn() },
        { icon: Italic, label: 'Italic', disabled: true, onSelect: vi.fn() },
      ],
    });
    const buttons = document.querySelectorAll<HTMLButtonElement>('.context-menu-toolbar .toolbar-item');
    expect(buttons.length).toBe(2);
    expect(buttons[0].getAttribute('aria-label')).toBe('Bold');
    expect(buttons[0].getAttribute('aria-pressed')).toBe('true');
    expect(buttons[1].disabled).toBe(true);
    // A separator sits between the toolbar and the item list below it.
    expect(document.querySelector('.context-menu > .menu-separator')).not.toBeNull();
  });

  it('renders a Lucide IconNode toolbar item as an SVG, distinct per icon (#294)', () => {
    ContextMenu.open([{ label: 'Copy', onSelect: vi.fn() }], 10, 10, {
      toolbar: [
        { icon: PaintBucket, label: 'Background color', onSelect: vi.fn() },
        { icon: Grid3x3, label: 'Borders', onSelect: vi.fn() },
      ],
    });
    const buttons = document.querySelectorAll<HTMLButtonElement>('.context-menu-toolbar .toolbar-item');
    expect(buttons.length).toBe(2);
    for (const button of buttons) {
      expect(button.textContent).toBe('');
      const svg = button.querySelector('svg.ui-icon');
      expect(svg).not.toBeNull();
      expect(svg?.getAttribute('aria-hidden')).toBe('true');
    }
    // The two icons must render visibly different markup, not the same glyph twice.
    expect(buttons[0].innerHTML).not.toBe(buttons[1].innerHTML);
  });

  it('shows disabledReason as the tooltip when disabled, falling back to label otherwise', () => {
    ContextMenu.open([{ label: 'Copy', onSelect: vi.fn() }], 10, 10, {
      toolbar: [
        { icon: Bold, label: 'Bold', disabled: true, disabledReason: 'Needs RSF', onSelect: vi.fn() },
        { icon: Italic, label: 'Italic', onSelect: vi.fn() },
      ],
    });
    const buttons = document.querySelectorAll<HTMLButtonElement>('.context-menu-toolbar .toolbar-item');
    expect(buttons[0].dataset.tooltip).toBe('Needs RSF');
    expect(buttons[0].getAttribute('aria-description')).toBe('Needs RSF');
    expect(buttons[1].dataset.tooltip).toBe('Italic');
  });

  it('omits the separator when the toolbar has no items below it', () => {
    ContextMenu.open([], 10, 10, { toolbar: [{ icon: Bold, label: 'Bold', onSelect: vi.fn() }] });
    expect(document.querySelector('.context-menu > .menu-separator')).toBeNull();
  });

  it('focuses the first enabled toolbar button on open, skipping the list', () => {
    ContextMenu.open([{ label: 'Copy', onSelect: vi.fn() }], 10, 10, {
      toolbar: [{ icon: Bold, label: 'Bold', onSelect: vi.fn() }],
    });
    expect(document.activeElement).toBe(document.querySelector('.toolbar-item'));
  });

  it('runs onSelect and closes the menu when a toolbar button is clicked', () => {
    const onSelect = vi.fn();
    ContextMenu.open([{ label: 'Copy', onSelect: vi.fn() }], 10, 10, {
      toolbar: [{ icon: Bold, label: 'Bold', onSelect }],
    });
    (document.querySelector('.toolbar-item') as HTMLButtonElement).click();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.context-menu')).toBeNull();
  });

  it('moves focus between toolbar buttons with ArrowRight/ArrowLeft and closes on Escape', () => {
    ContextMenu.open([{ label: 'Copy', onSelect: vi.fn() }], 10, 10, {
      toolbar: [
        { icon: Bold, label: 'Bold', onSelect: vi.fn() },
        { icon: Italic, label: 'Italic', onSelect: vi.fn() },
      ],
    });
    const buttons = document.querySelectorAll<HTMLButtonElement>('.toolbar-item');
    buttons[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(document.activeElement).toBe(buttons[1]);
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.querySelector('.context-menu')).toBeNull();
  });

  it('moves focus from the toolbar into the item list on ArrowDown', () => {
    ContextMenu.open([{ label: 'Copy', onSelect: vi.fn() }], 10, 10, {
      toolbar: [{ icon: Bold, label: 'Bold', onSelect: vi.fn() }],
    });
    const toolbarButton = document.querySelector('.toolbar-item') as HTMLButtonElement;
    toolbarButton.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(document.activeElement).toBe(document.querySelector('.menu-item'));
  });
});

describe('submenus on a touch screen (D-56)', () => {
  function stubCoarse(): void {
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({ matches: query === '(pointer: coarse)', media: query })),
    );
  }

  function openWithSubmenu(onSelect = vi.fn()) {
    stubCoarse();
    const menu = ContextMenu.open(
      [
        { label: 'Cut', onSelect: vi.fn() },
        { label: 'Paste Special', submenu: [{ label: 'Values Only', onSelect }] },
      ],
      40,
      40,
    );
    const parent = Array.from(menu.element.querySelectorAll<HTMLButtonElement>('.menu-item')).find((b) =>
      b.textContent?.includes('Paste Special'),
    )!;
    return { menu, parent, onSelect };
  }

  afterEach(() => {
    closeAllContextMenus();
    vi.unstubAllGlobals();
  });

  it('opens a submenu in place of its menu, led by Back with the menu name', () => {
    const { menu, parent } = openWithSubmenu();
    parent.click();
    const submenu = document.querySelector<HTMLElement>('.context-menu.submenu')!;
    expect(menu.element.classList.contains('covered')).toBe(true);
    const back = submenu.querySelector<HTMLButtonElement>(':scope > .context-menu-back')!;
    expect(submenu.firstElementChild).toBe(back);
    expect(back.textContent).toBe('Paste Special');
    expect(back.getAttribute('aria-label')).toBe('Back to Paste Special');
    expect(document.activeElement).toBe(back);
  });

  it('opens only on a tap, not on the mouse events a tap sends before it', () => {
    const { parent } = openWithSubmenu();
    parent.dispatchEvent(new MouseEvent('mouseenter'));
    expect(document.querySelector('.context-menu.submenu')).toBeNull();
    parent.click();
    expect(document.querySelector('.context-menu.submenu')).not.toBeNull();
  });

  it('Back closes the submenu and shows the menu again, focused on the item that opened it', () => {
    const { menu, parent } = openWithSubmenu();
    parent.click();
    document.querySelector<HTMLButtonElement>('.context-menu-back')!.click();
    expect(document.querySelector('.context-menu.submenu')).toBeNull();
    expect(menu.element.classList.contains('covered')).toBe(false);
    expect(parent.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(parent);
  });

  it('runs an item of the submenu and closes everything', () => {
    const { parent, onSelect } = openWithSubmenu();
    parent.click();
    const item = Array.from(
      document.querySelectorAll<HTMLButtonElement>('.context-menu.submenu .menu-item'),
    ).find((b) => b.textContent?.includes('Values Only'))!;
    item.click();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.context-menu')).toBeNull();
  });

  it('opens submenus beside the menu, with no Back, where the pointer is fine', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({ matches: false, media: query })),
    );
    const menu = ContextMenu.open(
      [{ label: 'More', submenu: [{ label: 'Nested', onSelect: vi.fn() }] }],
      40,
      40,
    );
    menu.element.querySelector<HTMLButtonElement>('.menu-item')!.click();
    expect(document.querySelector('.context-menu-back')).toBeNull();
    expect(menu.element.classList.contains('covered')).toBe(false);
  });
});

describe('View menu Spreadsheet Zoom submenu', () => {
  it('nests every zoom control under a Spreadsheet Zoom submenu', () => {
    const view = defaultMenus(stubMenuChecks()).find((m) => m.labelKey === 'menu.view') as MenuDef;
    const items = view.items.filter((i): i is MenuItemDef => i !== 'separator');
    const zoom = items.find((i) => i.labelKey === 'menu.view.zoom');
    expect(zoom).toBeDefined();
    expect(zoom!.submenu).toBeDefined();
    const sub = zoom!.submenu!.filter((i): i is MenuItemDef => i !== 'separator');
    // Zoom In / Out / Reset plus the presets all live in the submenu, and the
    // top level no longer carries a bare zoom command.
    expect(sub.some((i) => i.command === 'view.zoom.in')).toBe(true);
    expect(sub.some((i) => i.command === 'view.zoom.reset')).toBe(true);
    expect(sub.some((i) => i.command === 'view.zoom.100')).toBe(true);
    expect(items.some((i) => i.command === 'view.zoom.in')).toBe(false);
  });
});
