// SPDX-License-Identifier: MIT
import { compileQuery, type CompiledQuery } from '../../src/core/search';
import type { SearchRun, SearchedSheet } from '../../src/core/search-run';
import type { LosslessDocument } from '../../src/core/csv/lossless-document';

export type Query = Extract<CompiledQuery, { ok: true }>;

/** A search for `text`, which must be one that can run. */
export function q(text: string, opts: { matchCase?: boolean; regex?: boolean } = {}): Query {
  const query = compileQuery({ text, matchCase: opts.matchCase ?? false, regex: opts.regex ?? false });
  if (!query.ok) {
    throw new Error(query.error);
  }
  return query;
}

/** A CSV file as it is searched. */
export function csvSheet(document: LosslessDocument): SearchedSheet {
  return {
    id: '',
    name: '',
    rowCount: document.rowCount,
    fieldCount: (row) => document.fieldCount(row),
    getValue: (row, col) => document.getValue(row, col),
  };
}

export function readAll(run: SearchRun): SearchRun {
  while (!run.ended) {
    run.read(() => true);
  }
  return run;
}
