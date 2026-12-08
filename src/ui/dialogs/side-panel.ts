// SPDX-License-Identifier: MIT
/**
 * Dockable side panels: the non-modal surface Filter, Sort, Format and the
 * other live-apply dialogs open in. One shared dock position and size
 * (remembered for the session) and an accordion when several panels stack
 * on the same side; the application content reserves the docked edge so a
 * panel never covers the grid.
 */
import { Maximize2, PanelBottom, PanelLeft, PanelRight, PanelTop, X, type IconNode } from 'lucide';
import { isPhonePortrait } from '../../app/phone-layout';
import { ContextMenu, type ContextMenuEntry } from '../context-menu';
import { clearChildren, el, focusWithoutKeyboard } from '../dom';
import { makeEdgeResizable, type EdgeResizeAxis } from '../drag-resize';
import { createIcon } from '../icon';
import { visualViewportRect } from '../popup';
import { updateShellLayout } from '../shell/tab-row-fit';
import { t } from '../../app/i18n';

export type SidePanelPosition = 'top' | 'right' | 'bottom' | 'left';

const SIDE_PANEL_POSITIONS: readonly SidePanelPosition[] = ['left', 'top', 'bottom', 'right'];
const SIDE_PANEL_POSITION_ICON: Record<SidePanelPosition, typeof PanelTop> = {
  top: PanelTop,
  right: PanelRight,
  bottom: PanelBottom,
  left: PanelLeft,
};
const DEFAULT_SIDE_PANEL_SIZE = 380;
const MIN_SIDE_PANEL_SIZE = 240;
const SIDE_PANEL_VIEWPORT_MARGIN = 160;

/**
 * Remembered across calls (but not across page loads) so opening the Filter
 * dialog, then Sort, then Borders all reuse whichever dock side/size the user
 * last chose, instead of resetting every time (#393). `sidePanelPosition`
 * only takes effect once the user has explicitly picked a side via the
 * header switcher (`sidePanelPositionExplicit`); until then, the effective
 * position is computed live from the viewport by
 * {@link effectiveSidePanelPosition} so a smartphone held in portrait
 * defaults to a bottom dock instead of the desktop-oriented right dock
 * (#459).
 */
let sidePanelPosition: SidePanelPosition = 'right';
let sidePanelPositionExplicit = false;
let sidePanelSize = DEFAULT_SIDE_PANEL_SIZE;
/** Whether the last-opened side panel was left maximized; shared the same
 * way `sidePanelPosition`/`sidePanelSize` are, so opening the next panel
 * (Filter, then Sort, …) keeps whichever the user last chose. */
let sidePanelMaximized = false;
/** The dock reservation (`position:size`) the shell layout was last measured with. */
let measuredReservation: string | null = null;

/**
 * Smartphone-in-portrait viewports default to a bottom dock — there's little
 * usable width for a left/right split — while every other viewport keeps the
 * pre-existing right-docked default (#459). An explicit choice still wins; on
 * a phone the dock controls are hidden, so only a choice made earlier can
 * differ, and the phone panels are full-height sheets either way (see
 * {@link currentSidePanelPlacement}).
 */
function effectiveSidePanelPosition(): SidePanelPosition {
  if (sidePanelPositionExplicit) {
    return sidePanelPosition;
  }
  return isPhonePortrait() ? 'bottom' : 'right';
}

/**
 * The dock side/size any *new* dockable side panel should open at. On a phone
 * a new panel fills the space between the chrome, so the one just opened reads
 * as a sheet; the panels already open collapse to their title bars (the stack).
 */
export function currentSidePanelPlacement(): { position: SidePanelPosition; size: number } {
  const position = effectiveSidePanelPosition();
  const fill = isPhonePortrait() || sidePanelMaximized;
  return { position, size: fill ? sidePanelMaximizedExtent(position) : sidePanelSize };
}

function sidePanelAxis(position: SidePanelPosition): EdgeResizeAxis {
  return position === 'left' || position === 'right' ? 'horizontal' : 'vertical';
}

