// SPDX-License-Identifier: MIT
/**
 * The main toolbar under the menu bar: one icon button per chosen command,
 * running the same shared commands as the menus. Which commands it holds and
 * in which order is this browser's choice (View > Customize Toolbar…,
 * `app/toolbar-prefs.ts`), never the file's, and each scene (the kind of
 * document in front of the user, `app/scene.ts`) has its own; the end of the
 * bar says which. Any menu command with an icon can go on it; its label,
 * shortcut and checked state come from its menu item, so the toolbar never
 * words a command differently from the menus.
 */
import { noteInvoker } from './anchored-popover';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignVerticalJustifyStart,
  Bold,
  CaseSensitive,
  Italic,
  Maximize,
  Settings2,
  Underline,
  WrapText,
  type IconNode,
} from 'lucide';
import type { CommandId, Commands } from '../app/commands';
import { t } from '../app/i18n';
import type { DocumentScene, Scene } from '../app/scene';
import { getToolbarItems, getToolbarShown, isNamedToolbarItem } from '../app/toolbar-prefs';
import { ICON_BY_COMMAND } from './command-icons';
import { el } from './dom';
import { createIcon } from './icon';
import { shortcutLabel, type MenuDef, type MenuItemDef } from './menu-bar/menus';
import { dropDetachedTooltip, hideTooltip, installTooltips } from './tooltip';

/**
 * Icons for commands the menus show with a check mark instead of an icon,
 * so they can go on the toolbar too.
 */
const CHECKABLE_ICONS: Partial<Record<CommandId, IconNode>> = {
  'format.bold': Bold,
  'format.italic': Italic,
  'format.underline': Underline,
  'format.alignLeft': AlignLeft,
  'format.alignCenter': AlignCenter,
  'format.alignRight': AlignRight,
  'format.alignTop': AlignVerticalJustifyStart,
  'format.alignMiddle': AlignVerticalJustifyCenter,
  'format.alignBottom': AlignVerticalJustifyEnd,
  'view.wrap': WrapText,
  'view.fullscreen': Maximize,
  'view.proportionalFont': CaseSensitive,
};

/** A command the toolbar can hold. */
export interface ToolbarCommand {
  id: CommandId;
  icon: IconNode;
  /** The menu it is found in (its i18n key), for grouping. */
  menuKey: string;
  item: MenuItemDef;
}

/** The label a menu item shows now. */
export function toolbarLabel(item: MenuItemDef): string {
  const key = typeof item.labelKey === 'function' ? item.labelKey() : item.labelKey;
  return key.includes('.') ? t(key) : key;
}

/** Every command the toolbar can hold, in menu order (the first menu item for each). */
export function toolbarCommands(menus: readonly MenuDef[]): ToolbarCommand[] {
  const found = new Map<CommandId, ToolbarCommand>();
  const walk = (items: ReadonlyArray<MenuItemDef | 'separator'>, menuKey: string): void => {
    for (const item of items) {
      if (item === 'separator') {
        continue;
      }
      if (item.submenu) {
        walk(item.submenu, menuKey);
      }
      const icon = item.command && (ICON_BY_COMMAND[item.command] ?? CHECKABLE_ICONS[item.command]);
      if (item.command && icon && !item.heading && !found.has(item.command)) {
        found.set(item.command, { id: item.command, icon, menuKey, item });
      }
    }
  };
  for (const menu of menus) {
    walk(menu.items, menu.labelKey);
  }
  return [...found.values()];
}

/** `scene`'s toolbar commands as stored, skipping any this build does not offer. */
export function chosenToolbarCommands(
  available: readonly ToolbarCommand[],
  scene: DocumentScene,
): ToolbarCommand[] {
  const byId = new Map(available.map((command) => [command.id as string, command]));
  return getToolbarItems(scene).flatMap((id) => byId.get(id) ?? []);
}

/** The kind of document a scene's toolbar is for, as the toolbar and its settings name it. */
export function sceneName(scene: DocumentScene): string {
  return t(`toolbar.scene.${scene}`);
}

export class AppToolbar {
  readonly element: HTMLElement;
  /** Every command the toolbar can hold. */
  readonly available: ToolbarCommand[];

  constructor(
    private readonly commands: Commands,
    menus: readonly MenuDef[],
    /** The scene the active document is in (the toolbar shows that scene's commands). */
    readonly scene: () => Scene,
  ) {
    this.available = toolbarCommands(menus);
    this.element = el('div', { className: 'app-toolbar', attrs: { role: 'toolbar' } });
    this.element.addEventListener('keydown', (event) => this.keyDown(event));
    installTooltips(this.element);
    this.render();
  }

