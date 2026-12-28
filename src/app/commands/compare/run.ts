// SPDX-License-Identifier: MIT
/** Comparing the two files of a comparison, as tables or as texts. */
import { compareLines, type LineComparison } from '../../../core/compare/lines';
import { compareTables, type CompareTablesOptions, type TableComparison } from '../../../core/compare/tables';
import type { Pace } from '../../../core/compare/sequence';
import { isCsv } from '../../../core/editor-document';
import { comparedDocument, type ComparedFile, type Comparison } from '../../state/comparisons';
import { readTable, readText, sameBytes, type CompareAs, type ComparedTable } from './content';

export interface CompareRequest extends CompareTablesOptions {
  as: CompareAs;
}

export type CompareResult =
  | { as: 'table'; table: TableComparison; left: ComparedTable; right: ComparedTable; identical: boolean }
  | { as: 'text'; text: LineComparison; cells: boolean; identical: boolean };

/**
 * Compares two files again and again with other options, reading them once.
 * Reading them marks what was read ({@link ComparedFile.read}), so a later
 * edit can be told.
 */
export class ComparisonRun {
  private tables: [ComparedTable, ComparedTable] | null = null;

  constructor(private readonly comparison: Comparison) {}

  /** Read the files again next time: they changed, or changed places. */
  forget(): void {
    this.tables = null;
  }

  async run(request: CompareRequest, pace: Pace): Promise<CompareResult> {
    const { left, right } = this.comparison;
    const identical = sameBytes(left, right);
    if (request.as === 'text') {
      for (const file of [left, right]) markRead(file);
      const cells = isCsv(comparedDocument(left));
      const { ignoreStyle } = request;
      const text = await compareLines(readText(left), readText(right), { ignoreStyle, cells }, pace);
      return { as: 'text', text, cells, identical: identical || sameText(text) };
    }
    if (!this.tables) {
      for (const file of [left, right]) markRead(file);
      this.tables = [await readTable(left, pace), await readTable(right, pace)];
    }
    const [a, b] = this.tables;
    const table = await compareTables(a.rows, b.rows, request, pace);
    return { as: 'table', table, left: a, right: b, identical };
  }
}

function markRead(file: ComparedFile): void {
  const doc = comparedDocument(file);
  file.read = { doc, revision: doc.revisionCounter };
}

const sameText = ({ left, right }: LineComparison): boolean =>
  left.length === right.length && left.every((line, i) => line === right[i]);
