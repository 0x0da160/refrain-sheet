// SPDX-License-Identifier: MIT
/**
 * Where one text is in another, and the text on either side of it.
 */
import { compileWildcard, findWildcard, unescapeWildcard } from '../criteria';
import { byteLength, codePointLength, findDelimiters, findText, sliceBytes, sliceCodePoints } from '../text';
import { errorValue, MAX_CRITERIA_LENGTH, MAX_SPLIT_DELIMITERS } from '../value';
import type { FunctionDef } from './contract';
import { VALUE_ERR } from './helpers';
import { valueFunctionGroup } from './per-cell';

const { defs, def } = valueFunctionGroup();

/** Where a text is in another, from 0; -1 when it is not. */
function placeOf(find: string, within: string, from: number, exact: boolean): number {
  if (exact) {
    return findText(within, find, from, false);
  }
  // SEARCH ignores case and knows the wildcards of the criteria.
  const pattern = find.length > MAX_CRITERIA_LENGTH ? null : compileWildcard(find);
  return pattern ? findWildcard(pattern, within, from) : findText(within, unescapeWildcard(find), from, true);
}

for (const name of ['FIND', 'SEARCH', 'FINDB', 'SEARCHB'] as const) {
  const exact = name.startsWith('FIND');
  const inBytes = name.endsWith('B');
  def({
    name,
    signature: `${name}(find_text, within_text, [${inBytes ? 'start_byte' : 'start_num'}])`,
    example: `=${name}("@", A1)`,
    category: 'text',
    takes: ['text', 'text', 'number?'],
    apply: (find, within, start = 1) => {
      const skipped = Math.trunc(start) - 1;
      if (skipped < 0 || skipped > (inBytes ? byteLength(within) : codePointLength(within))) {
        return VALUE_ERR;
      }
      const from = inBytes ? codePointLength(sliceBytes(within, 0, skipped)) : skipped;
      const at = placeOf(find, within, from, exact);
      if (at === -1) {
        return VALUE_ERR;
      }
      return (inBytes ? byteLength(sliceCodePoints(within, 0, at)) : at) + 1;
    },
  });
}

for (const name of ['TEXTBEFORE', 'TEXTAFTER'] as const) {
  const before = name === 'TEXTBEFORE';
  def({
    name,
    signature: `${name}(text, delimiter, [instance_num], [match_mode], [match_end], [if_not_found])`,
    example: `=${name}(A1, "@")`,
    category: 'text',
    takes: ['text', 'texts', 'number?', 'number?', 'number?', 'value?'],
    apply: (text, delimiters, instance = 1, matchMode = 0, matchEnd = 0, missing = errorValue('#N/A')) => {
      const wanted = Math.trunc(instance);
      if (wanted === 0 || delimiters.length > MAX_SPLIT_DELIMITERS || ![0, 1].includes(matchMode)) {
        return VALUE_ERR;
      }
      const found = findDelimiters(text, delimiters, matchMode === 1);
      if (delimiters.length === 0) {
        // An empty delimiter is found at once: before the text, or after it when counting from the end.
        return before === wanted < 0 ? text : '';
      }
      const [first, last] = wanted > 0 ? [0, text.length] : [text.length, 0];
      if (matchEnd !== 0) {
        // The end the count runs towards is a delimiter as well.
        found.splice(last === 0 ? 0 : found.length, 0, [last, last]);
      }
      const at = found[first === 0 ? wanted - 1 : found.length + wanted];
      return at ? (before ? text.slice(0, at[0]) : text.slice(at[1])) : missing;
    },
  });
}

export const FINDING_FUNCTIONS: readonly FunctionDef[] = defs;
