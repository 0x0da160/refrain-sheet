// SPDX-License-Identifier: MIT
/**
 * The text Find reads in each worksheet. It is a worksheet's cell inputs,
 * except in a Markdown worksheet that shows its formatted view: there it is
 * the text the reader sees (`src/core/markdown/shown-text.ts`), so markup and
 * link addresses are neither found nor changed. Every Markdown worksheet shows
 * the same one of its two views, so a workbook's are all searched alike.
 */
import type { Commands } from '../../app/commands';
import { isWorkbook, type EditorDocument } from '../../core/editor-document';
import { shownMarkdown } from '../../core/markdown';
import { replaceMatchInShownMarkdown, type ShownMarkdown } from '../../core/markdown/shown-text';
import { replaceMatchInValue, type CompiledQuery, type SearchScope } from '../../core/search';
import type { SearchedSheet, Stop } from '../../core/search-run';
import type { Worksheet } from '../../core/workbook/worksheet';

export class SearchedText {
  /** What each formatted worksheet shows, for the Markdown it had when last read. */
  private readonly known = new WeakMap<Worksheet, { source: string; shown: ShownMarkdown }>();

  constructor(private readonly commands: Pick<Commands, 'markdownEditor'>) {}

  /** Markdown worksheets show their formatted view, so that is what is searched in them. */
  get isFormatted(): boolean {
    return this.commands.markdownEditor?.formatted() ?? false;
  }

  private shownIn(sheet: Worksheet): ShownMarkdown {
    const source = sheet.getValue(0, 0);
    const known = this.known.get(sheet);
    if (known?.source === source) {
      return known.shown;
    }
    const shown = shownMarkdown(source);
    this.known.set(sheet, { source, shown });
    return shown;
  }

  /** What a search of `doc` reads: every worksheet, or the one shown. A CSV file is one without an id. */
  sheets(doc: EditorDocument, scope: SearchScope): SearchedSheet[] {
    if (!isWorkbook(doc)) {
      return [
        {
          id: '',
          name: '',
          rowCount: doc.rowCount,
          fieldCount: (row) => doc.fieldCount(row),
          getValue: (row, col) => doc.getValue(row, col),
        },
      ];
    }
    return (scope === 'workbook' ? doc.sheets : [doc.activeSheet]).map((sheet) => this.in(sheet));
  }

  /**
   * `sheet` as it is searched. One that holds one text is gone through occurrence
   * by occurrence, and what a formatted one shows is worked out when it is read.
   */
  private in(sheet: Worksheet): SearchedSheet {
    if (sheet.kind === 'grid') {
      return sheet;
    }
    const shown = sheet.kind === 'markdown' && this.isFormatted;
    return {
      id: sheet.id,
      name: sheet.name,
      rowCount: 1,
      fieldCount: () => 1,
      getValue: () => (shown ? this.shownIn(sheet).text : sheet.getValue(0, 0)),
      oneText: true,
      shown,
    };
  }

  /** The text of `sheet` with the occurrence `stop` of it replaced. */
  replaced(sheet: Worksheet, stop: Stop, query: CompiledQuery, replacement: string): string {
    const [range] = stop.ranges;
    return stop.sheet.shown
      ? replaceMatchInShownMarkdown(this.shownIn(sheet), range, replacement)
      : replaceMatchInValue(sheet.getValue(0, 0), range, query, replacement);
  }
}
