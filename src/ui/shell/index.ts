// SPDX-License-Identifier: MIT
/**
 * The application's composition root: apply preferences, build the state,
 * the command layer and the UI port, create and mount every surface, and
 * connect them to state events and window-level input. `main.ts` only calls
 * {@link startApp}.
 */
import { removeAiModelLeftovers } from '../../app/ai-model-cleanup';
import { Commands } from '../../app/commands';
import { fixImportCells } from '../../app/commands/import-fix';
import { askAfterSave } from '../../app/commands/one-save';
import { AppState } from '../../app/state';
import { installLaunchFiles, launchQueueOf } from '../../app/launch-files';
import { installOpenFilesChannel } from '../../app/open-elsewhere';
import { Dialogs } from '../dialogs';
import type { FindBar } from '../find/bar';
import type { Grid } from '../grid';
import type { ImportCheckPanel } from '../import-check-panel';
import { endLaunch } from '../launch';
import { LoadingOverlay } from '../loading-overlay';
import type { ProtectionBanner } from '../banners/protection';
import { Toasts } from '../toasts';
import { installTooltips } from '../tooltip';
import { installTouchFocus } from '../touch-focus';
import { installClipboardEvents, installFileDrop, installLeaveConfirmation, installShortcuts } from './input';
import { mountLayout } from './layout';
import { installProtectedWarning } from './protected-warning';
import { installPressGuard } from './press-guard';
import { applyInitialPreferences, startEngines } from './preferences';
import { subscribeSurfaces } from './refresh';
import { createSurfaces } from './surfaces';
import { installUpdateFlow, openFilesAfterUpdate } from './update-flow';
import { createUiPort } from './ui-port';
import { undoAction } from './undo-action';
import { installWindowTitle } from './window-title';

/** True only in the hosted production build (vite.config.ts); see scripts/lib/pwa.mjs. */
declare const __HOSTED_PWA__: boolean;

export function startApp(): void {
  applyInitialPreferences();
  startEngines();
  installTooltips();
  installTouchFocus();
  installPressGuard(window);

  const state = new AppState();
  installWindowTitle(state);
  const dialogs = new Dialogs();
  const toasts = new Toasts();
  // Changes the application makes on the user's behalf (e.g. enabling wrapping
  // because a cell now holds a line break) are announced politely, never with a
  // blocking dialog. The toast surface is a polite live region.
  state.announce = (message, kind = 'info') => toasts.notify(message, kind);
  const loadingOverlay = new LoadingOverlay();
  let findBar: FindBar | null = null;
  let grid: Grid | null = null;
  let protectionBanner: ProtectionBanner | null = null;
  let importCheckPanel: ImportCheckPanel | null = null;
  const ui = createUiPort({
    dialogs,
    toasts,
    undoAction: (tab, instead) => undoAction(state, tab, () => grid?.focusGridSilently(), instead),
    loadingOverlay,
    findBar: () => findBar!,
    grid: () => grid!,
    protectionBanner: () => protectionBanner!,
    importCheckPanel: () => importCheckPanel!,
  });
  installProtectedWarning(state, ui);

  const commands = new Commands(state, ui, document);
  dialogs.run = (id) => void commands.run(id);
  // Answer other browser tabs asking whether a file is already open here.
  installOpenFilesChannel(() => state.tabs.flatMap((tab) => (tab.handle ? [tab.handle] : [])));
  const surfaces = createSurfaces(state, commands, dialogs, toasts);
  surfaces.importCheckPanel.fixCells = async (tab, request) =>
    (await askAfterSave({ state, ui }, tab, () => fixImportCells(state, ui, tab, request))) ?? false;
  findBar = surfaces.findBar;
  grid = surfaces.grid;
  protectionBanner = surfaces.protectionBanner;
  importCheckPanel = surfaces.importCheckPanel;
  protectionBanner.install(window);

  const app = document.getElementById('app');
  if (!app) {
    return;
  }
  const drop = mountLayout(app, surfaces, loadingOverlay, toasts);
  const refreshAll = subscribeSurfaces(state, surfaces, app);
  state.subscribe(() => toasts.refresh());
  installClipboardEvents(surfaces);
  installShortcuts(state, commands, surfaces);
  installFileDrop(state, commands, drop);
  installLeaveConfirmation(state, surfaces);
  // The hosted build's offline support and its "new version is ready" notice.
  // The offline file:// build compiles this out.
  if (__HOSTED_PWA__) {
    document.body.append(installUpdateFlow(state, surfaces, ui).element);
  }

  refreshAll(true);
  if (__HOSTED_PWA__) {
    // First the files that were open before an update reloaded the page, which
    // the launch screen waits for: the page goes from one version to the next
    // without the home screen between. Then those opened from the operating
    // system into the installed app (double-click, Open With).
    void openFilesAfterUpdate(state, ui).finally(() => {
      void endLaunch(surfaces.welcome);
      installLaunchFiles(launchQueueOf(window), commands);
    });
    // The removed AI assistant's downloaded model, if this browser still has one.
    void removeAiModelLeftovers();
  } else {
    void endLaunch(surfaces.welcome);
  }
}
