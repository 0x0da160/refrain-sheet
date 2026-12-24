// SPDX-License-Identifier: MIT
import { isWorkbook } from '../../core/editor-document';
import {
  initSqlEngine,
  runSqlQuery,
  SqlQueryError,
  sqlColumnNames,
  SQL_MAX_SOURCE_ROWS,
  type SqlQueryResult,
  type SqlTable,
} from '../../core/sql/engine';
import type { Tab } from '../state';
import { readSourceTable } from './source-table';

/** One selectable SQL data source: a worksheet of the active RSF workbook, or the whole CSV tab. */
export interface SqlSource {
  id: string;
  name: string;
}

export type SqlRunOutcome = { ok: true; result: SqlQueryResult } | { ok: false; error: SqlQueryError };

/**
 * Local, read-only SQL analysis over one worksheet/CSV table at a time. See
 * `src/core/sql/engine.ts` for the engine and its documented scope: no
 * mutation, no persistence, no cross-file joins — this command layer only
 * adapts a `Tab`'s document into the plain `SqlTable` shape the engine reads.
 */
export class SqlCommands {
  /** Data sources selectable for a tab: one per worksheet for an RSF workbook, or the tab itself for a plain CSV. */
  listSources(tab: Tab): SqlSource[] {
    if (isWorkbook(tab.doc)) {
      return tab.doc.sheets.map((sheet) => ({ id: sheet.id, name: sheet.name }));
    }
    return [{ id: 'csv', name: tab.name }];
  }

  /**
   * Read a data source's computed display values into a `SqlTable`: row 0 is
   * always the header row. Reads at most `SQL_MAX_SOURCE_ROWS + 1` data rows
   * — enough for the engine to detect and report truncation — so a huge
   * sheet is never fully materialized just to run one query. See
   * `readSourceTable` for how a worksheet or CSV tab is read.
   */
  readTable(tab: Tab, sourceId: string): SqlTable {
    return readSourceTable(tab, sourceId, SQL_MAX_SOURCE_ROWS + 1, null);
  }

  /**
   * Column names for a source exactly as a query sees them (the engine's
   * header deduplication, so a blank header is `col3`), for the editor's
   * suggestions and the query builder.
   */
  listColumns(tab: Tab, sourceId: string): string[] {
    return sqlColumnNames(this.readTable(tab, sourceId).headers);
  }

  /**
   * Read the picked source and run the query against the embedded SQLite
   * engine, catching a rejected/failed query rather than throwing. Awaits
   * {@link initSqlEngine} first (normally already resolved — it starts in
   * the background at startup, see `src/ui/shell/preferences.ts`); a failure to initialize
   * surfaces through the same outcome shape as a rejected query.
   */
  async runQuery(tab: Tab, sourceId: string, query: string): Promise<SqlRunOutcome> {
    try {
      await initSqlEngine();
      const table = this.readTable(tab, sourceId);
      return { ok: true, result: runSqlQuery(query, table) };
    } catch (e) {
      if (e instanceof SqlQueryError) {
        return { ok: false, error: e };
      }
      const message = e instanceof Error ? e.message : String(e);
      return { ok: false, error: new SqlQueryError('engineUnavailable', message, { message }) };
    }
  }
}
