// SPDX-License-Identifier: MIT
/** Data > Compare Two Files…: which two files to compare, open ones or files from the device. */
import { FolderOpen } from 'lucide';
import { t } from '../../app/i18n';
import type { OpenedFile } from '../../app/file-access';
import type { CompareFileChoice, CompareFilesInput } from '../../app/ports/ui-port';
import { decideOrder } from '../../core/compare/file-order';
import { textButton } from '../components/button';
import { el } from '../dom';
import { formField } from './form-layout';
import { dialogButton, openDialog } from './shared';

type Side = 'left' | 'right';

/** One side's list: the open files, and the file last picked from the device. */
class FileSlot {
  readonly select = el('select');
  readonly field: HTMLElement;
  private picked: OpenedFile | null = null;

  constructor(side: Side, input: CompareFilesInput, onPick: () => void, onChange: () => void) {
    this.select.append(
      el('option', { text: t('compareFiles.none'), attrs: { value: '' } }),
      ...input.tabs.map(({ id, name }) => el('option', { text: name, attrs: { value: `tab:${id}` } })),
    );
    const start = input[side];
    this.select.value = start === null ? '' : `tab:${start}`;
    this.select.addEventListener('change', onChange);
    this.field = formField(t(`compareFiles.${side}`), this.select);
    this.field.append(
      textButton({
        label: t('compareFiles.pick'),
        icon: FolderOpen,
        small: true,
        className: 'form-add',
        attrs: { 'aria-label': t(`compareFiles.${side}Pick`) },
        onClick: onPick,
      }),
    );
  }

  pick(file: OpenedFile): void {
    this.picked = file;
    this.select.querySelector('option[value="file"]')?.remove();
    this.select.append(el('option', { text: file.name, attrs: { value: 'file' } }));
    this.select.value = 'file';
  }

  get choice(): CompareFileChoice | null {
    const { value } = this.select;
    if (value === 'file') {
      return this.picked && { file: this.picked };
    }
    return value === '' ? null : { tabId: value.slice('tab:'.length) };
  }
}

/** Resolves with the two files, or null when cancelled. */
export function chooseFilesToCompare(
  input: CompareFilesInput,
): Promise<{ left: CompareFileChoice; right: CompareFileChoice } | null> {
  return openDialog<{ left: CompareFileChoice; right: CompareFileChoice } | null>(
    t('compareFiles.title'),
    null,
    (body, buttons, close) => {
      const compare = dialogButton(t('compareFiles.compare'), true, true, () => {
        const left = slots.left.choice;
        const right = slots.right.choice;
        if (left && right) close({ left, right });
      });
      const refresh = (): void => {
        compare.disabled = !slots.left.choice || !slots.right.choice;
      };
      const pickFor = async (side: Side): Promise<void> => {
        const files = await input.pickFiles();
        if (files.length > 1) {
          // Two picked at once fill both sides, the earlier file on the left.
          const dated = files.map(({ name, stamp }) => ({ name, lastModified: stamp?.lastModified ?? null }));
          const { swap } = decideOrder(dated[0], dated[1]);
          slots.left.pick(files[swap ? 1 : 0]);
          slots.right.pick(files[swap ? 0 : 1]);
        } else if (files.length === 1) {
          slots[side].pick(files[0]);
        }
        refresh();
      };
      const slots: Record<Side, FileSlot> = {
        left: new FileSlot('left', input, () => void pickFor('left'), refresh),
        right: new FileSlot('right', input, () => void pickFor('right'), refresh),
      };
      body.append(
        el('p', { text: t('compareFiles.intro') }),
        slots.left.field,
        slots.right.field,
        el('p', { className: 'dialog-note', text: t('compareFiles.note') }),
      );
      buttons.append(
        dialogButton(t('compareFiles.cancel'), false, false, () => close(null)),
        compare,
      );
      refresh();
    },
  );
}
