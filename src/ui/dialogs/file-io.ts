// SPDX-License-Identifier: MIT
import { isCsv } from '../../core/editor-document';
import type { Tab } from '../../app/state';
import type { ConvertReason } from '../../app/commands';
import { formatShortDateTime, t } from '../../app/i18n';
import type { RecentFileChoice, XlsxExportChoice } from '../../app/ui-port';
import type { DelimiterId } from '../../core/csv/byte-csv-parser';
import type { CsvExportOptions, CsvLineEnding } from '../../core/interchange/csv-export';
import { ENCODING_IDS, WRITTEN_ENCODING_IDS, type EncodingId } from '../../core/csv/encoding';
import { OPEN_AS_KINDS, type OpenAsKind } from '../../core/interchange/open-kind';
import { cellLabel } from '../../core/formula';
import { checkNewRsfPassword, PASSWORD_MIN_CHARACTERS } from '../../core/workbook/rsf-encryption';
import { setSuppressHistoryCapWarning } from '../../app/settings';
import { storageSharedWithOtherLocalFiles } from '../../app/storage';
import {
  KEEP_SAVE_OPTIONS,
  type NcrCellReport,
  type SaveOptions,
  type UnrepresentableCell,
} from '../../core/csv/serializer';
import type { LosslessDocument } from '../../core/csv/lossless-document';
import { callout } from '../callout';
import { el } from '../dom';
import { tFormatted, tFormattedParagraph } from '../formatted-text';
import { changeList, saveEffectList } from './csv-changes';
import { formCheck, formField, formGrid, formSection } from './form-layout';
import { atStart, cellList, dialogButton, helpDetails, openDialog, submitOnEnter } from './shared';

/**
 * The edited cells, folded until opened: listing many of them takes a moment,
 * so the list is built the first time it opens. None when nothing is edited.
 */
function editedCellsDetails(doc: LosslessDocument): HTMLElement[] {
  if (doc.editCount === 0) {
    return [];
  }
  const details = el('details', { className: 'csv-changes-details' }, [
    el('summary', { text: t('csvChanges.show', { n: doc.editCount.toLocaleString('en-US') }) }),
  ]);
  let built = false;
  details.addEventListener('toggle', () => {
    if (details.open && !built) {
      built = true;
      details.append(...changeList(doc, null));
    }
  });
  return [details];
}

/**
 * File I/O and CSV/RSF conversion dialogs: save options, encoding/delimiter
 * reopen, RSF/CSV/XLSX/JSON save and export, and the NCR/unrepresentable-character
 * warnings that accompany them. Extracted from `Dialogs` as a cohesive slice
 * (see issue #133, mirroring `FileIoCommands` in `src/app/commands/file-io.ts`)
 * — `Dialogs` still implements the same `UiPort` dialog surface, delegating to
 * an instance of this class.
 */
export class FileIoDialogs {
  /**
   * Ask for the filename to create in Google Drive, preselected with the
   * document's current name. Enter confirms and Escape cancels — both ignored
   * while an IME composition is in progress, so committing a Japanese
   * candidate with Enter never submits the dialog by accident. A blank name is
   * refused rather than silently creating an unnamed file in the user's Drive.
   */
  promptDriveName(suggested: string): Promise<string | null> {
    return openDialog<string | null>(
      t('dialog.driveName.title'),
      null,
      (body, buttons, close) => {
        const inputId = 'drive-name-input';
        const input = el('input', {
          className: 'sheet-name-input',
          attrs: { type: 'text', id: inputId, 'data-autofocus': 'true' },
        }) as HTMLInputElement;
        input.value = suggested;
        body.append(formField(t('dialog.driveName.label'), input, t('dialog.driveName.note')));

        const okButton = dialogButton(t('dialog.driveName.ok'), true, false, () => submit());
        const refresh = (): boolean => {
          const ok = input.value.trim().length > 0;
          okButton.disabled = !ok;
          return ok;
        };
        const submit = (): void => {
          if (refresh()) close(input.value.trim());
        };
        let composing = false;
        input.addEventListener('compositionstart', () => {
          composing = true;
        });
        input.addEventListener('compositionend', () => {
          composing = false;
          refresh();
        });
        input.addEventListener('input', () => {
          if (!composing) refresh();
        });
        submitOnEnter(input, submit);
        refresh();
        buttons.append(
          dialogButton(t('dialog.driveName.cancel'), false, false, () => close(null)),
          okButton,
        );
      },
      'sm',
    );
  }

