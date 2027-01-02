// SPDX-License-Identifier: MIT
/**
 * The encoding, BOM and line endings a CSV or text file is saved with, and
 * what that changes: chosen for a save made now (File > Export > Save with
 * Options…), or for the next one (File > This File > Encoding & Line Endings…).
 */
import type { Tab } from '../../app/state';
import { t } from '../../app/i18n';
import { withNote } from '../../app/list-text';
import { WRITTEN_ENCODING_IDS } from '../../core/csv/encoding';
import type { LosslessDocument } from '../../core/csv/lossless-document';
import { KEEP_SAVE_OPTIONS, type SaveOptions } from '../../core/csv/serializer';
import { isCsv } from '../../core/editor-document';
import { callout } from '../callout';
import { disclosure } from '../components/disclosure';
import { el } from '../dom';
import { tFormatted } from '../formatted-text';
import { lineEndingLabel, textLineEndingLabel } from '../status-bar/format';
import { changeList, saveEffectList } from './csv/changes';
import { formField, formSection } from './form-layout';
import { dialogButton, helpDetails, openDialog } from './shared';

/**
 * The edited cells, folded until opened: listing many of them takes a moment,
 * so the list is built the first time it opens. None when nothing is edited.
 */
function editedCellsDetails(doc: LosslessDocument): HTMLElement[] {
  if (doc.editCount === 0) {
    return [];
  }
  const { element: details, body } = disclosure(
    t('csvChanges.show', { n: doc.editCount.toLocaleString('en-US') }),
    { className: 'csv-changes-details' },
  );
  let built = false;
  details.addEventListener('toggle', () => {
    if (details.open && !built) {
      built = true;
      body.append(...changeList(doc, null));
    }
  });
  return [details];
}

/** Asks how to write a CSV or text file, or gives null when cancelled. `downloadNote` says that it will be downloaded. */
export const chooseSaveOptions = (tab: Tab, downloadNote: string | null): Promise<SaveOptions | null> =>
  chooseFormat(tab, {
    title: t('dialog.saveOptions.title'),
    note: downloadNote,
    ok: t('dialog.saveOptions.save'),
  });

/** Asks how the next save writes the file, which goes on unsaved until then. */
export const chooseWrittenFormat = (tab: Tab): Promise<SaveOptions | null> =>
  chooseFormat(tab, {
    title: t('dialog.writtenFormat.title'),
    note: t('dialog.writtenFormat.note'),
    ok: t('dialog.writtenFormat.apply'),
  });

function chooseFormat(
  tab: Tab,
  words: { title: string; note: string | null; ok: string },
): Promise<SaveOptions | null> {
  const doc = isCsv(tab.doc) ? tab.doc : null;
  const file = doc ? { encoding: doc.encoding, bom: doc.bomLength > 0 } : tab.textFile;
  if (!file) {
    return Promise.resolve(null);
  }
  return openDialog<SaveOptions | null>(words.title, null, (body, buttons, close) => {
    const makeSelect = (
      labelText: string,
      options: Array<{ value: string; label: string }>,
    ): { row: HTMLElement; select: HTMLSelectElement } => {
      const select = el('select');
      for (const opt of options) {
        select.append(el('option', { text: opt.label, attrs: { value: opt.value } }));
      }
      return { row: formField(labelText, select), select };
    };

    const keep = t('dialog.saveOptions.keep');
    const lineEndingNow = tab.textFile
      ? textLineEndingLabel(tab.textFile)
      : doc
        ? lineEndingLabel(doc, false)
        : '';
    const encoding = makeSelect(t('dialog.saveOptions.encoding'), [
      { value: 'keep', label: withNote(keep, t(`encoding.${file.encoding}`)) },
      ...WRITTEN_ENCODING_IDS.map((id) => ({ value: id, label: t(`encoding.${id}`) })),
    ]);
    const bom = makeSelect(t('dialog.saveOptions.bom'), [
      {
        value: 'keep',
        label: withNote(keep, t(file.bom ? 'status.bom.yes' : 'status.bom.no')),
      },
      { value: 'add', label: t('dialog.saveOptions.bom.add') },
      { value: 'remove', label: t('dialog.saveOptions.bom.remove') },
    ]);
    const lineEnding = makeSelect(t('dialog.saveOptions.lineEnding'), [
      { value: 'keep', label: withNote(keep, lineEndingNow) },
      { value: 'crlf', label: 'CRLF (\\r\\n)' },
      { value: 'lf', label: 'LF (\\n)' },
      { value: 'cr', label: 'CR (\\r)' },
    ]);

    const reencodeWarning = callout(
      'warning',
      tFormatted(doc ? 'dialog.saveOptions.reencodeWarning' : 'dialog.saveOptions.reencodeTextWarning'),
    );
    const undecodableWarning = callout('warning', tFormatted('dialog.saveOptions.undecodableWarning'));
    const chosen = (): SaveOptions => ({
      encoding: encoding.select.value as SaveOptions['encoding'],
      bom: bom.select.disabled ? 'keep' : (bom.select.value as SaveOptions['bom']),
      lineEnding: lineEnding.select.value as SaveOptions['lineEnding'],
    });
    // A table that is in no file has no original bytes a save could keep.
    const effect = !doc || tab.neverSaved || doc.isInNoFile ? null : saveEffectList(doc, KEEP_SAVE_OPTIONS);
    const updateState = () => {
      const enc = encoding.select.value;
      const effective = enc === 'keep' ? file.encoding : enc;
      bom.select.disabled = effective !== 'utf-8';
      reencodeWarning.hidden = effective === file.encoding;
      undecodableWarning.hidden = reencodeWarning.hidden || !tab.textFile?.undecodable;
      effect?.update(chosen());
    };
    const now = tab.saveAs ?? KEEP_SAVE_OPTIONS;
    encoding.select.value = now.encoding;
    bom.select.value = now.bom;
    lineEnding.select.value = now.lineEnding;
    for (const field of [encoding, bom, lineEnding]) {
      field.select.addEventListener('change', updateState);
    }
    updateState();

    body.append(
      formSection(null, [encoding.row, bom.row, lineEnding.row, reencodeWarning, undecodableWarning]),
    );
    if (doc && effect) {
      body.append(formSection(t('csvChanges.effectTitle'), [effect.element, ...editedCellsDetails(doc)]));
    }
    if (words.note) {
      body.append(callout('info', words.note));
    }
    if (doc) {
      body.append(helpDetails(tFormatted('dialog.saveOptions.injectionWarning')));
    }

    buttons.append(
      dialogButton(t('dialog.saveOptions.cancel'), false, false, () => close(null)),
      dialogButton(words.ok, true, true, () => close(chosen())),
    );
  });
}
