// SPDX-License-Identifier: MIT
// WCAG AA contrast gate for the colours the app actually renders.
//
// The app's colours come from the Refrain Sheet Design System
// (design-system/v2/): foundations.css holds the shell colours (bg-*,
// fg-*, border-*, accent-*, …) for light and dark, and app-tokens.css adds the
// canvas colours (the grid) and the hybrid theme — a dark
// shell around a light canvas. src/styles/index.css loads both, and src/app/theme.ts
// picks the theme with `data-theme` on the document root. On top of a theme, the
// app's look (`data-look="paper"`, the default) and the colour palette chosen in
// Settings (`data-palette`) set their own colours (src/app/appearance.ts).
//
// This script reads the *generated* token CSS (never a hand-copied snapshot,
// which would silently drift), takes the sRGB hex each token is delivered as —
// exactly what the browser paints — and checks WCAG 2 contrast for the token
// pairs that compose as text on a background somewhere in the app, in every
// theme. Every pair targets AA body text (4.5:1): each is real rendered text,
// not a large heading or a decorative border.
//
// The design system's own build (design-system/v2/tools/build.mjs --check)
// audits the pairs its components use; this gate covers how the app uses the
// tokens today.
//
//   node scripts/check/contrast.mjs

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FOUNDATIONS = 'design-system/v2/foundations/css/foundations.css';
const APP_TOKENS = 'design-system/v2/app/css/app-tokens.css';
const CODE_EDITOR = 'src/styles/source-code.css';

// ---------- sRGB hex -> WCAG relative luminance ----------