/** The largest a side panel is ever allowed to grow to along its docked
 * axis — the same cap the edge-resize handle enforces (`SIDE_PANEL_VIEWPORT_MARGIN`
 * left over so the sheet behind it is never fully hidden) — used by the edge
 * resize handle. */
function sidePanelMaxExtent(position: SidePanelPosition): number {
  const vp = visualViewportRect();
  return (sidePanelAxis(position) === 'horizontal' ? vp.width : vp.height) - SIDE_PANEL_VIEWPORT_MARGIN;
}

/**
 * The size a maximized side panel takes along its docked axis: all of it.
 * A left/right-docked panel spans the whole viewport width; a top/bottom
 * one fills everything between the top chrome (menu bar and book tabs) and
 * the bottom chrome (worksheet strip, status bar and the phone's action
 * bar), which it never covers.
 * Unlike {@link sidePanelMaxExtent}, no margin of sheet is left showing —
 * the restore button brings the sheet back.
 */
function sidePanelMaximizedExtent(position: SidePanelPosition): number {
  const vp = visualViewportRect();
  if (sidePanelAxis(position) === 'horizontal') {
    return vp.width;
  }
  return Math.max(MIN_SIDE_PANEL_SIZE, vp.height - topChromeInset() - bottomChromeInset());
}

/** The live height of the status bar (always visible, even in welcome mode). */
function statusBarHeight(): number {
  return document.querySelector('.status-bar')?.getBoundingClientRect().height ?? 0;
}

/** The live height of the phone's action bar below the status bar (0 where it is hidden: wider than a phone). */
function actionBarHeight(): number {
  return document.querySelector('.action-bar')?.getBoundingClientRect().height ?? 0;
}

/**
 * Where a bottom-docked panel ends: just above the bottom chrome, the
 * worksheet tab strip, the status bar and, on a phone, the action bar
 * (design system D-56), which it never covers, and the safe-area padding
 * below them (`#app`, base.css: the home indicator of a notched phone).
 */
function bottomChromeInset(): number {
  const app = document.getElementById('app');
  const padding = app ? Number.parseFloat(getComputedStyle(app).paddingBottom) || 0 : 0;
  return sheetBarHeight() + statusBarHeight() + actionBarHeight() + padding;
}

/**
 * Where a top-docked panel starts: just below the top chrome — the menu bar
 * and the book tab strip, whether stacked or sharing one row on a wide
 * window (#596) — which is exactly where `#app-content` begins. On a phone,
 * where the menu bar sits at the bottom, that is just below the tab strip.
 * 0 when no app shell is mounted (e.g. a unit test).
 */
function topChromeInset(): number {
  const content = document.getElementById('app-content');
  return content ? Math.max(0, content.getBoundingClientRect().top) : 0;
}

/** The live height of the worksheet tab strip (0 when hidden, e.g. a plain
 * CSV document, which has no worksheet strip, or the welcome screen). Also 0
 * when the strip stands as a column beside the grid (View > Sheet Tabs on
 * the Left): it then takes no height from the bottom edge. */
function sheetBarHeight(): number {
  const bar = document.querySelector<HTMLElement>('.sheet-bar');
  if (!bar || bar.hidden || getComputedStyle(bar).flexDirection === 'column') {
    return 0;
  }
  return bar.getBoundingClientRect().height;
}

/**
 * Every side panel currently shown, in the order it was opened (#598). They
 * share one dock — the same side and size — and, when more than one is open,
 * stack there as an accordion: only `expandedSidePanel` shows its body, the
 * others collapse to their title bar, and clicking (or pressing Enter/Space
 * on) a collapsed title bar expands that panel instead. A panel joins by
 * being docked (`applySidePanelPosition`) and leaves through
 * `releaseSidePanel`; the app-edge space stays reserved until the last one
 * leaves.
 */
