// SPDX-License-Identifier: MIT
/** How lists and choices name a column of a table. */
import { t } from '../app/i18n';

/** A heading longer than this shows its start and an ellipsis. */
const HEADING_CHARS = 60;

/** The column `letter`: "A", or "A: name" when it has a heading, which is cut short when it is long. */
export function columnName({ letter, heading }: { letter: string; heading: string }): string {
  if (heading === '') {
    return letter;
  }
  const chars = Array.from(heading);
  const shown = chars.length > HEADING_CHARS ? `${chars.slice(0, HEADING_CHARS).join('')}…` : heading;
  return t('removeDuplicates.column', { letter, heading: shown });
}
