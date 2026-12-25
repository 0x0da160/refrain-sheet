// SPDX-License-Identifier: MIT
/**
 * Pieces of the object layer (`./layer.ts`) that stand on their own:
 * the right-click menu on a shape (on a touch screen, a press held still),
 * and keeping the Alt key's release after an Alt drag away from the browser.
 *
 * A collaborator of the grid (see `../core.ts`).
 */
import { t } from '../../../app/i18n';
import type { CommandId } from '../../../app/commands';
import { isWorkbook } from '../../../core/editor-document';
import type { Arrangement } from '../../../core/workbook/object-arrange';
import { ContextMenu, type ContextMenuEntry } from '../../context-menu';
import { AlignStartVertical, ImageDown, Layers, Link2 } from 'lucide';
import type { GridCore } from '../core';
import { objectTypeName } from '../../sheet-object-view';

/** The right-click menu on a picked object, at (`x`, `y`). */
export function openObjectMenu(core: GridCore, x: number, y: number): void {
  const item = (command: CommandId, labelKey: string): ContextMenuEntry => ({
    label: t(labelKey),
    disabled: !core.commands.isEnabled(command),
    onSelect: () => void core.commands.run(command),
  });
  core.pointer.closeContextMenu();
  const align = (how: Arrangement): ContextMenuEntry => item(`object.${how}`, `menu.insert.${how}`);
  // The only place these commands are offered (design system D-54: arranging,
  // deleting and saving an object belong to the object), grouped so the menu
  // stays short.
  core.contextMenu = ContextMenu.open(
    [
      ...settingsEntry(core),
      item('edit.cut', 'menu.edit.cut'),
      item('edit.copy', 'menu.edit.copy'),
      item('edit.paste', 'menu.edit.paste'),
      'separator',
      {
        label: t('menu.insert.order'),
        icon: Layers,
        submenu: [
          item('object.bringToFront', 'menu.insert.bringToFront'),
          item('object.bringForward', 'menu.insert.bringForward'),
          item('object.sendBackward', 'menu.insert.sendBackward'),
          item('object.sendToBack', 'menu.insert.sendToBack'),
        ],
      },
      {
        label: t('menu.insert.align'),
        icon: AlignStartVertical,
        submenu: [
          ...(
            ['alignLeft', 'alignCenter', 'alignRight', 'alignTop', 'alignMiddle', 'alignBottom'] as const
          ).map(align),
          'separator',
          align('distributeHorizontally'),
          align('distributeVertically'),
        ],
      },
      item('object.group', 'menu.insert.group'),
      item('object.ungroup', 'menu.insert.ungroup'),
      'separator',
      {
        label: t('menu.insert.saveObjects'),
        icon: ImageDown,
        submenu: [
          item('object.saveAsPng', 'menu.insert.saveAsPng'),
          item('object.saveAsSvg', 'menu.insert.saveAsSvg'),
        ],
      },
      {
        label: t('menu.insert.link'),
        icon: Link2,
        submenu: [
          item('insert.link', 'menu.insert.setLink'),
          item('insert.openLink', 'menu.insert.openLink'),
          item('insert.removeLink', 'menu.insert.removeLink'),
        ],
      },
      item('insert.objectList', 'menu.insert.objectList'),
      'separator',
      item('object.delete', 'menu.insert.deleteObject'),
    ],
    x,
    y,
    { onClose: () => (core.contextMenu = null) },
  );
}

/** A right-click on the object layer: the menu, when it is on an object (`onObject`). */
export function rightClickMenu(core: GridCore, event: MouseEvent, onObject: boolean): void {
  if (!onObject || !core.state.activeTab) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  openObjectMenu(core, event.clientX, event.clientY);
}

/**
 * "Chart Settings…" and the like, first when one object is picked: the
 * settings that open by themselves beside the sheet, but not on a phone held
 * upright, and not again for an object whose settings were closed with ×.
 */
function settingsEntry(core: GridCore): ContextMenuEntry[] {
  const tab = core.state.activeTab;
  const ids = tab ? core.state.objectSelection.selected(tab) : [];
  const doc = tab?.doc;
  const own = isWorkbook(doc) && ids.length === 1 ? doc.objects.find((o) => o.id === ids[0]) : undefined;
  if (!own) {
    return [];
  }
  const label = t('objectMenu.settings', { kind: objectTypeName(own) });
  return [{ label, onSelect: () => core.commands.panelActions?.openObjects(true, true) }, 'separator'];
}

let swallowTimer: ReturnType<typeof setTimeout> | null = null;

function swallowAltUp(event: KeyboardEvent): void {
  if (event.key === 'Alt') {
    event.preventDefault();
  }
  stopSwallowingAlt();
}

function stopSwallowingAlt(): void {
  document.removeEventListener('keyup', swallowAltUp, true);
  if (swallowTimer !== null) {
    clearTimeout(swallowTimer);
    swallowTimer = null;
  }
}

/**
 * After an Alt drag, the Alt key's coming release is the drag's: without
 * this, Windows browsers take it for their own menu and Firefox shows its
 * menu bar. Only the next release (within a few seconds) is kept.
 */
export function swallowNextAltUp(): void {
  stopSwallowingAlt();
  document.addEventListener('keyup', swallowAltUp, true);
  swallowTimer = setTimeout(stopSwallowingAlt, 3000);
}