  chooseSaveOptions(tab: Tab, downloadNote: string | null): Promise<SaveOptions | null> {
    const doc = tab.doc;
    if (!isCsv(doc)) {
      // Save-with-options applies only to byte-preserving CSV documents.
      return Promise.resolve(null);
    }
    return openDialog<SaveOptions | null>(t('dialog.saveOptions.title'), null, (body, buttons, close) => {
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
      const encoding = makeSelect(t('dialog.saveOptions.encoding'), [
        { value: 'keep', label: `${keep} (${t(`encoding.${doc.encoding}`)})` },
        ...WRITTEN_ENCODING_IDS.map((id) => ({ value: id, label: t(`encoding.${id}`) })),
      ]);
      const bom = makeSelect(t('dialog.saveOptions.bom'), [
        {
          value: 'keep',
          label: `${keep} (${doc.bomLength > 0 ? t('status.bom.yes') : t('status.bom.no')})`,
        },
        { value: 'add', label: t('dialog.saveOptions.bom.add') },
        { value: 'remove', label: t('dialog.saveOptions.bom.remove') },
      ]);
      const lineEnding = makeSelect(t('dialog.saveOptions.lineEnding'), [
        { value: 'keep', label: keep },
        { value: 'crlf', label: 'CRLF (\\r\\n)' },
        { value: 'lf', label: 'LF (\\n)' },
        { value: 'cr', label: 'CR (\\r)' },
      ]);

      const reencodeWarning = callout('warning', tFormatted('dialog.saveOptions.reencodeWarning'));
      reencodeWarning.hidden = true;
      const chosen = (): SaveOptions => ({
        encoding: encoding.select.value as SaveOptions['encoding'],
        bom: bom.select.disabled ? 'keep' : (bom.select.value as SaveOptions['bom']),
        lineEnding: lineEnding.select.value as SaveOptions['lineEnding'],
      });
      // A new CSV has no original file whose bytes a save could keep.
      const effect = tab.neverSaved ? null : saveEffectList(doc, KEEP_SAVE_OPTIONS);
      const updateState = () => {
        const enc = encoding.select.value;
        const effective = enc === 'keep' ? doc.encoding : enc;
        bom.select.disabled = effective !== 'utf-8';
        reencodeWarning.hidden = enc === 'keep' || enc === doc.encoding;
        effect?.update(chosen());
      };
      for (const field of [encoding, bom, lineEnding]) {
        field.select.addEventListener('change', updateState);
      }
      updateState();

      body.append(formSection(null, [encoding.row, bom.row, lineEnding.row, reencodeWarning]));
      if (effect) {
        body.append(formSection(t('csvChanges.effectTitle'), [effect.element, ...editedCellsDetails(doc)]));
      }
      if (downloadNote) {
        body.append(callout('info', downloadNote));
      }
      body.append(helpDetails(tFormatted('dialog.saveOptions.injectionWarning')));

      buttons.append(
        dialogButton(t('dialog.saveOptions.cancel'), false, false, () => close(null)),
        dialogButton(t('dialog.saveOptions.save'), true, true, () => close(chosen())),
      );
    });
  }

