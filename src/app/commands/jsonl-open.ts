// SPDX-License-Identifier: MIT
/**
 * Reading a JSON Lines file, or a JSON array of objects, as a table
 * (`core/csv/jsonl.ts`), or saying in the user's words why it cannot be one.
 */
import { initCsvEngine } from '../../core/csv/engine';
import type { JsonlProblem } from '../../core/csv/jsonl';
import { LosslessDocument } from '../../core/csv/lossless-document';
import type { OpenedFile } from '../file-access';
import { t } from '../i18n';
import type { NotifyPort } from '../ports/ui-port';
import { LARGE_OPEN_BYTES, withBusyIfLarge } from './shared';

/** Why a file cannot be shown as a table, in the user's words. */
function jsonlReason(problem: JsonlProblem): string {
  return 'line' in problem
    ? t(`jsonlProblem.${problem.kind}`, { line: problem.line.toLocaleString('en-US') })
    : t(`jsonlProblem.${problem.kind}`);
}

/** `file` as a table of the records in it (see `readRecords`), or the reason to show when a part of it cannot be one. */
export async function loadRecords(
  ui: NotifyPort,
  file: OpenedFile,
  format: 'jsonl' | 'json',
): Promise<{ ok: true; doc: LosslessDocument } | { ok: false; reason: string }> {
  const read = await withBusyIfLarge(
    file.size > LARGE_OPEN_BYTES,
    ui,
    t('loading.opening', { name: file.name }),
    async () => {
      await initCsvEngine(); // so a large table is read by the fast engine, not the fallback
      return LosslessDocument.fromRecords(file.bytes, format);
    },
  );
  return read.ok ? read : { ok: false, reason: jsonlReason(read.problem) };
}
