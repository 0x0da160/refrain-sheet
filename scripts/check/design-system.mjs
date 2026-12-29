// SPDX-License-Identifier: MIT
// Design system gate (D-84): keeps every screen made of the shared parts.
//
// The look of the app is written once, in design-system/app/css/: the
// tokens (colours, sizes, shadows, times) and the components that use them.
// src/styles/ only says where a part stands and how much room it has. Before
// this check nothing kept the two apart, and each screen slowly grew its own
// button, its own focus ring and its own grey. It reads the CSS itself:
//
//   1. Values come from the tokens: colours, text sizes and weights, corner
//      radii, shadows, times, and the layers above the page (z-index).
//   2. Text is never under the 12px floor, whatever it is sized by.
//   3. The states every part shares (hidden, disabled, the focus ring) are
//      styled in the components only.
//   4. A screen does not restyle a part: no colour, border, corner, shadow or
//      type on a class the components own. A part that needs another look
//      gets it in its component, for every screen.
//   5. Every class a component styles is one the app uses.
//
// What has a scale of its own is outside these rules by file (PAPER, DEBUG)
// or by declaration (EXCEPTIONS). An exception nothing needs any more fails
// too, so the list only gets shorter.

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readDeclarations, splitSelectors, subjectOf } from '../lib/css-rules.mjs';

/**
 * @typedef {object} Finding
 * @property {number} line
 * @property {string} property
 * @property {string} value
 * @property {string} message
 */

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCREENS = 'src/styles/';
const COMPONENTS = 'design-system/app/css/components/';

/** Paper: black on white and sized in points, whatever the app looks like. */
const PAPER = `${SCREENS}print.css`;
/** A developer's overlay that is not part of the app's look. */
const DEBUG = `${SCREENS}viewport-debug.css`;

/**
 * Single declarations that may break a rule, each with its reason:
 * [file, property, a piece of the value, why].
 */
const EXCEPTIONS = [
  [
    'grid.css',
    'font-size',
    '9px',
    'the column letters of grid paper, whose columns are narrower than two 12px letters',
  ],
  ['grid.css', 'animation', 'edited-fade 600ms', 'follows SAVED_FADE_MS in src/app/state/saved-edits.ts'],
  ['launch.css', 'background', '--brand-green', 'the ground of the mark, the same green in every theme'],
  ['welcome-screen.css', 'animation', 'welcome-wait 300ms', 'a longest wait, not a movement'],
  ['loading-overlay.css', 'animation', '0.3s both', 'a delay before the overlay shows, not a movement'],
  ['loading-overlay.css', 'animation-duration', '0.01s', 'no movement at all, for reduced motion'],
];

/**
 * Class names in the components' selectors that are not parts: the bars and
 * boxes a part stands in, and the words for its state.
 */
const NOT_PARTS = new Set(
  (
    'edit-row edit-tools find-strip formula-bar menu-bar sheet-bar source-problem-bar status-bar tab-bar ' +
    'markdown-visual-row ui-icon active current collapsed dragging drop-after drop-before drop-into ' +
    'error has-color is-active number primary selected strong warn'
  ).split(' '),
);

/** What a component decides about a part; the rest (place, size, order) is the screen's. */
const LOOK =
  /^(background(-color|-image)?|color|border(-(top|right|bottom|left|block|inline)(-(start|end))?)?(-(color|style))?|border(-[a-z]+)*-radius|box-shadow|font|font-(family|size|weight)|line-height|opacity|text-decoration(-[a-z]+)?)$/;

const RAW_COLOR =
  /#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(|\b(black|white|gr[ae]y|red|green|blue)\b/i;