const openSidePanels: HTMLElement[] = [];
let expandedSidePanel: HTMLElement | null = null;
/** The dock's current side and size (the size along its docked axis). */
let dockedPosition: SidePanelPosition = 'right';
let dockedSize = DEFAULT_SIDE_PANEL_SIZE;
/** Re-syncs a panel's "Panel position" button with the shared dock state. */
const headerRefreshers = new WeakMap<HTMLElement, () => void>();
let relayoutOnResize = false;

/** Drops panels removed from the page without being released (never `keep`, the one being docked or released). */
function pruneDetachedSidePanels(keep: HTMLElement): void {
  for (let i = openSidePanels.length - 1; i >= 0; i--) {
    const panel = openSidePanels[i];
    if (panel !== keep && !panel.isConnected) {
      openSidePanels.splice(i, 1);
      if (expandedSidePanel === panel) {
        expandedSidePanel = null;
      }
    }
  }
}

/** The height a collapsed panel keeps: its title bar. */
function collapsedHeight(panel: HTMLElement): number {
  const title = panel.querySelector<HTMLElement>(':scope > .side-panel-title');
  const height = title?.getBoundingClientRect().height ?? 0;
  // jsdom (and a panel not yet laid out) measures 0; fall back to the shared bar height.
  return height > 0 ? height + 2 : 34; // + the panel's 1px top and bottom border
}

/** Places one panel at the dock's edge exactly as a lone panel sits (#399/#541). */
function placeDocked(panel: HTMLElement, position: SidePanelPosition, size: number): void {
  panel.dataset.sidePanelPosition = position;
  // The two edges perpendicular to the dock side always span the full
  // viewport (e.g. left/right docked panels are always full height); the
  // edge opposite the dock side is left unset so the panel's size comes from
  // its explicit width/height below, not from being pinned on both sides.
  panel.style.top =
    position === 'left' || position === 'right' ? '0px' : position === 'top' ? `${topChromeInset()}px` : '';
  panel.style.bottom =
    position === 'left' || position === 'right'
      ? '0px'
      : position === 'bottom'
        ? `${bottomChromeInset()}px`
        : '';
  panel.style.left = position === 'top' || position === 'bottom' || position === 'left' ? '0px' : '';
  panel.style.right = position === 'top' || position === 'bottom' || position === 'right' ? '0px' : '';
  if (sidePanelAxis(position) === 'horizontal') {
    panel.style.width = `${size}px`;
    panel.style.height = '';
  } else {
    panel.style.width = '';
    panel.style.height = `${size}px`;
  }
}

/**
 * Stacks two or more open panels inside the dock: collapsed title bars plus
 * the one expanded panel filling the rest, each given an explicit `top` and
 * `height`. For a top dock the expanded panel comes last and for a bottom
 * dock first, so its resize handle sits on the dock's free edge; left/right
 * docks keep the order the panels were opened in.
 */
function stackSidePanels(position: SidePanelPosition, size: number): void {
  const expanded = expandedSidePanel ?? openSidePanels[openSidePanels.length - 1];
  const collapsed = openSidePanels.filter((p) => p !== expanded);
  const order =
    position === 'top'
      ? [...collapsed, expanded]
      : position === 'bottom'
        ? [expanded, ...collapsed]
        : openSidePanels;
  const vp = visualViewportRect();
  const bottomInset = bottomChromeInset();
  const start =
    position === 'top' ? topChromeInset() : position === 'bottom' ? vp.height - bottomInset - size : 0;
  const total = position === 'top' || position === 'bottom' ? size : vp.height;
  const collapsedTotal = collapsed.reduce((sum, p) => sum + collapsedHeight(p), 0);
  let y = start;
  for (const panel of order) {
    const height = panel === expanded ? Math.max(0, total - collapsedTotal) : collapsedHeight(panel);
    panel.style.top = `${y}px`;
    panel.style.bottom = '';
    panel.style.height = `${height}px`;
    y += height;
  }
}

