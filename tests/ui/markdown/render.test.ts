// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { setLocale } from '../../../src/app/i18n';
import { parseMarkdown } from '../../../src/core/markdown';
import { renderMarkdownBlocks, renderMarkdownDocument } from '../../../src/ui/markdown/render';

function render(source: string): HTMLDivElement {
  const container = document.createElement('div');
  container.append(...renderMarkdownBlocks(parseMarkdown(source)));
  return container;
}

function renderDocument(source: string, frontmatterOpen?: boolean): HTMLDivElement {
  const container = document.createElement('div');
  container.append(...renderMarkdownDocument(source, frontmatterOpen));
  return container;
}

describe('renderMarkdownDocument: YAML frontmatter', () => {
  beforeEach(() => setLocale('en'));

  it('shows the frontmatter first, as a collapsed block with its YAML highlighted', () => {
    const container = renderDocument('---\n# note\ntitle: Hello\n---\n\n# Body');
    expect(container.firstElementChild?.tagName).toBe('DETAILS');
    const details = container.querySelector('details') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(details.querySelector('summary')?.textContent).toBe('Frontmatter');
    expect(details.querySelector('pre code')?.textContent).toBe('# note\ntitle: Hello');
    expect(details.querySelector('.tok-comment')?.textContent).toBe('# note');
    // The body follows, and the delimiters are not drawn as rules.
    expect(container.querySelector('h1')?.textContent).toBe('Body');
    expect(container.querySelector('hr')).toBeNull();
  });

  it('expands the frontmatter when asked, as printing does', () => {
    expect((renderDocument('---\na: 1\n---', true).querySelector('details') as HTMLDetailsElement).open).toBe(
      true,
    );
  });

  it('renders a document without frontmatter exactly as the blocks alone', () => {
    const source = '# Body\n\n- one';
    expect(renderDocument(source).innerHTML).toBe(render(source).innerHTML);
  });

  it('shows frontmatter text literally, never as markup', () => {
    const container = renderDocument('---\nnote: <script>alert(1)</script>\n---');
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('pre code')?.textContent).toBe('note: <script>alert(1)</script>');
  });
});

describe('renderMarkdownBlocks', () => {
  it('renders a GFM table as a real <table> with <th>/<td> cells', () => {
    const container = render('| A | B |\n| --- | --- |\n| 1 | 2 |');
    const table = container.querySelector('table');
    expect(table).not.toBeNull();
    expect(Array.from(table!.querySelectorAll('th')).map((th) => th.textContent)).toEqual(['A', 'B']);
    expect(Array.from(table!.querySelectorAll('td')).map((td) => td.textContent)).toEqual(['1', '2']);
    // An unspecified (colon-less) delimiter cell gets no alignment class at all.
    expect(table!.querySelector('th')!.className).toBe('');
  });

  it('applies alignment classes from the delimiter row', () => {
    const container = render('| L | C | R |\n| :-- | :-: | --: |\n| a | b | c |');
    const ths = container.querySelectorAll('th');
    expect(ths[0].className).toBe('md-align-left');
    expect(ths[1].className).toBe('md-align-center');
    expect(ths[2].className).toBe('md-align-right');
  });

  it('never renders table cell content as anything but literal text', () => {
    const container = render('| A |\n| --- |\n| <script>alert(1)</script> |');
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('td')?.textContent).toBe('<script>alert(1)</script>');
  });

  it('renders a highlighted fenced code block as spans, preserving the full text', () => {
    const container = render('```js\nconst a = 1;\n```');
    const code = container.querySelector('pre code');
    expect(code).not.toBeNull();
    expect(code!.textContent).toBe('const a = 1;');
    expect(code!.querySelector('.tok-keyword')?.textContent).toBe('const');
    expect(code!.querySelector('.tok-number')?.textContent).toBe('1');
  });

  it('renders a fenced code block with no/unrecognized language as plain text, no highlighting', () => {
    const container = render('```\nplain text\n```');
    const code = container.querySelector('pre code');
    expect(code!.textContent).toBe('plain text');
    expect(code!.querySelector('span')).toBeNull();
  });

  it('never renders script-like code block content as an executable element', () => {
    const container = render('```js\nconst s = "<script>alert(1)</script>";\n```');
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('pre code')?.textContent).toBe('const s = "<script>alert(1)</script>";');
  });
});

describe('renderMarkdownBlocks: checklists', () => {
  beforeEach(() => setLocale('en'));

  it('shows each checklist item’s box, named Done, ahead of its text, and does not let it be ticked', () => {
    const container = render('- [x] call Ana\n- [ ] buy milk\n- plain');
    const items = Array.from(container.querySelectorAll('li'));
    const boxes = items.map((item) => item.querySelector<HTMLInputElement>(':scope > .md-task > input'));
    expect(boxes.map((box) => box?.checked ?? null)).toEqual([true, false, null]);
    expect(boxes[0]!.type).toBe('checkbox');
    expect(boxes[0]!.getAttribute('aria-label')).toBe('Done');
    // Not `disabled`, which greys a box too far to read: marked, out of Tab, and deaf to clicks.
    expect(boxes[0]!.disabled).toBe(false);
    expect(boxes[0]!.getAttribute('aria-disabled')).toBe('true');
    expect(boxes[0]!.tabIndex).toBe(-1);
    boxes[1]!.click();
    expect(boxes[1]!.checked).toBe(false);
    expect(items[0].firstElementChild!.getAttribute('contenteditable')).toBe('false');
    expect(items.map((item) => item.textContent)).toEqual(['call Ana', 'buy milk', 'plain']);
  });
});
