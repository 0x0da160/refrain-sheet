// SPDX-License-Identifier: MIT
/**
 * File > Export > Split CSV File…: the open CSV file as several new ones
 * (`src/core/csv/split-file.ts`), in a folder the user picks or, where the
 * browser cannot pick one, together in a ZIP file that is downloaded. What is
 * split is what a save would write now, the rows a filter hides too. The open
 * file stays as it is. A file that is in the folder already is never replaced:
 * all names are looked for before the first file is written.
 */
import { LosslessDocument } from '../../../core/csv/lossless-document';
import { readTable } from '../../../core/csv/read-table';
import { KEEP_SAVE_OPTIONS } from '../../../core/csv/serializer';
import {
  filePart,
  planFileSplit,
  type FilePart,
  type FileSplit,
  type PartNames,
} from '../../../core/csv/split-file';
import { isDelimitedFile } from '../../../core/editor-document';
import { buildZip } from '../../../core/interchange/xlsx/zip';
import { runInSlices, stoppable, type PacedWork } from '../../../core/paced-work';
import { downloadBytes } from '../../file-access';
import {
  firstNameIn,
  folderPickerAvailable,
  pickFolder,
  writeNewFile,
  type PickedFolder,
} from '../../folder-access';
import { t } from '../../i18n';
import type { CsvTableDialogsPort, NotifyPort } from '../../ports/ui-port';
import type { AppState, Tab } from '../../state';
import { CSV_EXTENSION, LARGE_OPEN_BYTES, showProgress, withBusy, withBusyIfLarge } from '../shared';
import { serializeTable } from '../table-encoding';
import { tableColumnsOf } from './column-change';
import { LatestWork } from './latest-work';
import { unsafeEncodingOf } from './row-deletion';

interface SplitDeps {
  readonly state: AppState;
  readonly ui: NotifyPort & CsvTableDialogsPort;
  readonly dom: Document;
}

/** A file to write, and the rows of the whole one it has. */
interface NewFile {
  name: string;
  part: FilePart;
}

/** The most files a dialog names before the rest are counted. */
const FILES_SHOWN = 10;

const number = (n: number): string => n.toLocaleString('en-US');

/** `name` without its ending, and the ending. */
function nameParts(name: string): { base: string; extension: string } {
  const [, base, extension] = /^(.*?)(\.[^.]*)?$/su.exec(name)!;
  return { base, extension: extension ?? CSV_EXTENSION };
}

/** The table that a save of `tab` would write now, read again, or null after telling why there is none. */
async function tableToSplit(ui: NotifyPort, tab: Tab): Promise<LosslessDocument | null> {
  const { doc } = tab;
  if (!isDelimitedFile(doc)) {
    return null;
  }
  const unsafe = unsafeEncodingOf(doc);
  if (unsafe !== null) {
    ui.notify(t('notify.csvNotSplit.encoding', { encoding: unsafe }), 'warn');
    return null;
  }
  const saved = serializeTable(ui, tab, doc, KEEP_SAVE_OPTIONS, false);
  if (!saved) {
    return null; // why was told
  }
  if (!saved.ok) {
    const cells = number(saved.unrepresentable.length);
    ui.notify(
      t('notify.csvNotSplit.characters', { n: cells, encoding: t(`encoding.${doc.encoding}`) }),
      'warn',
    );
    return null;
  }
  const { encoding, delimiter } = doc;
  const isLarge = saved.bytes.length > LARGE_OPEN_BYTES;
  const label = t('loading.splitFile');
  return withBusyIfLarge(isLarge, ui, label, async () => {
    const table = await runInSlices(
      readTable(saved.bytes, { encoding, delimiter }),
      isLarge ? (done) => showProgress(ui, label, done, 1) : undefined,
    );
    return LosslessDocument.fromTable(saved.bytes, table);
  });
}

/** Asks how to split the CSV file of `tab`, and where to, and writes the files. Resolves true when all were. */
export async function splitCsvFile({ state, ui, dom }: SplitDeps, tab: Tab): Promise<boolean> {
  const whole = await tableToSplit(ui, tab);
  if (!whole) {
    return false;
  }
  const { base, extension } = nameParts(tab.name);
  const nameOf = ({ label }: FilePart): string => `${base}-${label}${extension}`;
  const names: PartNames = {
    empty: t('splitFile.part.empty'),
    unreadable: t('splitFile.part.unreadable'),
  };
  // Null means a newer choice took its place, so no plan at all is said another way.
  function* planOf(split: FileSplit): PacedWork<{ parts: FilePart[] | null }> {
    return { parts: yield* planFileSplit(whole!, split, names) };
  }
  const columns = tableColumnsOf(whole);
  const toFolder = folderPickerAvailable();
  const plans = new LatestWork();
  let files: NewFile[] = [];
  const split = await ui.chooseFileSplit({
    columns,
    column: Math.min(state.selectedRange(tab)?.left ?? 0, columns.length - 1),
    rows: whole.rowCount - whole.leadingNoteRows,
    toFolder,
    preview: async (choice) => {
      const plan = await plans.run(planOf(choice), () => false);
      if (!plan) {
        return null;
      }
      files = (plan.parts ?? []).map((part) => ({ name: nameOf(part), part }));
      return {
        count: plan.parts?.length ?? null,
        files: files.slice(0, FILES_SHOWN).map(({ name, part }) => ({ name, rows: part.rows })),
      };
    },
  });
  plans.stop();
  if (!split) {
    return false;
  }
  const writer = new PartsWriter(ui, whole, split, files);
  // The browser lets a folder be picked only shortly after the button was pressed.
  return toFolder ? writer.toFolder() : writer.toZip(dom, `${base}.zip`);
}