  /** Cancel is autofocused, not primary-styled — matches `confirmUndecodableEdit`'s convention for the same kind of fidelity-loss risk. */
  confirmUnrepresentable(encodingLabel: string, cells: UnrepresentableCell[]): Promise<boolean> {
    return openDialog(
      t('dialog.unrepresentable.title'),
      false,
      (body, buttons, close) => {
        body.append(tFormattedParagraph('dialog.unrepresentable.message', { encoding: encodingLabel }));
        body.append(
          el('p', {
            className: 'dialog-note',
            text: t('dialog.unrepresentable.list', {
              list: cellList(cells, (i) => ` (${cells[i].chars.slice(0, 5).join(' ')})`),
            }),
          }),
        );
        buttons.append(
          dialogButton(t('dialog.unrepresentable.cancel'), false, true, () => close(false)),
          dialogButton(t('dialog.unrepresentable.continueNcr'), true, false, () => close(true)),
        );
      },
      'sm',
    );
  }

  notifyNcr(reports: NcrCellReport[]): Promise<void> {
    const total = reports.reduce((sum, r) => sum + r.count, 0);
    return openDialog<void>(
      t('dialog.ncrDone.title'),
      undefined,
      (body, buttons, close) => {
        body.append(
          el('p', {
            text: t('dialog.ncrDone.message', {
              count: total,
              cells: reports.length,
              list: cellList(reports, (i) => `: ${reports[i].count}`),
            }),
          }),
        );
        buttons.append(dialogButton(t('dialog.ok'), true, true, () => close(undefined)));
      },
      'sm',
    );
  }

  confirmUndecodableEdit(cells: Array<{ row: number; col: number }>): Promise<boolean> {
    return openDialog(
      t('dialog.undecodableEdit.title'),
      false,
      (body, buttons, close) => {
        body.append(el('p', { text: t('dialog.undecodableEdit.message', { list: cellList(cells) }) }));
        buttons.append(
          dialogButton(t('dialog.undecodableEdit.cancel'), false, true, () => close(false)),
          dialogButton(t('dialog.undecodableEdit.continue'), true, false, () => close(true)),
        );
      },
      'sm',
    );
  }

  /** Saving a JSONL file whose edited cells no longer hold what their value was: a number that is now a word. */
  confirmJsonlTypeChange(cells: Array<{ row: number; col: number }>): Promise<boolean> {
    return openDialog(
      t('dialog.jsonlTypeChange.title'),
      false,
      (body, buttons, close) => {
        // Named as the formula bar names them.
        const list = cellList(cells, undefined, cellLabel);
        body.append(el('p', { text: t('dialog.jsonlTypeChange.message', { list }) }));
        buttons.append(
          dialogButton(t('dialog.jsonlTypeChange.cancel'), false, true, () => close(false)),
          dialogButton(t('dialog.jsonlTypeChange.continue'), true, false, () => close(true)),
        );
      },
      'sm',
    );
  }

  chooseReopen(tab: Tab): Promise<{ encoding: EncodingId; delimiter: DelimiterId } | null> {
    const doc = tab.doc;
    if (!isCsv(doc)) {
      // Reinterpretation applies only to byte-preserving CSV documents.
      return Promise.resolve(null);
    }
    return openDialog<{ encoding: EncodingId; delimiter: DelimiterId } | null>(
      t('dialog.reopen.title'),
      null,
      (body, buttons, close) => {
        const encodingSelect = el('select');
        for (const enc of ENCODING_IDS) {
          encodingSelect.append(el('option', { text: t(`encoding.${enc}`), attrs: { value: enc } }));
        }
        encodingSelect.value = doc.encoding;
        const delimiterSelect = el('select');
        for (const [value, key] of [
          [',', 'status.delimiter.comma'],
          [';', 'status.delimiter.semicolon'],
          ['\t', 'status.delimiter.tab'],
        ] as const) {
          delimiterSelect.append(el('option', { text: t(key), attrs: { value } }));
        }
        delimiterSelect.value = doc.delimiter;
        body.append(
          formGrid([
            formField(t('dialog.reopen.encoding'), encodingSelect),
            formField(t('dialog.reopen.delimiter'), delimiterSelect),
          ]),
          callout(tab.doc.isDirty ? 'warning' : 'info', tFormatted('dialog.reopen.warning')),
        );
        buttons.append(
          dialogButton(t('dialog.reopen.cancel'), false, false, () => close(null)),
          dialogButton(t('dialog.reopen.apply'), true, true, () =>
            close({
              encoding: encodingSelect.value as EncodingId,
              delimiter: delimiterSelect.value as DelimiterId,
            }),
          ),
        );
      },
    );
  }

