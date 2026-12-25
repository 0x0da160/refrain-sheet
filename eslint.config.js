// SPDX-License-Identifier: MIT
import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';

/**
 * Files exempt from the function size/complexity limits below, each for a
 * reason that outweighs splitting it. Only ever shrink this list.
 *
 * - byte-csv-parser.ts: the JS fallback of the hot CSV scan, kept a
 *   line-for-line mirror of the Rust port in wasm/src/csv.rs so the two
 *   engines stay provably identical (knowledge/architecture/invariants.md).
 * - src/core/rsf/codec.ts: the persisted `.rsf` format's validating decoder/encoder;
 *   changes there are high-risk by policy (src/core/CLAUDE.md).
 */
const COMPLEXITY_RATCHET = ['src/core/csv/byte-csv-parser.ts', 'src/core/rsf/codec.ts'];

/**
 * Syntax banned throughout src/ (flat config replaces a rule's options rather
 * than merging them, so every block that sets `no-restricted-syntax` starts
 * from this list).
 *
 * The HTML sinks: file content reaches the page as text, never as markup
 * (knowledge/operations/security-threat-model.md). The offline build's
 * Trusted Types policy refuses them at run time; this refuses them in review,
 * for the hosted build too, which does not have that policy.
 */
const RESTRICTED_SYNTAX = [
  {
    selector: 'AssignmentExpression[left.property.name=/^(innerHTML|outerHTML|srcdoc)$/]',
    message: 'Never write markup: build elements with src/ui/dom.ts and set text.',
  },
  {
    selector:
      'CallExpression[callee.property.name=/^(insertAdjacentHTML|createContextualFragment|parseFromString|setHTMLUnsafe|parseHTMLUnsafe)$/]',
    message: 'Never parse markup: build elements with src/ui/dom.ts and set text.',
  },
  {
    selector: "CallExpression[callee.object.name='document'][callee.property.name=/^write(ln)?$/]",
    message: 'Never write markup: build elements with src/ui/dom.ts and set text.',
  },
];

/**
 * One way to make a button and one tooltip (design-system/docs/decisions.md
 * D-79, D-80), so every one of them looks and behaves alike. What they look
 * like is checked by `npm run check:design`.
 */
const SHARED_PARTS = [
  {
    selector: "CallExpression[callee.name='el'][arguments.0.value='button']",
    message:
      'Make buttons with src/ui/components/button.ts (textButton, iconButton, barButton, partButton, …).',
  },
  {
    selector:
      "CallExpression[callee.name='el'] > ObjectExpression > Property[key.name='attrs'] > ObjectExpression > Property[key.name='title']",
    message: 'Use the app’s tooltip (tooltipAttrs / setTooltip in src/ui/tooltip.ts), not the browser’s.',
  },
  {
    selector: "CallExpression[callee.property.name='setAttribute'][arguments.0.value='title']",
    message: 'Use the app’s tooltip (setTooltip in src/ui/tooltip.ts), not the browser’s.',
  },
];

/** Everything that can open a connection. Only the opt-in Drive client (src/app/drive/) may. */
const NETWORK_APIS = [
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'WebTransport',
  'RTCPeerConnection',
];
const OFFLINE = 'The application is offline; only src/app/drive/ may use the network.';
const NETWORK_GLOBALS = NETWORK_APIS.map((name) => ({ name, message: OFFLINE }));
const KIND_COMPARISON = {
  selector: "BinaryExpression[operator=/^[!=]==$/][left.property.name='kind'][right.value=/^(rsf|csv)$/]",
  message: 'Use isWorkbook()/isCsv()/workbookOf() from src/core/editor-document.ts.',
};
const NETWORK_MEMBERS = [
  {
    selector: `MemberExpression[object.name=/^(window|globalThis|self)$/][property.name=/^(${NETWORK_APIS.join('|')})$/]`,
    message: OFFLINE,
  },
  { selector: "MemberExpression[property.name='sendBeacon']", message: OFFLINE },
];