/** Marks which panels are collapsed and wires their title bars to expand them. */
function syncAccordionState(): void {
  const stacked = openSidePanels.length > 1;
  for (const panel of openSidePanels) {
    const collapsed = stacked && panel !== expandedSidePanel;
    panel.classList.toggle('collapsed', collapsed);
    const title = panel.querySelector<HTMLElement>(':scope > .side-panel-title');
    if (!title) {
      continue;
    }
    if (stacked) {
      title.setAttribute('aria-expanded', String(!collapsed));
      title.tabIndex = collapsed ? 0 : -1;
    } else {
      title.removeAttribute('aria-expanded');
      title.removeAttribute('tabindex');
    }
    if (title.dataset.accordion !== 'true') {
      title.dataset.accordion = 'true';
      const expand = (): void => {
        if (panel.classList.contains('collapsed')) {
          expandSidePanel(panel);
        }
      };
      title.addEventListener('click', (event) => {
        // The title's own buttons (panel position, close) keep their jobs.
        if (!(event.target as Element).closest('.side-panel-title-actions')) {
          expand();
        }
      });
      title.addEventListener('keydown', (event) => {
        if (event.target === title && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault();
          expand();
        }
      });
    }
  }
}

/** Lays out every open panel in the dock and reserves its space. */
function layoutSidePanels(position: SidePanelPosition, size: number): void {
  dockedPosition = position;
  dockedSize = size;
  // Reserve (and release the previous dock's) space first: a left/right
  // reservation narrows the app, which can move the document tabs out of the
  // menu bar's row or back (#596), so the top inset below must be measured
  // with the new reservation and the resulting layout.
  reserveAppEdge(position, size);
  // Measuring forces a layout of the whole page (an open text worksheet's
  // editor and preview included) in the middle of a repaint, so it happens
  // only when a panel is placed against the result. A left/right dock spans
  // the full height and measures nothing: `installShellLayout`'s observer
  // sees the app narrow and re-fits the tab row before the next paint. A
  // top/bottom dock measures, except when the reservation is the one last
  // measured — e.g. a worksheet switch closes one Markdown preview and opens
  // the next at the same place.
  const reservation = `${position}:${size}`;
  if (sidePanelAxis(position) === 'horizontal' && typeof ResizeObserver !== 'undefined') {
    measuredReservation = null;
  } else if (reservation !== measuredReservation) {
    updateShellLayout();
    measuredReservation = reservation;
  }
  for (const panel of openSidePanels) {
    placeDocked(panel, position, size);
  }
  syncAccordionState();
  if (openSidePanels.length > 1) {
    stackSidePanels(position, size);
  }
  for (const panel of openSidePanels) {
    headerRefreshers.get(panel)?.();
  }
  if (!relayoutOnResize && typeof window !== 'undefined') {
    relayoutOnResize = true;
    // A stack is placed in pixels, so it follows the window's height.
    window.addEventListener('resize', () => {
      if (openSidePanels.length > 1) {
        stackSidePanels(dockedPosition, dockedSize);
      }
    });
  }
}

/** Expands `panel` within the stack, collapsing the others to their title bars. */
function expandSidePanel(panel: HTMLElement): void {
  expandedSidePanel = panel;
  layoutSidePanels(dockedPosition, dockedSize);
  const target = panel.querySelector<HTMLElement>('[data-autofocus]');
  if (target) {
    target.focus();
  } else if (panel.tabIndex === -1) {
    panel.focus();
  }
}

/**
 * Docks `panel` to `position` at `size` pixels (width for left/right, height
 * for top/bottom), together with every other open side panel, and expands
 * it. A top-docked panel is inset below the menu bar *and* the book tab strip
 * (wherever they sit — see `topChromeInset`), and a bottom-docked one above
 * the status bar *and* the worksheet tab strip — chrome the panel must never
 * cover — measured live so it tracks their actual height (e.g. the menu bar
 * collapsing to a toggle button on a narrow viewport, or either tab strip
 * being hidden) rather than a guessed constant (#399/#541). Left/right-docked
 * panels still span the full viewport height. With several panels open they
 * share the dock as an accordion (see `openSidePanels`, #598).
 */