  /**
   * Which kind of document to open a file as, when its name and content do not
   * say (`'open'`), or to read the current file as again (`'reopen'`). Each kind
   * has a line saying what it is, so the choice does not depend on knowing the
   * app's file-type names. Resolves to the kind chosen, or null when cancelled.
   */
  chooseFileType(name: string, purpose: 'open' | 'reopen'): Promise<OpenAsKind | null> {
    const reopen = purpose === 'reopen';
    return openDialog<OpenAsKind | null>(
      t(reopen ? 'dialog.fileType.reopenTitle' : 'dialog.fileType.openTitle'),
      null,
      (body, buttons, close) => {
        body.append(
          el('p', {
            text: t(reopen ? 'dialog.fileType.reopenMessage' : 'dialog.fileType.openMessage', { name }),
          }),
        );
        const list = el('ul', { className: 'file-type-list' });
        for (const kind of OPEN_AS_KINDS) {
          const button = el(
            'button',
            {
              className: 'file-type-choice',
              attrs: { type: 'button', ...(kind === OPEN_AS_KINDS[0] ? { 'data-autofocus': 'true' } : {}) },
            },
            [
              el('span', { className: 'file-type-choice-name', text: t(`dialog.fileType.kind.${kind}`) }),
              el('span', { className: 'file-type-choice-note', text: t(`dialog.fileType.note.${kind}`) }),
            ],
          );
          button.addEventListener('click', () => close(kind));
          list.append(el('li', {}, [button]));
        }
        body.append(list);
        if (reopen) {
          body.append(callout('warning', tFormatted('dialog.fileType.reopenWarning')));
        }
        buttons.append(dialogButton(t('dialog.fileType.cancel'), false, false, () => close(null)));
      },
    );
  }

  /** Explain and confirm the explicit CSV -> RSF spreadsheet conversion. */
  confirmConvert(reason: ConvertReason, name: string): Promise<boolean> {
    return openDialog(t('dialog.convert.title'), false, (body, buttons, close) => {
      body.append(tFormattedParagraph(`dialog.convert.${reason}`, { name }));
      // The explicit command opens a new tab (source preserved); the implicit
      // conversions convert the current tab in place.
      const noteKey = reason === 'command' ? 'dialog.convert.commandNote' : 'dialog.convert.note';
      body.append(callout('impact', tFormatted(noteKey)));
      buttons.append(
        dialogButton(t('dialog.convert.cancel'), false, false, () => close(false)),
        dialogButton(t('dialog.convert.ok'), true, true, () => close(true)),
      );
    });
  }

  /**
   * Ask for the password of an encrypted `.rsf` file. `retry` adds a line saying
   * the last password was refused. Enter opens and Escape cancels, both ignored
   * during an IME composition, and an empty password is refused. The password is
   * returned exactly as typed, never trimmed.
   */
  promptRsfPassword(name: string, retry: boolean): Promise<string | null> {
    return openDialog<string | null>(t('dialog.rsfPassword.title'), null, (body, buttons, close) => {
      body.append(el('p', { text: t('dialog.rsfPassword.message', { name }) }));
      if (retry) {
        body.append(el('p', { className: 'dialog-note', text: t('dialog.rsfPassword.retry') }));
      }
      const input = el('input', {
        className: 'sheet-name-input',
        attrs: { type: 'password', autocomplete: 'current-password', 'data-autofocus': 'true' },
      }) as HTMLInputElement;
      body.append(formField(t('dialog.rsfPassword.label'), input, t('dialog.rsfPassword.note')));

      const okButton = dialogButton(t('dialog.rsfPassword.ok'), true, false, () => submit());
      const refresh = (): boolean => {
        const ok = input.value.length > 0;
        okButton.disabled = !ok;
        return ok;
      };
      const submit = (): void => {
        if (refresh()) close(input.value);
      };
      let composing = false;
      input.addEventListener('compositionstart', () => {
        composing = true;
      });
      input.addEventListener('compositionend', () => {
        composing = false;
        refresh();
      });
      input.addEventListener('input', () => {
        if (!composing) refresh();
      });
      submitOnEnter(input, submit);
      refresh();
      buttons.append(
        dialogButton(t('dialog.rsfPassword.cancel'), false, false, () => close(null)),
        okButton,
      );
    });
  }

