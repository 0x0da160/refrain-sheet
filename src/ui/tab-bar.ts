// SPDX-License-Identifier: MIT
import { Cloud, HardDrive, Lock, X } from 'lucide';
import { closeFileShortcut } from '../app/app-window';
import type { AppState, Tab } from '../app/state';
import type { CommandId, Commands } from '../app/commands';
import { getLocale, t } from '../app/i18n';
import { ICON_BY_COMMAND } from './command-icons';
import { ContextMenu, type ContextMenuEntry } from './context-menu';
import { el, clearChildren } from './dom';
import { createIcon } from './icon';
import { setDraggedTabId } from './tab-drag';
import { iconButton } from './components/button';
import { tooltipAttrs } from './tooltip';

interface TabMenuItem {
  command: CommandId;
  labelKey: string;
  shortcut?: string;
}

/** Saving the file a tab holds, first in its context menu (shared with the File menu). */
const TAB_SAVE_ITEMS: TabMenuItem[] = [
  { command: 'file.save', labelKey: 'menu.file.save', shortcut: 'Ctrl+S' },
  { command: 'file.saveOptions', labelKey: 'menu.file.saveOptions', shortcut: 'Ctrl+Shift+S' },
];

/** Context-menu actions for a tab (all shared with the View menu commands). */
const TAB_MENU_ITEMS: TabMenuItem[] = [
  { command: 'tab.moveFirst', labelKey: 'menu.view.moveTabFirst' },
  { command: 'tab.moveLeft', labelKey: 'menu.view.moveTabLeft' },
  { command: 'tab.moveRight', labelKey: 'menu.view.moveTabRight' },
  { command: 'tab.moveLast', labelKey: 'menu.view.moveTabLast' },
];

/** How far the strip moves for one line of a wheel that counts in lines (Firefox): a notch is three. */
const WHEEL_LINE_PX = 32;

/**
 * Tab strip for open files with protection (lock) and dirty (●) indicators,
 * close buttons, drag-and-drop reordering (with a drop-position indicator), and a context
 * menu for keyboard/menu-driven movement. Reordering only changes the strip
 * order: each tab keeps its document, dirty state, selection, undo history,
 * file handle, and mode untouched, and the active tab stays active. Tab
 * order lives only in this session; it is never persisted.
 */
export class TabBar {
  readonly element: HTMLElement;
  /** Announces drag-reorder results to assistive technologies. */
  private readonly liveRegion: HTMLElement;
  private dragId: string | null = null;
  private contextMenu: ContextMenu | null = null;
  /** The file whose tab was last brought into view. */
  private shownTabId: string | null = null;
  /** What the tabs on screen say, as {@link signature} has it. */
  private shown: string | null = null;

  constructor(
    private readonly state: AppState,
    private readonly commands: Commands,
  ) {
    this.element = el('div', { className: 'tab-bar', attrs: { role: 'tablist' } });
    this.liveRegion = el('span', {
      className: 'visually-hidden',
      attrs: { 'aria-live': 'polite', role: 'status' },
    });
    this.element.append(this.liveRegion);
    this.element.addEventListener('dragend', () => this.clearDragState());
    this.element.addEventListener('wheel', (event) => this.onWheel(event), { passive: false });
    this.render();
  }