export function applySidePanelPosition(panel: HTMLElement, position: SidePanelPosition, size: number): void {
  pruneDetachedSidePanels(panel);
  if (!openSidePanels.includes(panel)) {
    openSidePanels.push(panel);
  }
  expandedSidePanel = panel;
  layoutSidePanels(position, size);
}

/**
 * Takes a closed or hidden panel out of the dock. The last one to leave
 * releases the app-edge space; otherwise the remaining panels re-stack, the
 * most recently opened one expanding if `panel` was the expanded one.
 */
export function releaseSidePanel(panel: HTMLElement): void {
  pruneDetachedSidePanels(panel);
  const index = openSidePanels.indexOf(panel);
  if (index >= 0) {
    openSidePanels.splice(index, 1);
  }
  panel.classList.remove('collapsed');
  if (openSidePanels.length === 0) {
    expandedSidePanel = null;
    clearAppEdgeReservation();
    return;
  }
  if (expandedSidePanel === panel || expandedSidePanel === null) {
    expandedSidePanel = openSidePanels[openSidePanels.length - 1];
  }
  layoutSidePanels(dockedPosition, dockedSize);
}

/**
 * Reserves `size` pixels along `position`'s edge so the docked side panel
 * shares the screen with the sheet as a genuine split view instead of
 * floating over it and hiding whatever is underneath (#396). A left/right
 * reservation pads `#app` itself (`box-sizing: border-box`, filling the
 * viewport — see `styles.css`), narrowing the menu bar and status bar along
 * with everything else, exactly as before. A top/bottom reservation instead
 * pads `#app-content` — the flex column between the two tab strips (book
 * tabs above, worksheet tabs below) — so a top dock lands below the book tab
 * strip and a bottom dock lands above the worksheet tab strip, rather than
 * covering either one (#399/#541). Cleared by `clearAppEdgeReservation` when
 * the last side panel closes. A no-op outside a full app shell (e.g. a unit test that
 * never mounts it).
 */
function reserveAppEdge(position: SidePanelPosition, size: number): void {
  const app = document.getElementById('app');
  if (app) {
    app.style.paddingLeft = position === 'left' ? `${size}px` : '';
    app.style.paddingRight = position === 'right' ? `${size}px` : '';
  }
  const appContent = document.getElementById('app-content');
  if (appContent) {
    appContent.style.paddingTop = position === 'top' ? `${size}px` : '';
    appContent.style.paddingBottom = position === 'bottom' ? `${size}px` : '';
  }
  // A worksheet strip standing beside the grid (View > Sheet Tabs on the
  // Left) spans the same height as `#app-content`, so it takes the same
  // inset through these properties (sheet-bar.css) instead of sliding under
  // the panel.
  app?.style.setProperty('--dock-inset-top', position === 'top' ? `${size}px` : '0px');
  app?.style.setProperty('--dock-inset-bottom', position === 'bottom' ? `${size}px` : '0px');
}

/** Releases the space `reserveAppEdge` reserved, once the last panel closes. */
function clearAppEdgeReservation(): void {
  const app = document.getElementById('app');
  if (app) {
    app.style.paddingLeft = '';
    app.style.paddingRight = '';
  }
  const appContent = document.getElementById('app-content');
  if (appContent) {
    appContent.style.paddingTop = '';
    appContent.style.paddingBottom = '';
  }
  app?.style.removeProperty('--dock-inset-top');
  app?.style.removeProperty('--dock-inset-bottom');
  // Nothing is placed against the released space, so the tab row needs no
  // synchronous measuring: `installShellLayout`'s observer sees the app
  // widen and re-fits it before the next paint. Until that frame the
  // reservation last measured stays recorded, so a panel opening again at
  // the same place in this task (a worksheet switch) skips the measuring.
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      if (openSidePanels.length === 0) {
        measuredReservation = null;
      }
    });
  } else {
    measuredReservation = null;
    updateShellLayout();
  }
}