  /**
   * Ask for a new password to encrypt `name` under. The password is typed
   * twice, must be long enough, and the two entries must match (compared after
   * NFC, the form the password is keyed in). The warning says a lost password
   * cannot be recovered. Enter confirms once the entries are valid, Escape
   * cancels, and both are ignored during an IME composition. Null when cancelled.
   */
  promptNewRsfPassword(name: string): Promise<string | null> {
    return openDialog<string | null>(t('dialog.rsfEncrypt.title'), null, (body, buttons, close) => {
      body.append(
        el('p', { text: t('dialog.rsfEncrypt.message', { name }) }),
        callout('warning', tFormatted('dialog.rsfEncrypt.warning')),
      );
      const attrs = { type: 'password', autocomplete: 'new-password' };
      const first = el('input', {
        className: 'sheet-name-input',
        attrs: { ...attrs, 'data-autofocus': 'true' },
      }) as HTMLInputElement;
      const second = el('input', { className: 'sheet-name-input', attrs }) as HTMLInputElement;
      const problem = el('p', { className: 'dialog-note' });
      body.append(
        formField(
          t('dialog.rsfPassword.label'),
          first,
          t('dialog.rsfEncrypt.note', { count: String(PASSWORD_MIN_CHARACTERS) }),
        ),
        formField(t('dialog.rsfEncrypt.confirm'), second),
        problem,
      );

      const same = (a: string, b: string): boolean => a.normalize('NFC') === b.normalize('NFC');
      // What to say about the entries as they stand; empty when there is nothing to say yet.
      const message = (): string => {
        const password = first.value;
        const refused = password.length > 0 ? checkNewRsfPassword(password) : null;
        if (refused === 'password-too-short') {
          return t('dialog.rsfEncrypt.tooShort', { count: String(PASSWORD_MIN_CHARACTERS) });
        }
        if (refused === 'password-too-long') {
          return t('dialog.rsfEncrypt.tooLong');
        }
        if (second.value.length > 0 && !same(password, second.value)) {
          return t('dialog.rsfEncrypt.mismatch');
        }
        return '';
      };
      const usable = (): boolean =>
        first.value.length > 0 &&
        checkNewRsfPassword(first.value) === null &&
        same(first.value, second.value);

      const okButton = dialogButton(t('dialog.rsfEncrypt.ok'), true, false, () => submit());
      const refresh = (): boolean => {
        problem.textContent = message();
        okButton.disabled = !usable();
        return !okButton.disabled;
      };
      const submit = (): void => {
        if (refresh()) {
          close(first.value);
        }
      };
      for (const input of [first, second]) {
        let composing = false;
        input.addEventListener('compositionstart', () => {
          composing = true;
        });
        input.addEventListener('compositionend', () => {
          composing = false;
          refresh();
        });
        input.addEventListener('input', () => {
          if (!composing) refresh();
        });
        submitOnEnter(input, submit);
      }
      refresh();
      buttons.append(
        dialogButton(t('dialog.rsfPassword.cancel'), false, false, () => close(null)),
        okButton,
      );
    });
  }

  /** Explain that spreadsheet documents are saved in the .rsf format. */
  explainRsfSave(name: string): Promise<boolean> {
    return openDialog(t('dialog.rsfSave.title'), false, (body, buttons, close) => {
      body.append(tFormattedParagraph('dialog.rsfSave.message', { name }));
      body.append(
        callout('impact', tFormatted('dialog.rsfSave.note')),
        helpDetails(tFormatted('dialog.rsfSave.help')),
      );
      buttons.append(
        dialogButton(t('dialog.rsfSave.cancel'), false, false, () => close(false)),
        dialogButton(t('dialog.rsfSave.ok'), true, true, () => close(true)),
      );
    });
  }

