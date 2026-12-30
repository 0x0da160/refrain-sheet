// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
/**
 * The JSON and YAML code editor: the coloured layer under the textarea
 * (`SourceCodeLayer`) — its lines, colours, caret line, bracket pair and
 * error mark, redrawn line by line — and how `SourceEditor` hosts it (the
 * scrolling box, the gutter width, IME composition, and Enter's indentation).
 */
import { describe, expect, it } from 'vitest';
import { MAX_COLORED_SOURCE, MAX_COLORED_TOKENS, SourceCodeLayer } from '../../../src/ui/source/code-layer';
import { SourceEditor } from '../../../src/ui/source/editor';

/** The coloured runs of line `index`, as `[class, text]`. */
function runs(layer: SourceCodeLayer, index: number): Array<[string, string]> {
  const line = layer.lineElement(index)!;
  return Array.from(line.querySelectorAll<HTMLElement>('[class*="syn-"]')).map((span) => [
    span.className,
    span.textContent ?? '',
  ]);
}

function textOf(layer: SourceCodeLayer): string {
  return Array.from(layer.element.querySelectorAll('.source-code-text'))
    .map((line) => line.textContent)
    .join('\n');
}

describe('SourceCodeLayer', () => {
  it('draws one element per line, with keys, strings, numbers, literals and punctuation coloured', () => {
    const layer = new SourceCodeLayer('json');
    layer.update('{\n  "a": [1, true, "x"]\n}');
    expect(layer.lineCount).toBe(3);
    expect(layer.element.getAttribute('aria-hidden')).toBe('true');
    expect(textOf(layer)).toBe('{\n  "a": [1, true, "x"]\n}');
    expect(runs(layer, 1).filter(([cls]) => cls !== 'syn-punct')).toEqual([
      ['syn-key', '"a"'],
      ['syn-number', '1'],
      ['syn-literal', 'true'],
      ['syn-string', '"x"'],
    ]);
  });

  it('colours YAML comments, anchors, aliases and the lines of a block scalar', () => {
    const layer = new SourceCodeLayer('yaml');
    layer.update('a: &x |\n  # kept as text\nb: *x # note\n---');
    expect(runs(layer, 0)).toContainEqual(['syn-anchor', '&x']);
    expect(runs(layer, 1).map(([cls]) => cls)).not.toContain('syn-comment');
    expect(runs(layer, 2)).toEqual(
      expect.arrayContaining([
        ['syn-key', 'b'],
        ['syn-anchor', '*x'],
        ['syn-comment', '# note'],
      ]),
    );
    expect(runs(layer, 3)).toEqual([['syn-marker', '---']]);
  });

  it('redraws only the lines an edit changed, and the lines below whose state it changed', () => {
    const layer = new SourceCodeLayer('yaml');
    layer.update('a: 1\nb: 2\nc: 3\nd: 4');
    const [first, second, third] = [0, 1, 2].map((i) => layer.lineElement(i));
    layer.update('a: 1\nb: 22\nc: 3\nd: 4');
    expect(layer.lineElement(0)).toBe(first);
    expect(layer.lineElement(1)).not.toBe(second);
    expect(layer.lineElement(2)).toBe(third);

    // An opened quote turns the lines below it into the string.
    layer.update('a: 1\nb: "2\nc: 3\nd: 4');
    expect(runs(layer, 2).map(([cls]) => cls)).toEqual(['syn-string']);
    layer.update('a: 1\nb: 2\nc: 3\nd: 4');
    expect(runs(layer, 2).map(([cls]) => cls)).toContain('syn-key');
  });

  it('marks the caret line and the bracket pair at the caret', () => {
    const layer = new SourceCodeLayer('json');
    const text = '{\n  "a": [1, 2]\n}';
    layer.update(text);
    layer.setCaret(text.indexOf('['));
    expect(layer.lineElement(1)!.classList.contains('is-current')).toBe(true);
    expect(layer.element.querySelectorAll('.is-current')).toHaveLength(1);
    expect(Array.from(layer.element.querySelectorAll('.code-bracket')).map((b) => b.textContent)).toEqual([
      '[',
      ']',
    ]);
    layer.setCaret(0);
    expect(layer.lineElement(0)!.classList.contains('is-current')).toBe(true);
    expect(layer.element.querySelectorAll('.is-current')).toHaveLength(1);
    expect(layer.lineElement(0)!.querySelector('.code-bracket')?.textContent).toBe('{');
    expect(layer.lineElement(2)!.querySelector('.code-bracket')?.textContent).toBe('}');
  });

  it('underlines the error and marks its line number, and moves the mark with an edit above it', () => {
    const layer = new SourceCodeLayer('json');
    const text = '{\n  "a": 1\n  "b": 2\n}';
    layer.update(text);
    layer.setProblem(text.indexOf('"b"'));
    expect(layer.lineElement(2)!.classList.contains('has-problem')).toBe(true);
    expect(layer.element.querySelector('.code-problem')?.textContent).toBe('"b"');

    layer.update(`{\n  "a": 10\n  "b": 2\n}`);
    expect(layer.element.querySelector('.code-problem')?.textContent).toBe('"b"');
    layer.setProblem(null);
    expect(layer.element.querySelector('.code-problem, .has-problem')).toBeNull();
  });

  it('never reads the text as markup', () => {
    const layer = new SourceCodeLayer('json');
    layer.update('{"<b>x</b>": "<img src=x onerror=alert(1)>"}');
    expect(layer.element.querySelector('b, img')).toBeNull();
    expect(textOf(layer)).toBe('{"<b>x</b>": "<img src=x onerror=alert(1)>"}');
  });

  it('draws a text without a language plain, and colours it once it has one', () => {
    const layer = new SourceCodeLayer(null);
    layer.update("SELECT 'a' -- b\nFROM t");
    expect(runs(layer, 0)).toEqual([]);
    expect(layer.lineCount).toBe(2);

    expect(layer.setLanguage('sql')).toBe(true);
    layer.update("SELECT 'a' -- b\nFROM t");
    expect(runs(layer, 0)).toEqual([
      ['syn-key', 'SELECT'],
      ['syn-string', "'a'"],
      ['syn-comment', '-- b'],
    ]);
    expect(layer.element.querySelectorAll('.source-code-line')).toHaveLength(2);
    expect(layer.element.querySelectorAll('.is-current')).toHaveLength(1);
    expect(layer.setLanguage('sql')).toBe(false);
  });

  it('draws a very long text plain, still line by line', () => {
    const layer = new SourceCodeLayer('json');
    const text = `[\n${'1,\n'.repeat(MAX_COLORED_SOURCE / 3 + 10)}1\n]`;
    layer.update(text);
    expect(layer.lineCount).toBe(text.split('\n').length);
    expect(layer.element.querySelector('[class*="syn-"]')).toBeNull();
  });

  it('draws one long line in time that grows with its length, and past a limit without colours', () => {
    const layer = new SourceCodeLayer('json');
    const line = `[${'1,'.repeat(MAX_COLORED_TOKENS / 2 - 5)}1]`;
    const started = performance.now();
    layer.update(line);
    layer.setCaret(1);
    layer.setCaret(0);
    expect(performance.now() - started).toBeLessThan(4000);
    expect(textOf(layer)).toBe(line);
    expect(runs(layer, 0)[1]).toEqual(['syn-number', '1']);

    const longer = `[${'1,'.repeat(MAX_COLORED_TOKENS)}1]`;
    layer.update(longer);
    layer.setCaret(0);
    expect(textOf(layer)).toBe(longer);
    expect(runs(layer, 0)).toEqual([]);
    expect(layer.element.querySelectorAll('.code-bracket')).toHaveLength(2);
  });
});

