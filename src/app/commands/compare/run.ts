// SPDX-License-Identifier: MIT
/** Comparing the two files of a comparison, as tables or as texts. */
import { findAll, findInLines, type Finding } from '../../../core/compare/findings';
import { compareLines, type LineComparison } from '../../../core/compare/lines';
import { compareTables, type CompareTablesOptions, type TableComparison } from '../../../core/compare/tables';
import type { Pace } from '../../../core/compare/sequence';
import { compareForms, type WritingDifference } from '../../../core/compare/writing';
import { isCsv } from '../../../core/editor-document';
import { comparedDocument, type ComparedFile, type Comparison } from '../../state/comparisons';
import { readTable, readText, sameBytes, writtenAs, type CompareAs, type ComparedTable } from './content';

export interface CompareRequest extends CompareTablesOptions {
  as: CompareAs;
}

interface Compared {
  /** Whether both files hold the same bytes, as far as that is known. */
  identical: boolean;
  /** All there is to say about them. */
  findings: Finding[];
  /** Whether nothing of how the files are written was left out; it takes two files of text. */
  isWritingCompared: boolean;
}

export interface ComparedTables extends Compared {
  as: 'table';
  table: TableComparison;
  left: ComparedTable;
  right: ComparedTable;
  /** Each row was compared with the one of the same number. */
  isInOrder: boolean;
}

interface ComparedTexts extends Compared {
  as: 'text';
  text: LineComparison;
  /** The lines are rows of a table. */
  cells: boolean;
}

export type CompareResult = ComparedTables | ComparedTexts;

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
    const docs = { left: comparedDocument(left), right: comparedDocument(right) };
    if (request.as === 'text') {
      for (const file of [left, right]) markRead(file);
      const cells = isCsv(docs.left);
      const text = await compareLines(readText(left), readText(right), { cells }, pace);
      const forms = { left: writtenAs(left), right: writtenAs(right) };
      const writing = forms.left && forms.right ? compareForms(forms.left, forms.right) : [];
      const findings = [...findInLines(text), ...writing.map(aboutFile)];
      // Not looked at: which line has which of several line endings, and bytes that are no text.
      const isWritingCompared =
        forms.left !== null &&
        forms.right !== null &&
        forms.left.lineEndings !== 'mixed' &&
        !text.left.some((line) => line.includes('\ufffd'));
      const isSame = identical || (isWritingCompared && findings.length === 0);
      return { as: 'text', text, cells, identical: isSame, findings, isWritingCompared };
    }
    if (!this.tables) {
      for (const file of [left, right]) markRead(file);
      this.tables = [await readTable(left, pace), await readTable(right, pace)];
    }
    const [a, b] = this.tables;
    const table = await compareTables(a.rows, b.rows, request, pace);
    const files = isCsv(docs.left) && isCsv(docs.right) ? { left: docs.left, right: docs.right } : null;
    const findings = await findAll(table, identical ? null : files, pace);
    return {
      as: 'table',
      table,
      left: a,
      right: b,
      identical,
      findings,
      isWritingCompared: files !== null,
      isInOrder: request.match === 'order',
    };
  }
}

function markRead(file: ComparedFile): void {
  const doc = comparedDocument(file);
  file.read = { doc, revision: doc.revisionCounter };
}

const aboutFile = (writing: WritingDifference): Finding => ({
  ...{ kind: 'writing', id: `writing ${writing.kind}`, column: null, count: 0, at: -1 },
  writing,
});