  /**
   * Warn, before a save actually happens, that saving now will drop the
   * oldest recorded version-history snapshot because this file's
   * retained-snapshot cap (`max`) has been reached. The "don't show again"
   * checkbox defaults off; when checked and the save is confirmed, the
   * suppression is persisted locally so future saves (of any file, in this
   * browser) skip the warning until re-enabled from Sheet ▸ File Version
   * History…'s own settings are changed again — it is a browser preference,
   * never written into the file.
   */
  confirmHistoryCapExceeded(name: string, max: number): Promise<boolean> {
    return openDialog(t('dialog.historyCapExceeded.title'), false, (body, buttons, close) => {
      body.append(el('p', { text: t('dialog.historyCapExceeded.message', { name, max }) }));
      const checkbox = el('input', {
        attrs: { type: 'checkbox', id: 'history-cap-exceeded-suppress' },
      }) as HTMLInputElement;
      body.append(formCheck(checkbox, t('dialog.historyCapExceeded.suppress')));
      buttons.append(
        dialogButton(t('dialog.historyCapExceeded.cancel'), false, true, () => close(false)),
        dialogButton(t('dialog.historyCapExceeded.ok'), true, false, () => {
          if (checkbox.checked) {
            setSuppressHistoryCapWarning(true);
          }
          close(true);
        }),
      );
    });
  }

  /**
   * CSV export options: encoding, delimiter, quoting, line-ending style, and
   * BOM behavior, with the lossy-conversion explanation. Exporting requires
   * pressing the explicit Export button (Cancel/Escape resolve null); the
   * BOM control is disabled — with an explanation — for encodings where a
   * BOM does not apply. Values are validated against the chosen encoding by
   * the caller. `currentDelimiter` is the source document's own delimiter,
   * shown as the "keep" option's effective value.
   */
  chooseExportCsv(name: string, currentDelimiter: DelimiterId): Promise<CsvExportOptions | null> {
    return this.chooseExportSeparated('Csv', name, currentDelimiter);
  }

  /** The TSV export's options: those of {@link chooseExportCsv}, without the delimiter. */
  chooseExportTsv(name: string): Promise<CsvExportOptions | null> {
    return this.chooseExportSeparated('Tsv', name, null);
  }