const TOKEN_ONLY = {
  'font-weight': /^(inherit|var\(--weight-[a-z]+\))$/,
  'z-index': /^(auto|-?\d|var\(--z-[a-z]+\))$/,
};
/** One corner of a `border-radius` value; `isTokenRadius` reads the value corner by corner. */
const CORNER = /calc\([^()]*\([^()]*\)[^()]*\)|\S+/g;
const PLAIN_CORNER = /^(0|50%|inherit)$/;
const RADIUS_CORNER = /^(var\(--[a-z-]+\)|calc\(var\(--radius-[a-z]+\) [+-] [^()]+\))$/;
const FONT_SIZE = /^(inherit|var\(--text-[a-z]+\))$/;
/** The person sets the size of the sheet and of a document, or it follows the text it is in. */
const SCALED = /--sheet-zoom|--grid-font-size|--md-/;
const FLOORED = /^max\((16px|var\(--text-[a-z]+\)), .+\)$/;
const TIME = /(?<![\w.-])(\d*\.?\d+)m?s\b/;

/** `selector` without what it excludes, so `:not(.primary)` is not read as `.primary`. */
function withoutNot(selector) {
  let kept = '';
  let depth = 0;
  for (let i = 0; i < selector.length; i++) {
    if (depth === 0 && selector.startsWith(':not(', i)) {
      depth = 1;
      i += 4;
    } else if (depth > 0) {
      if (selector[i] === '(') depth++;
      else if (selector[i] === ')') depth--;
    } else kept += selector[i];
  }
  return kept;
}

const classesOf = (selector) => [...withoutNot(selector).matchAll(/\.([a-zA-Z][\w-]*)/g)].map((m) => m[1]);

/**
 * The classes the components style, i.e. the shared parts.
 *
 * @param {string[]} componentCss
 * @returns {Set<string>}
 */
export function partsOf(componentCss) {
  const parts = new Set();
  for (const css of componentCss)
    for (const { selectors } of readDeclarations(css))
      for (const selector of splitSelectors(selectors.at(-1) ?? ''))
        for (const name of classesOf(subjectOf(selector))) if (!NOT_PARTS.has(name)) parts.add(name);
  return parts;
}

function isTokenRadius(value) {
  return (value.match(CORNER) ?? []).every(
    (corner) => PLAIN_CORNER.test(corner) || (corner.includes('radius') && RADIUS_CORNER.test(corner)),
  );
}

/** A blurred shadow is a height above the page (a token); a flat one is a mark the screen draws. */
function blurs(shadow) {
  return splitSelectors(shadow).some((layer) => {
    const lengths = layer.match(/(?<![\w(-])-?[\d.]+(px|em|rem)?(?![\w%)])/g) ?? [];
    return lengths.length >= 3 && parseFloat(lengths[2]) !== 0;
  });
}

function checkValue({ property, value }) {
  if (property.startsWith('--') || property.startsWith('mask')) return null;
  if (RAW_COLOR.test(value)) return 'a colour that is not a token';
  if (TOKEN_ONLY[property] && !TOKEN_ONLY[property].test(value))
    return property === 'z-index'
      ? 'a layer that is neither a --z- token nor 0-9 inside one box'
      : 'not a token';
  if (/^border(-[a-z]+)*-radius$/.test(property) && !isTokenRadius(value))
    return 'a corner that is not a --radius- token';
  if (property === 'box-shadow' && blurs(value)) return 'a shadow that is not a --shadow- token';
  if (/^(transition|animation)(-duration)?$/.test(property)) {
    const time = value.match(TIME);
    if (time && parseFloat(time[1]) !== 0 && !/\binfinite\b/.test(value))
      return 'a time that is not a --duration- token';
  }
  if (property === 'font-size' && !FONT_SIZE.test(value) && !FLOORED.test(value)) {
    const px = value.match(/(\d*\.?\d+)px/);
    if (px && parseFloat(px[1]) < 12) return 'text under the 12px floor';
    if (px && !SCALED.test(value)) return 'a text size that is not a --text- token';
    const em = value.match(/^(\d*\.?\d+)em$/);
    if (em && parseFloat(em[1]) < 1)
      return 'text that can end up under the 12px floor; use max(var(--text-min), …)';
    if (!px && !em && !SCALED.test(value)) return 'a text size that is not a --text- token';
  }
  return null;
}