  /**
   * An ordinary mouse wheel moves the strip sideways when there are more tabs
   * than it holds: it shows no scroll bar (src/styles/tab-bar.css). A trackpad
   * or a tilting wheel already scrolls sideways by itself, and Ctrl+wheel zooms.
   */
  private onWheel(event: WheelEvent): void {
    const { scrollWidth, clientWidth } = this.element;
    if (event.ctrlKey || event.metaKey || scrollWidth <= clientWidth) {
      return;
    }
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) {
      return;
    }
    event.preventDefault();
    const step =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? WHEEL_LINE_PX
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? clientWidth
          : 1;
    this.element.scrollLeft += event.deltaY * step;
  }

  /** All that the tabs show of the files. */
  private signature(): string {
    const { tabs, activeTabId } = this.state;
    const files = tabs.map((tab) => [tab.id, tab.name, Boolean(tab.drive), tab.readOnly, tab.doc.isDirty]);
    return JSON.stringify([getLocale(), activeTabId, files]);
  }

  render(): void {
    this.closeContextMenu();
    // Most edits change nothing here.
    const signature = this.signature();
    if (this.shown === signature) {
      return;
    }
    this.shown = signature;
    // Emptying the strip resets its scroll position.
    const scrolled = this.element.scrollLeft;
    clearChildren(this.element);
    this.element.append(this.liveRegion);
    this.element.setAttribute('aria-label', t('tabs.label'));
    for (const tab of this.state.tabs) {
      this.element.append(this.buildTab(tab));
    }
    this.element.scrollLeft = scrolled;
    if (this.state.activeTabId !== this.shownTabId) {
      this.shownTabId = this.state.activeTabId;
      this.scrollActiveIntoView();
    }
  }

  /**
   * Bring the tab of the file in front into view when there are more tabs than
   * the strip holds. Only when another file comes to the front, so the strip
   * stays where someone scrolled it while they type.
   */
  private scrollActiveIntoView(): void {
    // Optional because scrollIntoView is not implemented in every environment.
    this.element
      .querySelector<HTMLElement>('.tab[aria-selected="true"]')
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  private buildTab(tab: Tab): HTMLElement {
    const active = tab.id === this.state.activeTabId;
    const dirty = tab.doc.isDirty;
    const sourceLabel = t(tab.drive ? 'tab.source.drive' : 'tab.source.local');
    const titleParts = [tab.name, sourceLabel];
    if (tab.readOnly) {
      titleParts.push(t('tab.protected'));
    }
    if (dirty) {
      titleParts.push(t('tab.dirty'));
    }
    const tabEl = el(
      'div',
      {
        className: 'tab',
        attrs: {
          role: 'tab',
          draggable: 'true',
          'data-tab-id': tab.id,
          tabindex: active ? '0' : '-1',
          'aria-selected': active ? 'true' : 'false',
          ...tooltipAttrs(titleParts.join(' — ')),
        },
      },
      [
        el('span', { className: 'tab-source', attrs: { 'aria-label': sourceLabel } }, [
          createIcon(tab.drive ? Cloud : HardDrive, 'tab-source-icon', 14),
        ]),
        ...(tab.readOnly
          ? [
              el('span', { className: 'tab-lock', attrs: { 'aria-label': t('tab.protected') } }, [
                createIcon(Lock, 'tab-lock-icon', 12),
              ]),
            ]
          : []),
        el('span', {
          className: 'dirty-mark',
          text: dirty ? '● ' : '',
          attrs: dirty ? { 'aria-label': t('tab.dirty') } : { 'aria-hidden': 'true' },
        }),
        el('span', { className: 'tab-label', text: tab.name }),
      ],
    );
    const close = iconButton({
      label: `${t('tab.close')}: ${tab.name}`,
      icon: X,
      small: true,
      className: 'tab-close',
    });
    close.addEventListener('click', (event) => {
      event.stopPropagation();
      this.state.activateTab(tab.id);
      const target = this.state.activeTab;
      if (target) {
        void this.commands.closeTab(target);
      }
    });
    tabEl.append(close);
    tabEl.addEventListener('click', () => this.state.activateTab(tab.id));
    tabEl.addEventListener('keydown', (event) => this.onKeyDown(event, tab.id));

    // ----- Drag-and-drop reordering -----
    tabEl.addEventListener('dragstart', (event) => {
      this.dragId = tab.id;
      // The worksheet strip may take this tab as a sheet (a copy), as well as
      // this strip reordering it (a move).
      setDraggedTabId(tab.id);
      tabEl.classList.add('dragging');
      // dataTransfer may be absent in test environments; the drag still works
      // through the tracked dragId.
      event.dataTransfer?.setData('text/plain', tab.name);
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'copyMove';
      }
    });
    tabEl.addEventListener('dragover', (event) => {
      if (!this.dragId || this.dragId === tab.id) {
        return;
      }
      event.preventDefault();
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = 'move';
      }
      // Indicate the drop position: before or after this tab, split at its
      // horizontal midpoint.
      const before = this.dropsBefore(event, tabEl);
      tabEl.classList.toggle('drop-before', before);
      tabEl.classList.toggle('drop-after', !before);
    });
    tabEl.addEventListener('dragleave', () => {
      tabEl.classList.remove('drop-before', 'drop-after');
    });
    tabEl.addEventListener('drop', (event) => {
      if (!this.dragId || this.dragId === tab.id) {
        return;
      }
      event.preventDefault();
      const dragged = this.dragId;
      const before = this.dropsBefore(event, tabEl);
      this.clearDragState();
      // Deferred a tick: `moveNextTo` triggers a `tabs` state event, which
      // rebuilds this whole strip (`render()`'s `clearChildren`) and detaches
      // the very node the browser registered as this drag's source. Doing
      // that synchronously, while the native drag-and-drop session is still
      // live, leaves the browser holding a drag it can never finish tearing
      // down (its `dragend` never reaches a detached node) — observed as the
      // pointer becoming unresponsive until Escape is pressed. Applying the
      // move after the current task lets the browser finish its own
      // drop/dragend handling first.
      queueMicrotask(() => this.moveNextTo(dragged, tab.id, before));
    });
    tabEl.addEventListener('dragend', () => this.clearDragState());

    // ----- Context menu: save, move commands + close -----
    tabEl.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      // Save and the move commands act on the active tab, so activate this one first.
      this.state.activateTab(tab.id);
      this.openContextMenu(event.clientX, event.clientY);
    });
    return tabEl;
  }

  /**
   * Roving-tabindex keyboard model: arrows move between document tabs (and
   * activate), Home/End jump to the ends, and Alt+arrows reorder — a
   * complete pointer-free equivalent of the drag-and-drop above. Mirrors
   * `SheetBar.onKeyDown` so the two adjacent tablists behave the same way.
   */
  private onKeyDown(event: KeyboardEvent, id: string): void {
    const index = this.state.tabIndex(id);
    const last = this.state.tabs.length - 1;
    const go = (target: number): void => {
      event.preventDefault();
      const next = this.state.tabs[Math.max(0, Math.min(last, target))];
      if (next) {
        this.state.activateTab(next.id);
        this.focusActive();
      }
    };
    if (event.altKey) {
      // Alt + arrow / Home / End reorders without a pointer.
      const command: CommandId | null =
        event.key === 'ArrowLeft'
          ? 'tab.moveLeft'
          : event.key === 'ArrowRight'
            ? 'tab.moveRight'
            : event.key === 'Home'
              ? 'tab.moveFirst'
              : event.key === 'End'
                ? 'tab.moveLast'
                : null;
      if (command) {
        event.preventDefault();
        void this.commands.run(command).then(() => this.focusActive());
      }
      return;
    }
    switch (event.key) {
      case 'ArrowLeft':
        go(index - 1);
        return;
      case 'ArrowRight':
        go(index + 1);
        return;
      case 'Home':
        go(0);
        return;
      case 'End':
        go(last);
        return;
      case 'Enter':
      case ' ':
        event.preventDefault();
        this.state.activateTab(id);
        return;
      default:
        return;
    }
  }

  /** Return keyboard focus to the active document tab after an action. */
  focusActive(): void {
    this.element.querySelector<HTMLElement>('.tab[aria-selected="true"]')?.focus();
  }

  /** True when the pointer sits in the left half of the target tab. */
  private dropsBefore(event: MouseEvent, tabEl: HTMLElement): boolean {
    const rect = tabEl.getBoundingClientRect();
    return rect.width > 0 ? event.clientX < rect.left + rect.width / 2 : false;
  }

  /** Move `draggedId` immediately before/after `targetId` and announce it. */
  private moveNextTo(draggedId: string, targetId: string, before: boolean): void {
    const from = this.state.tabIndex(draggedId);
    const targetIndex = this.state.tabIndex(targetId);
    if (from < 0 || targetIndex < 0) {
      return;
    }
    let to = targetIndex + (before ? 0 : 1);
    if (from < to) {
      to -= 1; // account for the removal of the dragged tab
    }
    const tab = this.state.tabs[from];
    if (this.state.moveTab(draggedId, to)) {
      this.liveRegion.textContent = t('notify.tabMoved', {
        name: tab.name,
        pos: this.state.tabIndex(draggedId) + 1,
        total: this.state.tabs.length,
      });
    }
  }

  private clearDragState(): void {
    this.dragId = null;
    setDraggedTabId(null);
    for (const tabEl of this.element.querySelectorAll('.tab')) {
      tabEl.classList.remove('dragging', 'drop-before', 'drop-after');
    }
  }

  private openContextMenu(x: number, y: number): void {
    this.closeContextMenu();
    const entry = (item: TabMenuItem): ContextMenuEntry => ({
      label: t(item.labelKey),
      icon: ICON_BY_COMMAND[item.command],
      shortcut: item.shortcut,
      disabled: !this.commands.isEnabled(item.command),
      onSelect: () => void this.commands.run(item.command),
    });
    const entries: ContextMenuEntry[] = [
      ...TAB_SAVE_ITEMS.map(entry),
      'separator',
      ...TAB_MENU_ITEMS.map(entry),
    ];
    entries.push('separator', {
      label: t('tab.close'),
      icon: ICON_BY_COMMAND['file.closeTab'],
      shortcut: closeFileShortcut(),
      onSelect: () => void this.commands.run('file.closeTab'),
    });
    this.contextMenu = ContextMenu.open(entries, x, y, { onClose: () => (this.contextMenu = null) });
  }

  private closeContextMenu(): void {
    this.contextMenu?.close();
    this.contextMenu = null;
  }
}
