// SPDX-License-Identifier: MIT
import { Cloud, GitCompare, HardDrive, Lock, X } from 'lucide';
import { closeFileShortcut } from '../app/app-window';
import type { AppState, Tab } from '../app/state';
import type { Comparison } from '../app/state/comparisons';
import type { CommandId, Commands } from '../app/commands';
import { getLocale, t } from '../app/i18n';
import { comparisonName } from './compare/words';
import { ICON_BY_COMMAND } from './command-icons';
import { ContextMenu, type ContextMenuEntry } from './context-menu';
import { el, clearChildren } from './dom';
import { createIcon } from './icon';
import { scrollSidewaysByWheel } from './strip-wheel';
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

/** What stands before the name of a file that no file is known to hold as it is now, and what it says. */
function saveMark({ doc, isUnconfirmed }: Tab): { text: string; className: string; says: string } | null {
  if (doc.isDirty) {
    return { text: '● ', className: 'dirty-mark', says: 'tab.dirty' };
  }
  return isUnconfirmed ? { text: '○ ', className: 'unconfirmed-mark', says: 'tab.unconfirmed' } : null;
}

/**
 * Tab strip for open files with a lock on a protected one, a mark on one with
 * unsaved changes (●) or only downloaded (○, `Tab.isUnconfirmed`),
 * close buttons, drag-and-drop reordering (with a drop-position indicator), and a context
 * menu for keyboard/menu-driven movement. Reordering only changes the strip
 * order: each tab keeps its document, dirty state, selection, undo history,
 * file handle, and mode untouched, and the active tab stays active. Tab
 * order lives only in this session; it is never persisted. The tabs of
 * comparisons stand after the files' and stay in the order they were opened.
 */
export class TabBar {
  readonly element: HTMLElement;
  /** Announces drag-reorder results to assistive technologies. */
  private readonly liveRegion: HTMLElement;
  private dragId: string | null = null;
  private contextMenu: ContextMenu | null = null;
  /** The file or comparison whose tab was last brought into view. */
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
    scrollSidewaysByWheel(this.element);
    this.render();
  }

  /** All that the tabs show of the files. */
  private signature(): string {
    const { tabs, activeTabId } = this.state;
    const files = tabs.map((tab) => [tab.id, tab.name, Boolean(tab.drive), tab.readOnly, saveMark(tab)]);
    const { list, active } = this.state.comparisons;
    const compared = list.map((comparison) => [comparison.id, comparisonName(comparison)]);
    return JSON.stringify([getLocale(), activeTabId, files, active?.id, compared]);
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
    for (const comparison of this.state.comparisons.list) {
      this.element.append(this.buildComparisonTab(comparison));
    }
    this.element.scrollLeft = scrolled;
    const front = this.state.activeTabId ?? this.state.comparisons.active?.id ?? null;
    if (front !== this.shownTabId) {
      this.shownTabId = front;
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
    const mark = saveMark(tab);
    const sourceLabel = t(tab.drive ? 'tab.source.drive' : 'tab.source.local');
    const titleParts = [tab.name, sourceLabel];
    if (tab.readOnly) {
      titleParts.push(t('tab.protected'));
    }
    if (mark) {
      titleParts.push(t(mark.says));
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
          className: mark?.className ?? 'dirty-mark',
          text: mark?.text ?? '',
          attrs: mark ? { 'aria-label': t(mark.says) } : { 'aria-hidden': 'true' },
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

  /** The tab of a comparison, after the files: it has a name and a close button, and nothing to save or move. */
  private buildComparisonTab(comparison: Comparison): HTMLElement {
    const { comparisons } = this.state;
    const active = comparisons.active?.id === comparison.id;
    const name = comparisonName(comparison);
    const tabEl = el(
      'div',
      {
        className: 'tab',
        attrs: {
          role: 'tab',
          'data-tab-id': comparison.id,
          tabindex: active ? '0' : '-1',
          'aria-selected': active ? 'true' : 'false',
          ...tooltipAttrs(`${name} — ${t('tab.comparison')}`),
        },
      },
      [
        el('span', { className: 'tab-source', attrs: { 'aria-label': t('tab.comparison') } }, [
          createIcon(GitCompare, 'tab-source-icon', 14),
        ]),
        el('span', { className: 'tab-label', text: name }),
      ],
    );
    const close = iconButton({
      label: `${t('tab.closeComparison')}: ${name}`,
      icon: X,
      small: true,
      className: 'tab-close',
    });
    close.addEventListener('click', (event) => {
      event.stopPropagation();
      comparisons.close(comparison.id);
    });
    tabEl.append(close);
    tabEl.addEventListener('click', () => comparisons.activate(comparison.id));
    tabEl.addEventListener('keydown', (event) => this.onKeyDown(event, comparison.id));
    return tabEl;
  }

  /** Bring a file or a comparison to the front. */
  private activate(id: string): void {
    if (this.state.tabIndex(id) >= 0) this.state.activateTab(id);
    else this.state.comparisons.activate(id);
  }

  /**
   * Roving-tabindex keyboard model: arrows move between document tabs (and
   * activate), Home/End jump to the ends, and Alt+arrows reorder — a
   * complete pointer-free equivalent of the drag-and-drop above. Mirrors
   * `SheetBar.onKeyDown` so the two adjacent tablists behave the same way.
   */
  private onKeyDown(event: KeyboardEvent, id: string): void {
    const ids = [...this.state.tabs, ...this.state.comparisons.list].map((tab) => tab.id);
    const index = ids.indexOf(id);
    const last = ids.length - 1;
    const go = (target: number): void => {
      event.preventDefault();
      const next = ids[Math.max(0, Math.min(last, target))];
      if (next) {
        this.activate(next);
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
        this.activate(id);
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
    // Only while there is one: a file that was saved is not kept, and a greyed item could not say why.
    if (this.commands.isEnabled('file.reopenClosed')) {
      entries.push(entry({ command: 'file.reopenClosed', labelKey: 'menu.file.reopenClosed' }));
    }
    this.contextMenu = ContextMenu.open(entries, x, y, { onClose: () => (this.contextMenu = null) });
  }

  private closeContextMenu(): void {
    this.contextMenu?.close();
    this.contextMenu = null;
  }
}