function checkState({ property, value, selectors, atRules }, isScreen) {
  const selector = selectors.at(-1) ?? '';
  const forcedColors = atRules.some((rule) => rule.includes('forced-colors'));
  if (
    property === 'display' &&
    splitSelectors(selector).some((s) => /\[hidden\]$/.test(subjectOf(s))) &&
    isScreen
  )
    return '[hidden] is hidden everywhere already (components/base.css)';
  if (!isScreen || forcedColors) return null;
  if (/:disabled|\[(aria-)?disabled/.test(withoutNot(selector)) && LOOK.test(property))
    return 'what cannot be used looks the same everywhere (components/base.css)';
  if (property === 'outline' && /:focus/.test(withoutNot(subjectOf(selector))))
    if (!/^(none|var\(--focus-width\) solid var\(--(canvas-)?focus-ring\))$/.test(value))
      return 'the focus ring is var(--focus-width) solid var(--focus-ring)';
  return null;
}

function checkRestyle({ property, value, selectors, atRules }, parts) {
  if (!LOOK.test(property) || SCALED.test(value)) return null;
  if (atRules.some((rule) => rule.includes('forced-colors'))) return null;
  for (const selector of splitSelectors(selectors.at(-1) ?? '')) {
    const part = classesOf(subjectOf(selector)).find((name) => parts.has(name));
    if (part) return `restyles the shared part .${part}; change its component instead`;
  }
  return null;
}

/**
 * The findings in one stylesheet, as `{ line, property, value, message }`.
 * `parts` is given for a screen's stylesheet and left out for a component's.
 *
 * @param {string} css
 * @param {Set<string>} [parts]
 * @returns {Finding[]}
 */
export function checkStylesheet(css, parts) {
  const findings = [];
  for (const declaration of readDeclarations(css)) {
    const message =
      checkValue(declaration) ??
      checkState(declaration, parts !== undefined) ??
      (parts ? checkRestyle(declaration, parts) : null);
    if (message) findings.push({ ...declaration, message });
  }
  return findings;
}

const cssIn = (folder) =>
  readdirSync(join(root, folder))
    .filter((name) => name.endsWith('.css'))
    .map((name) => `${folder}${name}`);
const read = (file) => readFileSync(join(root, file), 'utf8');

/** Everything the app writes as a class name: the text of its sources. */
function appSource() {
  const files = readdirSync(join(root, 'src'), { recursive: true, encoding: 'utf8' });
  return files
    .filter((name) => name.endsWith('.ts') && !name.startsWith('core/'))
    .map((name) => read(`src/${name}`))
    .join('\n');
}

function main() {
  const components = cssIn(COMPONENTS);
  const parts = partsOf(components.map(read));
  const used = new Set();
  const errors = [];

  for (const file of [...components, ...cssIn(SCREENS)]) {
    if (file === PAPER || file === DEBUG) continue;
    const isScreen = file.startsWith(SCREENS);
    for (const { line, property, value, message } of checkStylesheet(
      read(file),
      isScreen ? parts : undefined,
    )) {
      const exception = EXCEPTIONS.findIndex(
        ([name, prop, piece]) => file.endsWith(`/${name}`) && prop === property && value.includes(piece),
      );
      if (exception >= 0) used.add(exception);
      else errors.push(`${file}:${line}: ${property}: ${value} — ${message}`);
    }
  }
  EXCEPTIONS.forEach(([file, property], i) => {
    if (!used.has(i)) errors.push(`EXCEPTIONS: ${file} ${property} is not needed any more; remove it`);
  });

  const source = appSource();
  for (const part of parts) {
    // Written out, or put together from a family's name (`callout-${kind}`).
    const written = new RegExp(`(?<![\\w-])${part}(?![\\w-])`).test(source);
    if (!written && !source.includes(`${part.replace(/-[a-z]+$/, '')}-\${`))
      errors.push(`${COMPONENTS}: .${part} is styled, but the app never uses it`);
  }

  if (errors.length > 0) {
    console.error(errors.join('\n'));
    console.error(
      `check-design: ${errors.length} problem(s). What each rule is for: design-system/README.md`,
    );
    process.exit(1);
  }
  console.warn(`check-design: ${parts.size} shared parts; every screen uses them as they are`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