  /** `currentDelimiter` is null when the format has only one. */
  private chooseExportSeparated(
    format: 'Csv' | 'Tsv',
    name: string,
    currentDelimiter: DelimiterId | null,
  ): Promise<CsvExportOptions | null> {
    const title = t(`dialog.export${format}.title`);
    return openDialog<CsvExportOptions | null>(title, null, (body, buttons, close) => {
      body.append(el('p', { text: t(`dialog.export${format}.message`, { name }) }));
      body.append(callout('info', tFormatted('dialog.exportCsv.warning')));
      body.append(helpDetails(tFormatted('dialog.exportCsv.notPreserved')));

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

      const encoding = makeSelect(t('dialog.exportCsv.encoding'), [
        ...WRITTEN_ENCODING_IDS.map((id) => ({ value: id, label: t(`encoding.${id}`) })),
      ]);
      const bom = makeSelect(t('dialog.exportCsv.bom'), [
        { value: 'omit', label: t('dialog.saveOptions.bom.remove') },
        { value: 'include', label: t('dialog.saveOptions.bom.add') },
      ]);
      const delimiterLabels: Record<DelimiterId, string> = {
        ',': t('status.delimiter.comma'),
        ';': t('status.delimiter.semicolon'),
        '\t': t('status.delimiter.tab'),
      };
      const delimiter =
        currentDelimiter === null
          ? null
          : makeSelect(t('dialog.exportCsv.delimiter'), [
              {
                value: 'keep',
                label: `${t('dialog.saveOptions.keep')} (${delimiterLabels[currentDelimiter]})`,
              },
              { value: ',', label: t('status.delimiter.comma') },
              { value: ';', label: t('status.delimiter.semicolon') },
              { value: '\t', label: t('status.delimiter.tab') },
            ]);
      const quoteStyle = makeSelect(t('dialog.exportCsv.quoteStyle'), [
        { value: 'minimal', label: t('dialog.exportCsv.quoteStyle.minimal') },
        { value: 'always', label: t('dialog.exportCsv.quoteStyle.always') },
      ]);
      const lineEnding = makeSelect(t('dialog.exportCsv.lineEnding'), [
        { value: 'crlf', label: 'CRLF (\\r\\n)' },
        { value: 'lf', label: 'LF (\\n)' },
        { value: 'cr', label: 'CR (\\r)' },
      ]);

      const bomNote = el('p', { className: 'dialog-note', text: t('dialog.exportCsv.bomNote') });
      const updateBom = () => {
        // The BOM is a choice only in UTF-8 (UTF-16 always gets one); the
        // control is disabled (and ignored) for the other encodings.
        bom.select.disabled = encoding.select.value !== 'utf-8';
      };
      encoding.select.addEventListener('change', updateBom);
      updateBom();

      body.append(
        formSection(null, [
          formGrid([encoding.row, bom.row]),
          bomNote,
          ...(delimiter
            ? [formGrid([delimiter.row, quoteStyle.row]), formGrid([lineEnding.row])]
            : [formGrid([quoteStyle.row, lineEnding.row])]),
        ]),
      );
      body.append(helpDetails(tFormatted('dialog.saveOptions.injectionWarning')));

      buttons.append(
        dialogButton(t('dialog.exportCsv.cancel'), false, true, () => close(null)),
        dialogButton(t(`dialog.export${format}.ok`), true, false, () =>
          close({
            encoding: encoding.select.value as EncodingId,
            bom: !bom.select.disabled && bom.select.value === 'include',
            lineEnding: lineEnding.select.value as CsvLineEnding,
            delimiter: delimiter ? (delimiter.select.value as CsvExportOptions['delimiter']) : '\t',
            quoteStyle: quoteStyle.select.value as CsvExportOptions['quoteStyle'],
          }),
        ),
      );
    });
  }

  /** Explain the XLSX export and ask whether formulas become their results; a CSV file (`workbook` false) has none. */
  chooseExportXlsx(name: string, workbook: boolean): Promise<XlsxExportChoice | null> {
    return openDialog<XlsxExportChoice | null>(t('dialog.exportXlsx.title'), null, (body, buttons, close) => {
      const values = el('input', { attrs: { type: 'checkbox' } }) as HTMLInputElement;
      const kind = workbook ? 'workbook' : 'table';
      body.append(el('p', { text: t(`dialog.exportXlsx.${kind}`, { name }) }));
      if (workbook) {
        body.append(formSection(null, [formCheck(values, t('dialog.exportXlsx.values'))]));
      }
      body.append(callout('info', tFormatted('dialog.exportXlsx.unchanged')));
      body.append(helpDetails(tFormatted(`dialog.exportXlsx.${kind}Help`)));
      buttons.append(
        dialogButton(t('dialog.exportXlsx.cancel'), false, false, () => close(null)),
        dialogButton(t('dialog.exportXlsx.ok'), true, true, () => close({ values: values.checked })),
      );
    });
  }

  /** Explain and confirm the lossy JSON export: calculated values only, one worksheet (see `chooseExportSheet`). */
  confirmExportJson(name: string): Promise<boolean> {
    return this.confirmExportRecords('Json', name);
  }

  /** The same for a JSONL export: one object on each line instead of one array. */
  confirmExportJsonl(name: string): Promise<boolean> {
    return this.confirmExportRecords('Jsonl', name);
  }

