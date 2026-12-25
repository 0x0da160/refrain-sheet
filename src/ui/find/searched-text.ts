// SPDX-License-Identifier: MIT
/**
 * The text Find reads in each worksheet. It is a worksheet's cell inputs,
 * except in a Markdown worksheet that shows its formatted view: there it is
 * the text the reader sees (`src/core/markdown/shown-text.ts`), so markup and
 * link addresses are neither found nor changed. Every Markdown worksheet shows
 * the same one of its two views, so a workbook's are all searched alike.
 */
import type { Commands } from '../../app/commands';
import { shownMarkdown } from '../../core/markdown';
import { replaceMatchInShownMarkdown, type ShownMarkdown } from '../../core/markdown/shown-text';
import {
  matchesInValue,
  replaceMatchInValue,
  type CompiledQuery,
  type SearchableSheet,
  type ValueMatch,
} from '../../core/search';
import type { Worksheet } from '../../core/workbook/worksheet';
import type { FoundMatch } from './occurrences';

export class SearchedText {
  /** What each formatted worksheet shows, for the Markdown it had when last read. */
  private readonly known = new WeakMap<Worksheet, { source: string; shown: ShownMarkdown }>();

  constructor(private readonly commands: Pick<Commands, 'markdownEditor'>) {}

  /** Whether `sheet` is a Markdown worksheet that shows its formatted view. */
  private isFormatted(sheet: Worksheet): boolean {
    return sheet.kind === 'markdown' && (this.commands.markdownEditor?.formatted() ?? false);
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

  /** `sheet` as it is searched: a formatted one is a single cell, the text it shows. */
  in(sheet: Worksheet): SearchableSheet {
    if (!this.isFormatted(sheet)) {
      return sheet;
    }
    const { text } = this.shownIn(sheet);
    return { id: sheet.id, name: sheet.name, rowCount: 1, fieldCount: () => 1, getValue: () => text };
  }

  /**
   * Expand the cell matches of source-text worksheets into one match per
   * occurrence, each with its range. Grid cells keep their single match.
   */
  occurrences(
    cells: readonly FoundMatch[],
    sheetOf: (match: FoundMatch) => Worksheet | null,
    query: CompiledQuery,
  ): FoundMatch[] {
    return cells.flatMap((cell) => {
      const sheet = sheetOf(cell);
      if (!sheet || sheet.kind === 'grid') {
        return [cell];
      }
      const shown = this.isFormatted(sheet);
      const text = this.in(sheet).getValue(cell.row, cell.col);
      return matchesInValue(text, query).map((range) => ({ ...cell, count: 1, range, shown }));
    });
  }

  /** The value of the cell `match` is in, with the occurrence `range` of it replaced. */
  replaced(
    sheet: Worksheet,
    match: FoundMatch,
    range: ValueMatch,
    query: CompiledQuery,
    replacement: string,
  ): string {
    return match.shown
      ? replaceMatchInShownMarkdown(this.shownIn(sheet), range, replacement)
      : replaceMatchInValue(sheet.getValue(match.row, match.col), range, query, replacement);
  }
}
