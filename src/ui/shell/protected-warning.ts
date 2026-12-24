// SPDX-License-Identifier: MIT
/** What a refused edit against a protected file or a locked worksheet offers. */
import type { NotifyPort } from '../../app/ports/ui-port';
import { warnProtectedAndOfferUnlock } from '../../app/commands/shared';
import type { AppState } from '../../app/state';

/**
 * A refused edit against a protected book or a locked worksheet
 * (`WriteGuards.refuseReadOnlyWrite`/`refuseLockedSheetWrite`) offers the way
 * in, rather than a passive toast — this covers every entry point uniformly,
 * including the Markdown/JSON worksheet textareas, since it is wired at the
 * AppState layer those already go through. A protected book asks in the
 * protection banner, never a dialog; a newer refusal replaces the one it
 * was asking about (design system D-57). A locked worksheet asks in a
 * dialog, and `dialogOpen` collapses a burst of refused attempts into that
 * one dialog instead of stacking one per keystroke. Unlocking replays the
 * edit that asked, so the user does not have to repeat it.
 */
export function installProtectedWarning(state: AppState, ui: NotifyPort): void {
  let dialogOpen = false;
  state.warnBlocked = (tab, scope, retry, sheetId) => {
    const dialog = scope === 'sheet';
    if (dialog) {
      if (dialogOpen) {
        return;
      }
      dialogOpen = true;
    }
    void warnProtectedAndOfferUnlock(ui, state, tab, scope, sheetId)
      .finally(() => {
        if (dialog) {
          dialogOpen = false;
        }
      })
      .then((unlocked) => {
        if (unlocked && state.tabs.includes(tab)) {
          retry();
        }
      });
  };
}