  private confirmExportRecords(format: 'Json' | 'Jsonl', name: string): Promise<boolean> {
    const key = `dialog.export${format}`;
    return openDialog(t(`${key}.title`), false, (body, buttons, close) => {
      body.append(el('p', { text: t(`${key}.message`, { name }) }));
      body.append(callout('info', tFormatted('dialog.exportJson.warning')));
      body.append(helpDetails(tFormatted(`${key}.notPreserved`)));
      buttons.append(
        dialogButton(t('dialog.exportJson.cancel'), false, false, () => close(false)),
        dialogButton(t(`${key}.ok`), true, true, () => close(true)),
      );
    });
  }

  /**
   * File > Open Recent…: one button per recently opened file (newest first,
   * with when it was last opened), plus Clear List and Cancel. File names are
   * rendered as text, never HTML.
   */
  chooseRecentFile(entries: RecentFileChoice[]): Promise<string | 'clear' | null> {
    return openDialog<string | 'clear' | null>(
      t('dialog.recentFiles.title'),
      null,
      (body, buttons, close) => {
        // Files on this device and files in Google Drive are listed apart,
        // each under its own heading; with only one kind, no heading.
        const groups = (['device', 'drive'] as const)
          .map((where) => ({ where, rows: entries.filter((entry) => entry.where === where) }))
          .filter((group) => group.rows.length > 0);
        const lists = groups.flatMap(({ where, rows }) => {
          const list = el('ul', { className: 'recent-files-list' });
          for (const entry of rows) {
            const button = el(
              'button',
              {
                className: 'recent-file',
                attrs: { type: 'button', ...(entry === entries[0] ? { 'data-autofocus': 'true' } : {}) },
              },
              [
                el('span', { className: 'recent-file-name', text: entry.name }),
                el('span', {
                  className: 'recent-file-time',
                  text: formatShortDateTime(entry.openedAt),
                }),
              ],
            );
            button.addEventListener('click', () => close(entry.id));
            list.append(el('li', {}, [button]));
          }
          if (groups.length === 1) {
            return [list];
          }
          const headingId = `recent-files-${where}`;
          list.setAttribute('aria-labelledby', headingId);
          return [
            el('h3', {
              className: 'recent-files-heading',
              text: t(`dialog.recentFiles.${where}`),
              attrs: { id: headingId },
            }),
            list,
          ];
        });
        body.append(
          el('p', { text: t('dialog.recentFiles.message') }),
          ...lists,
          el('p', {
            className: 'dialog-note',
            text: t(
              storageSharedWithOtherLocalFiles()
                ? 'dialog.recentFiles.noteSession'
                : 'dialog.recentFiles.note',
            ),
          }),
        );
        buttons.append(
          atStart(dialogButton(t('dialog.recentFiles.clear'), false, false, () => close('clear'))),
          dialogButton(t('dialog.recentFiles.cancel'), false, false, () => close(null)),
        );
      },
    );
  }

  /**
   * Choose which worksheet a multi-worksheet workbook exports to CSV. The
   * dialog states that CSV holds exactly one worksheet and that formulas are
   * written as their calculated values, so the choice doubles as the informed
   * confirmation of what the export will and will not contain.
   */
  chooseExportSheet(sheets: Array<{ id: string; name: string }>, currentId: string): Promise<string | null> {
    return openDialog<string | null>(
      t('dialog.exportSheet.title'),
      null,
      (body, buttons, close) => {
        const selectId = 'export-sheet-select';
        const select = el('select', {
          attrs: { id: selectId, 'data-autofocus': 'true' },
        }) as HTMLSelectElement;
        for (const sheet of sheets) {
          const option = el('option', { text: sheet.name, attrs: { value: sheet.id } }) as HTMLOptionElement;
          if (sheet.id === currentId) {
            option.selected = true;
          }
          select.append(option);
        }
        body.append(
          el('p', { text: t('dialog.exportSheet.message', { n: sheets.length }) }),
          formField(t('dialog.exportSheet.label'), select, t('dialog.exportSheet.note')),
        );
        buttons.append(
          dialogButton(t('dialog.exportSheet.cancel'), false, false, () => close(null)),
          dialogButton(t('dialog.exportSheet.ok'), true, false, () => close(select.value)),
        );
      },
      'sm',
    );
  }
}