  /** Rebuild the buttons: after a setting, locale, document or selection change. */
  render(): void {
    const scene = this.scene();
    this.element.hidden = !getToolbarShown() || scene === 'home';
    this.element.setAttribute('aria-label', t('toolbar.label'));
    if (scene === 'home' || this.element.hidden) {
      this.element.replaceChildren();
      hideTooltip();
      return;
    }
    this.element.dataset.scene = scene;
    const nodes: HTMLElement[] = [];
    let lastMenu: string | null = null;
    for (const command of chosenToolbarCommands(this.available, scene)) {
      // A thin divider wherever the next command comes from another menu.
      if (lastMenu !== null && command.menuKey !== lastMenu) {
        nodes.push(el('span', { className: 'app-toolbar-divider', attrs: { 'aria-hidden': 'true' } }));
      }
      lastMenu = command.menuKey;
      nodes.push(this.button(command, isNamedToolbarItem(scene, command.id)));
    }
    nodes.push(
      el('span', { className: 'app-toolbar-spacer' }),
      this.sceneNote(scene),
      this.customizeButton(),
    );
    this.element.replaceChildren(...nodes);
    const buttons = this.buttons();
    buttons.forEach((button, i) => (button.tabIndex = i === 0 ? 0 : -1));
    dropDetachedTooltip();
  }

  /** One command's button; a `named` one shows its name beside the icon (D-52). */
  private button(command: ToolbarCommand, named: boolean): HTMLButtonElement {
    const label = toolbarLabel(command.item);
    const shortcut = shortcutLabel(command.item.shortcut);
    const enabled = this.commands.isEnabled(command.id);
    const reason = enabled ? null : this.commands.disabledReason(command.id);
    // The app's quick tooltip (tooltip.ts) rather than a slow `title`; a
    // disabled command says why on its second line, and to screen readers.
    const tooltip = [shortcut ? `${label} (${shortcut})` : label, reason].filter(Boolean).join('\n');
    const button = el('button', {
      className: 'app-toolbar-button',
      attrs: { type: 'button', 'data-tooltip': tooltip, 'aria-label': label, 'data-command': command.id },
    }) as HTMLButtonElement;
    if (reason) {
      button.setAttribute('aria-description', reason);
    }
    button.append(createIcon(command.icon, 'app-toolbar-icon', 16));
    if (named) {
      // The menu's "…" (more to choose) is left off the button's own name.
      button.classList.add('app-toolbar-named');
      button.append(el('span', { className: 'app-toolbar-name', text: label.replace(/(…|\.\.\.)$/, '') }));
    }
    // aria-disabled rather than disabled, so the reason stays reachable.
    button.setAttribute('aria-disabled', String(!enabled));
    if (command.item.checked) {
      button.setAttribute('aria-pressed', String(command.item.checked()));
    }
    this.keepFocus(button);
    button.addEventListener('click', () => {
      if (this.commands.isEnabled(command.id)) {
        // A color or border picker this starts opens under the button.
        noteInvoker({ kind: 'below', rect: button.getBoundingClientRect(), anchor: button });
        void this.commands.run(command.id);
      }
    });
    return button;
  }

  /**
   * Which kind of document this arrangement is for. It is the first thing to
   * go when the bar runs out of room: its text then wraps onto a second line
   * the bar does not show (app-toolbar.css), and the buttons keep their place.
   */
  private sceneNote(scene: DocumentScene): HTMLElement {
    return el('span', { className: 'app-toolbar-scene' }, [
      el('span', {
        className: 'app-toolbar-scene-text',
        text: t('toolbar.sceneNote', { scene: sceneName(scene) }),
      }),
    ]);
  }

  private customizeButton(): HTMLButtonElement {
    const label = t('toolbar.rearrange');
    const button = el('button', {
      className: 'app-toolbar-button app-toolbar-customize',
      attrs: { type: 'button' },
    }) as HTMLButtonElement;
    button.append(
      createIcon(Settings2, 'app-toolbar-icon', 16),
      el('span', { className: 'app-toolbar-customize-label', text: label }),
    );
    button.addEventListener('click', () => void this.commands.run('view.customizeToolbar'));
    return button;
  }

  /** A pointer press leaves focus where it was (the grid), like a menu does. */
  private keepFocus(button: HTMLButtonElement): void {
    button.addEventListener('mousedown', (event) => event.preventDefault());
  }

  private buttons(): HTMLButtonElement[] {
    return [...this.element.querySelectorAll<HTMLButtonElement>('.app-toolbar-button')];
  }

  /** Left/Right/Home/End move between the buttons (one tab stop for the whole toolbar). */
  private keyDown(event: KeyboardEvent): void {
    const buttons = this.buttons();
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (current < 0) {
      return;
    }
    const next =
      event.key === 'ArrowRight'
        ? (current + 1) % buttons.length
        : event.key === 'ArrowLeft'
          ? (current - 1 + buttons.length) % buttons.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? buttons.length - 1
              : -1;
    if (next < 0) {
      return;
    }
    event.preventDefault();
    buttons[current].tabIndex = -1;
    buttons[next].tabIndex = 0;
    buttons[next].focus();
  }
}
