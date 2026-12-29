// SPDX-License-Identifier: MIT
// Writes every character past ASCII in the built scripts as its \u escape.
//
// A script with one such character is held in memory at two bytes for every
// character, all of it, for as long as the page is open: the source is kept to
// compile functions when they are first called. In ASCII it takes one byte. The
// texts of the app are packed (./packed-data.mjs), so only a few hundred characters
// are left to escape: about 3 KB more on disk for half the memory, and the browser
// reads the script a little faster.
//
// An escape means the same as its character in a string, a template, a regular
// expression and a name. Only `String.raw` would show the difference, so a
// build with such a character in one fails.

/** A `String.raw` template, up to its closing backquote. */
const RAW_TEMPLATE = /\bString\.raw`(?:\\[^]|[^`\\])*`/g;
// eslint-disable-next-line no-control-regex -- the range is ASCII itself
const PAST_ASCII = /[^\x00-\x7f]/g;

/**
 * @param {string} code a minified script, without comments
 * @returns {string}
 */
export function toAsciiScript(code) {
  const raw = (code.match(RAW_TEMPLATE) ?? []).find((template) => template.search(PAST_ASCII) !== -1);
  if (raw) {
    throw new Error(
      `ascii-script: String.raw keeps an escape as it is written; use a plain string for ${raw}`,
    );
  }
  return code.replace(
    PAST_ASCII,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

/** @returns {import('vite').Plugin} */
export function asciiScript() {
  return {
    name: 'ascii-script',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      for (const file of Object.values(bundle)) {
        if (file.type === 'chunk') file.code = toAsciiScript(file.code);
      }
    },
  };
}