/**
 * Builds the header's "Panel position" menu button and the inner-edge resize
 * handle shared by every dockable side panel, so they all dock and resize
 * identically and remember the same position/size across one another (#399).
 * Internal to {@link buildSidePanelChrome}, which is what panels use.
 */
function buildSidePanelDock(panel: HTMLElement): {
  placementButton: HTMLElement;
  resizeHandle: HTMLElement;
} {
  // Position/cursor for the resize handle come purely from the `.side-panel`
  // element's `data-side-panel-position` attribute (see the CSS), so no
  // per-position class juggling is needed here beyond re-applying it.
  const grip = el('div', {
    className: 'side-panel-resize-handle',
    attrs: { 'aria-hidden': 'true', title: t('dialog.resizeHandle') },
  });

  /** The size to apply for the current dock side, honoring maximize. */
  const currentSize = (position: SidePanelPosition): number =>
    sidePanelMaximized ? sidePanelMaximizedExtent(position) : sidePanelSize;

  // One "Panel position" button opens a short menu: the four dock sides
  // (the current one checked) and Maximize (checked while maximized) —
  // design system D-53, so the title keeps the header's room.
  const placementButton = el('button', {
    className: 'side-panel-header-btn side-panel-placement-btn',
    attrs: {
      type: 'button',
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
      'aria-label': t('dialog.sidePanel.position'),
      title: t('dialog.sidePanel.position'),
    },
  });
  const refreshPlacementButton = (): void => {
    clearChildren(placementButton);
    const icon = sidePanelMaximized ? Maximize2 : SIDE_PANEL_POSITION_ICON[effectiveSidePanelPosition()];
    placementButton.append(createIcon(icon, 'side-panel-header-icon', 14));
  };
  refreshPlacementButton();
  const moveDock = (position: SidePanelPosition): void => {
    sidePanelPosition = position;
    sidePanelPositionExplicit = true;
    // Moves the whole dock, every open panel with it; the header refresher
    // below updates each panel's button.
    applySidePanelPosition(panel, sidePanelPosition, currentSize(sidePanelPosition));
  };
  const toggleMaximize = (): void => {
    sidePanelMaximized = !sidePanelMaximized;
    const position = effectiveSidePanelPosition();
    applySidePanelPosition(panel, position, currentSize(position));
  };
  placementButton.addEventListener('click', () => {
    const current = effectiveSidePanelPosition();
    const entries: ContextMenuEntry[] = [
      ...SIDE_PANEL_POSITIONS.map((position) => ({
        label: t(`dialog.sidePanel.position.${position}`),
        checked: position === current,
        onSelect: () => moveDock(position),
      })),
      'separator',
      { label: t('dialog.sidePanel.maximize'), checked: sidePanelMaximized, onSelect: toggleMaximize },
    ];
    const rect = placementButton.getBoundingClientRect();
    placementButton.setAttribute('aria-expanded', 'true');
    ContextMenu.open(entries, rect.left, rect.bottom, {
      onClose: () => placementButton.setAttribute('aria-expanded', 'false'),
    });
  });
  // Every open panel shows the shared dock side and maximize state, so a
  // change made from one panel's header is reflected in the others'.
  headerRefreshers.set(panel, refreshPlacementButton);

  makeEdgeResizable(
    grip,
    () => sidePanelAxis(effectiveSidePanelPosition()),
    () => (effectiveSidePanelPosition() === 'left' || effectiveSidePanelPosition() === 'top' ? 1 : -1),
    () => {
      // A stacked panel is only part of the dock; resizing sizes the whole dock.
      if (openSidePanels.length > 1) {
        return dockedSize;
      }
      const rect = panel.getBoundingClientRect();
      return sidePanelAxis(effectiveSidePanelPosition()) === 'horizontal' ? rect.width : rect.height;
    },
    MIN_SIDE_PANEL_SIZE,
    () => sidePanelMaxExtent(effectiveSidePanelPosition()),
    (size) => {
      // A manual resize abandons maximize — the panel is now whatever size
      // the user just dragged it to, not necessarily the maximum.
      sidePanelMaximized = false;
      sidePanelSize = size;
      applySidePanelPosition(panel, effectiveSidePanelPosition(), size);
    },
  );

  return { placementButton, resizeHandle: grip };
}

