// SPDX-License-Identifier: MIT
/**
 * Sheet ▸ File Version History…, as a side panel beside the sheet (design
 * system D-46): whether this file keeps a version on every save that changed
 * something, how many it keeps, and the kept versions, newest first, each
 * with Preview and Restore.
 */
import { History, Lock } from 'lucide';
import type { VersionHistoryChoice } from '../../app/commands';
import { formatDateTime, t } from '../../app/i18n';
import type { FileProtection } from '../../app/ports/ui-port';
import { DEFAULT_HISTORY_SNAPSHOT_LIMIT, MAX_RSF_HISTORY_SNAPSHOTS } from '../../core/rsf/codec';
import type { RsfHistorySnapshot } from '../../core/rsf/history';
import { callout } from '../callout';
import { el } from '../dom';
import { tFormatted } from '../formatted-text';
import { formCheck, formSection } from './form-layout';
import { dialogButton, helpDetails } from './shared';
import { openSidePanel } from './side-panel';
import { openVersionHistoryPreview } from './version-preview';
import { emptyState } from '../components/empty-state';
import { textButton } from '../components/button';

type CapMode = 'default' | 'custom' | 'unlimited';

/**
 * Apply Settings closes the panel with `{ kind: 'save' }`; Restore closes it
 * with `{ kind: 'restore' }` at once, and the caller confirms and performs
 * the restore, a separate and more consequential decision. Closing with ×
 * or Escape resolves null: nothing changes. Preview opens the version
 * read-only on top and leaves the panel as it is. The panel never deletes
 * anything; clearing kept versions is the separate, confirmed
 * `sheet.clearVersionHistory`. A protected file's versions can be previewed
 * but not restored, until protection is turned off here or anywhere else.
 */
export function chooseVersionHistoryPanel(
  current: boolean,
  maxOverride: number | null | undefined,
  history: readonly RsfHistorySnapshot[],
  protection: FileProtection,
): Promise<VersionHistoryChoice | null> {
  let dispose = (): void => {};
  const closed = openSidePanel<VersionHistoryChoice | null>(
    { title: t('dialog.versionHistory.title'), icon: History, fallback: null, key: 'sheet.versionHistory' },
    (body, buttons, apply) => {
      const checkbox = el('input', {
        attrs: { type: 'checkbox', 'data-autofocus': 'true' },
      }) as HTMLInputElement;
      checkbox.checked = current;
      const cap = capChoices(maxOverride);
      const versions = versionList(history, protection, (index) => apply({ kind: 'restore', index }));
      dispose = protection.onChange(versions.follow);
      body.append(
        formSection(null, [
          formCheck(checkbox, t('dialog.versionHistory.label')),
          el('p', { className: 'dialog-note', text: t('dialog.versionHistory.note') }),
          helpDetails(tFormatted('dialog.versionHistory.help')),
        ]),
        formSection(t('dialog.versionHistory.keep'), [cap.element]),
        versions.element,
      );
      buttons.append(
        dialogButton(t('dialog.versionHistory.ok'), true, false, () =>
          apply({ kind: 'save', enabled: checkbox.checked, maxOverride: cap.read() }),
        ),
      );
    },
  );
  return closed.finally(() => dispose());
}

