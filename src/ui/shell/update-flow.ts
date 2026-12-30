// SPDX-License-Identifier: MIT
/**
 * Connects the hosted build's update notice to the app. The notice appears when
 * a newer version is ready. Applying it reloads the page, which would lose
 * unsaved edits, so the action waits while any document has unsaved changes and
 * says so instead. The open files are opened again after the reload.
 */
import { openAgain, packOpenFiles } from '../../app/commands/open-again';
import type { UiPort } from '../../app/commands';
import { t } from '../../app/i18n';
import { joinNames } from '../../app/list-text';
import { startOfflineSupport, takeKeptFiles, type OfflineSupport } from '../../app/offline-support';
import type { AppState } from '../../app/state';
import { UpdateBanner } from '../banners/update';
import { unsavedTabs } from './input';
import type { Surfaces } from './surfaces';

/** A page still here this long after it was told to reload is not going to. */
const RELOAD_MS = 20_000;

/** How many unsaved files the notice names. */
const NAMED_FILES = 3;

/** Starts offline support and returns the banner for the shell to mount. */
export function installUpdateFlow(state: AppState, surfaces: Surfaces, ui: UiPort): UpdateBanner {
  let support: OfflineSupport | null = null;
  let updating = false;

  const update = async (): Promise<void> => {
    if (!support || updating) {
      return;
    }
    const unsaved = unsavedTabs(state, surfaces).map(({ name }) => name);
    if (unsaved.length > 0) {
      const names = joinNames(unsaved.slice(0, NAMED_FILES), unsaved.length);
      banner.show(t('update.unsaved', { names }));
      return;
    }
    // The browser may take a second or more to let the new version take over.
    // Until then the page shows that it is updating, and takes no more input:
    // an edit made now would be lost.
    updating = true;
    banner.show(t('update.applying'), true);
    ui.setBusy(t('update.applying'));
    const letGo = holdPage(banner.element);
    try {
      if (await support.applyUpdate(await packOpenFiles(ui, state))) {
        await new Promise((resolve) => setTimeout(resolve, RELOAD_MS));
      }
    } catch (err) {
      console.error('The update could not be applied.', err);
    }
    letGo();
    ui.setBusy(null);
    banner.show(t('update.failed'));
    updating = false;
  };

  const banner = new UpdateBanner(() => void update());
  if ('serviceWorker' in navigator) {
    void startOfflineSupport({
      container: navigator.serviceWorker,
      document,
      reload: () => window.location.reload(),
      onUpdateReady: () => {
        if (!updating) {
          banner.show(t('update.offer', { ready: t('update.ready') }));
        }
      },
    }).then((started) => {
      support = started;
    });
  }
  return banner;
}

/** Keeps everything in the page but `shown` from being used, by pointer or key, until the returned function is called. */
function holdPage(shown: HTMLElement): () => void {
  const held = Array.from(document.body.children).filter(
    (element) => element !== shown && !element.hasAttribute('inert'),
  );
  held.forEach((element) => element.setAttribute('inert', ''));
  // The app's shortcuts listen on the window, whatever has the focus.
  const swallow = (event: Event): void => event.stopImmediatePropagation();
  window.addEventListener('keydown', swallow, true);
  return () => {
    window.removeEventListener('keydown', swallow, true);
    held.forEach((element) => element.removeAttribute('inert'));
  };
}

/** Opens the files the page had open before an update reloaded it, and says how that went. */
export async function openFilesAfterUpdate(state: AppState, ui: UiPort): Promise<void> {
  if (!('serviceWorker' in navigator)) {
    return;
  }
  const kept = await takeKeptFiles(navigator.serviceWorker);
  if (!kept) {
    return;
  }
  const opened = await openAgain(ui, state, document, kept.files);
  if (opened < kept.count) {
    ui.notify(t('update.reopenFailed', { n: kept.count, failed: kept.count - opened }), 'error');
  } else {
    ui.notify(t('update.reopened'), 'info');
  }
}