/** Writes the files of one split, one after another. */
class PartsWriter {
  private isStopped = false;

  constructor(
    private readonly ui: NotifyPort,
    private readonly whole: LosslessDocument,
    private readonly split: FileSplit,
    private readonly files: readonly NewFile[],
  ) {}

  /** Into a folder the user picks, as new files. Stops at the first that cannot be written. */
  async toFolder(): Promise<boolean> {
    const folder = await this.pickFolder();
    if (!folder) {
      return false;
    }
    let saved = 0;
    const problem = await this.each(async ({ name }, bytes) => {
      if ((await writeNewFile(folder, name, bytes)) === 'exists') {
        throw new Error(t('splitFile.exists'));
      }
      saved += 1;
    });
    const counts = { folder: folder.name, saved: number(saved), n: number(this.files.length) };
    if (problem !== null) {
      await this.ui.showMessage(
        t('splitFile.notAll.title'),
        t('splitFile.notAll.message', { ...counts, name: this.files[saved].name, error: problem }),
      );
    } else if (this.isStopped) {
      this.ui.notify(t('notify.csvSplitStopped', counts), 'warn');
    } else {
      this.ui.notify(t('notify.csvSplit', counts), 'info');
    }
    return saved === this.files.length;
  }

  /** Into one ZIP file, which is downloaded. */
  async toZip(dom: Document, name: string): Promise<boolean> {
    const entries: { name: string; data: Uint8Array }[] = [];
    let zip: Uint8Array | null = null;
    const problem = await this.each(
      async (file, data) => {
        entries.push({ name: file.name, data });
      },
      async () => {
        zip = await buildZip(entries);
      },
    );
    if (problem !== null) {
      await this.ui.showMessage(t('splitFile.notAll.title'), t('splitFile.notAll.zip', { error: problem }));
    } else if (zip) {
      downloadBytes(dom, name, zip);
      this.ui.notify(t('notify.csvSplitDownload', { n: number(entries.length), name }), 'info');
    }
    return zip !== null;
  }

  /** A folder with none of the files in it, or null when the user picked none. */
  private async pickFolder(): Promise<PickedFolder | null> {
    for (;;) {
      const folder = await this.folderOrNull();
      const name =
        folder &&
        (await firstNameIn(
          folder,
          this.files.map((file) => file.name),
        ));
      if (name === null) {
        return folder;
      }
      const goesOn = await this.ui.confirm(
        t('splitFile.inFolder.title'),
        t('splitFile.inFolder.message', { folder: folder!.name, name }),
        t('splitFile.inFolder.other'),
        t('removeDuplicates.cancel'),
      );
      if (!goesOn) {
        return null;
      }
    }
  }

  private async folderOrNull(): Promise<PickedFolder | null> {
    try {
      return await pickFolder('readwrite');
    } catch (err) {
      this.ui.notify(t('csvSteps.batch.pickFailed', { error: messageOf(err) }), 'error');
      return null;
    }
  }

  /**
   * Makes every file and hands it to `write`, then does what comes at the
   * `end`, behind the busy indicator, where the user can stop it. Resolves
   * with what went wrong, or null.
   */
  private async each(
    write: (file: NewFile, bytes: Uint8Array) => Promise<void>,
    end?: () => Promise<void>,
  ): Promise<string | null> {
    const label = t('loading.splitFile');
    const onCancel = (): void => {
      this.isStopped = true;
    };
    const isStopped = (): boolean => this.isStopped;
    try {
      await withBusy(this.ui, label, async () => {
        for (const [index, file] of this.files.entries()) {
          showProgress(this.ui, label, index, this.files.length, { onCancel });
          const made = await runInSlices(stoppable(filePart(this.whole, this.split, file.part), isStopped));
          if (this.isStopped) {
            return;
          }
          if (!made) {
            throw new Error(t('splitFile.unsound'));
          }
          await write(file, made.bytes);
        }
        await end?.();
      });
      return null;
    } catch (err) {
      return messageOf(err);
    }
  }
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));
