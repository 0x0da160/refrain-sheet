// SPDX-License-Identifier: MIT
/** Reading a JSON Lines file as a table (`core/csv/jsonl.ts`), or saying in the user's words why it cannot be one. */
import { initCsvEngine } from '../../core/csv/engine';
import type { JsonlProblem } from '../../core/csv/jsonl';
import { LosslessDocument } from '../../core/csv/lossless-document';
import type { OpenedFile } from '../file-access';
import { t } from '../i18n';
import type { NotifyPort } from '../ports/ui-port';
import { LARGE_OPEN_BYTES, withBusyIfLarge } from './shared';

/** Why a file cannot be shown as a JSON Lines table, in the user's words. */
function jsonlReason(problem: JsonlProblem): string {
  return problem.kind === 'line'
    ? t('jsonlProblem.line', { line: problem.line.toLocaleString('en-US') })
    : t(`jsonlProblem.${problem.kind}`);
}

/** `file` as a JSON Lines table, or the reason to show when a part of it cannot be one. */
export async function loadJsonl(
  ui: NotifyPort,
  file: OpenedFile,
): Promise<{ ok: true; doc: LosslessDocument } | { ok: false; reason: string }> {
  const read = await withBusyIfLarge(
    file.size > LARGE_OPEN_BYTES,
    ui,
    t('loading.opening', { name: file.name }),
    async () => {
      await initCsvEngine(); // so a large table is read by the fast engine, not the fallback
      return LosslessDocument.fromJsonl(file.bytes);
    },
  );
  return read.ok ? read : { ok: false, reason: jsonlReason(read.problem) };
}