export default tseslint.config(
  // `.claude/` holds agent scratch space and git worktrees (already excluded
  // from version control). Linting a checked-out worktree would lint a second
  // copy of the project — including its built `dist/` — and fail the run for
  // reasons that have nothing to do with the tree being checked.
  // `landing/` is the gitignored build output of `scripts/build/landing.mjs`;
  // its sources under `site/` are linted by the block further below.
  {
    ignores: [
      'dist/',
      'dist-hosted/',
      'dist-minimal/',
      'node_modules/',
      'coverage/',
      'src/generated/',
      'wasm/',
      '.claude/',
      'landing/',
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  prettier,
  {
    rules: {
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      // A type-only import is erased at build time, so marking it keeps the
      // runtime import graph honest (e.g. AppState <-> src/app/state/* is a
      // type-only back-reference, not a runtime cycle).
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports', disallowTypeAnnotations: false },
      ],
      // `import { type A }` with only type specifiers still leaves an empty
      // runtime import under some emit settings; require `import type { A }`.
      '@typescript-eslint/no-import-type-side-effects': 'error',
    },
  },
  {
    // Keep functions small enough to review and test on their own.
    files: ['src/**/*.ts'],
    rules: {
      complexity: ['error', 30],
      'max-lines-per-function': ['error', { max: 120, skipBlankLines: true, skipComments: true }],
    },
  },
  {
    files: COMPLEXITY_RATCHET,
    rules: { complexity: 'off', 'max-lines-per-function': 'off' },
  },
  {
    // fast-check's assert reports a failed property as a rejected promise, even
    // when the property is synchronous, so a test that does not await it passes.
    files: ['tests/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "ExpressionStatement > CallExpression[callee.object.name='fc'][callee.property.name='assert']",
          message: 'Await fc.assert(…): a property that is not awaited cannot fail its test.',
        },
      ],
    },
  },
  {
    // Before the narrower blocks below, which repeat these lists.
    files: ['src/**/*.ts'],
    rules: {
      'no-restricted-syntax': ['error', ...RESTRICTED_SYNTAX, ...NETWORK_MEMBERS],
      'no-restricted-globals': ['error', ...NETWORK_GLOBALS],
    },
  },
  {
    // CSV vs workbook is a capability question answered in one place
    // (src/core/editor-document.ts: isWorkbook / isCsv / workbookOf /
    // activeSheetOf), never by comparing a document's `kind` directly.
    files: ['src/**/*.ts'],
    ignores: ['src/core/editor-document.ts'],
    rules: {
      'no-restricted-syntax': ['error', ...RESTRICTED_SYNTAX, ...NETWORK_MEMBERS, KIND_COMPARISON],
    },
  },
  {
    files: ['src/ui/**/*.ts'],
    ignores: ['src/ui/components/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...RESTRICTED_SYNTAX,
        ...NETWORK_MEMBERS,
        KIND_COMPARISON,
        ...SHARED_PARTS,
      ],
    },
  },
  {
    // Layering (knowledge/architecture/module-boundaries.md): dependencies
    // flow inward only, ui -> app -> core. Core is DOM-free so it runs
    // unchanged in Node for tests and benchmarks.
    files: ['src/core/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/app/**', '**/app', '**/ui/**', '**/ui'],
              message: 'src/core must not import src/app or src/ui.',
            },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        ...NETWORK_GLOBALS,
        ...['window', 'document', 'navigator', 'localStorage', 'sessionStorage', 'requestAnimationFrame'].map(
          (name) => ({ name, message: 'src/core is DOM-free; take the value from the app or UI layer.' }),
        ),
      ],
    },
  },
  {
    files: ['src/app/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['**/ui/**', '**/ui'], message: 'src/app must not import src/ui; add a port instead.' },
          ],
        },
      ],
    },
  },
  {
    // The one place that talks to a server: opt-in Google Drive sync, compiled
    // out of the offline build (knowledge/operations/security-threat-model.md).
    files: ['src/app/drive/**/*.ts'],
    rules: { 'no-restricted-globals': 'off' },
  },
  {
    // The landing site (`site/`) is a self-contained static marketing
    // site in plain browser JS, not part of the TypeScript app. `main.js` and
    // `consent.js` load as classic <script> tags; `i18n.js` is an ES module
    // read only at build time by scripts/build/landing.mjs.
    files: ['site/**/*.js'],
    languageOptions: {
      globals: {
        window: 'readonly',
        document: 'readonly',
        localStorage: 'readonly',
        IntersectionObserver: 'readonly',
      },
    },
  },
  {
    files: ['site/main.js', 'site/consent.js'],
    languageOptions: { sourceType: 'script' },
    // Written in conservative ES5-style JS for older browsers, so a
    // `catch (e)` binding stays even when unused (no optional catch binding).
    rules: { '@typescript-eslint/no-unused-vars': ['error', { caughtErrors: 'none' }] },
  },
  {
    // Node build/verification scripts run outside the browser.
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      globals: { console: 'readonly', process: 'readonly', fetch: 'readonly', Buffer: 'readonly' },
    },
  },
);