export interface SidePanelChromeOptions {
  /** The title-bar icon, shown before the title like every other panel's. */
  icon: IconNode;
  title: string;
  /** Accessible name of the header's close (×) button. */
  closeLabel: string;
  onClose: () => void;
}

export interface SidePanelChrome {
  /** The `.side-panel-title` bar: icon + title, then the panel position and close buttons. */
  heading: HTMLElement;
  /** The inner-edge resize handle; append it last. */
  resizeHandle: HTMLElement;
  /** The title text's element id, for `aria-labelledby`. */
  titleId: string;
  /** Re-translate the title and close label (locale change). */
  relabel: (title: string, closeLabel: string) => void;
}

let sidePanelTitleSeq = 0;

/**
 * The one title bar every dockable side panel shares — the transient
 * Filter/Sort/Format/SQL panels ({@link openSidePanel}) and the persistent
 * comments and worksheet-preview panels alike — so each has the same icon +
 * title on the left and the same panel position menu and close (×) buttons on
 * the right, in the same order and size. `panel` must already be a
 * `.side-panel` element; a caller that starts out hidden must call
 * {@link applySidePanelPosition} itself once it becomes visible, so a closed
 * panel never reserves app-edge space it isn't showing.
 */
export function buildSidePanelChrome(panel: HTMLElement, options: SidePanelChromeOptions): SidePanelChrome {
  const { placementButton, resizeHandle } = buildSidePanelDock(panel);
  const titleId = `side-panel-title-${++sidePanelTitleSeq}`;
  const label = el('span', { className: 'side-panel-title-label', text: options.title });
  // A title wraps to two lines (D-53); one longer still shows in full on
  // hover (the panel's accessible name is the whole title either way).
  label.addEventListener('pointerenter', () => {
    if (label.scrollHeight > label.clientHeight) {
      label.title = label.textContent ?? '';
    } else {
      label.removeAttribute('title');
    }
  });
  const title = el('span', { className: 'side-panel-title-text', attrs: { id: titleId } }, [
    createIcon(options.icon, 'side-panel-title-icon', 16),
    label,
  ]);
  const closeButton = el('button', {
    className: 'side-panel-header-btn side-panel-close-btn',
    attrs: { type: 'button', 'aria-label': options.closeLabel, title: options.closeLabel },
  });
  closeButton.append(createIcon(X, 'side-panel-header-icon', 14));
  closeButton.addEventListener('click', options.onClose);
  const heading = el('div', { className: 'dialog-title side-panel-title' }, [
    title,
    el('div', { className: 'side-panel-title-actions' }, [placementButton, closeButton]),
  ]);
  return {
    heading,
    resizeHandle,
    titleId,
    relabel: (nextTitle, nextCloseLabel) => {
      label.textContent = nextTitle;
      closeButton.setAttribute('aria-label', nextCloseLabel);
      closeButton.setAttribute('title', nextCloseLabel);
    },
  };
}

/**
 * Builds a side panel's body and footer. `apply` hands a result to the
 * caller: with an `onApply` handler the panel stays open (so the user can
 * adjust and apply again), otherwise it closes and resolves with the value.
 * Closing is the shared chrome's job (the header ×, or Escape), so builders
 * add only their own action buttons, and none of them closes the panel.
 */
export type SidePanelBuilder<T> = (
  body: HTMLElement,
  buttons: HTMLElement,
  apply: (value: NonNullable<T>) => void,
) => void;

export interface SidePanelOptions<T> {
  title: string;
  icon: IconNode;
  /** What the promise resolves with when the panel is closed. */
  fallback: T;
  /** Applies a result while the panel stays open. */
  onApply?: (value: NonNullable<T>) => unknown;
  /**
   * Names a panel that is only ever open once (Help, Keyboard Shortcuts…):
   * asking for it again while it is open expands the open one instead, and
   * the new request resolves `fallback` at once.
   */
  key?: string;
}

