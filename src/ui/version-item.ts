// SPDX-License-Identifier: MIT
/**
 * The app's version, wherever it stands (the home screen, the status bar and
 * its Details, About): pressing it opens Help ▸ Release Notes. The CSV-only
 * edition has no release notes, so there it is plain text.
 */
import { isCommandAvailable } from '../app/edition';
import { t } from '../app/i18n';
import { UNRELEASED_CHANGES } from '../app/version';
import { APP_VERSION } from '../core/app-identity';
import { barButton } from './components/button';
import { el } from './dom';

export const VERSION_COMMAND = 'help.releaseNotes';

/** What pressing the version does, and first what a "+" behind it means. */
export function versionHint(): string {
  return UNRELEASED_CHANGES > 0
    ? t('releaseNotes.showUnreleased', { version: APP_VERSION })
    : t('releaseNotes.show');
}

/** The version as `children` on a bar or a page, pressable where there are release notes. */
export function versionItem(className: string, children: Node[], show: () => void): HTMLElement {
  if (!isCommandAvailable(VERSION_COMMAND)) {
    return el('span', { className }, children);
  }
  const button = barButton({
    label: '',
    className,
    attrs: { 'data-tooltip': versionHint() },
    onClick: show,
  });
  button.replaceChildren(...children);
  return button;
}
