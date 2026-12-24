// SPDX-License-Identifier: MIT
/**
 * Where one text is in another, and the text on either side of it.
 */
import { compileWildcard, findWildcard, unescapeWildcard } from '../criteria';
import { codePointLength, findDelimiters, findText } from '../text';
import { errorValue, MAX_CRITERIA_LENGTH, MAX_SPLIT_DELIMITERS } from '../value';
import type { FunctionDef } from './contract';
import { VALUE_ERR } from './helpers';
import { valueFunctionGroup } from './per-cell';

const { defs, def } = valueFunctionGroup();

for (const name of ['FIND', 'SEARCH'] as const) {
  def({
    name,
    signature: `${name}(find_text, within_text, [start_num])`,
    example: `=${name}("@", A1)`,
    category: 'text',
    takes: ['text', 'text', 'number?'],
    apply: (find, within, start = 1) => {
      const from = Math.trunc(start) - 1;
      if (from < 0 || from > codePointLength(within)) {
        return VALUE_ERR;
      }
      let at: number;
      if (name === 'FIND') {
        at = findText(within, find, from, false);
      } else {
        // SEARCH ignores case and knows the wildcards of the criteria.
        const pattern = find.length > MAX_CRITERIA_LENGTH ? null : compileWildcard(find);
        at = pattern
          ? findWildcard(pattern, within, from)
          : findText(within, unescapeWildcard(find), from, true);
      }
      return at === -1 ? VALUE_ERR : at + 1;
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
