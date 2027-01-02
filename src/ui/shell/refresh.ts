// SPDX-License-Identifier: MIT
/** Keep every surface in step with application-state events and the UI language. */
import { closePanelsOfClosedFiles } from '../dialogs/panel-files';
import { getLocale, onLocaleChange } from '../../app/i18n';
import { applyGridLook } from '../../app/grid-look';
import { getSheetTabsVertical } from '../../app/settings';
import { sceneOfDocument, showsSheetTabs } from '../../app/scene';
import { applyFileFont } from '../../app/cell-fonts';
import { applySheetFont } from '../../app/sheet-font';
import type { AppState } from '../../app/state';
import { resolveGridLook, resolveSheetFont } from '../../app/state/view-layers';
import { xlsxViewOf } from '../../app/state/xlsx-view';
import { closeColumnMenu } from '../column-menu';
import { closeAllContextMenus } from '../context-menu';
import type { Surfaces } from './surfaces';

/** Repaint everything; returns the function so the caller can run the first paint. */
export function subscribeSurfaces(
  state: AppState,
  s: Surfaces,
  app: HTMLElement,
): (selectionChanged: boolean) => void {
  const refreshAll = (selectionChanged: boolean): void => {
    app.classList.toggle('wrap-cells', state.wrapCells);
    app.classList.toggle('sheet-tabs-vertical', getSheetTabsVertical());
    // Nothing open: restore the initial welcome screen and hide every
    // document-specific surface (tab strip, formula bar, find bar, grid).
    // A comparison hides them too, all but the tab strip its own tab is on.
    const comparing = state.comparisons.active !== null;
    const noTabs = state.tabs.length === 0 && !comparing;
    app.classList.toggle('compare-mode', comparing);
    app.classList.toggle('welcome-mode', noTabs);
    applyScene(state, app);
    s.welcome.refresh(noTabs);
    s.menuBar.render();
    s.actionBar.render();
    s.toolbar.render();
    s.tabBar.render();
    s.sheetBar.render(true);
    s.refreshSourceSheetViews();
    s.grid.refresh();
    s.formulaBar.refresh(selectionChanged);
    s.protectionBanner.render();
    s.notesBanner.render();
    s.routineBanner.render();
    s.typeColorsBanner.render();
    s.statusBar.render();
    s.checkPanel.render();
    s.columnsPanel.render();
    s.commentsPanel.render();
    s.validationCheckPanel.render();
    s.charCheckPanel.render();
    s.valueChangePanel.render();
    s.importCheckPanel.render();
    s.objectsPanel.render();
    s.compareView.refresh();
  };

  state.subscribe((event) => {
    if (event !== 'selection') {
      // The font and the grid look are layered (worksheet > file > browser),
      // so they follow the active document and worksheet. Pure CSS: setting
      // them again is a no-op.
      applySheetFont(resolveSheetFont(state.activeTab?.doc ?? null).value);
      applyFileFont(xlsxViewOf(state.activeTab?.doc));
      applyGridLook(resolveGridLook(state.activeTab?.doc ?? null));
      // Any change of document, worksheet, or content invalidates the state a
      // context menu was built against (its enabled items, its anchor cell),
      // so the menu is dismissed rather than left pointing at something else.
      closeAllContextMenus();
      closeColumnMenu();
    }
    switch (event) {
      case 'tabs':
      case 'active':
        // A different document is showing: an editor opened on the previous
        // one must never commit into this one. The copy-source outline
        // (see clipboard.ts's `onCopySourceChange`) is likewise scoped to a
        // single document, so it is cleared rather than carried over.
        s.clipboard.clearCopySource();
        s.grid.cancelEditing();
        closePanelsOfClosedFiles((file) => state.tabs.some((tab) => tab === file));
        refreshAll(true);
        s.findBar.refresh();
        return;
      case 'sheets':
        // A different worksheet of the same workbook: drop any in-progress
        // inline edit (and with it the IME composition, autocomplete popup,
        // and formula-reference highlights) before repainting, so nothing from
        // the previous worksheet survives the switch. Same reasoning for the
        // copy-source outline as the 'tabs'/'active' case above.
        s.clipboard.clearCopySource();
        s.grid.cancelEditing();
        s.menuBar.refreshOpenMenu();
        applyScene(state, app);
        s.sheetBar.render();
        refreshDocumentSurfaces(s, true);
        return;
      case 'doc':
        // Any mutation of the active document (an edit, undo/redo, a
        // structural change) can move or invalidate what the copy-source
        // outline was pointing at, so it is cleared here too rather than
        // trying to track how a given mutation might have shifted it.
        s.clipboard.clearCopySource();
        applyScene(state, app);
        s.tabBar.render();
        s.sheetBar.render();
        refreshDocumentSurfaces(s, false);
        return;
      case 'selection':
        s.grid.refreshSelection();
        s.columnsPanel.refreshSelection();
        s.formulaBar.refresh(true);
        s.statusBar.render();
        s.toolbar.render();
        s.objectsPanel.render();
        return;
      case 'view':
        // Wrap and sticky-first-row both change grid metrics. The comments
        // panel's own open/closed state (toggled via the View menu) also
        // flows through this event.
        // So does moving the worksheet tabs beside the grid (a browser
        // setting), which also changes the strip's orientation.
        app.classList.toggle('wrap-cells', state.wrapCells);
        app.classList.toggle('sheet-tabs-vertical', getSheetTabsVertical());
        s.menuBar.render();
        s.toolbar.render();
        s.statusBar.render();
        s.sheetBar.render(true);
        s.applySourceSheetDisplay();
        s.typeColorsBanner.render();
        s.grid.refresh();
        s.checkPanel.render();
        s.columnsPanel.render();
        s.commentsPanel.render();
        s.validationCheckPanel.render();
        s.charCheckPanel.render();
        s.valueChangePanel.render();
        s.importCheckPanel.render();
        s.objectsPanel.render();
        return;
    }
  });

  onLocaleChange(() => {
    document.documentElement.lang = getLocale();
    refreshAll(false);
    s.findBar.refresh();
    s.checkPanel.refresh();
    s.columnsPanel.refresh();
    s.commentsPanel.refresh();
    s.validationCheckPanel.refresh();
    s.charCheckPanel.refresh();
    s.valueChangePanel.refresh();
    s.importCheckPanel.refresh();
    s.objectsPanel.refresh();
  });
  return refreshAll;
}

