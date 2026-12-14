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
  Code,
  Eye,
  FileCode,
  FileText,
  Italic,
  List,
  Maximize,
  Settings2,
  Underline,
  WandSparkles,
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
  'markdown.formatted': FileText,
  'markdown.source': FileCode,
  'markdown.bulletList': List,
  'markdown.code': Code,
  'source.autoFormat': WandSparkles,
  'view.preview': Eye,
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
  /** The buttons made so far, by command (and whether named), reused by every render. */
  private readonly buttonCache = new Map<string, HTMLButtonElement>();
  private readonly dividers: HTMLElement[] = [];
  private readonly spacer = el('span', { className: 'app-toolbar-spacer' });
  private readonly sceneText = el('span', { className: 'app-toolbar-scene-text' });
  private readonly sceneBox = el('span', { className: 'app-toolbar-scene' }, [this.sceneText]);
  private readonly customizeLabel = el('span', { className: 'app-toolbar-customize-label' });
  private readonly customize = this.createCustomizeButton();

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

  /**
   * Bring the buttons up to date: after a setting, locale, document or
   * selection change. A button that stays keeps its element (only its state
   * changes), so a popover anchored under it stays put and typing does not
   * rebuild the bar; the buttons are put in place again only when the set
   * or order changes.
   */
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
    let dividers = 0;
    for (const command of chosenToolbarCommands(this.available, scene)) {
      // A thin divider wherever the next command comes from another menu.
      if (lastMenu !== null && command.menuKey !== lastMenu) {
        nodes.push(this.divider(dividers++));
      }
      lastMenu = command.menuKey;
      nodes.push(this.button(command, isNamedToolbarItem(scene, command.id)));
    }
    nodes.push(this.spacer, this.sceneNote(scene), this.customizeButton());
    const current = this.element.children;
    if (nodes.length !== current.length || nodes.some((node, i) => node !== current[i])) {
      this.element.replaceChildren(...nodes);
      const buttons = this.buttons();
      buttons.forEach((button, i) => (button.tabIndex = i === 0 ? 0 : -1));
    }
    dropDetachedTooltip();
  }

  /** The `index`th divider, kept from one render to the next. */
  private divider(index: number): HTMLElement {
    this.dividers[index] ??= el('span', {
      className: 'app-toolbar-divider',
      attrs: { 'aria-hidden': 'true' },
    });
    return this.dividers[index];
  }

  /** One command's button, kept from one render to the next; a `named` one shows its name beside the icon (D-52). */
  private button(command: ToolbarCommand, named: boolean): HTMLButtonElement {
    const key = `${command.id}${named ? ' named' : ''}`;
    let button = this.buttonCache.get(key);
    if (!button) {
      button = this.createButton(command, named);
      this.buttonCache.set(key, button);
    }
    const label = toolbarLabel(command.item);
    const shortcut = shortcutLabel(command.item.shortcut);
    const enabled = this.commands.isEnabled(command.id);
    const reason = enabled ? null : this.commands.disabledReason(command.id);
    // The app's quick tooltip (tooltip.ts) rather than a slow `title`; a
    // disabled command says why on its second line, and to screen readers.
    const tooltip = [shortcut ? `${label} (${shortcut})` : label, reason].filter(Boolean).join('\n');
    button.setAttribute('data-tooltip', tooltip);
    button.setAttribute('aria-label', label);
    if (reason) {
      button.setAttribute('aria-description', reason);
    } else {
      button.removeAttribute('aria-description');
    }
    const name = button.querySelector('.app-toolbar-name');
    if (name) {
      // The menu's "…" (more to choose) is left off the button's own name.
      name.textContent = label.replace(/(…|\.\.\.)$/, '');
    }
    // aria-disabled rather than disabled, so the reason stays reachable.
    button.setAttribute('aria-disabled', String(!enabled));
    if (command.item.checked) {
      button.setAttribute('aria-pressed', String(command.item.checked()));
    }
    return button;
  }

  private createButton(command: ToolbarCommand, named: boolean): HTMLButtonElement {
    const button = el('button', {
      className: 'app-toolbar-button',
      attrs: { type: 'button', 'data-command': command.id },
    }) as HTMLButtonElement;
    button.append(createIcon(command.icon, 'app-toolbar-icon', 16));
    if (named) {
      button.classList.add('app-toolbar-named');
      button.append(el('span', { className: 'app-toolbar-name' }));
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
    this.sceneText.textContent = t('toolbar.sceneNote', { scene: sceneName(scene) });
    return this.sceneBox;
  }

  private customizeButton(): HTMLButtonElement {
    const name = t('toolbar.rearrange');
    this.customizeLabel.textContent = name;
    // At phone width the button is an icon only, as the named buttons are:
    // its name stays in the tooltip and the accessible name.
    this.customize.setAttribute('aria-label', name);
    this.customize.setAttribute('data-tooltip', name);
    return this.customize;
  }

  private createCustomizeButton(): HTMLButtonElement {
    const button = el('button', {
      className: 'app-toolbar-button app-toolbar-customize',
      attrs: { type: 'button' },
    }) as HTMLButtonElement;
    button.append(createIcon(Settings2, 'app-toolbar-icon', 16), this.customizeLabel);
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
