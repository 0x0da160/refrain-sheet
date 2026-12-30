// SPDX-License-Identifier: MIT
/**
 * Data > Clean Up Values on a text sheet: the two tools that change
 * characters whatever they stand for, Full-width and Half-width and Uppercase
 * or Lowercase. They take the characters selected, or the whole text, line by
 * line, and use the dialog and the conversions the cells have
 * (`src/app/commands/clean-up.ts`, `src/core/clean-up.ts`).
 */
import { makeCleaner, type CleanUpOptions } from '../../core/clean-up';
import { forEachIndexSliced } from '../../core/scheduler';
import { t } from '../i18n';
import type { TextLinesPort, TextParts } from '../ports/source-port';
import type { CleanUpPreview, NotifyPort, RangeDialogsPort } from '../ports/ui-port';
import { LARGE_OP_CELLS, withBusyIfLarge } from './shared';

/** How many changed lines the dialog shows before and after. */
const SAMPLE_SIZE = 6;

/** How much of a line the dialog shows before its first change. */
const LEAD_CHARS = 20;

const number = (n: number): string => n.toLocaleString('en-US');

/** Opens `tool`'s dialog for the text in `editor`, and makes the change confirmed there. */
export async function convertText(
  ui: NotifyPort & RangeDialogsPort,
  editor: TextLinesPort,
  tool: 'width' | 'case',
): Promise<void> {
  const parts = editor.partsToConvert();
  const lines = number(parts.lines.length);
  let latest = 0;
  const choice = await ui.chooseCleanUp({
    ...{ tool, counts: 'lines', offerKeepFirstRow: false, hiddenRows: 0, defaultDigits: 1 },
    targetLabel: t(parts.selected ? 'cleanUp.lines.selected' : 'cleanUp.lines.all', { lines }),
    preview: (options) => {
      const mine = ++latest;
      return count(parts, options, () => mine !== latest);
    },
  });
  latest += 1; // a count still running for the closed dialog stops
  const cleaner = choice && makeCleaner(choice.options);
  if (cleaner?.ok) {
    const large = parts.lines.length > LARGE_OP_CELLS;
    const changed = await withBusyIfLarge(large, ui, t('loading.cleanUp'), () =>
      editor.convertParts(cleaner.clean),
    );
    ui.notify(t('notify.linesConverted', { n: number(changed) }), 'info');
  }
}

/** What `options` would change, writing nothing; null once `stop` says that nobody waits for it. */
async function count(
  { lines, lineNumber }: TextParts,
  options: CleanUpOptions,
  stop: () => boolean,
): Promise<CleanUpPreview | null> {
  const cleaner = makeCleaner(options);
  if (!cleaner.ok) {
    return { ok: false, error: cleaner.error, detail: cleaner.detail };
  }
  let changes = 0;
  const sample: Array<{ cell: string; before: string; after: string }> = [];
  const done = await forEachIndexSliced(
    lines.length,
    (i) => {
      const after = cleaner.clean(lines[i]);
      if (after !== lines[i]) {
        changes += 1;
        if (sample.length < SAMPLE_SIZE) {
          sample.push({ cell: number(lineNumber(i)), ...aroundChange(lines[i], after) });
        }
      }
    },
    { shouldStop: stop },
  );
  return done ? { ok: true, cells: lines.length, changes, formulas: 0, notDigits: 0, sample } : null;
}

/** Both from just before where they first differ, so that a change far into a line is on show. */
function aroundChange(before: string, after: string): { before: string; after: string } {
  let same = 0;
  while (before[same] === after[same]) {
    same += 1;
  }
  let from = same - LEAD_CHARS;
  if (/[\uDC00-\uDFFF]/.test(before.charAt(from))) {
    from -= 1; // the second half of a character
  }
  return from > 0 ? { before: `…${before.slice(from)}`, after: `…${after.slice(from)}` } : { before, after };
}
