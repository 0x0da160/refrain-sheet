// SPDX-License-Identifier: MIT
// Reads a stylesheet into its declarations, for the checks that look at what
// a rule sets (scripts/check/design-system.mjs). Not a full CSS parser: the
// repository's own CSS has no strings with braces or semicolons outside
// url(), and that is all it needs to be right about.

/**
 * @typedef {object} Declaration
 * @property {string} property
 * @property {string} value
 * @property {number} line
 * @property {string[]} selectors
 * @property {string[]} atRules
 */

/**
 * The same text with every comment blanked out, so positions and lines stay the same.
 *
 * @param {string} css
 * @returns {string}
 */
export function blankComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
}

/**
 * Every declaration of `css`, in order:
 * `{ property, value, line, selectors, atRules }`, where `selectors` is the
 * chain of selector lists it sits in (outermost first, for nested rules) and
 * `atRules` the at-rules around it (`@media (…)`).
 *
 * @param {string} css
 * @returns {Declaration[]}
 */
export function readDeclarations(css) {
  const text = blankComments(css);
  const declarations = [];
  const open = [];
  let start = 0;
  let depth = 0; // inside ( ) or [ ], where ; and : mean something else
  const lineAt = (position) => text.slice(0, position).split('\n').length;

  const declare = (end) => {
    const source = text.slice(start, end);
    const colon = source.indexOf(':');
    if (colon < 0 || open.length === 0) return;
    const property = source.slice(0, colon).trim();
    if (!/^(--[\w-]+|-?[a-z][a-z-]*)$/.test(property)) return;
    declarations.push({
      property,
      value: source
        .slice(colon + 1)
        .trim()
        .replace(/\s+/g, ' '),
      line: lineAt(start + source.search(/\S/)),
      selectors: open.filter((head) => !head.startsWith('@')),
      atRules: open.filter((head) => head.startsWith('@')),
    });
  };

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '(' || char === '[') depth++;
    else if (char === ')' || char === ']') depth--;
    else if (depth > 0) continue;
    else if (char === '{') {
      open.push(text.slice(start, i).trim().replace(/\s+/g, ' '));
      start = i + 1;
    } else if (char === '}') {
      declare(i);
      open.pop();
      start = i + 1;
    } else if (char === ';') {
      declare(i);
      start = i + 1;
    }
  }
  return declarations;
}

/**
 * The parts of a selector list, split at its top-level commas.
 *
 * @param {string} list
 * @returns {string[]}
 */
export function splitSelectors(list) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < list.length; i++) {
    const char = list[i];
    if (char === '(' || char === '[') depth++;
    else if (char === ')' || char === ']') depth--;
    else if (char === ',' && depth === 0) {
      parts.push(list.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(list.slice(start).trim());
  return parts.filter(Boolean);
}

/**
 * The last compound of a selector: the element it styles (`.a > .b:hover` → `.b:hover`).
 *
 * @param {string} selector
 * @returns {string}
 */
export function subjectOf(selector) {
  let depth = 0;
  for (let i = selector.length - 1; i >= 0; i--) {
    const char = selector[i];
    if (char === ')' || char === ']') depth++;
    else if (char === '(' || char === '[') depth--;
    else if (depth === 0 && /[\s>+~]/.test(char)) return selector.slice(i + 1);
  }
  return selector;
}