/**
 * A dockable, resizable panel with the same `.dialog-title`/`.dialog-body`/
 * `.dialog-buttons` structure/CSS as `openDialog`, but anchored to an edge of
 * the viewport (top/right/bottom/left, switchable from the header) instead
 * of floating, and made resizable by dragging its inner edge. It reserves its
 * own space along the docked edge (`reserveAppEdge`) so the sheet is never
 * covered — a genuine split view, not an overlay (#396).
 *
 * The panel stays open until the user closes it: applying never closes it
 * when the caller passes `onApply`, and neither an outside click nor the
 * window losing focus (e.g. a native color picker opening) dismisses it —
 * a stray click on the sheet while adjusting filter/sort/format/validation
 * settings must not silently discard them (#396). Only the header's × (or
 * Escape) closes it, resolving `fallback`, and focus returns to whatever
 * triggered it: there is no footer Close button, so no other button in the
 * panel can close it as a side effect.
 */
export function openSidePanel<T>(options: SidePanelOptions<T>, build: SidePanelBuilder<T>): Promise<T> {
  const open = options.key
    ? openSidePanels.find((p) => p.isConnected && p.dataset.panelKey === options.key)
    : null;
  if (open) {
    applySidePanelPosition(open, dockedPosition, dockedSize);
    focusWithoutKeyboard(open.querySelector<HTMLElement>('[data-autofocus]') ?? open);
    return Promise.resolve(options.fallback);
  }
  return new Promise((resolve) => {
    const panel = el('div', {
      className: 'side-panel',
      attrs: { role: 'dialog', 'aria-modal': 'false' },
    });
    if (options.key) {
      panel.dataset.panelKey = options.key;
    }
    const chrome = buildSidePanelChrome(panel, {
      icon: options.icon,
      title: options.title,
      closeLabel: t('dialog.sidePanel.close'),
      onClose: () => finish(options.fallback),
    });
    panel.setAttribute('aria-labelledby', chrome.titleId);
    const body = el('div', { className: 'dialog-body form-layout' });
    const buttons = el('div', { className: 'dialog-buttons' });
    const actions = el('div', { className: 'dialog-buttons-actions' });
    buttons.append(actions);
    panel.append(chrome.heading, body, buttons, chrome.resizeHandle);

    const restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    let removeKeyListener = (): void => {};

    let settled = false;
    function finish(value: T): void {
      if (settled) {
        return;
      }
      settled = true;
      removeKeyListener();
      panel.remove();
      releaseSidePanel(panel);
      if (restoreFocus && restoreFocus.isConnected) {
        restoreFocus.focus();
      }
      resolve(value);
    }

    const apply = (value: NonNullable<T>): void => {
      if (settled) {
        return;
      }
      if (options.onApply) {
        void options.onApply(value);
      } else {
        finish(value);
      }
    };

    const focusableItems = (): HTMLElement[] =>
      Array.from(
        panel.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((item) => !item.closest('[hidden]'));

    build(body, actions, apply);
    // Nothing of the panel's own asks for focus: the panel itself takes it
    // (not the × — Enter or Space there would close the panel at once), so
    // Escape and the Tab cycle work without focusing any control.
    if (!panel.querySelector('[data-autofocus]')) {
      panel.tabIndex = -1;
    }
    document.body.append(panel);
    // Docked once built, so a stack of open panels can measure its title bar.
    const initialPlacement = currentSidePanelPlacement();
    applySidePanelPosition(panel, initialPlacement.position, initialPlacement.size);
    focusWithoutKeyboard(panel.querySelector<HTMLElement>('[data-autofocus]') ?? panel);

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        finish(options.fallback);
        return;
      }
      if (event.key !== 'Tab') {
        return;
      }
      const items = focusableItems();
      if (items.length === 0) {
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    panel.addEventListener('keydown', onKeyDown);
    removeKeyListener = () => panel.removeEventListener('keydown', onKeyDown);
  });
}
