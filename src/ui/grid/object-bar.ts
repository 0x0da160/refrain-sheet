// SPDX-License-Identifier: MIT
/**
 * The small bar under one picked shape (design system D-53): Fill, Line and
 * Text, what is most often changed right after drawing a shape. Fill and
 * Line open the shared color picker in a popover under their button, each
 * with its "none" choice; Text starts typing on the shape. Everything else
 * is in the shape's settings panel (`../objects-panel.ts`).
 *
 * Not for a picture or a chart (their settings panel is the place), a shape
 * whose editing is locked, a hidden one, or a protected file. On a phone
 * held upright, where the settings do not open by themselves, the bar is
 * there for every picked object, with Settings last (design system D-56).
 * The object layer leaves it out while a shape is moved or its text typed.
 * Each change is one undoable step through `Commands.updateObjects`.
 */
import { PaintBucket, PenLine, Settings2, Type, type IconNode } from 'lucide';
import { t } from '../../app/i18n';
import { isPhonePortrait } from '../../app/phone-layout';
import type { Tab } from '../../app/state';
import { isWorkbook } from '../../core/editor-document';
import { isLineKind, objectDefaults, type SheetObject } from '../../core/workbook/sheet-objects';
import { openFormPopover } from '../anchored-popover';
import { buildColorPicker } from '../color-picker';
import { el } from '../dom';
import { createIcon } from '../icon';
import type { ObjectBox } from '../sheet-object-view';
import type { GridCore } from './core';
import { INLINE_TEXT_KINDS } from './object-text-editor';

/** Gap (px) between the shape's box and the bar under it. */
const BAR_GAP = 8;

export function objectBar(
  core: GridCore,
  tab: Tab,
  o: SheetObject,
  box: ObjectBox,
  editText: () => void,
): HTMLElement | null {
  const settings = isPhonePortrait();
  const paints = o.kind !== 'image' && o.kind !== 'chart' && !o.lockEdit && !tab.readOnly;
  if (o.hidden || (!paints && !settings)) {
    return null;
  }
  // Applied to the object as it is when the color is picked, not as drawn.
  const update = (patch: Partial<SheetObject>): void => {
    const now = isWorkbook(tab.doc) ? tab.doc.objects.find((x) => x.id === o.id) : undefined;
    if (now) {
      core.commands.updateObjects(tab, [{ ...now, ...patch }], 'history.editObject');
    }
  };
  const bar = el('div', {
    className: 'sheet-object-bar',
    attrs: { role: 'toolbar', 'aria-label': t('objectBar.label') },
  });
  bar.style.left = `${box.x}px`;
  bar.style.top = `${box.y + box.h + BAR_GAP}px`;
  // A press or key here is the bar's: not a drag of the shape, a cell selection or a cell edit.
  for (const type of ['pointerdown', 'mousedown', 'dblclick', 'contextmenu', 'keydown']) {
    bar.addEventListener(type, (event) => event.stopPropagation());
  }
  const button = (icon: IconNode, label: string, onClick: (button: HTMLElement) => void): HTMLElement => {
    const node = el('button', {
      className: 'sheet-object-bar-button',
      attrs: { type: 'button', title: label, 'aria-label': label },
    });
    node.append(createIcon(icon, 'sheet-object-bar-icon', 16));
    node.addEventListener('click', () => onClick(node));
    return node;
  };
  const defaults = objectDefaults(o.kind);
  const paint = (key: 'fill' | 'stroke', icon: IconNode): HTMLElement => {
    const label = t(`panel.objects.${key}`);
    return button(icon, label, (anchor) => {
      const current = o[key] ?? defaults[key];
      void openFormPopover<string>({
        placement: { kind: 'below', rect: anchor.getBoundingClientRect(), anchor },
        title: label,
        className: 'color-popover',
        build: (body, _buttons, done) => {
          body.append(
            buildColorPicker({
              current: current === 'none' ? null : current,
              noneLabel: t(`panel.objects.${key}.none`),
              onPick: (color) => done(color ?? 'none'),
            }),
          );
        },
      }).then((color) => {
        if (color !== null) {
          update({ [key]: color });
        }
      });
    });
  };
  if (paints && !isLineKind(o.kind)) {
    bar.append(paint('fill', PaintBucket));
  }
  if (paints) {
    bar.append(paint('stroke', PenLine));
  }
  if (paints && INLINE_TEXT_KINDS.has(o.kind)) {
    bar.append(button(Type, t('objectBar.text'), editText));
  }
  if (settings) {
    bar.append(
      button(Settings2, t('objectBar.settings'), () => core.commands.panelActions?.openObjects(true, true)),
    );
  }
  return bar;
}
