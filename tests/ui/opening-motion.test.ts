// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/** A surface moves in only when the pointer opened it, and can be ended early. */
import { beforeAll, describe, expect, it } from 'vitest';
import { closeAllContextMenus, ContextMenu } from '../../src/ui/context-menu';
import { endOpening, installOpeningMotion, playOpening } from '../../src/ui/opening-motion';
import { positionPopup } from '../../src/ui/popup';

const press = (x: number, y: number): boolean =>
  document.dispatchEvent(new MouseEvent('pointerdown', { clientX: x, clientY: y, bubbles: true }));

function surface(): HTMLElement {
  const node = document.createElement('div');
  node.getBoundingClientRect = () => new DOMRect(100, 50, 200, 300);
  document.body.append(node);
  return node;
}

describe('the opening of a menu or a window', () => {
  beforeAll(() => installOpeningMotion());

  it('grows from where the pointer pressed, kept within the surface', () => {
    const node = surface();
    press(130, 40);
    playOpening(node);
    expect(node.dataset.opening).toBe('grow');
    expect(node.style.transformOrigin).toBe('30px 0px');
    node.dispatchEvent(new Event('animationend', { bubbles: true }));
    expect(node.dataset.opening).toBeUndefined();
    expect(node.style.transformOrigin).toBe('');
  });

  it('does not move when a key opened it', () => {
    const node = surface();
    press(130, 40);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10' }));
    playOpening(node);
    expect(node.dataset.opening).toBeUndefined();
  });

  it('ends before the surface is measured again', () => {
    const node = surface();
    press(130, 40);
    playOpening(node, 'fade');
    expect(node.dataset.opening).toBe('fade');
    positionPopup(node, { kind: 'point', x: 10, y: 10 });
    expect(node.dataset.opening).toBeUndefined();
    endOpening(node);
  });

  it('shows for a right-click menu, but not for one opened while another is open', () => {
    const items = [{ label: 'Copy', onSelect: () => undefined }];
    press(130, 40);
    const first = ContextMenu.open(items, 130, 40);
    expect(first.element.dataset.opening).toBe('grow');
    press(200, 90);
    expect(ContextMenu.open(items, 200, 90).element.dataset.opening).toBeUndefined();
    closeAllContextMenus();
  });
});
