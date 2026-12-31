// SPDX-License-Identifier: MIT
/**
 * The title bar of the installed app's window: the app's name, then the file
 * or the comparison in front. A browser tab keeps the page's own title, which says what the app
 * is for people who find it through search.
 */
import { isAppWindow } from '../../app/app-window';
import { onLocaleChange, t } from '../../app/i18n';
import type { AppState, Tab } from '../../app/state';
import { comparisonName } from '../compare/words';
import { locationText } from '../status-bar/details';

/**
 * How long the title stays without the file once the page has loaded. Chrome
 * and Edge copy a page's title into the browsing history, which an account
 * may sync, until five seconds after the load. The rest is a margin for a
 * browser that is busy starting.
 */
export const HISTORY_TITLE_MS = 10_000;

/** Between the parts of the title: an em space, which stands out from the plain spaces inside them. */
const GAP = '\u2003';

/**
 * Chrome and Edge on a computer. Elsewhere the title is left without the
 * file: a phone has no title bar, and other browsers are not known to keep a
 * later title out of the history.
 */
function showsFileInTitle(): boolean {
  const { userAgentData } = navigator as Navigator & { userAgentData?: { mobile: boolean } };
  return userAgentData?.mobile === false;
}

/** The name of the file, where it is saved, and its state, in the order a file tab's hint has them. */
function fileParts(tab: Tab): string[] {
  const parts = [tab.name, locationText(tab)];
  if (tab.readOnly) {
    parts.push(t('tab.protected'));
  }
  // "Not saved yet" says it already.
  if (tab.doc.isDirty && locationText(tab) !== t('status.location.none')) {
    parts.push(t('status.unsaved'));
  } else if (tab.isUnconfirmed && !tab.doc.isDirty) {
    parts.push(t('tab.unconfirmed'));
  }
  return parts;
}

export function installWindowTitle(state: AppState): void {
  const pageTitle = document.title;
  let nameOnly = true;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const apply = (): void => {
    let title = pageTitle;
    if (isAppWindow()) {
      const tab = nameOnly ? null : state.activeTab;
      const comparison = nameOnly ? null : state.comparisons.active;
      // Chromium shows a title in full only when it starts with the app's name.
      const front = tab ? fileParts(tab) : comparison ? [comparisonName(comparison)] : [];
      title = [t('app.title'), ...front].join(GAP);
    }
    if (document.title !== title) {
      document.title = title;
    }
  };
  /** Take the file out of the title until the history no longer copies it. */
  const holdBack = (): void => {
    nameOnly = true;
    apply();
    clearTimeout(timer);
    timer = setTimeout(() => {
      nameOnly = !showsFileInTitle();
      apply();
    }, HISTORY_TITLE_MS);
  };

  apply();
  if (document.readyState === 'complete') {
    holdBack();
  } else {
    window.addEventListener('load', holdBack, { once: true });
  }
  // A reload records the title the page leaves with. If the page stays, the
  // file comes back after the same time.
  window.addEventListener('beforeunload', holdBack);
  state.subscribe((event) => {
    if (event !== 'selection') {
      apply();
    }
  });
  onLocaleChange(apply);
  if (typeof globalThis.matchMedia === 'function') {
    globalThis.matchMedia('(display-mode: browser)').addEventListener('change', apply);
  }
}