/**
 * Mark the window with the scene the active document is in (`app/scene.ts`),
 * for the styles and the UI checks; each surface asks the scene itself.
 */
function applyScene({ activeTab }: AppState, app: HTMLElement): void {
  app.dataset.scene = sceneOfDocument(activeTab?.doc);
  // A class, since a rule that looks for the hidden strip with `:has()` has the
  // browser work out the styles of the whole window at every change in it.
  app.classList.toggle('no-sheet-tabs', !showsSheetTabs(activeTab?.doc));
}

/** The surfaces that show the active document's content. */
function refreshDocumentSurfaces(s: Surfaces, selectionChanged: boolean): void {
  s.refreshSourceSheetViews();
  s.toolbar.render();
  s.actionBar.render();
  s.grid.refresh();
  s.formulaBar.refresh(selectionChanged);
  s.statusBar.render();
  s.findBar.refresh();
  // Deleting the notes above a CSV table, or undoing that, changes whether its bar shows;
  // any change to the file hides the routine banner.
  s.notesBanner.render();
  s.routineBanner.render();
  s.typeColorsBanner.render();
  s.checkPanel.render();
  s.columnsPanel.render();
  s.commentsPanel.render();
  s.validationCheckPanel.render();
  s.charCheckPanel.render();
  s.valueChangePanel.render();
  s.importCheckPanel.render();
  s.objectsPanel.render();
}
