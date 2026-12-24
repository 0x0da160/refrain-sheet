// SPDX-License-Identifier: MIT
// Guards the design system gate's own rules (`npm run check:design`), which
// keep every screen made of the shared parts: each rule is tried on a small
// piece of CSS that breaks it and one that does not. A run of the gate itself
// covers the app's real stylesheets.
import { describe, expect, it } from 'vitest';
import { checkStylesheet, partsOf } from '../../../scripts/check/design-system.mjs';
import { readDeclarations, splitSelectors, subjectOf } from '../../../scripts/lib/css-rules.mjs';

const PARTS = partsOf([
  '.button { color: var(--fg-default); } .button.primary { color: var(--accent-contrast); }',
  ':is(.tab, .sheet-tab):hover { color: var(--fg-default); } .status-bar .item { padding: 0; }',
]);
const problems = (css: string) => checkStylesheet(css, PARTS).map((f) => f.property);
const inComponent = (css: string) => checkStylesheet(css).map((f) => f.property);

describe('readDeclarations', () => {
  it('reads nested rules, at-rules and values with a colon or a semicolon in them', () => {
    const css = `/* a { b: c } */
@media (max-width: 43.75em) {
  .a, .b:not(.c) { mask: url("data:x;y"); > .d { margin: 0 } }
}`;
    expect(readDeclarations(css)).toEqual([
      {
        property: 'mask',
        value: 'url("data:x;y")',
        line: 3,
        selectors: ['.a, .b:not(.c)'],
        atRules: ['@media (max-width: 43.75em)'],
      },
      {
        property: 'margin',
        value: '0',
        line: 3,
        selectors: ['.a, .b:not(.c)', '> .d'],
        atRules: ['@media (max-width: 43.75em)'],
      },
    ]);
  });

  it('splits a selector list only at its top level and finds the element a selector styles', () => {
    expect(splitSelectors(':is(.a, .b) > .c, .d')).toEqual([':is(.a, .b) > .c', '.d']);
    expect(subjectOf('.a:has(> .b) > .c:not(.d .e):hover')).toBe('.c:not(.d .e):hover');
  });
});

describe('partsOf', () => {
  it('takes the classes the components style, not the boxes they stand in or their states', () => {
    expect([...PARTS].sort()).toEqual(['button', 'item', 'sheet-tab', 'tab']);
  });
});

describe('values come from the tokens', () => {
  it.each([
    ['a hex colour', '.x { color: #147f43; }', 'color'],
    ['a named colour', '.x { border: 1px solid white; }', 'border'],
    ['a colour function', '.x { background: rgb(0 0 0 / 0.5); }', 'background'],
    ['a text size', '.x { font-size: 13px; }', 'font-size'],
    ['a text size as a percentage', '.x { font-size: 90%; }', 'font-size'],
    ['a weight', '.x { font-weight: 600; }', 'font-weight'],
    ['a corner', '.x { border-radius: 5px; }', 'border-radius'],
    ['a height above the page', '.x { box-shadow: 0 2px 8px var(--fg-muted); }', 'box-shadow'],
    ['a time', '.x { transition: color 200ms ease; }', 'transition'],
    ['a layer', '.x { z-index: 50; }', 'z-index'],
  ])('reports %s written out', (_, css, property) => {
    expect(problems(css)).toEqual([property]);
    expect(inComponent(css)).toEqual([property]);
  });

  it('accepts tokens, a flat mark, an order inside one box and a movement without an end', () => {
    expect(
      problems(`.x {
        color: var(--fg-default);
        font-size: var(--text-body);
        font-weight: var(--weight-bold);
        border-radius: var(--radius-md) 0 0 var(--radius-md);
        box-shadow: inset 0 0 0 2px var(--accent), var(--shadow-raise);
        transition: color var(--duration-fast) var(--ease-out);
        animation: spin 0.8s linear infinite;
        z-index: 3;
        --own: 5px;
      }`),
    ).toEqual([]);
  });

  it('reads a corner value one corner at a time', () => {
    expect(problems('.x { border-radius: calc(var(--radius-lg) - 2px) 0 50% inherit; }')).toEqual([]);
    expect(problems('.x { border-radius: var(--code-radius); }')).toEqual([]);
    expect(problems('.x { border-radius: var(--space-2); }')).toEqual(['border-radius']);
    expect(problems('.x { border-radius: var(--radius-md) 5px; }')).toEqual(['border-radius']);
    // A long value that matches nothing is answered at once, not by trying every split.
    const long = `var(--${'radiusradius)var(--'.repeat(5_000)}x)!`;
    const start = performance.now();
    expect(problems(`.x { border-radius: ${long}; }`)).toEqual(['border-radius']);
    expect(performance.now() - start).toBeLessThan(1_000);
  });

  it('keeps text at 12px or more, and lets the zoom and a phone set the size', () => {
    expect(problems('.x { font-size: calc(9px * var(--sheet-zoom, 1)); }')).toEqual(['font-size']);
    expect(problems('.x { font-size: 0.9em; }')).toEqual(['font-size']);
    expect(problems('.x { font-size: max(var(--text-min), 0.9em); }')).toEqual([]);
    expect(problems('.x { font-size: max(16px, var(--text-body)); }')).toEqual([]);
    expect(problems('.x { font-size: calc(12px * var(--sheet-zoom, 1)); }')).toEqual([]);
  });
});

describe('the shared states are styled once', () => {
  it('reports a screen that hides, disables or rings a control its own way', () => {
    expect(problems('.x[hidden] { display: none; }')).toEqual(['display']);
    expect(problems('.x:disabled { opacity: 0.4; }')).toEqual(['opacity']);
    expect(problems('.x:focus-visible { outline: 1px solid var(--fg-default); }')).toEqual(['outline']);
  });

  it('accepts the shared ring, and what only happens while a control is usable', () => {
    expect(problems('.x:focus-visible { outline: var(--focus-width) solid var(--focus-ring); }')).toEqual([]);
    expect(problems('.x:not(:disabled):hover { color: var(--fg-default); }')).toEqual([]);
    expect(problems('.x:focus-within .y { outline: var(--stroke-thin) solid var(--fg-subtle); }')).toEqual(
      [],
    );
  });
});

describe('a screen places a part and does not restyle it', () => {
  it('reports the look of a shared part set by a screen', () => {
    expect(problems('.x > .button { background-color: var(--bg-fill); }')).toEqual(['background-color']);
    expect(problems('.x :is(.y, .tab):hover { color: var(--accent); }')).toEqual(['color']);
  });

  it('accepts its place and size, what is inside it, and the look of everything else', () => {
    expect(problems('.x > .button { flex: 1; min-width: 0; padding: 0; }')).toEqual([]);
    expect(problems('.button .x { color: var(--fg-muted); }')).toEqual([]);
    expect(problems('.x:not(.button) { color: var(--fg-muted); }')).toEqual([]);
    expect(inComponent('.button { color: var(--fg-muted); }')).toEqual([]);
  });
});
