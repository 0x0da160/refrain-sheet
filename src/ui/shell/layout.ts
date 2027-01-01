// SPDX-License-Identifier: MIT
/** Assemble the application window's DOM from the surfaces. */
import { el } from '../dom';
import type { LoadingOverlay } from '../loading-overlay';
import type { Toasts } from '../toasts';
import { DropOverlay } from './drop-overlay';
import type { Surfaces } from './surfaces';
import { installShellLayout } from './tab-row-fit';

export function mountLayout(
  app: HTMLElement,
  s: Surfaces,
  loadingOverlay: LoadingOverlay,
  toasts: Toasts,
): DropOverlay {
  const mainRow = el('div', { className: 'main-row' }, [
    s.grid.element,
    s.markdownSheetView.element,
    s.jsonSheetView.element,
    s.yamlSheetView.element,
    s.textSheetView.element,
  ]);
  // One row where it fits (src/styles/edit-row.css, design system D-96): the
  // formula bar, then Start Editing and the toolbar. What the protection
  // banner asks is shown over the toolbar.
  const editRow = el('div', { className: 'edit-row' }, [
    s.formulaBar.element,
    s.protectionBanner.element,
    el('div', { className: 'edit-tools' }, [s.protectionBanner.startButton, s.toolbar.element]),
  ]);
  // Everything between the two tab strips (the row above, the welcome
  // screen, the banners, the small find bar, the sheet itself) lives in
  // `#app-content`: a top/bottom-docked side panel reserves space by padding
  // this element rather than `#app-body`, so it insets below the book tab
  // strip and above the worksheet tab strip instead of covering either of
  // them (see `applySidePanelPosition`, `src/ui/dialogs/side-panel.ts`,
  // #399/#541).
  const appContent = el('div', { className: 'app-content', attrs: { id: 'app-content' } }, [
    editRow,
    s.welcome.element,
    s.notesBanner.element,
    s.routineBanner.element,
    s.typeColorsBanner.element,
    s.findBar.strip.element,
    mainRow,
    s.compareView.element,
  ]);
  const appBody = el('div', { className: 'app-body', attrs: { id: 'app-body' } }, [
    s.tabBar.element,
    appContent,
    // One row on a desktop: the worksheet tabs, then the status bar (src/styles/foot-row.css, D-97).
    el('div', { className: 'foot-row' }, [s.sheetBar.element, s.statusBar.element]),
    s.findBar.element,
    s.checkPanel.element,
    s.columnsPanel.element,
    s.commentsPanel.element,
    s.validationCheckPanel.element,
    s.charCheckPanel.element,
    s.valueChangePanel.element,
    s.importCheckPanel.element,
    s.objectsPanel.element,
    s.compareView.settings.element,
    s.markdownSheetView.panelElement,
    s.jsonSheetView.panelElement,
    s.yamlSheetView.panelElement,
  ]);
  // The phone hides the menu bar and shows the action bar at the bottom,
  // below the status bar (D-56); desktop-width CSS hides the action bar.
  app.append(s.menuBar.element, appBody, s.actionBar.element);
  s.statusBar.followWidthOf(app);
  // Document tabs share the menu bar's row whenever they fit (#596).
  installShellLayout();

  const drop = new DropOverlay();
  document.body.append(drop.element, loadingOverlay.element, toasts.element);
  return drop;
}