describe('SourceEditor with a language', () => {
  function editor(language: 'json' | 'yaml' = 'json'): SourceEditor {
    const ed = new SourceEditor({ id: 'ed', className: 'ed', label: 'Code', indentUnit: '  ', language });
    document.body.replaceChildren(ed.element!);
    return ed;
  }

  it('puts the textarea over the drawn text in one scrolling box', () => {
    const ed = editor();
    const stack = ed.element!.querySelector('.source-code-stack')!;
    expect(ed.element!.classList.contains('source-code-scroller')).toBe(true);
    expect(stack.querySelector(':scope > .source-code-layer')).not.toBeNull();
    expect(stack.querySelector(':scope > textarea.source-code-input')).toBe(ed.textarea);
  });

  it('sizes the line numbers to the number of digits, two at least', () => {
    const ed = editor();
    const box = ed.element!;
    ed.setValue('{}');
    expect(box.style.getPropertyValue('--code-digits')).toBe('2');
    ed.setValue(`[\n${'1,\n'.repeat(150)}1\n]`);
    expect(box.style.getPropertyValue('--code-digits')).toBe('3');
  });

  it('shows the textarea’s own text while an IME composes, and the colours again after', () => {
    const ed = editor();
    const stack = ed.element!.querySelector('.source-code-stack')!;
    ed.textarea.dispatchEvent(new CompositionEvent('compositionstart'));
    expect(stack.classList.contains('is-composing')).toBe(true);
    ed.textarea.dispatchEvent(new CompositionEvent('compositionend'));
    expect(stack.classList.contains('is-composing')).toBe(false);
  });

  it('redraws the text as it is typed', () => {
    const ed = editor();
    ed.textarea.value = '{"a": 1}';
    ed.textarea.dispatchEvent(new Event('input', { bubbles: true }));
    expect(ed.element!.querySelector('.syn-key')?.textContent).toBe('"a"');
  });

  it('indents a new line by the structure on Enter', () => {
    const ed = editor('yaml');
    ed.setValue('list:');
    ed.textarea.setSelectionRange(5, 5);
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    ed.textarea.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(ed.textarea.value).toBe('list:\n  ');
    expect(ed.textarea.selectionStart).toBe(8);
    expect(ed.element!.querySelectorAll('.source-code-line')).toHaveLength(2);
  });
});