/** The kept-versions cap: default / an explicit number / as many as a file can have. */
function capChoices(maxOverride: number | null | undefined): {
  element: HTMLElement;
  read: () => number | null | undefined;
} {
  const mode: CapMode = maxOverride === undefined ? 'default' : maxOverride === null ? 'unlimited' : 'custom';
  const radio = (value: CapMode): HTMLInputElement => {
    const input = el('input', {
      attrs: { type: 'radio', name: 'version-history-max-mode', value },
    }) as HTMLInputElement;
    input.checked = mode === value;
    return input;
  };
  const defaultRadio = radio('default');
  const customRadio = radio('custom');
  const unlimitedRadio = radio('unlimited');
  const customInput = el('input', {
    className: 'field-short version-history-max-input',
    attrs: {
      type: 'number',
      min: '1',
      max: String(MAX_RSF_HISTORY_SNAPSHOTS),
      step: '1',
      'aria-label': t('dialog.versionHistory.maxCustom'),
    },
  }) as HTMLInputElement;
  customInput.value = String(typeof maxOverride === 'number' ? maxOverride : DEFAULT_HISTORY_SNAPSHOT_LIMIT);
  const refreshCustomInput = (): void => {
    customInput.disabled = !customRadio.checked;
  };
  refreshCustomInput();
  for (const r of [defaultRadio, customRadio, unlimitedRadio]) {
    r.addEventListener('change', refreshCustomInput);
  }
  const element = el('div', { className: 'form-choices', attrs: { role: 'radiogroup' } }, [
    formCheck(defaultRadio, t('dialog.versionHistory.maxDefault', { n: DEFAULT_HISTORY_SNAPSHOT_LIMIT })),
    el('div', { className: 'form-inline' }, [
      formCheck(customRadio, t('dialog.versionHistory.maxCustom')),
      customInput,
    ]),
    formCheck(unlimitedRadio, t('dialog.versionHistory.maxUnlimited', { n: MAX_RSF_HISTORY_SNAPSHOTS })),
  ]);
  const read = (): number | null | undefined => {
    if (unlimitedRadio.checked) {
      return null;
    }
    if (customRadio.checked) {
      const parsed = Math.round(Number(customInput.value));
      return Number.isFinite(parsed)
        ? Math.max(1, Math.min(MAX_RSF_HISTORY_SNAPSHOTS, parsed))
        : DEFAULT_HISTORY_SNAPSHOT_LIMIT;
    }
    return undefined;
  };
  return { element, read };
}

/**
 * The kept versions, newest first, each with Preview and Restore. `index`
 * still refers to the caller's oldest-first `history`. `follow` turns Restore
 * on or off with the protection of the file, and says why it is off.
 */
function versionList(
  history: readonly RsfHistorySnapshot[],
  protection: FileProtection,
  restore: (index: number) => void,
): { element: HTMLElement; follow: () => void } {
  if (history.length === 0) {
    const none = emptyState(t('dialog.versionHistory.countNone'));
    return { element: formSection(t('dialog.versionHistory.versions'), [none]), follow: () => {} };
  }
  const list = el('ul', { className: 'entry-list', attrs: { tabindex: '-1' } });
  const restoreButtons: HTMLButtonElement[] = [];
  for (let index = history.length - 1; index >= 0; index--) {
    const snapshot = history[index];
    const previous = index > 0 ? history[index - 1] : null;
    const restoreButton = textButton({
      label: t('dialog.versionHistory.restore'),
      onClick: () => restore(index),
    });
    restoreButtons.push(restoreButton);
    list.append(
      el('li', { className: 'entry-row' }, [
        el('span', { className: 'entry-row-text', text: formatDateTime(snapshot.timestamp) }),
        el('div', { className: 'button-row version-history-entry-actions' }, [
          textButton({
            label: t('dialog.versionHistory.preview'),
            onClick: () =>
              openVersionHistoryPreview(
                snapshot,
                formatDateTime(snapshot.timestamp),
                previous ? { snapshot: previous, when: formatDateTime(previous.timestamp) } : null,
              ),
          }),
          restoreButton,
        ]),
      ]),
    );
  }
  const unprotect = textButton({
    label: t('menu.file.unprotectBook'),
    onClick: () => {
      protection.turnOff();
      // This button is gone now. The list takes the keyboard rather than a Restore, which a held Enter would press.
      list.focus();
    },
  });
  const blocked = [
    callout('info', t('dialog.versionHistory.protected'), Lock),
    el('div', { className: 'button-row' }, [unprotect]),
  ];
  const follow = (): void => {
    const isOn = protection.isOn();
    for (const part of blocked) {
      part.hidden = !isOn;
    }
    for (const button of restoreButtons) {
      button.disabled = isOn;
    }
  };
  follow();
  const element = formSection(t('dialog.versionHistory.versions'), [
    el('p', { className: 'dialog-note', text: t('dialog.versionHistory.count', { n: history.length }) }),
    ...blocked,
    list,
  ]);
  return { element, follow };
}