/** `#RRGGBB` (or `#RGB`) to linear-light sRGB channels, each 0-1. */
export function hexToLinearSrgb(hex) {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) {
    throw new Error(`check-contrast: not an opaque #hex colour: "${hex}"`);
  }
  const digits = m[1].length === 3 ? [...m[1]].map((d) => d + d).join('') : m[1];
  return [0, 2, 4].map((i) => {
    const c = parseInt(digits.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
}

/** WCAG relative luminance of an opaque hex colour. */
export function relativeLuminance(hex) {
  const [r, g, b] = hexToLinearSrgb(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2 contrast ratio between two opaque hex colours. */
export function contrastRatio(a, b) {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const [hi, lo] = l1 > l2 ? [l1, l2] : [l2, l1];
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * What `color` looks like on `base`: an opaque hex colour is itself, and a
 * tint (`rgb(244 244 235 / 0.07)`) is mixed into the opaque hex below it.
 */
export function paintedOn(color, base) {
  const tint = /^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)$/.exec(color.trim());
  if (!tint) {
    return color;
  }
  const alpha = Number(tint[4]);
  const below = [1, 3, 5].map((i) => parseInt(base.trim().slice(i, i + 2), 16));
  const mixed = below.map((channel, i) => Math.round(Number(tint[i + 1]) * alpha + channel * (1 - alpha)));
  return `#${mixed.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
}

// ---------- Extracting the declared tokens ----------

/**
 * Every `--name: value;` custom property declared directly in the top-level
 * rule whose selector list is exactly `selector` (whitespace-normalized, e.g.
 * `:root, [data-theme="light"]`). Deliberately not a general CSS parser: it
 * walks the top-level rules, skips at-rule blocks such as `@media` whole, and
 * compares selector lists exactly — so `[data-theme="hybrid"]` never matches
 * the longer `:root, [data-theme="light"], [data-theme="hybrid"]` list. Throws
 * if no rule matches, so a renamed block fails loudly here rather than
 * silently checking nothing.
 */
export function extractBlockTokens(css, selector) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const wanted = normalizeSelector(selector);
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf('{', i);
    if (open === -1) break;
    const prelude = text.slice(i, open).trim();
    let depth = 1;
    let j = open + 1;
    while (j < text.length && depth > 0) {
      if (text[j] === '{') depth += 1;
      else if (text[j] === '}') depth -= 1;
      j += 1;
    }
    if (!prelude.startsWith('@') && normalizeSelector(prelude) === wanted) {
      const tokens = new Map();
      for (const m of text.slice(open + 1, j - 1).matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) {
        tokens.set(m[1], m[2].trim());
      }
      return tokens;
    }
    i = j;
  }
  throw new Error(`check-contrast: no top-level rule for "${selector}"`);
}

/**
 * The syntax colours the JSON and YAML editor re-points under the hybrid
 * theme (src/styles/source-code.css): there the editor sits on the dark
 * shell while the canvas tokens stay light, so `--syntax-*` take the dark
 * palette's primitives. A map from each `syntax-*` token to the primitive it
 * names (`syntax-key` → `blue-300`), read from that rule so it cannot drift.
 * Throws if the rule is gone or names no syntax colour.
 */
export function hybridEditorSyntax(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rule = /\[data-theme=['"]hybrid['"]\][^{]*\{([^}]*)\}/.exec(text);
  const pairs = rule ? [...rule[1].matchAll(/--(syntax-[\w-]+)\s*:\s*var\(--([\w-]+)\)\s*;/g)] : [];
  if (pairs.length === 0) {
    throw new Error('check-contrast: no hybrid syntax colours in the code editor stylesheet');
  }
  return new Map(pairs.map((m) => [m[1], m[2]]));
}

function normalizeSelector(selector) {
  return selector
    .split(',')
    .map((part) => part.trim().replace(/\s+/g, ' '))
    .join(', ');
}

// ---------- The themes and the pairs that matter ----------

const SHELL_LIGHT = ':root, [data-theme="light"]';
const SHELL_DARK = '[data-theme="dark"]';
const SHELL_HYBRID = '[data-theme="hybrid"]';
const CANVAS_LIGHT = ':root, [data-theme="light"], [data-theme="hybrid"]';
const CANVAS_DARK = '[data-theme="dark"]';

const BARS_DARK = '[data-theme="dark"], [data-theme="hybrid"]';
const PAPER_LIGHT = '[data-look="paper"][data-theme="light"]';
const PAPER_DARK = '[data-look="paper"][data-theme="dark"], [data-look="paper"][data-theme="hybrid"]';
const PAPER_CANVAS_LIGHT =
  '[data-look="paper"][data-theme="light"], [data-look="paper"][data-theme="hybrid"]';
const PAPER_CANVAS_DARK = '[data-look="paper"][data-theme="dark"]';
const PALETTES = ['leaf', 'sky', 'violet', 'azalea'];

/**
 * Each theme's blocks, a later one winning: the shell (foundations, or app for
 * hybrid), the bars and the canvas (app), then the default look's own (D-63,
 * D-69), then the chosen palette's (D-71). The previous look, which stays in
 * Settings for now, is the theme without the last two.
 */
const PREVIOUS_THEMES = {
  light: [
    [FOUNDATIONS, SHELL_LIGHT],
    [APP_TOKENS, SHELL_LIGHT],
    [APP_TOKENS, CANVAS_LIGHT],
  ],
  dark: [
    [FOUNDATIONS, SHELL_DARK],
    [APP_TOKENS, BARS_DARK],
    [APP_TOKENS, CANVAS_DARK],
  ],
  hybrid: [
    [APP_TOKENS, SHELL_HYBRID],
    [APP_TOKENS, BARS_DARK],
    [APP_TOKENS, CANVAS_LIGHT],
  ],
};
const PAPER_BLOCKS = {
  light: [PAPER_LIGHT, PAPER_CANVAS_LIGHT],
  dark: [PAPER_DARK, PAPER_CANVAS_DARK],
  hybrid: [PAPER_DARK, PAPER_CANVAS_LIGHT],
};
const inPalette = (selector, palette) =>
  selector.replaceAll('[data-look="paper"]', `[data-look="paper"][data-palette="${palette}"]`);

/**
 * [foreground, background, minRatio, under] — `under` is the surface below a
 * background that is a tint (default: bg-raised). Every pair is real rendered text on a
 * real background in the app (src/styles/), not a hypothetical combination:
 *  - fg-default on bg-page / bg-surface / bg-raised: body text on the page,
 *    bars and docked panels, and menus and dialogs.
 *  - fg-muted on bg-surface / bg-raised: secondary labels, hints, row counts.
 *  - fg-subtle on bg-surface: shortcut hints and inactive tab text.
 *  - fg-default / fg-muted / fg-subtle on bg-shell and bg-shell-hover: the
 *    bars' text, at rest and under the pointer; accent-text and warning-text
 *    on bg-shell: a pressed tool, the unsaved and protected marks.
 *  - accent-contrast on accent: the primary button (welcome screen, dialogs).
 *  - accent-subtle-text on accent-subtle: that button's hover state and
 *    selected items (sort buttons, toolbar toggles, the sheet-kind picker).
 *  - accent-text on bg-raised / bg-surface: accent-coloured text in dialogs,
 *    bars and the welcome screen.
 *  - link on bg-raised: links in dialogs.
 *  - fg-default / warning-text on warning-subtle: the warning banner in
 *    dialogs and the diff panel, the warning toast, the diff panel's
 *    "modified" badge, and the protection banner asking to start editing.
 *  - fg-default on info-subtle: the protection banner above the table and
 *    the background callout.
 *  - fg-default on accent-subtle, fg-default on bg-sunken: the callouts that
 *    say what an action does to the file and that give a tip, and a literal
 *    (`…`) in explanatory text (design system D-61).
 *  - accent-text on accent-subtle, fg-muted on bg-sunken (3:1, icons): a
 *    help topic's icon tile and the tip callout's icon.
 *  - success-text on success-subtle, danger-text on danger-subtle: the diff
 *    panel's "added" and "deleted" badges.
 *  - danger-text on bg-raised / bg-surface: error text in dialogs and bars.
 *  - danger-contrast on danger: the error toast.
 *  - inverse-text on inverse-bg: the ordinary toast.
 *  - success-text on bg-raised / bg-surface: success text in dialogs and
 *    strings in the Markdown preview.
 *  - canvas-*: cell text on a plain, banded, selected and edited cell; header
 *    labels, plain and selected; muted, formula and error text in the grid;
 *    text the search found, whose mark is a tint of the cell.
 *  - syntax-* on bg-surface / accent-subtle / bg-hover: the JSON and YAML
 *    editor's coloured text (on the shell surface; the caret line's band is
 *    a 5% tint of it), and the preview tree's keys and values on a plain,
 *    marked (the caret's row) and hovered row. Under the hybrid theme these
 *    take the editor's own dark-palette colours (`hybridEditorSyntax`).
 */
const PAIRS = [
  ['fg-default', 'bg-page', 4.5],
  ['fg-default', 'bg-surface', 4.5],
  ['fg-default', 'bg-raised', 4.5],
  ['fg-muted', 'bg-surface', 4.5],
  ['fg-muted', 'bg-raised', 4.5],
  ['fg-subtle', 'bg-surface', 4.5],
  ['accent-contrast', 'accent', 4.5],
  ['accent-subtle-text', 'accent-subtle', 4.5],
  ['accent-text', 'bg-raised', 4.5],
  ['accent-text', 'bg-surface', 4.5],
  ['link', 'bg-raised', 4.5],
  ['fg-default', 'warning-subtle', 4.5],
  ['fg-default', 'info-subtle', 4.5],
  ['fg-default', 'accent-subtle', 4.5],
  ['fg-default', 'bg-sunken', 4.5],
  ['accent-text', 'accent-subtle', 3],
  ['fg-muted', 'bg-sunken', 3],
  ['warning-text', 'warning-subtle', 4.5],
  ['danger-text', 'bg-raised', 4.5],
  ['danger-text', 'bg-surface', 4.5],
  ['danger-contrast', 'danger', 4.5],
  ['inverse-text', 'inverse-bg', 4.5],
  ['fg-default', 'bg-shell', 4.5],
  ['fg-default', 'bg-shell-hover', 4.5],
  ['fg-muted', 'bg-shell', 4.5],
  ['fg-muted', 'bg-shell-hover', 4.5],
  ['fg-subtle', 'bg-shell', 4.5],
  ['accent-text', 'bg-shell', 4.5],
  ['warning-text', 'bg-shell', 4.5],
  ['success-text', 'bg-raised', 4.5],
  ['success-text', 'bg-surface', 4.5],
  ['success-text', 'success-subtle', 4.5],
  ['danger-text', 'danger-subtle', 4.5],
  ['canvas-text', 'canvas-bg', 4.5],
  ['canvas-text', 'canvas-row-alt', 4.5],
  ['canvas-text', 'canvas-row-alt-strong', 4.5],
  ['canvas-text', 'canvas-selection', 4.5],
  ['canvas-text', 'state-modified', 4.5],
  ['canvas-header-text', 'canvas-header-bg', 4.5],
  ['canvas-header-selected-text', 'canvas-header-selected-bg', 4.5],
  ['canvas-text-muted', 'canvas-bg', 4.5],
  ['canvas-formula-text', 'canvas-bg', 4.5],
  ['canvas-error-text', 'canvas-bg', 4.5],
  ['canvas-text', 'canvas-find-match', 4.5, 'canvas-bg'],
  ...['syntax-key', 'syntax-string', 'syntax-number', 'syntax-literal', 'syntax-punct'].flatMap((syntax) =>
    ['bg-surface', 'accent-subtle', 'bg-hover'].map((bg) => [syntax, bg, 4.5]),
  ),
];

/**
 * Pairs only the default look paints: a selected range is an opaque fill
 * there; and a chip, a chosen category, the line of a list that Enter would
 * take, and a line under the pointer are neutral fills, in the dark themes a
 * tint of the menu or the dialog they stand on.
 */
const PAPER_PAIRS = [
  ['canvas-text', 'canvas-range-fill', 4.5],
  ['canvas-formula-text', 'canvas-range-fill', 4.5],
  ['fg-default', 'bg-fill', 4.5],
  ['fg-muted', 'bg-fill', 4.5],
  ['fg-default', 'bg-item-hover', 4.5],
  ['fg-muted', 'bg-item-hover', 4.5],
];

const THEMES = Object.entries(PREVIOUS_THEMES).flatMap(([name, previous]) => {
  const paper = [...previous, ...PAPER_BLOCKS[name].map((selector) => [APP_TOKENS, selector])];
  return [
    { name: `previous ${name}`, theme: name, blocks: previous, pairs: PAIRS },
    { name, theme: name, blocks: paper, pairs: [...PAIRS, ...PAPER_PAIRS] },
    ...PALETTES.map((palette) => ({
      name: `${palette} ${name}`,
      theme: name,
      blocks: [...paper, ...PAPER_BLOCKS[name].map((selector) => [APP_TOKENS, inPalette(selector, palette)])],
      pairs: [...PAIRS, ...PAPER_PAIRS],
    })),
  ];
});

// ---------- Run ----------

let failures = 0;
const fail = (msg) => {
  failures += 1;
  console.error(`check-contrast: FAIL: ${msg}`);
};
const ok = (msg) => console.warn(`check-contrast: ok: ${msg}`);

function main() {
  const css = {
    [FOUNDATIONS]: readFileSync(join(root, FOUNDATIONS), 'utf8'),
    [APP_TOKENS]: readFileSync(join(root, APP_TOKENS), 'utf8'),
  };
  const primitives = extractBlockTokens(css[FOUNDATIONS], ':root');
  const hybridSyntax = hybridEditorSyntax(readFileSync(join(root, CODE_EDITOR), 'utf8'));
  for (const theme of THEMES) {
    const tokens = new Map(
      theme.blocks.flatMap(([file, selector]) => [...extractBlockTokens(css[file], selector)]),
    );
    if (theme.theme === 'hybrid') {
      for (const [syntax, primitive] of hybridSyntax) {
        tokens.set(syntax, primitives.get(primitive));
      }
    }
    for (const [nameA, nameB, minRatio, under = 'bg-raised'] of theme.pairs) {
      const hexA = tokens.get(nameA);
      const hexB = tokens.get(nameB) && paintedOn(tokens.get(nameB), tokens.get(under));
      if (!hexA || !hexB) {
        fail(`${theme.name}: token --${!hexA ? nameA : nameB} not found`);
        continue;
      }
      const ratio = contrastRatio(hexA, hexB);
      const label = `${theme.name}: --${nameA} on --${nameB} = ${ratio.toFixed(2)}:1 (need ${minRatio}:1)`;
      if (ratio + 1e-6 < minRatio) {
        fail(label);
      } else {
        ok(label);
      }
    }
  }
  if (failures > 0) {
    console.error(`check-contrast: ${failures} pair(s) below their WCAG AA target`);
    process.exit(1);
  }
  console.warn('check-contrast: every checked pair meets its WCAG AA target in every theme');
}

// Only run when executed directly (`node scripts/check/contrast.mjs`), not
// when imported for its exported functions (see tests/tooling/check-contrast.test.ts).
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main();
}
