// SPDX-License-Identifier: MIT
// Google Drive sync commands (issue #416).
//
// Four operations, all user-initiated, none automatic:
//   open      pick a file through the Google Picker and load its bytes
//   save      overwrite the Drive file this tab came from
//   saveAs    create a new Drive file
//   signOut   drop and revoke the in-memory access token
//
// Nothing here runs unless the user invokes it: no background sync, no
// polling, and no network request on startup. In the offline build
// `driveConfigured()` is false, every command is disabled, and none of the
// Google scripts is ever fetched.

import type { NotifyPort, FileDialogsPort } from '../ports/ui-port';
import { isCsv } from '../../core/editor-document';
import type { AppState, Tab } from '../state';
import { editsToSave } from '../state/saved-edits';
import { getMaxFileSize } from '../settings';
import { t } from '../i18n';
import { KEEP_SAVE_OPTIONS } from '../../core/csv/serializer';
import { DriveAuthCancelled, DriveAuthError, forgetToken, getAccessToken, signOut } from '../drive/auth';
import {
  DriveApiError,
  DriveAuthExpired,
  downloadFile,
  getMetadata,
  uploadFile,
  type DriveFileMeta,
} from '../drive/client';
import { driveConfigured } from '../drive/config';
import { pickDriveFile } from '../drive/picker';
import { oneSave, unchangedFromNow, type SaveResult } from './one-save';
import { promptAndStartEncryption } from './rsf-io';
import { recordRecentDriveFile, removeRecentDriveFile } from '../recent-drive-files';
import { DriveScriptError } from '../drive/script-loader';
import type { FileIoCommands } from './file-io';
import { withBusy } from './shared';

export class DriveIoCommands {
  constructor(
    private readonly state: AppState,
    private readonly ui: NotifyPort & FileDialogsPort,
    private readonly fileIo: FileIoCommands,
  ) {}

  /** Drive sync exists only in a hosted build that was given a client id. */
  available(): boolean {
    return driveConfigured();
  }

  /**
   * Translate a failure into one localized, non-technical message. A cancelled
   * sign-in or Picker is not an error and reports nothing at all.
   */
  private report(err: unknown): void {
    if (err instanceof DriveAuthCancelled) {
      return;
    }
    if (err instanceof DriveScriptError) {
      this.ui.notify(t('notify.drive.scriptFailed'), 'error');
      return;
    }
    if (err instanceof DriveAuthExpired || err instanceof DriveAuthError) {
      this.ui.notify(t('notify.drive.authFailed'), 'error');
      return;
    }
    if (err instanceof DriveApiError) {
      this.ui.notify(t('notify.drive.apiFailed', { status: String(err.status) }), 'error');
      return;
    }
    this.ui.notify(t('notify.drive.unknownFailed'), 'error');
  }

  /**
   * Run a Drive operation, retrying once with a fresh token if Drive rejects
   * the one held. A token can expire mid-session; re-authorizing once is far
   * better than making the user redo the whole action.
   */
  private async withToken<T>(run: (token: string) => Promise<T>): Promise<T> {
    const token = await getAccessToken();
    try {
      return await run(token);
    } catch (err) {
      if (!(err instanceof DriveAuthExpired)) throw err;
      forgetToken();
      return run(await getAccessToken());
    }
  }

  /** Open a Drive file chosen through the Picker. */
  async open(): Promise<void> {
    if (!this.available()) return;
    try {
      const picked = await this.withToken(async (token) => pickDriveFile(token, t('drive.picker.title')));
      if (!picked) return;
      await this.load(picked.id, picked.name);
    } catch (err) {
      this.report(err);
    }
  }

  /**
   * File > Open Recent…: open a Drive file from the recent list again, with
   * no Picker. A file that has since been deleted, or that this account can
   * no longer reach, is reported and dropped from the list.
   */
  async reopen(fileId: string, name: string): Promise<void> {
    if (!this.available()) return;
    try {
      await this.load(fileId, name);
    } catch (err) {
      if (err instanceof DriveApiError && (err.status === 404 || err.status === 403)) {
        removeRecentDriveFile(fileId);
        this.ui.notify(t('notify.recentMissing', { name }), 'warn');
        return;
      }
      this.report(err);
    }
  }

  /** Download a Drive file, open it, and remember it for File > Open Recent…. */
  private async load(fileId: string, name: string): Promise<void> {
    const bytes = await withBusy(this.ui, t('loading.drive.downloading', { name }), () =>
      this.withToken((token) => downloadFile(fileId, token)),
    );

    const maxSize = getMaxFileSize();
    if (bytes.length > maxSize) {
      this.ui.notify(t('notify.drive.tooLarge', { name }), 'error');
      return;
    }

    const before = this.state.activeTab;
    await this.fileIo.openFiles([{ name, bytes, handle: null, size: bytes.length }]);
    // Associate the tab the open produced, so a later save overwrites this
    // same Drive file rather than creating a duplicate. Not the tab from
    // before, when the file could not be opened, nor a new document made from
    // the file, which has another name: neither may overwrite it.
    const tab = this.state.activeTab;
    if (tab && tab !== before && tab.name === name) tab.drive = { fileId, name };
    recordRecentDriveFile(fileId, name);
    this.state.emit('tabs');
  }

