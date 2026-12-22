// SPDX-License-Identifier: MIT
/** How the searches over the app's own names (actions, long lists) compare and mark text. */
import { el } from './dom';

/**
 * Text folded for matching: compatibility forms (full-width letters, the
 * ellipsis), case, and katakana to hiragana, with punctuation as spaces.
 */
export function foldForSearch(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/\.{3}/g, '')
    .replace(/[()[\]「」『』【】・、。,:;/>›&+"'“”‘’]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * `label` cut where words of `query` match it, folded as the search folds
 * them, so the matched letters can be set in bold. A match by another name
 * (an alias, the other language) marks nothing.
 */
export function matchedParts(label: string, query: string): Array<{ text: string; matched: boolean }> {
  const chars = [...label];
  let folded = '';
  const origin: number[] = []; // the character of `label` each folded character came from
  chars.forEach((char, i) => {
    const text = foldForSearch(char) || ' ';
    folded += text;
    for (let k = 0; k < text.length; k++) origin.push(i);
  });
  const marks = new Array<boolean>(chars.length).fill(false);
  for (const token of foldForSearch(query).split(' ')) {
    if (token === '') continue;
    const word = ` ${folded}`.indexOf(` ${token}`);
    const at = word >= 0 ? word : folded.indexOf(token);
    if (at >= 0) {
      for (let k = at; k < at + token.length; k++) marks[origin[k]] = true;
    }
  }
  const parts: Array<{ text: string; matched: boolean }> = [];
  chars.forEach((char, i) => {
    const last = parts[parts.length - 1];
    if (last && last.matched === marks[i]) last.text += char;
    else parts.push({ text: char, matched: marks[i] });
  });
  return parts;
}

/** A label with the letters that match `query` in bold. */
export function matchedLabel(label: string, query: string): Node[] {
  return matchedParts(label, query).map(({ text, matched }) =>
    matched ? el('b', { className: 'search-match', text }) : document.createTextNode(text),
  );
}