  /**
   * Overwrite the Drive file this tab came from. Falls through to
   * {@link saveAs} when the tab has no Drive association yet. Returns true
   * when the file was actually saved, with all the tab holds.
   */
  async save(tab: Tab): Promise<boolean> {
    if (!this.available()) return false;
    return oneSave(tab, 'save', async () =>
      tab.drive ? (await this.upload(tab, { ...tab.drive })) === 'saved' : this.saveCopy(tab),
    );
  }

  /**
   * Turn encryption on for a file that came from Google Drive and overwrite it
   * encrypted. The new password is asked for first. A cancel, or an upload
   * that does not happen, leaves the Drive file and the tab as they were.
   */
  async encryptAndSave(tab: Tab): Promise<boolean> {
    if (!this.available()) return false;
    return oneSave(tab, 'encrypt', async () => {
      if (!tab.drive || tab.encryption) return false;
      const session = await promptAndStartEncryption(this.ui, tab.name);
      if (!session) return false;
      tab.encryption = session;
      const result = await this.upload(tab, { ...tab.drive });
      if (result === 'stopped') {
        tab.encryption = null;
      }
      return result === 'saved';
    });
  }

  /**
   * Create a new Drive file from this tab, asking for the name first.
   * Returns true when the file was actually saved.
   */
  async saveAs(tab: Tab): Promise<boolean> {
    if (!this.available()) return false;
    return oneSave(tab, 'driveCopy', () => this.saveCopy(tab));
  }

  private async saveCopy(tab: Tab): Promise<boolean> {
    const name = await this.ui.promptDriveName(tab.drive?.name ?? tab.name);
    return name !== null && (await this.upload(tab, { name })) === 'saved';
  }

  private async upload(tab: Tab, target: { fileId?: string; name: string }): Promise<SaveResult> {
    try {
      const isUnchanged = unchangedFromNow(tab);
      const encoded = await this.fileIo.encodeForUpload(tab);
      if (!encoded) return 'stopped';
      if (encoded === 'rsf') {
        return (await this.fileIo.xlsx.asRsf(tab, () => this.saveCopy(tab))) ? 'saved' : 'stopped';
      }

      const meta: DriveFileMeta = await withBusy(
        this.ui,
        t('loading.drive.uploading', { name: target.name }),
        () =>
          this.withToken((token) =>
            uploadFile(
              {
                name: target.name,
                bytes: encoded.bytes,
                mimeType: encoded.mimeType,
                fileId: target.fileId,
                onProgress: (fraction) =>
                  this.ui.setBusy(
                    t('loading.drive.uploading', { name: target.name }),
                    Math.round(fraction * 100),
                  ),
              },
              token,
            ),
          ),
      );

      tab.drive = { fileId: meta.id, name: meta.name };
      recordRecentDriveFile(meta.id, meta.name);
      // Save As asks for a name; the tab label follows the Drive file's name.
      this.state.adoptSavedName(tab, meta.name);
      tab.fileSize = encoded.bytes.length;
      this.ui.notify(t('notify.drive.saved', { name: meta.name }), 'info');
      if (!isUnchanged()) {
        this.state.emit('tabs');
        return 'edited';
      }
      // The uploaded bytes become the new baseline, exactly as a local save
      // would, so the tab stops reporting unsaved changes. Also ends the
      // "brand-new, never-saved CSV" structural-edit exception (#479), same
      // as a local save.
      const isNew = tab.neverSaved;
      tab.neverSaved = false;
      encoded.saved?.();
      if (isCsv(tab.doc) && encoded.reread) {
        const saved = isNew ? null : editsToSave(tab.doc, KEEP_SAVE_OPTIONS);
        this.state.tableSaved(tab, encoded.reread(), saved);
      } else {
        this.state.markTabSaved(tab);
      }
      this.state.emit('tabs');
      return 'saved';
    } catch (err) {
      this.report(err);
      return 'stopped';
    }
  }

  /** Drop and revoke the access token. Documents and tabs are untouched. */
  signOut(): void {
    signOut();
    this.state.emit('tabs');
    this.ui.notify(t('notify.drive.signedOut'), 'info');
  }

  /** Re-read a tab's Drive name, used to keep a renamed file's label honest. */
  async refreshName(tab: Tab): Promise<void> {
    if (!tab.drive) return;
    try {
      const meta = await this.withToken((token) => getMetadata(tab.drive!.fileId, token));
      tab.drive = { fileId: meta.id, name: meta.name };
      this.state.emit('tabs');
    } catch (err) {
      this.report(err);
    }
  }
}
